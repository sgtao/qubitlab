import React, { useState, useMemo, useCallback, useEffect } from "react";
import {
  GATE_INFO, VIRTUAL_Z,
  runCircuit, indexToBitstring,
  circuitToQasm, circuitToQiskit,
} from "@qse/qsim";

/* ---------- デバイスノイズプリセット ---------- */
const DEVICES = {
  ideal: { name: "理想（ノイズなし）", f1: 1, f2: 1, T1: 1e12, T2: 1e12, tSingle: 0.05 },
  ibmLike: { name: "超伝導風 (IBM-like)", f1: 0.9995, f2: 0.99, T1: 200000, T2: 120000, tSingle: 0.05 },
  nmrLike: { name: "NMR風 (Gemini-like)", f1: 0.99, f2: 0.98, T1: 8000, T2: 200, tSingle: 0.05 },
};

const PALETTE_1Q = ["h", "x", "y", "z", "s", "sdg", "t", "tdg", "sx"];
const PALETTE_PARAM = ["rx", "ry", "rz", "p"];
const PALETTE_2Q = ["cx", "cz", "swap"];

const N_COLS = 10;

/* ---------- プリセット回路ビルダー ---------- */
function presetGHZ(n) {
  const columns = [[{ gate: "h", qubits: [0] }]];
  for (let q = 0; q < n - 1; q++) columns.push([{ gate: "cx", qubits: [q, q + 1] }]);
  return columns;
}
function presetBell() {
  return [[{ gate: "h", qubits: [0] }], [{ gate: "cx", qubits: [0, 1] }]];
}
function presetSuperpos(n) {
  return [Array.from({ length: n }, (_, q) => ({ gate: "h", qubits: [q] }))];
}

const PRESETS = {
  bell: { name: "ベル状態", minQ: 2, build: () => presetBell(), note: "H + CX で2量子ビットをもつれさせる。" },
  ghz: { name: "GHZ状態", minQ: 3, build: (n) => presetGHZ(n), note: "全量子ビットを (|0…0⟩+|1…1⟩)/√2 にもつれさせる。" },
  superpos: { name: "全重ね合わせ", minQ: 2, build: (n) => presetSuperpos(n), note: "全量子ビットにH。2ⁿ個の基底が均等。" },
};

/* =====================================================================
   モデル: circuit = { numQubits, columns: [ [op, ...], ... ] }
   op = { gate, qubits:[...], param? }
   2量子ビットゲートは1カラムを占有する（同カラムに他のゲート不可）。
   ===================================================================== */

const emptyColumns = () => Array.from({ length: N_COLS }, () => []);

