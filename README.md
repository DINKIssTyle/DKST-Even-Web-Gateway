# DKST-Even-Web-Gateway

**한국어** | [English](README.en.md) | [简体中文](README.zh.md) | [日本語](README.ja.md)


<div align="center"><img src="docs/gateway-overview.webp" alt="Demo image" width="1200"><br><br></div>

<div align="center"><img src="docs/demo.webp" alt="Demo image" width="1200"><br><br></div>

<div align="center"><img src="docs/Main.png" alt="Demo image" width="1200"><br></div>

데스크탑에서 로컬 게이트웨이 서버를 실행하고 원하는 웹사이트(RSS/Atom, 뉴스·블로그·게시판 목록, 단일 웹페이지, **위키백과 랜덤**), 스마트 모아보기(**Collection**), **CORS Proxy 라우트**를 등록하면, **Even Realities 안경 플러그인(EHPK)**과 내장 **PWA 웹앱**이 서버에 접속해 콘텐츠를 탐색하고 읽을 수 있는 시스템입니다. OpenAI 호환 AI 엔드포인트를 연결하면 사이트별 자동 요약·번역은 물론, 보고 있는 아티클 전체를 실시간 스트리밍으로 번역·요약·커스텀 프롬프트 처리할 수 있습니다.

## 구성

- [`desktop/`](desktop/): Go + Wails v2 네이티브 데스크탑 게이트웨이 앱 (SQLite 저장소, Hybrid RSS/HTML/CSS/Headless/MediaWiki API 수집기, 내장 CORS Proxy 엔진, 서버측 이미지 최적화, OpenAI 호환 AI 클라이언트, REST API 서버, 내장 PWA 웹앱, 관리 GUI 및 시스템 트레이)
- [`even-plugin/`](even-plugin/): Even Realities G1/G2 안경 플러그인 (Vite + TypeScript + `@evenrealities/even_hub_sdk` 0.0.16 + `@evenrealities/pretext`, `dkst-even-web-gateway.ehpk`)

## 주요 기능

### 데스크탑 게이트웨이 앱 (`desktop/`)

