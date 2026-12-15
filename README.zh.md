# DKST-Even-Web-Gateway

[한국어](README.md) | [English](README.en.md) | **简体中文** | [日本語](README.ja.md)

<div align="center"><img src="docs/gateway-overview.webp" alt="Demo image" width="1200"><br><br></div>

<div align="center"><img src="docs/demo.webp" alt="Demo image" width="1200"><br><br></div>

<div align="center"><img src="docs/Main.png" alt="Demo image" width="1200"><br></div>

在桌面端运行本地网关服务器，添加想浏览的网站（RSS/Atom、新闻/博客/论坛列表、单个网页、**维基百科随机词条**）、智能聚合（**Collection**）以及 **CORS Proxy 代理路由**后，**Even Realities 眼镜插件（EHPK）**与内置 **PWA 网页应用**即可连接服务器，流畅地浏览与阅读内容。接入任意 OpenAI 兼容 AI 接口后，不仅支持按站点自动摘要/翻译，还支持对正在阅读的整篇文章进行实时流式翻译、摘要与自定义提示词处理。

## 项目结构

- [`desktop/`](desktop/)：Go + Wails v2 原生桌面网关应用（SQLite 存储、混合 RSS/HTML/CSS/Headless/MediaWiki API 抓取器、内置 CORS Proxy 引擎、服务端图片优化、OpenAI 兼容 AI 客户端、REST API 服务、内置 PWA 应用、管理界面与系统托盘）
- [`even-plugin/`](even-plugin/)：Even Realities G1/G2 眼镜插件（Vite + TypeScript + `@evenrealities/even_hub_sdk` 0.0.16 + `@evenrealities/pretext`，`dkst-even-web-gateway.ehpk`）

## 核心功能

### 桌面网关应用（`desktop/`）