export default function QuantumEmulator() {
  const [theme, setTheme] = useState("dark");
  const [numQubits, setNumQubits] = useState(3);
  const [columns, setColumns] = useState(() => {
    const cols = emptyColumns();
    presetGHZ(3).forEach((c, i) => (cols[i] = c));
    return cols;
  });
  const [selected, setSelected] = useState("h");
  const [paramValue, setParamValue] = useState(Math.PI / 2);
  const [pendingCtrl, setPendingCtrl] = useState(null); // 2qゲートの制御選択中
  const [deviceKey, setDeviceKey] = useState("ideal");
  const [shots, setShots] = useState(1024);
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [exportMode, setExportMode] = useState("qasm");
  const [useBackend, setUseBackend] = useState(false);
  const [backendUrl] = useState("http://localhost:8000");
  const [backendMsg, setBackendMsg] = useState("");
  const [note, setNote] = useState(PRESETS.ghz.note);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const circuit = useMemo(
    () => ({ numQubits, columns }),
    [numQubits, columns]
  );

  const qasm = useMemo(() => circuitToQasm(circuit), [circuit]);
  const pycode = useMemo(() => circuitToQiskit(circuit), [circuit]);

  const gateCount = useMemo(() => {
    let n1 = 0, n2 = 0;
    columns.forEach((col) =>
      col.forEach((op) => (GATE_INFO[op.gate]?.kind === "2q" ? n2++ : n1++))
    );
    return { n1, n2 };
  }, [columns]);

  /* ---------- 回路編集 ---------- */
  const clearCell = useCallback((ci, q) => {
    setColumns((prev) => {
      const next = prev.map((c) => c.slice());
      next[ci] = next[ci].filter(
        (op) => !op.qubits.includes(q)
      );
      return next;
    });
    setResult(null);
  }, []);

  const placeGate = useCallback(
    (ci, q) => {
      const info = GATE_INFO[selected];
      setResult(null);

      if (info.kind === "2q") {
        // 2量子ビット: 1回目で制御、2回目で標的を指定
        if (pendingCtrl === null) {
          setPendingCtrl({ ci, q });
          return;
        }
        if (pendingCtrl.ci !== ci) {
          // 別カラムをクリックしたら選択し直し
          setPendingCtrl({ ci, q });
          return;
        }
        if (pendingCtrl.q === q) {
          setPendingCtrl(null);
          return;
        }
        const a = pendingCtrl.q, b = q;
        setColumns((prev) => {
          const next = prev.map((c) => c.slice());
          next[ci] = [{ gate: selected, qubits: [a, b] }]; // カラム占有
          return next;
        });
        setPendingCtrl(null);
        return;
      }

      // 1量子ビット
      setColumns((prev) => {
        const next = prev.map((c) => c.slice());
        // 2qゲートが入っているカラムには置けない（クリア）
        if (next[ci].some((op) => GATE_INFO[op.gate]?.kind === "2q")) {
          next[ci] = [];
        }
        const existing = next[ci].find((op) => op.qubits[0] === q);
        if (existing && existing.gate === selected) {
          // 同じゲート再タップで削除
          next[ci] = next[ci].filter((op) => op.qubits[0] !== q);
        } else {
          next[ci] = next[ci].filter((op) => op.qubits[0] !== q);
          const op = { gate: selected, qubits: [q] };
          if (info.kind === "1q-param") op.param = paramValue;
          next[ci].push(op);
        }
        return next;
      });
    },
    [selected, paramValue, pendingCtrl]
  );

  const cellOp = (ci, q) =>
    columns[ci].find((op) => op.qubits.includes(q));

  /* ---------- 量子ビット数変更 ---------- */
  const changeNumQubits = (n) => {
    setNumQubits(n);
    // 範囲外の量子ビットを使うゲートを除去
    setColumns((prev) =>
      prev.map((col) => col.filter((op) => op.qubits.every((q) => q < n)))
    );
    setResult(null);
    setPendingCtrl(null);
  };

  const loadPreset = (key) => {
    const preset = PRESETS[key];
    const n = Math.max(numQubits, preset.minQ);
    if (n !== numQubits) setNumQubits(n);
    const cols = emptyColumns();
    preset.build(n).forEach((c, i) => (cols[i] = c));
    setColumns(cols);
    setNote(preset.note);
    setResult(null);
    setPendingCtrl(null);
  };

  const clearAll = () => {
    setColumns(emptyColumns());
    setResult(null);
    setNote("");
    setPendingCtrl(null);
  };

  /* ---------- 実行 ---------- */
  const device = DEVICES[deviceKey];
  const noisy = deviceKey !== "ideal";

  const doRun = async () => {
    setRunning(true);
    setBackendMsg("");
    if (useBackend) {
      try {
        const res = await fetch(`${backendUrl}/run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ qasm, shots, noisy }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        // バックエンドは counts と ideal_probs を返す想定
        setResult({
          numQubits,
          counts: data.counts,
          idealProbs: data.ideal_probs || null,
          bloch: data.bloch || null,
          source: data.backend || "backend",
        });
        setBackendMsg(`バックエンド実行成功 (${data.backend || "api"})`);
      } catch (e) {
        setBackendMsg(`バックエンド接続失敗: ${e.message} — ローカル実行に切替`);
        const r = runCircuit(circuit, { noisy, shots, device });
        setResult({ ...r, source: "local-fallback" });
      }
    } else {
      // setTimeout でUIブロックを避ける
      await new Promise((r) => setTimeout(r, 10));
      const r = runCircuit(circuit, { noisy, shots, device });
      setResult({ ...r, source: "local" });
    }
    setRunning(false);
  };

  /* ---------- スタイルヘルパ ---------- */
  const t = themeTokens;

  return (
    <div style={t.page}>
      <div style={t.shell}>
        {/* ヘッダ */}
        <div style={t.header}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
            <span style={t.brand}>
              Qubit<span style={{ color: "var(--teal)" }}>Lab</span>
            </span>
            <span style={t.subtle}>Qiskit準拠 量子回路エミュレータ · 2〜5 qubit</span>
          </div>
          <button onClick={() => setTheme((v) => (v === "dark" ? "light" : "dark"))} style={t.themeBtn}>
            {theme === "dark" ? "☀ ライト" : "☾ ダーク"}
          </button>
        </div>

        {/* スクリーン */}
        <div style={t.screen}>
          {/* コントロール行 */}
          <div style={t.controlRow}>
            <label style={t.ctrlLabel}>
              量子ビット数
              <select value={numQubits} onChange={(e) => changeNumQubits(+e.target.value)} style={t.select}>
                {[2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>{n} qubit</option>
                ))}
              </select>
            </label>
            <label style={t.ctrlLabel}>
              プリセット
              <select defaultValue="" onChange={(e) => e.target.value && loadPreset(e.target.value)} style={t.select}>
                <option value="">選択…</option>
                {Object.entries(PRESETS).map(([k, p]) => (
                  <option key={k} value={k}>{p.name}</option>
                ))}
              </select>
            </label>
            <label style={t.ctrlLabel}>
              ノイズモデル
              <select value={deviceKey} onChange={(e) => { setDeviceKey(e.target.value); setResult(null); }} style={t.select}>
                {Object.entries(DEVICES).map(([k, d]) => (
                  <option key={k} value={k}>{d.name}</option>
                ))}
              </select>
            </label>
            <label style={t.ctrlLabel}>
              ショット数
              <select value={shots} onChange={(e) => setShots(+e.target.value)} style={t.select}>
                {[256, 512, 1024, 2048, 4096].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
            <button onClick={clearAll} style={t.ghostBtn}>回路をクリア</button>
            <span style={{ ...t.subtle, marginLeft: "auto" }}>
              1qゲート {gateCount.n1} · 2qゲート {gateCount.n2}
            </span>
          </div>

          {note && <div style={t.note}>{note}</div>}

          {/* ゲートパレット */}
          <div style={{ marginBottom: 10 }}>
            <div style={t.paletteRow}>
              {PALETTE_1Q.map((g) => (
                <GateChip key={g} id={g} selected={selected === g} onClick={() => { setSelected(g); setPendingCtrl(null); }} t={t} />
              ))}
            </div>
            <div style={t.paletteRow}>
              {PALETTE_PARAM.map((g) => (
                <GateChip key={g} id={g} selected={selected === g} onClick={() => { setSelected(g); setPendingCtrl(null); }} t={t} />
              ))}
              {GATE_INFO[selected]?.kind === "1q-param" && (
                <span style={t.paramBox}>
                  θ =
                  <input
                    type="range" min={-Math.PI} max={Math.PI} step={Math.PI / 8}
                    value={paramValue} onChange={(e) => setParamValue(+e.target.value)}
                    style={{ verticalAlign: "middle", margin: "0 6px" }}
                  />
                  <span style={{ fontFamily: "var(--mono)" }}>{(paramValue / Math.PI).toFixed(3)}π</span>
                </span>
              )}
            </div>
            <div style={t.paletteRow}>
              {PALETTE_2Q.map((g) => (
                <GateChip key={g} id={g} selected={selected === g} onClick={() => { setSelected(g); setPendingCtrl(null); }} t={t} />
              ))}
              <span style={t.hint}>
                {GATE_INFO[selected]?.kind === "2q"
                  ? pendingCtrl
                    ? "制御ビットを選択済 → 標的ビットをタップ"
                    : "① 制御ビット → ② 標的ビット の順にタップ"
                  : "ゲートを選び、回路のマスをタップ（再タップで削除）"}
              </span>
            </div>
          </div>

          {/* 回路コンポーザ */}
          <div style={{ overflowX: "auto", paddingBottom: 6 }}>
            <div style={{ minWidth: 120 + N_COLS * 52 }}>
              {Array.from({ length: numQubits }, (_, q) => (
                <div key={q} style={t.wireRow}>
                  <div style={t.wireLabel}>
                    <span style={{ fontWeight: 800 }}>q{q}</span>
                    <span style={t.wireKet}>|0⟩</span>
                  </div>
                  <div style={t.wireTrack}>
                    <div style={t.wireLine} />
                    {columns.map((col, ci) => {
                      const op = cellOp(ci, q);
                      const info = op ? GATE_INFO[op.gate] : null;
                      let label = "·";
                      let role = "empty";
                      if (op) {
                        if (info.kind === "2q") {
                          const [a, b] = op.qubits;
                          if (op.gate === "swap") { label = "✕"; role = "two"; }
                          else if (q === a) { label = "●"; role = "ctrl"; }
                          else { label = op.gate === "cz" ? "■" : "⊕"; role = "tgt"; }
                        } else {
                          label = info.label;
                          role = "one";
                        }
                      }
                      const pending = pendingCtrl && pendingCtrl.ci === ci && pendingCtrl.q === q;
                      return (
                        <button
                          key={ci}
                          onClick={(e) => {
                            if (e.shiftKey && op) { clearCell(ci, q); return; }
                            placeGate(ci, q);
                          }}
                          onContextMenu={(e) => { e.preventDefault(); if (op) clearCell(ci, q); }}
                          title={op ? `${info.desc}${op.param != null ? ` (θ=${(op.param/Math.PI).toFixed(2)}π)` : ""} — 右クリック/Shift+クリックで削除` : "タップで配置"}
                          style={t.cell(role, pending)}
                        >
                          {pending ? "●?" : label}
                          {op?.param != null && role === "one" && (
                            <span style={{ display: "block", fontSize: 7, opacity: 0.8 }}>
                              {(op.param / Math.PI).toFixed(2)}π
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {/* 2qゲートの縦線（接続表示） */}
            </div>
          </div>

          {/* バックエンド切替＋実行 */}
          <div style={t.runRow}>
            <label style={t.backendToggle}>
              <input type="checkbox" checked={useBackend} onChange={(e) => setUseBackend(e.target.checked)} />
              Pythonバックエンドで実行
            </label>
            <button onClick={doRun} disabled={running} style={t.runBtn(running)}>
              {running ? "実行中…" : `▶ 実行 (${shots} shots${noisy ? " · ノイズ有" : ""})`}
            </button>
          </div>
          {backendMsg && <div style={{ ...t.subtle, marginTop: 6, color: "var(--amber)" }}>{backendMsg}</div>}

          {/* 結果 */}
          {result && <Results result={result} t={t} />}

          {/* エクスポート */}
          <div style={t.exportSection}>
            <button onClick={() => setShowExport((v) => !v)} style={t.disclosure}>
              {showExport ? "▾" : "▸"} エクスポート（OpenQASM 3 / Qiskit）
            </button>
            {showExport && (
              <div>
                <div style={{ display: "flex", gap: 6, margin: "10px 0" }}>
                  {[["qasm", "OpenQASM 3"], ["py", "Qiskit (Python)"]].map(([k, lbl]) => (
                    <button key={k} onClick={() => setExportMode(k)} style={t.tab(exportMode === k)}>{lbl}</button>
                  ))}
                  <button
                    onClick={() => navigator.clipboard?.writeText(exportMode === "qasm" ? qasm : pycode)}
                    style={{ ...t.ghostBtn, marginLeft: "auto" }}
                  >
                    コピー
                  </button>
                </div>
                <pre style={t.codeBlock}>{exportMode === "qasm" ? qasm : pycode}</pre>
              </div>
            )}
          </div>
        </div>

        <div style={t.footer}>
          ビットオーダーは Qiskit 準拠の Little-Endian（q0 が右端・最下位）。教育用エミュレータです。
        </div>
      </div>
    </div>
  );
}

/* ---------- ゲートチップ ---------- */
function GateChip({ id, selected, onClick, t }) {
  const info = GATE_INFO[id];
  return (
    <button onClick={onClick} title={info.desc} style={t.chip(selected, info.kind)}>
      {info.label}
    </button>
  );
}

/* ---------- 結果表示 ---------- */
function Results({ result, t }) {
  const { numQubits, counts, idealProbs, bloch } = result;
  const totalShots = Object.values(counts).reduce((a, b) => a + b, 0) || 1;

  // 全基底をソートして表示（カウント降順、上位16まで）
  const allKeys = [];
  for (let i = 0; i < (1 << numQubits); i++) allKeys.push(indexToBitstring(i, numQubits));
  const rows = allKeys
    .map((k) => ({ k, c: counts[k] || 0 }))
    .filter((r) => r.c > 0 || (idealProbs && idealProbs[parseInt(r.k, 2)] > 1e-4))
    .sort((a, b) => b.c - a.c)
    .slice(0, 16);
  const maxC = Math.max(...rows.map((r) => r.c), 1);

  return (
    <div style={{ marginTop: 18 }}>
      <div style={t.resultTitle}>測定結果 · {totalShots} shots <span style={t.subtle}>({result.source})</span></div>

      {/* ヒストグラム */}
      <div style={{ display: "flex", flexDirection: "column", gap: 5, marginBottom: 18 }}>
        {rows.map(({ k, c }) => (
          <div key={k} style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontFamily: "var(--mono)", fontSize: 12, color: "var(--ink-dim)", width: 70, textAlign: "right" }}>|{k}⟩</span>
            <div style={t.barTrack}>
              <div style={{ ...t.barFill, width: `${(c / maxC) * 100}%` }} />
            </div>
            <span style={{ fontFamily: "var(--mono)", fontSize: 11, color: "var(--ink-dim)", width: 92 }}>
              {c} <span style={{ color: "var(--ink-faint)" }}>({((c / totalShots) * 100).toFixed(1)}%)</span>
            </span>
          </div>
        ))}
      </div>

      {/* ブロッホ球 */}
      {bloch && (
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", justifyContent: "center" }}>
          {bloch.map((v, q) => (
            <BlochSphere key={q} vec={v} label={`q${q}`} />
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- ブロッホ球（SVG） ---------- */
function BlochSphere({ vec, label }) {
  const R = 40, cx = 56, cy = 56;
  const px = (x, y) => cx - 0.42 * R * x + R * y;
  const py = (x, z) => cy + 0.28 * R * x - R * z;
  const len = Math.min(1, Math.hypot(vec.x, vec.y, vec.z));
  const ex = px(vec.x, vec.y), ey = py(vec.x, vec.z);
  return (
    <svg viewBox="0 0 112 126" style={{ width: 120 }}>
      <circle cx={cx} cy={cy} r={R} fill="none" stroke="var(--line)" strokeWidth="1.2" />
      <ellipse cx={cx} cy={cy} rx={R} ry={R * 0.3} fill="none" stroke="var(--line)" strokeWidth="1" strokeDasharray="3 3" />
      <line x1={cx} y1={cy - R} x2={cx} y2={cy + R} stroke="var(--line)" strokeWidth="1" strokeDasharray="3 3" />
      <line x1={cx} y1={cy} x2={ex} y2={ey} stroke="var(--teal)" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx={ex} cy={ey} r="3.6" fill="var(--teal)" />
      <text x={cx} y={cy - R - 4} textAnchor="middle" fill="var(--ink-faint)" fontSize="9">|0⟩</text>
      <text x={cx} y={cy + R + 11} textAnchor="middle" fill="var(--ink-faint)" fontSize="9">|1⟩</text>
      <text x={cx} y={122} textAnchor="middle" fill="var(--ink-dim)" fontSize="10" fontWeight="700">
        {label} (r={len.toFixed(2)})
      </text>
    </svg>
  );
}

/* =====================================================================
   テーマトークン（CSS変数を参照するインラインスタイル集）
   ===================================================================== */
const themeTokens = {
  page: { minHeight: "100vh", display: "flex", justifyContent: "center", padding: "20px 12px 48px" },
  shell: { width: "100%", maxWidth: 920 },
  header: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, gap: 12, flexWrap: "wrap" },
  brand: { fontWeight: 800, fontSize: 20, letterSpacing: "-0.01em", color: "var(--ink)" },
  subtle: { fontSize: 11, color: "var(--ink-faint)" },
  themeBtn: { background: "var(--chip)", color: "var(--ink-dim)", border: "1px solid var(--chip-border)", borderRadius: 999, padding: "7px 14px", fontSize: 12, fontWeight: 700 },
  screen: { background: "var(--screen)", border: "1px solid var(--line)", borderRadius: 18, padding: "18px 16px 20px", boxShadow: "var(--shadow)" },
  controlRow: { display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end", marginBottom: 12 },
  ctrlLabel: { display: "flex", flexDirection: "column", gap: 4, fontSize: 10, color: "var(--ink-faint)", fontWeight: 600 },
  select: { background: "var(--chip)", color: "var(--ink)", border: "1px solid var(--chip-border)", borderRadius: 8, padding: "7px 9px", fontSize: 12 },
  ghostBtn: { background: "transparent", color: "var(--ink-dim)", border: "1px solid var(--chip-border)", borderRadius: 8, padding: "8px 12px", fontSize: 12 },
  note: { fontSize: 12, color: "var(--ink-dim)", marginBottom: 12, lineHeight: 1.6 },
  paletteRow: { display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 6, alignItems: "center" },
  paramBox: { fontSize: 11, color: "var(--ink-dim)", display: "inline-flex", alignItems: "center", gap: 2 },
  hint: { fontSize: 10, color: "var(--ink-faint)", marginLeft: 4 },
  chip: (sel, kind) => ({
    padding: "7px 11px", borderRadius: 8,
    border: sel ? "1.5px solid var(--teal)" : "1.5px solid var(--chip-border)",
    background: sel ? "color-mix(in srgb, var(--teal) 16%, transparent)" : "var(--chip)",
    color: sel ? "var(--teal)" : kind === "2q" ? "var(--blue)" : "var(--ink)",
    fontFamily: "var(--mono)", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap",
  }),
  wireRow: { display: "flex", alignItems: "center", marginBottom: 7 },
  wireLabel: { width: 84, flexShrink: 0, display: "flex", flexDirection: "column", fontSize: 12, color: "var(--ink)" },
  wireKet: { fontSize: 9, color: "var(--ink-faint)" },
  wireTrack: { position: "relative", display: "flex", gap: 6, flex: 1 },
  wireLine: { position: "absolute", top: "50%", left: 0, right: 0, height: 2, background: "var(--line)" },
  cell: (role, pending) => {
    const base = {
      position: "relative", zIndex: 1, width: 46, height: 42, borderRadius: 9,
      fontFamily: "var(--mono)", fontWeight: 800, fontSize: 13, lineHeight: 1,
      display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
    };
    if (pending) return { ...base, border: "1.5px solid var(--amber)", background: "color-mix(in srgb, var(--amber) 18%, transparent)", color: "var(--amber)" };
    const map = {
      empty: { border: "1.5px dashed var(--cell-empty-border)", background: "var(--cell-empty)", color: "var(--ink-faint)", fontWeight: 400, fontSize: 15 },
      one: { border: "1.5px solid var(--teal)", background: "color-mix(in srgb, var(--teal) 14%, transparent)", color: "var(--teal)" },
      ctrl: { border: "1.5px solid var(--blue)", background: "color-mix(in srgb, var(--blue) 14%, transparent)", color: "var(--blue)" },
      tgt: { border: "1.5px solid var(--blue)", background: "color-mix(in srgb, var(--blue) 14%, transparent)", color: "var(--blue)", fontSize: 16 },
      two: { border: "1.5px solid var(--blue)", background: "color-mix(in srgb, var(--blue) 14%, transparent)", color: "var(--blue)", fontSize: 16 },
    };
    return { ...base, ...map[role] };
  },
  runRow: { display: "flex", gap: 12, marginTop: 16, alignItems: "center", flexWrap: "wrap" },
  backendToggle: { fontSize: 12, color: "var(--ink-dim)", display: "flex", alignItems: "center", gap: 6 },
  runBtn: (busy) => ({
    flex: 1, minWidth: 220, padding: "13px 0", borderRadius: 10, border: "none",
    background: busy ? "var(--ink-faint)" : "var(--teal)", color: "#fff", fontSize: 14, fontWeight: 800,
    letterSpacing: "0.03em", opacity: busy ? 0.7 : 1,
  }),
  resultTitle: { fontSize: 13, fontWeight: 800, color: "var(--ink)", marginBottom: 12, letterSpacing: "0.04em" },
  barTrack: { flex: 1, height: 18, background: "var(--bar-track)", borderRadius: 5, overflow: "hidden", border: "1px solid var(--line)" },
  barFill: { height: "100%", background: "linear-gradient(90deg, var(--teal), var(--teal-bright))", transition: "width 0.4s ease" },
  exportSection: { marginTop: 22, borderTop: "1px solid var(--line)", paddingTop: 12 },
  disclosure: { background: "transparent", border: "none", color: "var(--ink-dim)", fontSize: 12, fontWeight: 700, padding: 0 },
  tab: (active) => ({
    padding: "6px 12px", borderRadius: 8, fontSize: 12, fontWeight: 700,
    border: active ? "1.5px solid var(--teal)" : "1px solid var(--chip-border)",
    background: active ? "color-mix(in srgb, var(--teal) 14%, transparent)" : "var(--chip)",
    color: active ? "var(--teal)" : "var(--ink-dim)",
  }),
  codeBlock: {
    background: "var(--bar-track)", border: "1px solid var(--line)", borderRadius: 10,
    padding: 14, fontFamily: "var(--mono)", fontSize: 12, color: "var(--ink)",
    whiteSpace: "pre", overflowX: "auto", lineHeight: 1.55,
  },
  footer: { textAlign: "center", padding: "14px 0 0", fontSize: 10, color: "var(--ink-faint)" },
};