[데스크탑 게이트웨이 앱 다운로드](https://github.com/DINKIssTyle/DKST-Even-Web-Gateway/releases)

- **통합 Sources 관리**: 좌측 **`Sources`** 목록에서 일반 사이트와 CORS Proxy를 그룹별(`SITE`, `CORS PROXY`)로 정리해 표시하며(항목이 있는 그룹만 표시), 우상단 **`+`** 메뉴에서 **Site / Wikipedia Random / Collection / CORS Proxy**를 간편하게 추가하고 그룹별 `Refresh All`로 일괄 새로고침 가능
- **다양한 웹 소스 수집**: Auto(RSS → HTML 목록 → 단일 페이지), RSS/Atom 피드, HTML 목록, 단일 웹페이지, **위키백과 랜덤** 지원; 정적 HTTP(고속) 및 Headless Chrome(JS/SPA) 렌더링 모드 선택 가능
- **위키백과 랜덤 (`Wikipedia Random`)**:
  - **`+` → `Wikipedia Random`**으로 전용 설정 패널에서 이름과 언어(`ko`, `en`, `ja`, `zh`, `de`, `fr`, `es`)만 선택하면 바로 등록 가능
  - 공식 MediaWiki Action API(`explaintext=1`, 600px 썸네일)를 정적 HTTP로 호출해 인포박스·위키 마크업이 제거된 깔끔한 본문과 대표 이미지를 수집 (Wikimedia User-Agent 정책 준수)
  - 기존 **`AI`** 탭을 그대로 공유해 영문·일문 위키백과를 한국어로 자동 번역하며 감상 가능
- **스마트 모아보기 (`Collection`)**:
  - **`+` → `Collection`**으로 스마트 플레이리스트처럼 여러 사이트의 아티클을 조건 조합으로 한 목록에 모아 읽을 수 있는 기능 (수집시간 최신순 정렬)
  - 우측 설정 패널에서 **이름 수정**, **포함할 사이트 체크박스 선택**(`Select All` / `Clear`), **읽음 상태(`Unread only` / `Read only` / `All`)**, **기간 필터**, **포함 키워드(OR/AND) 및 제외 키워드**, **미리보기(`Preview Matches`)** 지원
  - 기존 **`AI`** 탭을 동일하게 공유하며, Collection에 설정된 AI 프롬프트가 있으면 원 사이트 프롬프트보다 우선 적용 (비어 있으면 원 사이트 프롬프트 사용)
- **유연한 파서 및 필터링**: 목록·제목·본문 CSS 셀렉터(본문은 `,`로 다중 셀렉터 지정 가능), 미지정 시 Readability 자동 본문 추출, `,`로 구분한 제목 제외 키워드 필터링, 드래그 앤 드롭 및 위/아래 버튼으로 사이트 순서 정렬, 저장 전 파싱 테스트 미리보기
- **이미지 최적화**: 본문 대표 이미지 우선 추출 및 사이트 공통 로고 자동 제외, 안경용 기본 `288×144` 및 PWA용 최대 `1200×1200` 서버측 리사이즈 프록시 지원
- **호스트 OS 네이티브 TTS (`internal/ostts`)**: macOS(`AVSpeechSynthesizer` 음성 목록 + `/usr/bin/say` + `afconvert`, 서드파티 Speech Synthesis Provider 및 프리미엄 음성 포함) 및 Windows(WinRT OneCore / `System.Speech` / COM `SAPI.SpVoice` + `ffmpeg` 선택 압축) 지원; 앞뒤 무음 자동 트리밍 및 4단계 음질(AAC 24k/48k/64k M4A, 무손실 WAV) 인코딩 제공
- **원격 연결 및 시스템 통합**: 로컬 LAN(Wi-Fi) 및 Cloudflare Quick Tunnel(HTTPS) 지원, 선택적 API Bearer 토큰 인증, `Server Settings`의 옵트인 PWA 웹 접속 토글, 시스템 트레이 상주 및 로그인 시 자동 실행
- **유휴(Idle) 절전 자동 새로고침**: 서버 시작 직후 플러그인 접속이 없을 때는 `RUNNING (IDLE)` 상태로 대기하며, 플러그인 접속 시 `RUNNING`으로 전환해 갱신 주기가 지난 사이트를 백그라운드 새로고침; 설정 시간(기본 10분, `0` 입력 시 항상 활성) 동안 접속이 없으면 자동으로 다시 유휴 상태로 복귀
- **OpenAI 호환 AI 연동**:
  - 상단 **`AI`** 버튼 모달에서 `host:port`만 입력해도 `http://`와 `/v1` 경로를 자동 보완하며, API 키(선택), 모델 목록 갱신·드롭다운 선택, 연결 테스트, 사용자 지정 프롬프트 1~3 등록을 지원
  - 사이트 설정 우측 **`AI`** 탭에서 사이트별 제목·본문 AI 프롬프트를 지정 가능: 제목 AI는 새로고침 시 백그라운드 자동 처리하고, 본문 AI는 아티클 진입 시 실시간 스트리밍으로 처리 후 SQLite에 캐시 (원문은 별도 보존)

### Even Realities 안경 플러그인 (`even-plugin/`)

[Even Realities 안경 플러그인 다운로드](https://hub.evenrealities.com/landing?package_id=com.dinkisstyle.webgateway)

- **3단계 안경 탐색**: `사이트 목록` → `아티클 목록` → `아티클 리더` 구조, 4개 언어(한국어, English, 日本語, 简体中文) 및 도움말 메뉴 지원; AI 처리가 완료된 아티클은 목록에 `[AI]` 말머리 표시
- **위키백과 랜덤 전용 리더 흐름**: `사이트 목록`에서 위키백과 랜덤 항목을 선택하면 아티클 목록을 건너뛰고 즉시 첫 번째 랜덤 문서 리더로 진입하며, 본문 끝에서 아래로 스크롤(또는 자동 스크롤)할 때마다 다음 랜덤 문서를 무한히 로드; 이전 글로 되돌아가면 방금 읽은 랜덤 문서도 다시 확인 가능하며, 더블탭 시 `사이트 목록`으로 바로 복귀
- **안경 제스처 조작**:
  - 스크롤로 목록·본문 이동, 본문 끝/처음에서 스크롤 시 다음·이전 아티클로 자동 이동
  - 일반 사이트의 마지막 아티클을 다 읽고 아래로 스크롤하면 **`모든 내용을 다 읽으셨습니다.`** 안내와 함께 **`뒤로 가기` / `새로 고침`** 선택 화면 표시
  - 사이트 또는 아티클 목록에서 길게 누르기(롱탭)로 해당 사이트 즉시 새로고침
  - 리더에서 한 번 탭으로 자동 스크롤 토글(또는 다음 페이지 이동), 두 번 탭으로 방금 읽던 아티클 위치의 목록으로 즉시 복귀
- **4가지 이미지 표시 모드**: 첫 페이지 이미지 전용(커버, `288×144` 중앙 정렬), 첫 페이지만 본문 위 중앙 표시, 항상 표시, 끄기 지원; BT.601 16단계 그레이스케일 변환 및 항목별 밝기·이미지 크기 조절
- **안경 AI 메뉴 및 실시간 스트리밍**:
  - 리더 화면의 **`Menu` → `AI`**(또는 폰 UI `AI` 버튼)에서 **사용자 언어로 번역**, **내용 요약**, **사용자 지정 프롬프트 1~3** 실행; 사이트 전역 본문 AI 프롬프트가 설정된 미처리 아티클은 진입 시 즉시 리더를 열고 자동으로 스트리밍 처리 시작
  - 서버에 캐시된 아티클 전체 원문을 OpenAI SSE 스트리밍(`stream: true`)으로 처리하며, `<think>` 추론 태그는 자동 필터링하고 450ms 쓰로틀링으로 안경 본문에 실시간 반영(읽고 있는 스크롤 위치 유지)
  - 처리 중 상단 헤더에 `AI 처리 중.` → `..` → `...` 애니메이션 표시; 더블탭 시 진행 중인 AI 요청을 즉시 취소하고 아티클 목록으로 이동, 폰 UI **`AI 중지`**로 요청만 취소 가능, AI 결과 보기 중 **`Menu` → `원문 보기`**로 원문 전환

### 내장 PWA 웹앱 (`desktop/internal/server/pwa/`)

- **옵트인 브라우저 접속 및 홈 화면 설치**: `Server Settings`에서 **Enable PWA Web App**을 켜면 게이트웨이 서버 주소(`/`)로 스마트폰·태블릿·PC 브라우저에서 바로 접속할 수 있으며, `manifest.webmanifest`와 Service Worker(`sw.js`)를 통해 홈 화면에 단독 앱으로 설치 가능
- **API 키 로그인 유지**: 서버에 API 토큰이 설정되어 있으면 로그인 화면을 표시하며, 인증된 API 키를 브라우저(`localStorage`)에 저장해 자동 로그인을 유지 (설정 시트에서 로그아웃 가능; `/api/*`는 항상 토큰 인증 강제)
- **위키백과 랜덤 즉시 감상**: 위키백과 랜덤 소스 선택 시 바로 랜덤 문서 리더로 진입하며, 좌측 스와이프 또는 하단 **`다음 랜덤 →`** 버튼으로 무한히 다음 랜덤 문서를 탐색하고 뒤로가기 시 `사이트` 목록으로 바로 복귀
- **테마 및 가독성**: **Auto(시스템 설정 연동) / Light / Dark** 3종 테마 및 4단계 글자 크기 조절 지원
- **제스처 중심 조작**:
  - 목록: **당겨서 새로고침(Pull-to-Refresh)**, 왼쪽 가장자리 우측 스와이프(뒤로)
  - 리더: **좌/우 스와이프**(다음/이전 아티클), 왼쪽 가장자리 우측 스와이프 또는 **더블탭**(목록으로 즉시 이동 + 진행 중 AI 취소), **롱프레스** 또는 하단 `AI` 버튼(AI 액션 바텀 시트), 데스크탑 키보드 단축키(`←`/`→`/`Esc`/`A`/`T`/`Shift+D`/`R`)
- **실시간 SSE 스트리밍 AI**: 안경과 동일하게 번역·요약·사용자 지정 프롬프트 1~3 및 사이트 전역 `site_content` 자동 스트리밍, `원문 보기` 토글, `AI 중지` 지원
- **TTS 음성 읽기 및 연속 재생**:
  - **2종 TTS 엔진**: **게이트웨이 OS TTS**(호스트 macOS/Windows 네이티브·서드파티·프리미엄 음성, 4단계 음질/AAC 압축, 무음 트리밍, 다음 문장 선합성 프리페치 + 더블 버퍼링)와 **브라우저/OS 내장 TTS(`Web Speech API`)** 전환 지원
  - **연속 재생 및 편의 기능**: 텍스트 정규화(URL·이모지·자모·단위·약어), 현재 읽는 문단 하이라이트 및 자동 스크롤, 문장/기사 건너뛰기, 다음 기사 자동 이어 읽기, 이미 읽은 기사 건너뛰기, 수면 타이머(3/5/10편), Media Session API(잠금화면·이어폰 컨트롤)
  - **AI 가공·번역 실시간 동기화**: 자동 AI 가공(`aiContentPending`) 또는 수동 번역·요약 스트리밍 중 원문을 읽지 않고 대기(`AIStreamTTSGate`)했다가 완성된 문장부터 실시간으로 이어 읽으며, 원문 TTS 재생 중 AI 작업 실행 시 자동으로 AI 스트림으로 전환
  - **재생 중 화면 보호**: TTS 재생·대기 중 **화면 꺼짐 방지(Screen Wake Lock)** 유지(HTTPS/localhost) 및 설정 옵션으로 **재생 중 화면 최소 밝기(순흑색 OLED 디머 오버레이, 더블탭·버튼 해제)** 지원

## 고급: CORS Proxy

Even Realities 안경 플러그인(WebView)에서 외부 API를 직접 호출할 때 발생하는 **CORS 제한**을 해결하기 위한 내장 프록시 서버 기능입니다.

- **간편 등록 및 원클릭 프리셋**: 좌측 Sources의 **`+` → `CORS Proxy`**에서 **DKST Aircraft (`adsb.fi`)** 프리셋을 한 번에 추가하거나 원하는 외부 API용 커스텀 프록시 라우트를 생성할 수 있습니다.
- **URL 템플릿 및 패스스루 모드**:
  - **템플릿 모드**: 대상 URL에 `{lat}`, `{lon}`, `{radius}` 같은 플레이스홀더를 넣으면 클라이언트가 보낸 쿼리 파라미터로 안전하게 치환해 업스트림을 호출합니다.
  - **패스스루 모드**: `/api/proxy/:slug/하위경로?쿼리` 형태로 요청하면 대상 베이스 URL 뒤에 경로와 쿼리를 그대로 전달합니다.
- **보안·성능 보호**:
  - 게이트웨이 메인 API 토큰(`Authorization: Bearer ...` 또는 `?token=...`)을 그대로 공유해 인증하며, `?token=`은 업스트림 전달 전 자동으로 제거합니다.
  - 허용 HTTP 메서드 제한, 응답 캐시(TTL), Rate Limiting, 사설망 SSRF 차단을 내장하고 있으며, 설정 화면에서 프록시 URL 복사 및 즉시 테스트를 지원합니다.

## 게이트웨이 엔드포인트

| 엔드포인트 | 설명 |
|---|---|
| `GET /` | 내장 PWA 웹앱 (`EnablePWA` 활성화 시 서빙, 비활성 시 `404`) |
| `GET /api/health` | 서버 상태 및 등록 사이트 수 확인 |
| `GET /api/sites` | 활성화된 사이트 및 스마트 Collection 목록 조회 |
| `GET /api/sites/:id/articles` | 사이트 또는 Collection 아티클 목록 조회 (`aiTitle`, `hasAiContent`, `siteName`, `fetchedAt` 포함) |
| `POST /api/sites/:id/refresh` | 사이트 즉시 새로고침 (Collection의 경우 포함된 원본 사이트 일괄 새로고침) |
| `POST /api/sites/:id/next-random` | 위키백과 랜덤 사이트의 다음 랜덤 문서 1건 즉시 조회 및 캐시 |
| `GET /api/articles` | 전체 사이트 통합 아티클 목록 조회 (수집시간 최신순, `read=unread\|read\|all`, `site_ids`, `include`, `exclude`, `match_all`, `hours`, `since`, `limit`, `offset` 지원) |
| `GET /api/articles/search` | 키워드 기반 전체 아티클 검색 (`q` 필수, `site_ids`, `read`, `hours`, `limit`, `offset` 지원) |
| `GET /api/articles/:id` | 아티클 상세 본문 즉시 조회 (필요 시 온디맨드 추출, `aiContentPending` 포함, `?collection_id=` 지정 시 Collection AI 프롬프트 우선 적용) |
| `POST /api/articles/:id/read` | 아티클 읽음/안읽음 표시 (기본 읽음, `{"read": false}`로 읽음 해제 지원) |
| `GET /api/ai/status` | AI 활성화 여부, 모델, 사용자 지정 프롬프트 상태 조회 |
| `POST /api/articles/:id/ai` | 캐시된 아티클 전체에 AI 액션(`site_content`, `translate`, `summarize`, `custom1~3`) 실행 (JSON 및 SSE 스트리밍, optional `collectionId` 지원) |
| `GET /api/image?url=...` | 대표 이미지 리사이즈 프록시 (기본 `288×144`, `w`/`h` 지정 시 최대 `1200×1200`) |
| `GET /api/tts/voices` | 게이트웨이 호스트 OS에 설치된 네이티브 TTS 음성 목록 및 지원 여부 조회 |
| `POST /api/tts/speak` | 게이트웨이 호스트 OS TTS 합성 (`text`, `voice`, `lang`, `rate`, `pitch`, `volume`, `quality`: `low`\|`medium`\|`high`\|`lossless`, `audio/mp4` 또는 `audio/wav` 반환) |
| `ANY /api/proxy/:slug` (`/*`) | 등록된 CORS Proxy 라우트로 요청 중계 (`Access-Control-Allow-Origin: *`, 캐시·레이트 리밋·토큰 인증 지원) |

## 빠른 시작

### 1. 데스크탑 서버 실행 및 빌드

```sh
cd desktop
wails dev
# 프로덕션 빌드:
wails build
# 테스트:
go test -race ./...
```

### 2. 안경 플러그인 개발, 테스트 및 EHPK 빌드

```sh
cd even-plugin
npm ci
npm run dev
# 단위 테스트 및 브라우저 E2E 테스트:
npm test
npm run test:browser
# EHPK 패키지 생성 (dkst-even-web-gateway.ehpk):
npm run build:ehpk
```

Copyright (C) 2026 DINKI'ssTyle. All rights reserved.
