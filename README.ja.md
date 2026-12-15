# DKST-Even-Web-Gateway

[한국어](README.md) | [English](README.en.md) | [简体中文](README.zh.md) | **日本語**


<div align="center"><img src="docs/gateway-overview.webp" alt="Demo image" width="1200"><br><br></div>

<div align="center"><img src="docs/demo.webp" alt="Demo image" width="1200"><br><br></div>

<div align="center"><img src="docs/Main.png" alt="Demo image" width="1200"><br></div>

デスクトップでローカルゲートウェイサーバーを起動し、お気に入りの Web ソース（RSS/Atom、ニュース・ブログ・掲示板一覧、単一 Web ページ、**Wikipedia ランダム**）、スマートまとめ（**Collection**）、**CORS Proxy ルート**を登録することで、**Even Realities グラスプラグイン（EHPK）**および内蔵 **PWA Web アプリ**から快適に閲覧できるシステムです。OpenAI 互換 AI エンドポイントを接続すれば、サイト別の自動要約・翻訳はもちろん、閲覧中の記事全文に対するリアルタイムストリーミング翻訳・要約・カスタムプロンプト処理も行えます。

## 構成

- [`desktop/`](desktop/)：Go + Wails v2 ネイティブデスクトップゲートウェイアプリ（SQLite ストレージ、ハイブリッド RSS/HTML/CSS/Headless/MediaWiki API 収集エンジン、内蔵 CORS Proxy エンジン、サーバー側画像最適化、OpenAI 互換 AI クライアント、REST API サーバー、内蔵 PWA Web アプリ、管理 GUI、システムトレイ）
- [`even-plugin/`](even-plugin/)：Even Realities G1/G2 グラスプラグイン（Vite + TypeScript + `@evenrealities/even_hub_sdk` 0.0.16 + `@evenrealities/pretext`、`dkst-even-web-gateway.ehpk`）

## 主な機能

### デスクトップゲートウェイアプリ（`desktop/`）