[下载桌面网关应用](https://github.com/DINKIssTyle/DKST-Even-Web-Gateway/releases)

- **统一 Sources 侧边栏**：按分组（`SITE`、`CORS PROXY`，仅显示非空分组）管理所有站点、Collection 与代理路由；通过右上角 **`+`** 菜单一键添加 **Site / Wikipedia Random / Collection / CORS Proxy**，并支持按分组 `Refresh All` 批量刷新
- **多种网页内容采集**：支持 Auto（RSS → HTML 列表 → 单页）、RSS/Atom 订阅源、HTML 列表、单个网页及 **维基百科随机词条**；可选静态 HTTP（高速）或 Headless Chrome（JS/SPA）渲染模式
- **维基百科随机词条（`Wikipedia Random`）**：
  - 点击 **`+` → `Wikipedia Random`**，在专用设置面板中只需填写名称并选择语言（`ko`、`en`、`ja`、`zh`、`de`、`fr`、`es`）即可完成添加
  - 通过静态 HTTP 调用官方 MediaWiki Action API（`explaintext=1`、600px 缩略图），去除信息框与维基标记，获取干净正文与缩略图（遵循 Wikimedia User-Agent 规范）
  - 共享现有 **`AI`** 选项卡，可将英文/日文维基百科自动翻译为中文阅读
- **智能聚合（`Collection`）**：
  - 点击 **`+` → `Collection`**，以类似智能播放列表的方式将多个站点的文章按条件组合聚合到同一列表（按采集时间倒序排列）
  - 右侧面板支持修改 **名称**、勾选 **包含站点**（`Select All` / `Clear`）、筛选 **已读状态（`Unread only` / `Read only` / `All`）**、**时间范围**、**包含关键词（OR/AND）与排除关键词** 以及实时预览（`Preview Matches`）
  - 共享现有 **`AI`** 选项卡：若 Collection 配置了 AI 提示词则优先使用，留空时自动回退到原站点的 AI 提示词
- **灵活解析与过滤**：支持列表/标题/正文 CSS 选择器（正文支持逗号分隔多选择器）、未填写时自动 Readability 提取、逗号分隔标题排除关键词、拖拽或上下按钮排序、保存前解析测试预览
- **图片优化**：优先提取正文主图并自动排除站点通用 Logo，提供服务端缩放代理（眼镜端默认 `288×144`，PWA 最高 `1200×1200`）
- **宿主 OS 原生 TTS（`internal/ostts`）**：支持 macOS（`AVSpeechSynthesizer` 语音列表 + `/usr/bin/say` + `afconvert`，涵盖第三方语音扩展与高级语音）与 Windows（WinRT OneCore / `System.Speech` / COM `SAPI.SpVoice`，安装 `ffmpeg` 时支持压缩）；内置首尾静音自动裁剪与 4 档音质（AAC 24k/48k/64k M4A、无损 WAV）编码
- **远程连接与系统集成**：支持局域网（Wi-Fi）与 Cloudflare Quick Tunnel（HTTPS）、可选 API Bearer 令牌认证、`Server Settings` 中的可选 PWA 开关、系统托盘驻留及开机自启
- **空闲（Idle）节能自动刷新**：服务器启动后无客户端连接时保持 `RUNNING (IDLE)` 状态；客户端接入后切换为 `RUNNING` 并在后台刷新到期站点；超过设定空闲时间（默认 10 分钟，设为 `0` 则始终活跃）后自动回到空闲状态
- **OpenAI 兼容 AI 集成**：
  - 顶部 **`AI`** 弹窗中仅输入 `host:port` 即可自动补全 `http://` 与 `/v1`，支持可选 API Key、模型列表获取与选择、连接测试及自定义提示词 1~3
  - 站点右侧 **`AI`** 选项卡支持按站点配置标题/正文 AI 提示词：标题 AI 在刷新时后台自动处理；正文 AI 在打开文章时按需实时流式处理并缓存到 SQLite（原文独立保留）

### Even Realities 眼镜插件（`even-plugin/`）

[下载 Even Realities 眼镜插件](https://hub.evenrealities.com/landing?package_id=com.dinkisstyle.webgateway)

- **三级眼镜导航**：`站点列表` → `文章列表` → `文章阅读器`，支持 4 种界面语言（韩语、English、日本語、简体中文）与帮助说明；已完成 AI 处理的文章会在列表中显示 `[AI]` 前缀
- **维基百科随机专属阅读流程**：在 `站点列表` 中选择维基百科随机源时，跳过文章列表直接进入首篇随机词条阅读器；滑至文末继续下滑（或自动滚动结束）时无限加载下一篇随机词条，向上回退可重温本次已读词条，双击直接返回 `站点列表`
- **眼镜手势操作**：
  - 上下滚动浏览列表与正文；到达正文末尾/开头继续滚动时自动切换下一篇/上一篇文章
  - 普通站点读完最后一篇文章继续下滑时，显示 **`已阅读全部内容。`** 提示及 **`返回` / `刷新`** 选项
  - 在站点或文章列表中长按可立即刷新该站点
  - 阅读器单击切换自动滚动（或翻页），双击立即返回文章列表并停留在刚阅读的位置
- **4 种图片显示模式**：首页仅显示封面图（`288×144` 居中）、仅首页图文混排、始终显示、关闭；支持 BT.601 16 级灰度转换以及分项亮度与图片尺寸调节
- **眼镜端 AI 菜单与实时流式输出**：
  - 通过阅读器 **`Menu` → `AI`**（或手机端 `AI` 按钮）执行**翻译**、**内容摘要**与**自定义提示词 1~3**；若站点配置了全局正文 AI 提示词，打开未处理文章时会自动开启流式处理
  - 通过 OpenAI SSE（`stream: true`）流式处理服务端缓存全文，自动过滤 `<think>` 推理标签，并以 450ms 节流实时刷新眼镜画面（保持当前滚动位置）
  - 处理中顶部显示 `AI 处理中.` → `..` → `...` 动画；双击立即取消 AI 请求并返回列表，手机端 **`停止 AI`** 仅取消请求，查看 AI 结果时可通过 **`Menu` → `查看原文`** 切回原文

### 内置 PWA 网页应用（`desktop/internal/server/pwa/`）

- **可选浏览器访问与主屏幕安装**：在 `Server Settings` 中开启 **Enable PWA Web App** 后，即可在手机、平板或电脑浏览器访问网关地址（`/`），并通过 `manifest.webmanifest` 与 `sw.js` 安装到主屏幕独立运行
- **API 密钥持久化登录**：若服务器启用了 API 令牌，登录验证后自动保存在 `localStorage` 中免重复输入（可在设置中退出登录；`/api/*` 始终强制校验令牌）
- **维基百科随机即开即读**：点击维基百科随机源后直接进入阅读器，左滑或点击底部 **`Next Random →`** 即可无限阅读下一篇随机词条，返回时直接回到站点列表
- **主题与字体**：支持 **自动 / 浅色 / 深色** 3 种主题与 4 档字号调节
- **手势优先交互**：
  - 列表页：**下拉刷新**、左边缘右滑返回
  - 阅读页：**左右滑动**（切换上下篇）、左边缘右滑或**双击**（立即返回列表并取消进行中的 AI 流）、**长按**或底部 `AI` 按钮（打开 AI 操作面板），并支持桌面快捷键（`←`/`→`/`Esc`/`A`/`T`/`Shift+D`/`R`）
- **实时 SSE 流式 AI**：与眼镜端一致，支持翻译、摘要、自定义提示词 1~3、`site_content` 自动流式处理、原文切换与停止 AI
- **TTS 语音朗读与连续播放**：
  - **双 TTS 引擎**：支持在 **网关 OS TTS**（宿主 macOS/Windows 原生、第三方及高级语音，4 档 AAC/WAV 音质、静音裁剪、下一句预合成预取与双缓冲切换）与 **浏览器/系统内置 TTS（`Web Speech API`）** 之间自由切换
  - **连续播放与便捷控制**：文本规范化（URL、表情、单位、缩写）、当前朗读段落高亮与自动滚动、上/下一句与上/下一篇跳转、读完自动连播下一篇、跳过已读文章、睡眠定时器（3/5/10 篇）及 Media Session API（锁屏/耳机控制）
  - **AI 加工/翻译实时同步**：针对自动 AI 处理（`aiContentPending`）或手动翻译/摘要文章，通过 `AIStreamTTSGate` 等待 AI 流而不误读原文，按完成句子实时跟读；朗读原文途中触发 AI 操作时自动无缝切换至 AI 流
  - **播放期间屏幕保护**：朗读或等待 AI 期间通过 **Screen Wake Lock** 防止熄屏（HTTPS/localhost），并可选开启 **播放时最低亮度模式**（纯黑 OLED 遮罩，双击或按键唤醒）

## 高级功能：CORS Proxy

内置 HTTP 代理引擎，用于解决 Even Realities 眼镜插件（WebView）直接调用外部 API 时遇到的 **CORS 跨域限制**。

- **一键预设与自定义路由**：在左侧 Sources 点击 **`+` → `CORS Proxy`**，可一键添加 **DKST Aircraft（`adsb.fi`）** 预设，或为任意外部 API 创建自定义代理路由。
- **URL 模板与透传模式**：
  - **模板模式**：在目标 URL 中使用 `{lat}`、`{lon}`、`{radius}` 等占位符，自动用客户端传入的查询参数替换后请求上游。
  - **透传模式**：通过 `/api/proxy/:slug/子路径?查询参数` 访问时，将子路径与查询参数直接转发至目标基础 URL。
- **安全与性能保障**：
  - 复用网关主 API 令牌（`Authorization: Bearer ...` 或 `?token=...`）进行鉴权，并在转发至上游前自动剥离 `?token=`。
  - 内置允许 HTTP 方法限制、响应缓存（TTL）、请求限流（Rate Limiting）、内网 SSRF 防护，并支持一键复制代理 URL 与在线测试。

## 网关接口

| 接口 | 说明 |
|---|---|
| `GET /` | 内置 PWA 网页应用（开启 `EnablePWA` 时提供，否则返回 `404`） |
| `GET /api/health` | 查询服务器状态与已注册站点数量 |
| `GET /api/sites` | 获取已启用站点与智能 Collection 列表 |
| `GET /api/sites/:id/articles` | 获取站点或 Collection 文章列表（包含 `aiTitle`、`hasAiContent`、`siteName`、`fetchedAt`） |
| `POST /api/sites/:id/refresh` | 立即刷新指定站点（Collection 会批量刷新其包含的源站点） |
| `POST /api/sites/:id/next-random` | 获取并缓存维基百科随机站点的下一篇随机词条 |
| `GET /api/articles` | 跨站点统一文章列表（按采集时间倒序，支持 `read=unread\|read\|all`、`site_ids`、`include`、`exclude`、`match_all`、`hours`、`since`、`limit`、`offset`） |
| `GET /api/articles/search` | 关键词全文检索文章（必填 `q`，可选 `site_ids`、`read`、`hours`、`limit`、`offset`） |
| `GET /api/articles/:id` | 获取文章完整正文（必要时按需提取，包含 `aiContentPending`；传入 `?collection_id=` 时优先应用 Collection AI 提示词） |
| `POST /api/articles/:id/read` | 标记文章为已读或未读（默认已读，传 `{"read": false}` 可标为未读） |
| `GET /api/ai/status` | 查询 AI 可用状态、模型及自定义提示词配置 |
| `POST /api/articles/:id/ai` | 对缓存全文执行 AI 操作（`site_content`、`translate`、`summarize`、`custom1~3`，支持 JSON、SSE 流式及可选 `collectionId`） |
| `GET /api/image?url=...` | 图片缩放代理（默认 `288×144`，通过 `w`/`h` 最高支持 `1200×1200`） |
| `GET /api/tts/voices` | 查询网关宿主 OS 已安装的原生 TTS 语音列表及支持状态 |
| `POST /api/tts/speak` | 调用网关宿主 OS TTS 合成语音（`text`、`voice`、`lang`、`rate`、`pitch`、`volume`、`quality`: `low`\|`medium`\|`high`\|`lossless`，返回 `audio/mp4` 或 `audio/wav`） |
| `ANY /api/proxy/:slug` (`/*`) | 通过已注册 CORS Proxy 路由转发请求（返回 `Access-Control-Allow-Origin: *`，支持缓存、限流与令牌认证） |

## 快速开始

### 1. 运行与构建桌面服务端

```sh
cd desktop
wails dev
# 生产构建：
wails build
# 运行测试：
go test -race ./...
```

### 2. 开发、测试与打包眼镜插件（EHPK）

```sh
cd even-plugin
npm ci
npm run dev
# 单元测试与 Playwright 浏览器 E2E 测试：
npm test
npm run test:browser
# 生成 EHPK 安装包（dkst-even-web-gateway.ehpk）：
npm run build:ehpk
```

Copyright (C) 2026 DINKI'ssTyle. All rights reserved.
