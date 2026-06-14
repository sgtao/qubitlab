// =====================================================================
//  qsim/qasm.js — 回路 → OpenQASM 3 文字列の逐次変換
//
//  Qiskit の qiskit.qasm3.dumps() の出力形式に合わせる:
//    OPENQASM 3.0;
//    include "stdgates.inc";
//    bit[n] c;
//    qubit[n] q;
//    h q[0];
//    cx q[0], q[1];
//    ...
//    c[0] = measure q[0];
//
//  ビットオーダーは Qiskit と同じ。q[0] が最下位。
// =====================================================================

import { QASM_NAME, GATE_INFO, VIRTUAL_Z } from "./gates.js";

// 浮動小数のパラメータを QASM 表現に（π の倍数なら pi 表記）
function fmtParam(theta) {
  const ratio = theta / Math.PI;
  const rounded = Math.round(ratio * 4) / 4; // π/4 刻みで近似判定
  if (Math.abs(ratio - rounded) < 1e-9 && rounded !== 0) {
    if (rounded === 1) return "pi";
    if (rounded === -1) return "-pi";
    // 分数表記（例: pi/2, 3*pi/4）
    const num = rounded;
    if (Number.isInteger(num)) return `${num}*pi`;
    const denom = 4;
    const n4 = Math.round(rounded * denom);
    const g = gcd(Math.abs(n4), denom);
    const a = n4 / g,
      b = denom / g;
    return a === 1 ? `pi/${b}` : a === -1 ? `-pi/${b}` : `${a}*pi/${b}`;
  }
  return theta.toFixed(8).replace(/0+$/, "").replace(/\.$/, ".0");
}
function gcd(a, b) {
  return b === 0 ? a : gcd(b, a % b);
}

// 単一の演算行を生成（例: "h q[0];" / "rz(pi/2) q[1];" / "cx q[0], q[2];"）
export function opToQasm(op) {
  const name = QASM_NAME[op.gate];
  const info = GATE_INFO[op.gate];
  const qubits = op.qubits.map((q) => `q[${q}]`).join(", ");
  if (info.kind === "1q-param") {
    return `${name}(${fmtParam(op.param)}) ${qubits};`;
  }
  return `${name} ${qubits};`;
}

// 回路全体を QASM3 文字列へ
export function circuitToQasm(circuit, { measure = true } = {}) {
  const n = circuit.numQubits;
  const lines = [];
  lines.push("OPENQASM 3.0;");
  lines.push('include "stdgates.inc";');
  if (measure) lines.push(`bit[${n}] c;`);
  lines.push(`qubit[${n}] q;`);

  for (const col of circuit.columns) {
    for (const op of col) lines.push(opToQasm(op));
  }

  if (measure) {
    for (let q = 0; q < n; q++) lines.push(`c[${q}] = measure q[${q}];`);
  }
  return lines.join("\n") + "\n";
}

// Qiskit Python コードへの変換（SpinQit / Qiskit どちらでも動く素朴な形）
export function circuitToQiskit(circuit) {
  const n = circuit.numQubits;
  const lines = [];
  lines.push("from qiskit import QuantumCircuit");
  lines.push("");
  lines.push(`qc = QuantumCircuit(${n}, ${n})`);
  for (const col of circuit.columns) {
    for (const op of col) {
      const info = GATE_INFO[op.gate];
      const qs = op.qubits.join(", ");
      if (info.kind === "1q-param") {
        lines.push(`qc.${op.gate}(${op.param.toFixed(6)}, ${qs})`);
      } else {
        lines.push(`qc.${op.gate}(${qs})`);
      }
    }
  }
  lines.push("qc.measure(range(" + n + "), range(" + n + "))");
  return lines.join("\n") + "\n";
}
