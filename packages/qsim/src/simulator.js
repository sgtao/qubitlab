// =====================================================================
//  qsim/simulator.js — n 量子ビット状態ベクトルシミュレータ
//
//  ・状態ベクトル(2^n 次元の複素配列)を直接更新する方式。
//    密度行列(4^n)に比べてメモリ・計算量が軽く、最大 5 量子ビットでも
//    32 次元で済むため高速。
//  ・ビットオーダーは Qiskit と同じ Little-Endian。
//    基底状態の整数 index の bit j が qubit j の値を表す。
//  ・ノイズは「モンテカルロ軌道法(quantum trajectory)」で近似:
//    各ショットごとにゲート誤差・緩和をランダムに混ぜて 1 本の純粋状態を
//    走らせ、最後に測定する。これを shots 回繰り返してヒストグラムを作る。
// =====================================================================

import {
  GATES_1Q, GATE_INFO, VIRTUAL_Z,
  rx, ry, rz, p, C,
} from "./gates.js";

const cMul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const cAdd = (a, b) => [a[0] + b[0], a[1] + b[1]];
const cAbs2 = (a) => a[0] * a[0] + a[1] * a[1];

// 指定ゲート id とパラメータから 2×2 行列を得る
function matrixFor(id, param) {
  if (id === "rx") return rx(param);
  if (id === "ry") return ry(param);
  if (id === "rz") return rz(param);
  if (id === "p") return p(param);
  return GATES_1Q[id];
}

// 1 量子ビットゲートを状態ベクトルに適用（in-place）
function apply1Q(state, n, target, U) {
  const step = 1 << target;
  for (let base = 0; base < state.length; base += step << 1) {
    for (let off = 0; off < step; off++) {
      const i0 = base + off; // target bit = 0
      const i1 = i0 + step; // target bit = 1
      const a = state[i0],
        b = state[i1];
      state[i0] = cAdd(cMul(U[0][0], a), cMul(U[0][1], b));
      state[i1] = cAdd(cMul(U[1][0], a), cMul(U[1][1], b));
    }
  }
}

// CX（制御 NOT）
function applyCX(state, control, target) {
  const cMask = 1 << control;
  const tMask = 1 << target;
  for (let i = 0; i < state.length; i++) {
    if ((i & cMask) && !(i & tMask)) {
      const j = i | tMask;
      const tmp = state[i];
      state[i] = state[j];
      state[j] = tmp;
    }
  }
}

// CZ（制御 Z）
function applyCZ(state, control, target) {
  const cMask = 1 << control;
  const tMask = 1 << target;
  for (let i = 0; i < state.length; i++) {
    if (i & cMask && i & tMask) state[i] = [-state[i][0], -state[i][1]];
  }
}

// SWAP
function applySWAP(state, a, b) {
  const aMask = 1 << a;
  const bMask = 1 << b;
  for (let i = 0; i < state.length; i++) {
    const hasA = (i & aMask) !== 0;
    const hasB = (i & bMask) !== 0;
    if (hasA && !hasB) {
      const j = (i & ~aMask) | bMask;
      if (i < j) {
        const tmp = state[i];
        state[i] = state[j];
        state[j] = tmp;
      }
    }
  }
}

// パウリ誤差をランダムに 1 つ適用（脱分極ノイズの軌道版）
function injectPauli(state, n, target, p) {
  if (Math.random() >= p) return;
  const pick = Math.floor(Math.random() * 3); // 0:X 1:Y 2:Z
  const U = pick === 0 ? GATES_1Q.x : pick === 1 ? GATES_1Q.y : GATES_1Q.z;
  apply1Q(state, n, target, U);
}

// 緩和（T1/T2）の軌道近似: 確率 pReset で |0> に落とす(振幅減衰)、
// 確率 pPhase で位相を反転(位相減衰)
function injectRelax(state, n, target, dt, T1, T2) {
  const pReset = 1 - Math.exp(-dt / T1);
  const pPhase = 0.5 * (1 - Math.exp(-dt / T2));
  if (Math.random() < pReset) {
    // |1> 成分を |0> に移す簡易リセット（測定して 1 なら X で戻す）
    const tMask = 1 << target;
    let prob1 = 0;
    for (let i = 0; i < state.length; i++)
      if (i & tMask) prob1 += cAbs2(state[i]);
    if (Math.random() < prob1) apply1Q(state, n, target, GATES_1Q.x);
    // 注: 教育用途のため厳密な Kraus 正規化は省略
    renormalize(state);
  }
  if (Math.random() < pPhase) apply1Q(state, n, target, GATES_1Q.z);
}

