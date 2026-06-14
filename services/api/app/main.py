"""
QubitLab バックエンド API (FastAPI)

フロントから OpenQASM 3 文字列を受け取り、回路を実行して測定カウントを返す。

実行エンジンの優先順位:
  1. Qiskit + Qiskit Aer がインストールされていれば、それを使う（実機準拠）
  2. なければ、numpy ベースの自前状態ベクトルシミュレータにフォールバック

エンドポイント:
  GET  /health         — 稼働確認とエンジン種別
  POST /run            — QASM を実行して counts を返す
"""

from __future__ import annotations

import math
import re
from typing import Optional

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI(title="QubitLab API", version="0.0.1")

# フロント(localhost:5173)からのアクセスを許可
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---- エンジン判定 -----------------------------------------------------------
_HAS_QISKIT = False
try:
    from qiskit import QuantumCircuit  # noqa: F401
    from qiskit.qasm3 import loads as qasm3_loads  # noqa: F401
    from qiskit_aer import AerSimulator  # noqa: F401

    _HAS_QISKIT = True
except Exception:  # pragma: no cover - 環境依存
    _HAS_QISKIT = False


class RunRequest(BaseModel):
    qasm: str
    shots: int = 1024
    noisy: bool = False


class RunResponse(BaseModel):
    counts: dict[str, int]
    ideal_probs: Optional[list[float]] = None
    backend: str


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "engine": "qiskit-aer" if _HAS_QISKIT else "builtin"}


@app.post("/run", response_model=RunResponse)
def run(req: RunRequest) -> RunResponse:
    if _HAS_QISKIT:
        return _run_qiskit(req)
    return _run_builtin(req)


# ---- Qiskit Aer による実行 --------------------------------------------------
def _run_qiskit(req: RunRequest) -> RunResponse:
    from qiskit.qasm3 import loads as qasm3_loads
    from qiskit_aer import AerSimulator

    qc = qasm3_loads(req.qasm)
    sim = AerSimulator()
    job = sim.run(qc, shots=req.shots)
    counts = job.result().get_counts()
    # Qiskit のキーは空白を含む場合があるので除去
    clean = {k.replace(" ", ""): int(v) for k, v in counts.items()}
    return RunResponse(counts=clean, backend="qiskit-aer")


# ---- フォールバック: numpy 状態ベクトルシミュレータ -------------------------
def _run_builtin(req: RunRequest) -> RunResponse:
    import numpy as np

    n, ops = _parse_qasm(req.qasm)
    dim = 1 << n
    state = np.zeros(dim, dtype=complex)
    state[0] = 1.0

    for gate, qubits, param in ops:
        state = _apply(state, n, gate, qubits, param)

    probs = np.abs(state) ** 2
    probs = probs / probs.sum()

    rng = np.random.default_rng()
    samples = rng.choice(dim, size=req.shots, p=probs)
    counts: dict[str, int] = {}
    for s in samples:
        key = format(int(s), f"0{n}b")  # MSB が q_{n-1}（Qiskit準拠）
        counts[key] = counts.get(key, 0) + 1

    return RunResponse(
        counts=counts,
        ideal_probs=probs.tolist(),
        backend="builtin",
    )


# 簡易 QASM3 パーサ（このアプリが生成する範囲に限定）
def _parse_qasm(qasm: str):
    n = 0
    ops = []
    for raw in qasm.splitlines():
        line = raw.strip().rstrip(";")
        if not line or line.startswith(("OPENQASM", "include", "bit")):
            continue
        m = re.match(r"qubit\[(\d+)\]\s+q", line)
        if m:
            n = int(m.group(1))
            continue
        if line.startswith("c[") or "measure" in line:
            continue
        # 例: h q[0]  /  cx q[0], q[1]  /  rz(pi/2) q[1]
        m = re.match(r"([a-z]+)(\(([^)]*)\))?\s+(.+)", line)
        if not m:
            continue
        gate = m.group(1)
        param = _eval_param(m.group(3)) if m.group(3) else None
        qubits = [int(x) for x in re.findall(r"q\[(\d+)\]", m.group(4))]
        ops.append((gate, qubits, param))
    return n, ops


def _eval_param(expr: str) -> float:
    expr = expr.strip().replace("pi", str(math.pi))
    # 安全な範囲の数式のみ評価
    if not re.fullmatch(r"[-+*/.\d\s()]*", expr):
        return 0.0
    try:
        return float(eval(expr, {"__builtins__": {}}, {}))
    except Exception:
        return 0.0


def _apply(state, n, gate, qubits, param):
    import numpy as np

    G = {
        "id": np.eye(2, dtype=complex),
        "h": np.array([[1, 1], [1, -1]], dtype=complex) / math.sqrt(2),
        "x": np.array([[0, 1], [1, 0]], dtype=complex),
        "y": np.array([[0, -1j], [1j, 0]], dtype=complex),
        "z": np.array([[1, 0], [0, -1]], dtype=complex),
        "s": np.array([[1, 0], [0, 1j]], dtype=complex),
        "sdg": np.array([[1, 0], [0, -1j]], dtype=complex),
        "t": np.array([[1, 0], [0, np.exp(1j * math.pi / 4)]], dtype=complex),
        "tdg": np.array([[1, 0], [0, np.exp(-1j * math.pi / 4)]], dtype=complex),
        "sx": np.array([[1 + 1j, 1 - 1j], [1 - 1j, 1 + 1j]], dtype=complex) / 2,
    }
    if gate in ("rx", "ry", "rz", "p"):
        th = param or 0.0
        c, s = math.cos(th / 2), math.sin(th / 2)
        if gate == "rx":
            U = np.array([[c, -1j * s], [-1j * s, c]], dtype=complex)
        elif gate == "ry":
            U = np.array([[c, -s], [s, c]], dtype=complex)
        elif gate == "rz":
            U = np.array([[np.exp(-1j * th / 2), 0], [0, np.exp(1j * th / 2)]], dtype=complex)
        else:  # p
            U = np.array([[1, 0], [0, np.exp(1j * th)]], dtype=complex)
        return _apply1q(state, n, qubits[0], U)

    if gate in G:
        return _apply1q(state, n, qubits[0], G[gate])

    if gate == "cx":
        return _apply_cx(state, n, qubits[0], qubits[1])
    if gate == "cz":
        return _apply_cz(state, n, qubits[0], qubits[1])
    if gate == "swap":
        s2 = _apply_cx(state, n, qubits[0], qubits[1])
        s2 = _apply_cx(s2, n, qubits[1], qubits[0])
        return _apply_cx(s2, n, qubits[0], qubits[1])
    return state


def _apply1q(state, n, target, U):
    import numpy as np

    step = 1 << target
    new = state.copy()
    for base in range(0, len(state), step << 1):
        for off in range(step):
            i0 = base + off
            i1 = i0 + step
            a, b = state[i0], state[i1]
            new[i0] = U[0, 0] * a + U[0, 1] * b
            new[i1] = U[1, 0] * a + U[1, 1] * b
    return new


def _apply_cx(state, n, control, target):
    new = state.copy()
    cmask = 1 << control
    tmask = 1 << target
    for i in range(len(state)):
        if (i & cmask) and not (i & tmask):
            j = i | tmask
            new[i], new[j] = state[j], state[i]
    return new


def _apply_cz(state, n, control, target):
    new = state.copy()
    cmask = 1 << control
    tmask = 1 << target
    for i in range(len(state)):
        if (i & cmask) and (i & tmask):
            new[i] = -state[i]
    return new
