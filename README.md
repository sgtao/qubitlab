# QubitLab — Qiskit準拠 量子回路エミュレータ

ブラウザ上の操作で量子回路を組み立て、シミュレートできる教育用エミュレータです。
IBM Qiskit の仕様（ゲート名・ビットオーダー・OpenQASM 3）に準拠しています。

## 特徴

| 機能 | 説明 |
|---|---|
| **2〜5 qubit 対応** | 状態ベクトル（2ⁿ次元）方式。プルダウンで量子ビット数を切替 |
| **豊富なゲート** | H, X, Y, Z, S, S†, T, T†, √X / RX, RY, RZ, P（パラメータ付き）/ CX, CZ, SWAP |
| **ライト / ダークモード** | 右上のトグルで切替。CSS変数によるテーマ設計 |
| **ノイズモデル** | 理想 / 超伝導風(IBM-like) / NMR風 を選択。軌道法（trajectory）で近似 |
| **OpenQASM 3 エクスポート** | 回路を Qiskit `qasm3.dumps()` 互換の文字列に逐次変換 |
| **Qiskit Pythonコード出力** | `QuantumCircuit` を組み立てるコードを生成 |
| **Pythonバックエンド実行** | QASM を API に送り、Qiskit Aer（あれば）で実行。なければ自前エンジン |
| **可視化** | 測定ヒストグラム + 各量子ビットのブロッホ球 |

> **ビットオーダー**: Qiskit と同じ Little-Endian。`q0` がビット文字列の右端（最下位）。
> 例: 3量子ビットで `X q[0]` のみ → 測定結果は `001`。

---
## デモ

[web app demo](https://sgtao.github.io/qubitlab/)

---

## モノレポ構成

```
qubitlab/
├── package.json            ← ルート（統括スクリプト）
├── pnpm-workspace.yaml     ← ワークスペース定義
├── packages/
│   └── qsim/               ← 【共有コア】回路シミュレーション + QASM変換
│       └── src/
│           ├── gates.js        … ゲート行列・メタ情報（Qiskit準拠）
│           ├── simulator.js    … n量子ビット状態ベクトルシミュレータ
│           ├── qasm.js         … OpenQASM3 / Qiskit コード エクスポータ
│           └── index.js
├── apps/
│   └── web/                ← 【フロント】Vite + React UI
│       └── src/
│           ├── QuantumEmulator.jsx … メインUI（回路コンポーザ・結果表示）
│           ├── theme.css           … ライト/ダークのCSS変数
│           └── main.jsx
├── services/
│   └── api/                ← 【バックエンド】FastAPI（Python駆動部）
│       ├── app/main.py         … /run エンドポイント（Qiskit Aer or 自前）
│       └── pyproject.toml
└── docs/
    └── ARCHITECTURE.md     ← 設計ドキュメント
```

共有コア `packages/qsim` を**フロントとバックエンドの両方が同じ仕様で参照**するのが
このモノレポの肝です。ビットオーダーやゲート定義のズレを防ぎます。

---

## セットアップ

### 前提
- Node.js v18+
- pnpm v9+（`npm install -g pnpm`）
- Python 3.10+（バックエンドを使う場合）
- uv（バックエンドの依存管理。`pip install uv` か[公式インストーラ](https://docs.astral.sh/uv/getting-started/installation/)）

### フロントエンド

```bash
# ルートで依存をインストール（ワークスペース全体）
pnpm install

# 開発サーバー起動（http://localhost:5173 が自動で開く）
pnpm dev
```

> pnpm がない場合は `apps/web` 内で直接 `npm install && npm run dev` でも動きます
> （vite.config.js が `@qse/qsim` をエイリアス解決するため、ワークスペース機能は必須ではありません）。

### バックエンド（任意）

UIの「Pythonバックエンドで実行」をオンにすると、QASMをAPIに送って実行します。
依存管理は [uv](https://docs.astral.sh/uv/) を使います（`pip install -g uv` または公式インストーラ）。

```bash
cd services/api
uv sync                 # 依存をインストール（.venv を自動作成）

# 起動（http://localhost:8000）
uv run uvicorn app.main:app --reload --port 8000
# または ルートから:  pnpm api
```

**Qiskit Aer を使う場合**（実機準拠の本格シミュレーション）:

```bash
uv sync --extra qiskit
```

インストールすると `/run` が自動で Qiskit Aer エンジンに切り替わります
（未インストールなら numpy ベースの自前エンジンで動作）。

---

## 使い方

1. 量子ビット数（2〜5）とプリセットを選ぶ（ベル / GHZ / 全重ね合わせ）
2. 上部のパレットからゲートを選び、回路のマスをタップして配置
   - 2量子ビットゲート（CX/CZ/SWAP）は **①制御ビット → ②標的ビット** の順にタップ
   - パラメータ付きゲート（RX等）はスライダーで θ を調整してから配置
   - 配置済みセルは **右クリック or Shift+クリック** で削除
3. ノイズモデルとショット数を選び「▶ 実行」
4. 結果（ヒストグラム + ブロッホ球）を確認
5. 「エクスポート」から OpenQASM 3 / Qiskit コードをコピー

---

## API 仕様（バックエンド）

### `POST /run`

```jsonc
// リクエスト
{ "qasm": "OPENQASM 3.0;...", "shots": 1024, "noisy": false }

// レスポンス
{ "counts": { "000": 512, "111": 512 }, "ideal_probs": [...], "backend": "qiskit-aer" }
```

### `GET /health`

```jsonc
{ "status": "ok", "engine": "qiskit-aer" }  // または "builtin"
```

## ライセンス

Apache-2.0

---

🤖 Built with [Claude.ai](https://claude.ai/)
