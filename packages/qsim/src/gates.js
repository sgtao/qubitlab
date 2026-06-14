// =====================================================================
//  qsim/gates.js — ゲート定義（Qiskit 準拠）
//  複素数は [re, im] のタプルで表現。
//  ビットオーダーは Qiskit と同じ Little-Endian:
//    q0 が最下位ビット（ビット文字列の右端）。
// =====================================================================

const C = (re, im = 0) => [re, im];
const SQRT1_2 = Math.SQRT1_2;

// パラメータなし 1 量子ビットゲート（2×2 ユニタリ）
export const GATES_1Q = {
  id: [[C(1), C(0)], [C(0), C(1)]],
  h: [[C(SQRT1_2), C(SQRT1_2)], [C(SQRT1_2), C(-SQRT1_2)]],
  x: [[C(0), C(1)], [C(1), C(0)]],
  y: [[C(0), C(0, -1)], [C(0, 1), C(0)]],
  z: [[C(1), C(0)], [C(0), C(-1)]],
  s: [[C(1), C(0)], [C(0), C(0, 1)]],
  sdg: [[C(1), C(0)], [C(0), C(0, -1)]],
  t: [[C(1), C(0)], [C(0), C(SQRT1_2, SQRT1_2)]],
  tdg: [[C(1), C(0)], [C(0), C(SQRT1_2, -SQRT1_2)]],
  sx: [
    [C(0.5, 0.5), C(0.5, -0.5)],
    [C(0.5, -0.5), C(0.5, 0.5)],
  ],
};

// パラメータ付き 1 量子ビット回転ゲート
export function rx(theta) {
  const c = Math.cos(theta / 2),
    s = Math.sin(theta / 2);
  return [
    [C(c), C(0, -s)],
    [C(0, -s), C(c)],
  ];
}
export function ry(theta) {
  const c = Math.cos(theta / 2),
    s = Math.sin(theta / 2);
  return [
    [C(c), C(-s)],
    [C(s), C(c)],
  ];
}
export function rz(theta) {
  const c = Math.cos(theta / 2),
    s = Math.sin(theta / 2);
  return [
    [C(c, -s), C(0)],
    [C(0), C(c, s)],
  ];
}
export function p(lambda) {
  // 位相ゲート（phase）
  return [
    [C(1), C(0)],
    [C(0), C(Math.cos(lambda), Math.sin(lambda))],
  ];
}

// 1 量子ビットゲートのメタ情報（UI パレット用）
export const GATE_INFO = {
  h: { label: "H", kind: "1q", desc: "アダマール" },
  x: { label: "X", kind: "1q", desc: "ビット反転 (NOT)" },
  y: { label: "Y", kind: "1q", desc: "Y パウリ" },
  z: { label: "Z", kind: "1q", desc: "位相反転" },
  s: { label: "S", kind: "1q", desc: "位相 π/2" },
  sdg: { label: "S†", kind: "1q", desc: "S の逆" },
  t: { label: "T", kind: "1q", desc: "位相 π/4" },
  tdg: { label: "T†", kind: "1q", desc: "T の逆" },
  sx: { label: "√X", kind: "1q", desc: "X の平方根" },
  rx: { label: "RX", kind: "1q-param", desc: "X 軸回転", default: Math.PI / 2 },
  ry: { label: "RY", kind: "1q-param", desc: "Y 軸回転", default: Math.PI / 2 },
  rz: { label: "RZ", kind: "1q-param", desc: "Z 軸回転", default: Math.PI / 2 },
  p: { label: "P", kind: "1q-param", desc: "位相", default: Math.PI / 2 },
  cx: { label: "CX", kind: "2q", desc: "制御 NOT", ctrl: 1, tgt: 1 },
  cz: { label: "CZ", kind: "2q", desc: "制御 Z", ctrl: 1, tgt: 1 },
  swap: { label: "SWAP", kind: "2q", desc: "交換", ctrl: 0, tgt: 2 },
};

export const VIRTUAL_Z = new Set(["z", "s", "sdg", "t", "tdg", "rz", "p"]);

// QASM3 のゲート名（Qiskit/stdgates.inc 準拠）
export const QASM_NAME = {
  id: "id", h: "h", x: "x", y: "y", z: "z",
  s: "s", sdg: "sdg", t: "t", tdg: "tdg", sx: "sx",
  rx: "rx", ry: "ry", rz: "rz", p: "p",
  cx: "cx", cz: "cz", swap: "swap",
};

export { C };