function renormalize(state) {
  let norm = 0;
  for (const a of state) norm += cAbs2(a);
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < state.length; i++)
    state[i] = [state[i][0] / norm, state[i][1] / norm];
}

// 計算基底での測定確率（理想ベクトルから）
export function probabilities(state) {
  return state.map(cAbs2);
}

// ブロッホベクトル（1 量子ビットの縮約から）
export function blochVector(state, n, target) {
  const tMask = 1 << target;
  // 縮約密度行列の成分 r00, r11, r01 を計算
  let r00 = 0,
    r11 = 0,
    r01 = [0, 0];
  for (let i = 0; i < state.length; i++) {
    if (i & tMask) r11 += cAbs2(state[i]);
    else r00 += cAbs2(state[i]);
  }
  for (let i = 0; i < state.length; i++) {
    if (!(i & tMask)) {
      const j = i | tMask;
      // r01 += state[i] * conj(state[j])
      const a = state[i],
        b = state[j];
      r01[0] += a[0] * b[0] + a[1] * b[1];
      r01[1] += a[1] * b[0] - a[0] * b[1];
    }
  }
  return { x: 2 * r01[0], y: 2 * r01[1], z: r00 - r11 };
}

// 回路を 1 回実行（純粋状態 1 本）。noisy=true なら軌道ノイズを混ぜる。
function runOnce(circuit, n, noisy, dev) {
  const dim = 1 << n;
  const state = new Array(dim).fill(null).map(() => [0, 0]);
  state[0] = [1, 0]; // |00...0>

  for (const col of circuit.columns) {
    for (const op of col) {
      const info = GATE_INFO[op.gate];
      if (!info) continue;
      if (info.kind === "2q") {
        const [a, b] = op.qubits;
        if (op.gate === "cx") applyCX(state, a, b);
        else if (op.gate === "cz") applyCZ(state, a, b);
        else if (op.gate === "swap") applySWAP(state, a, b);
        if (noisy) {
          injectPauli(state, n, a, (1 - dev.f2) / 2);
          injectPauli(state, n, b, (1 - dev.f2) / 2);
        }
      } else {
        const q = op.qubits[0];
        apply1Q(state, n, q, matrixFor(op.gate, op.param));
        if (noisy && !VIRTUAL_Z.has(op.gate)) {
          injectPauli(state, n, q, 1 - dev.f1);
          injectRelax(state, n, q, dev.tSingle, dev.T1, dev.T2);
        }
      }
    }
  }
  return state;
}

// 測定: 累積確率からサンプリングして基底 index を 1 つ返す
function sample(state) {
  const r = Math.random();
  let acc = 0;
  for (let i = 0; i < state.length; i++) {
    acc += cAbs2(state[i]);
    if (r <= acc) return i;
  }
  return state.length - 1;
}

// index を Little-Endian ビット文字列に（q_{n-1}...q1 q0、右端が q0）
export function indexToBitstring(index, n) {
  let s = "";
  for (let q = n - 1; q >= 0; q--) s += (index >> q) & 1;
  return s;
}

// =====================================================================
//  公開 API: 回路を実行して結果を返す
//    circuit = { numQubits, columns: [[ {gate, qubits:[...], param?} ], ...] }
// =====================================================================
export function runCircuit(circuit, { noisy = false, shots = 1024, device } = {}) {
  const n = circuit.numQubits;
  const dim = 1 << n;

  // 理想状態ベクトル（ノイズなしで 1 回だけ走らせる）
  const idealState = runOnce(circuit, n, false, device);
  const idealProbs = probabilities(idealState);

  let counts = null;
  if (noisy) {
    counts = {};
    for (let shot = 0; shot < shots; shot++) {
      const traj = runOnce(circuit, n, true, device);
      const idx = sample(traj);
      const key = indexToBitstring(idx, n);
      counts[key] = (counts[key] || 0) + 1;
    }
  } else {
    // 理想でも shots 分のサンプリングカウントを返す（ヒストグラム表示用）
    counts = {};
    for (let shot = 0; shot < shots; shot++) {
      const key = indexToBitstring(sample(idealState), n);
      counts[key] = (counts[key] || 0) + 1;
    }
  }

  const bloch = [];
  for (let q = 0; q < n; q++) bloch.push(blochVector(idealState, n, q));

  return {
    numQubits: n,
    idealProbs,        // [2^n] 各基底の理想確率
    counts,            // { bitstring: count }
    bloch,             // 各量子ビットのブロッホベクトル（理想）
    dim,
  };
}
