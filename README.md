# DKST-Even-Web-Gateway

<div align="center"><img src="docs/demo.webp" alt="Demo image" width="650"><br><br></div>

<div align="center"><img src="docs/Main.png" alt="Demo image" width="650"><br><br></div>
<div align="center"><img src="docs/Main2.png" alt="Demo image" width="650"><br><br></div>

데스크탑에서 로컬 게이트웨이 서버를 실행하고 원하는 웹사이트(RSS/Atom, 뉴스·블로그·게시판 목록, 단일 웹페이지)를 등록하면, **Even Realities 안경 플러그인(EHPK)**이 서버에 접속해 **사이트 목록 → 아티클 목록 → 아티클 본문**을 안경에서 탐색하고 읽을 수 있는 시스템입니다.

## 구성

- [`desktop/`](desktop/): Go + Wails v2 네이티브 데스크탑 게이트웨이 앱 (SQLite 저장소, Hybrid RSS/HTML/CSS/Headless 수집기, REST API 서버, 관리 GUI)
- [`even-plugin/`](even-plugin/): Even Realities G1/G2 안경 플러그인 (Vite + TypeScript + `@evenrealities/even_hub_sdk` 0.0.16 + `@evenrealities/pretext`, `dkst-even-web-gateway.ehpk`)

## 빠른 시작

### 1. 데스크탑 서버 실행
```sh
cd desktop
wails dev
# 또는 빌드:
wails build
```

### 2. 안경 플러그인 개발 및 EHPK 빌드
```sh
cd even-plugin
npm ci
npm run dev
# EHPK 패키지 생성:
npm run build:ehpk
```

(C) 2026, DINKI'ssTyle