[デスクトップゲートウェイアプリをダウンロード](https://github.com/DINKIssTyle/DKST-Even-Web-Gateway/releases)

- **統合 Sources 管理**：左側の **`Sources`** リストで通常サイト・Collection と CORS Proxy をグループ別（`SITE`、`CORS PROXY`、項目のあるグループのみ表示）に整理し、右上の **`+`** メニューから **Site / Wikipedia Random / Collection / CORS Proxy** を簡単に追加可能。グループごとの `Refresh All` 一括更新にも対応
- **多彩な Web ソース収集**：Auto（RSS → HTML 一覧 → 単一ページ）、RSS/Atom フィード、HTML 一覧、単一 Web ページ、**Wikipedia ランダム**に対応。静的 HTTP（高速）および Headless Chrome（JS/SPA）レンダリングを選択可能
- **Wikipedia ランダム（`Wikipedia Random`）**：
  - **`+` → `Wikipedia Random`** の専用設定パネルで名前と言語（`ko`、`en`、`ja`、`zh`、`de`、`fr`、`es`）を選ぶだけで登録可能
  - 公式 MediaWiki Action API（`explaintext=1`、600px サムネイル）を高速な静的 HTTP で取得し、インフォボックスや Wiki マークアップを除いた見やすい本文とサムネイルを抽出（Wikimedia User-Agent ポリシー準拠）
  - 既存の **`AI`** タブを共有できるため、英語・韓国語版 Wikipedia を日本語へ自動翻訳しながら読むことも可能
- **スマートまとめ（`Collection`）**：
  - **`+` → `Collection`** から、スマートプレイリストのように複数サイトの記事を条件の組み合わせで 1 つのタイムライン（収集時刻の新しい順）にまとめて閲覧可能
  - 右側パネルで **名称変更**、**対象サイトチェックボックス**（`Select All` / `Clear`）、**既読状態（`Unread only` / `Read only` / `All`）**、**期間フィルター**、**含むキーワード（OR/AND）・除外キーワード**、**プレビュー（`Preview Matches`）**を設定可能
  - 既存の **`AI`** タブをそのまま共有し、Collection に設定された AI プロンプトがあれば元サイトより優先適用（未設定時は元サイトの AI プロンプトを使用）
- **柔軟なパーサーとフィルタリング**：一覧・タイトル・本文の CSS セレクター（本文は `,` 区切りで複数指定可能）、未指定時の Readability 自動本文抽出、`,` 区切りのタイトル除外キーワード、ドラッグ＆ドロップおよび上下ボタンでの並び替え、保存前のパーステストプレビュー
- **画像最適化**：記事の代表画像を優先抽出しサイト共通ロゴを自動除外。サーバー側リサイズプロキシ（グラス向けデフォルト `288×144`、PWA 向け最大 `1200×1200`）に対応
- **ホスト OS ネイティブ TTS（`internal/ostts`）**：macOS（`AVSpeechSynthesizer` 音声一覧＋`/usr/bin/say`＋`afconvert`、サードパーティ Speech Synthesis Provider やプレミアム音声を含む）および Windows（WinRT OneCore / `System.Speech` / COM `SAPI.SpVoice`、`ffmpeg` 検出時は AAC 圧縮）に対応。前後無音の自動トリミングと 4 段階音質（AAC 24k/48k/64k M4A、ロスレス WAV）エンコードを提供
- **リモート接続とシステム連携**：ローカル LAN（Wi-Fi）および Cloudflare Quick Tunnel（HTTPS）、任意の API Bearer トークン認証、`Server Settings` のオプトイン PWA 切替、システムトレイ常駐、ログイン時自動起動
- **アイドル（Idle）省電力自動更新**：起動直後にクライアント接続がない場合は `RUNNING (IDLE)` で待機し、接続時に `RUNNING` へ切り替えて更新間隔を過ぎたサイトをバックグラウンド更新。一定時間（デフォルト 10 分、`0` で常時アクティブ）アクセスがなければ自動でアイドル状態へ復帰
- **OpenAI 互換 AI 連携**：
  - 上部の **`AI`** モーダルでは `host:port` のみ入力しても `http://` と `/v1` を自動補完。任意の API キー、モデル一覧取得・選択、接続テスト、カスタムプロンプト 1〜3 をサポート
  - サイト設定の **`AI`** タブでサイト別のタイトル・本文 AI プロンプトを設定可能：タイトル AI は更新時にバックグラウンド処理、本文 AI は記事を開いた際にリアルタイムストリーミング処理して SQLite にキャッシュ（原文は別途保持）

### Even Realities グラスプラグイン（`even-plugin/`）

[Even Realities グラスプラグインをダウンロード](https://hub.evenrealities.com/landing?package_id=com.dinkisstyle.webgateway)

- **3 階層グラスナビゲーション**：`サイト一覧` → `記事一覧` → `記事リーダー` 構造。4 言語（韓国語、English、日本語、简体中文）およびヘルプメニューに対応し、AI 処理済みの記事には一覧で `[AI]` を表示
- **Wikipedia ランダム専用リーダー体験**：`サイト一覧` から Wikipedia ランダムを選択すると記事一覧をスキップして即座に最初のランダム記事リーダーへ遷移。末尾で下スクロール（または自動スクロール）するたびに次のランダム記事を無限に読み込み、上方向へ戻ればそのセッションで読んだ記事も再閲覧可能。ダブルタップで `サイト一覧` へ直接復帰
- **グラスジェスチャー操作**：
  - 上下スクロールで一覧・本文を移動。本文の末尾／先頭でさらにスクロールすると次／前の記事へ自動移動
  - 通常サイトの最後の記事を読み終えて下スクロールすると、**`すべて読み終わりました。`** の案内とともに **`戻る` / `更新`** の選択画面を表示
  - サイト一覧または記事一覧での長押し（ロングタップ）で対象サイトを即座に更新
  - リーダーで 1 回タップすると自動スクロールを切替（または次ページ移動）、2 回タップで直前に読んでいた位置の記事一覧へ即座に復帰
- **4 種類の画像表示モード**：1 ページ目画像専用（カバー、`288×144` 中央表示）、1 ページ目のみ併記、常に表示、オフに対応。BT.601 16 階調グレースケール変換および項目別の輝度・画像サイズ調整機能を搭載
- **グラス AI メニュー＆リアルタイムストリーミング**：
  - リーダー画面の **`Menu` → `AI`**（またはスマホ UI の `AI` ボタン）から **翻訳**、**要約**、**カスタムプロンプト 1〜3** を実行。サイト全体本文 AI プロンプトが設定された未処理記事は開いた直後に自動でストリーミング処理を開始
  - サーバーにキャッシュされた記事全文を OpenAI SSE（`stream: true`）でストリーミング処理し、`<think>` 推論タグを自動除外した上で 450ms スロットリングによりグラス本文へリアルタイム反映（スクロール位置を維持）
  - 処理中はヘッダーに `AI 処理中.` → `..` → `...` をアニメーション表示。ダブルタップで進行中の AI 処理を即キャンセルして一覧へ戻り、スマホ UI の **`AI 停止`** で処理のみ停止可能。AI 結果表示中は **`Menu` → `原文を見る`** で原文に切替可能

### 内蔵 PWA Web アプリ（`desktop/internal/server/pwa/`）

- **オプトインブラウザ接続＆ホーム画面インストール**：`Server Settings` で **Enable PWA Web App** を有効にすると、スマホ・タブレット・PC のブラウザからゲートウェイ URL（`/`）へ直接アクセスでき、`manifest.webmanifest` と `sw.js` によりホーム画面へスタンドアロンアプリとしてインストール可能
- **API キーのログイン保持**：API トークン設定時はログイン画面を表示し、認証済みキーを `localStorage` に保存して自動ログインを維持（設定シートからログアウト可能、`/api/*` は常にトークン認証を強制）
- **Wikipedia ランダム即時閲覧**：Wikipedia ランダムを選択すると直接リーダーが開き、左スワイプまたは下部の **`Next Random →`** ボタンで次々とランダム記事を閲覧可能。戻る操作でそのままサイト一覧へ復帰
- **テーマと視認性**：**自動 / ライト / ダーク** の 3 テーマおよび 4 段階の文字サイズ調整に対応
- **ジェスチャー中心の操作**：
  - 一覧：**下に引っ張って更新（Pull-to-Refresh）**、左端からの右スワイプで戻る
  - リーダー：**左右スワイプ**（次／前の記事）、左端からの右スワイプまたは**ダブルタップ**（一覧へ即復帰＋実行中 AI のキャンセル）、**長押し**または下部 `AI` ボタン（AI アクションシート）、デスクトップキーボードショートカット（`←`/`→`/`Esc`/`A`/`T`/`Shift+D`/`R`）
- **リアルタイム SSE ストリーミング AI**：グラスと同様に翻訳・要約・カスタムプロンプト 1〜3、`site_content` 自動ストリーミング、`原文を見る` 切替、`AI 停止` に対応
- **TTS 音声読み上げ＆連続再生**：
  - **2 種類の TTS エンジン**：**ゲートウェイ OS TTS**（ホスト macOS/Windows ネイティブ・サードパーティ・プレミアム音声、4 段階 AAC/WAV 音質、無音トリミング、次文先読みプリフェッチ＋ダブルバッファ再生）と **ブラウザ/OS 内蔵 TTS（`Web Speech API`）** を切替可能
  - **連続再生＆再生コントロール**：テキスト正規化（URL・絵文字・単位・略語）、現在読み上げ中の段落ハイライト＆自動スクロール、文／記事スキップ、次の記事への自動連続再生、既読記事スキップ、スリープタイマー（3/5/10 記事）、Media Session API（ロック画面・イヤホン操作）
  - **AI 加工・翻訳リアルタイム同期**：自動 AI 加工（`aiContentPending`）や手動翻訳・要約のストリーミング中は原文を読まずに待機（`AIStreamTTSGate`）し、完成した文から順次読み上げ。原文の読み上げ中に AI 処理を開始すると自動で AI ストリームへ切替
  - **再生中の画面保護**：TTS 再生・待機中は **Screen Wake Lock** で画面消灯を防止（HTTPS/localhost）し、設定オプションで **再生中の画面最小輝度モード**（純黒 OLED ディマーオーバーレイ、ダブルタップ／ボタンで解除）に対応

## 高度な機能：CORS Proxy

Even Realities グラスプラグイン（WebView）から外部 API を直接呼び出す際に発生する **CORS 制限**を解消するための内蔵 HTTP プロキシ機能です。

- **簡単登録＆ワンクリックプリセット**：左側 Sources の **`+` → `CORS Proxy`** から **DKST Aircraft（`adsb.fi`）** プリセットをワンクリックで追加できるほか、任意の外部 API 向けカスタムプロキシルートを作成できます。
- **URL テンプレート＆パススルーモード**：
  - **テンプレートモード**：対象 URL に `{lat}`、`{lon}`、`{radius}` などのプレースホルダーを記述すると、クライアントのクエリパラメータを安全に置換してアップストリームへ転送します。
  - **パススルーモード**：`/api/proxy/:slug/サブパス?クエリ` 形式でアクセスすると、対象ベース URL の後ろにサブパスとクエリをそのまま転送します。
- **セキュリティとパフォーマンス**：
  - ゲートウェイ共通の API トークン（`Authorization: Bearer ...` または `?token=...`）で認証し、`?token=` はアップストリーム送信前に自動除去します。
  - 許可 HTTP メソッド制限、レスポンスキャッシュ（TTL）、レート制限、プライベートネットワーク SSRF ブロックを内蔵し、設定画面からプロキシ URL のコピーと即時テストが可能です。

## ゲートウェイエンドポイント

| エンドポイント | 説明 |
|---|---|
| `GET /` | 内蔵 PWA Web アプリ（`EnablePWA` 有効時に配信、無効時は `404`） |
| `GET /api/health` | サーバー状態と登録サイト数の確認 |
| `GET /api/sites` | 有効なサイトおよびスマート Collection 一覧を取得 |
| `GET /api/sites/:id/articles` | サイトまたは Collection の記事一覧を取得（`aiTitle`、`hasAiContent`、`siteName`、`fetchedAt` を含む） |
| `POST /api/sites/:id/refresh` | サイトを即座に更新（Collection の場合は対象元サイトを一括更新） |
| `POST /api/sites/:id/next-random` | Wikipedia ランダムサイトの次のランダム記事を 1 件取得・キャッシュ |
| `GET /api/articles` | 全サイト統合の記事一覧を取得（収集時刻降順、`read=unread\|read\|all`、`site_ids`、`include`、`exclude`、`match_all`、`hours`、`since`、`limit`、`offset` 対応） |
| `GET /api/articles/search` | キーワードによる全記事検索（`q` 必須、`site_ids`、`read`、`hours`、`limit`、`offset` 対応） |
| `GET /api/articles/:id` | 記事の詳細本文を取得（必要に応じオンデマンド抽出、`aiContentPending` を含む、`?collection_id=` 指定時は Collection の AI プロンプトを優先） |
| `POST /api/articles/:id/read` | 記事を既読/未読にする（デフォルト既読、`{"read": false}` で未読に戻す） |
| `GET /api/ai/status` | AI 有効状態、モデル、カスタムプロンプト設定を取得 |
| `POST /api/articles/:id/ai` | キャッシュ済み記事全文へ AI アクション（`site_content`、`translate`、`summarize`、`custom1~3`）を実行（JSON および SSE ストリーミング、任意の `collectionId` 対応） |
| `GET /api/image?url=...` | 代表画像リサイズプロキシ（デフォルト `288×144`、`w`/`h` 指定で最大 `1200×1200`） |
| `GET /api/tts/voices` | ゲートウェイホスト OS にインストールされたネイティブ TTS 音声一覧と対応状況を取得 |
| `POST /api/tts/speak` | ゲートウェイホスト OS TTS で音声合成（`text`、`voice`、`lang`、`rate`、`pitch`、`volume`、`quality`: `low`\|`medium`\|`high`\|`lossless`、`audio/mp4` または `audio/wav` を返却） |
| `ANY /api/proxy/:slug` (`/*`) | 登録済み CORS Proxy ルートへリクエストを中継（`Access-Control-Allow-Origin: *`、キャッシュ・レート制限・トークン認証対応） |

## クイックスタート

### 1. デスクトップサーバーの実行とビルド

```sh
cd desktop
wails dev
# プロダクションビルド:
wails build
# テスト:
go test -race ./...
```

### 2. グラスプラグインの開発・テスト・EHPK ビルド

```sh
cd even-plugin
npm ci
npm run dev
# ユニットテストおよび Playwright ブラウザ E2E テスト:
npm test
npm run test:browser
# EHPK パッケージ生成 (dkst-even-web-gateway.ehpk):
npm run build:ehpk
```

Copyright (C) 2026 DINKI'ssTyle. All rights reserved.
