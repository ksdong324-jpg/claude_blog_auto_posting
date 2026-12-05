# 사진 블로그 작성기

사진을 올리면 Claude가 상황에 맞는 블로그 글을 써 주는 웹 앱입니다. 컴퓨터와 휴대폰 브라우저 어디서나 쓸 수 있고, 휴대폰에서는 홈 화면에 앱처럼 설치할 수 있어요.

- **사진으로 글쓰기**: 사진 최대 20장. 글 종류, 말투, 분량, 메모를 반영해 제목, 본문, 해시태그를 씁니다. 본문 속 알맞은 자리에 사진이 들어갑니다.
- **부연설명으로 다시 쓰기**: 실제와 다른 점을 적으면 그 내용을 우선해 글 전체를 다시 짭니다. 버전이 남아서 이전 글로 돌아갈 수 있어요.
- **얼굴 자동 블러 (켜고 끄기)**: 얼굴을 부드러운 타원형 블러로 가립니다. 얼굴 인식은 기기(브라우저) 안에서만 돌아갑니다. 켜 두면 Claude에게도 블러 처리된 사진만 보내요. 얼굴을 하나씩 끄고 켜거나 직접 추가할 수 있고, 블러 처리된 사진을 저장할 수 있어요.

## 가장 쉬운 방법: 링크 하나로 쓰기 (Render에 한 번 배포)

한 번만 설정하면 `https://photo-blog-xxxx.onrender.com` 같은 링크가 생깁니다. 그 뒤로는 컴퓨터나 휴대폰에서 링크만 열면 돼요.

1. [GitHub](https://github.com)에 새 저장소를 만들고, 이 폴더의 파일을 모두 올립니다. 웹에서 "Add file → Upload files"로 끌어다 놓으면 돼요.
2. [Render](https://render.com)에 GitHub 계정으로 가입합니다.
3. Render에서 **New → Blueprint**를 누르고 1번 저장소를 고릅니다. `render.yaml`을 읽어 설정이 자동으로 채워져요.
4. 입력 칸 두 개를 채웁니다.
   - `ANTHROPIC_API_KEY`: [Claude Console](https://platform.claude.com)의 API Keys에서 만든 키
   - `APP_PASSWORD`: 앱에 들어갈 때 쓸 암호 (아무거나)
5. **Apply**를 누르고 몇 분 기다리면 링크가 나옵니다. 휴대폰에서 링크를 열고 "홈 화면에 추가"하면 앱처럼 쓸 수 있어요.

> 무료 요금제는 한동안 안 쓰면 잠들어서, 오랜만에 열면 첫 화면이 30초쯤 걸릴 수 있어요.

## (개발자용) 내 컴퓨터에서 직접 실행

### 준비물

- [Node.js](https://nodejs.org) 20 이상
- Claude API 사용 권한 ([Claude Console](https://platform.claude.com) 계정)

### 실행

```bash
npm install
```

API 인증은 둘 중 하나로 합니다.

```bash
ant auth login
```

브라우저로 Claude Console에 로그인하는 방식이에요. 아니면 [Console](https://platform.claude.com)에서 API 키를 만들어 환경 변수로 넣습니다.

```bash
export ANTHROPIC_API_KEY=sk-ant-...
```

실행:

```bash
npm start
```

브라우저에서 http://localhost:3000 을 엽니다.

### 설정 (환경 변수)

| 이름 | 설명 | 기본값 |
|---|---|---|
| `ANTHROPIC_API_KEY` | Claude API 키 | (없음) |
| `APP_PASSWORD` | 인터넷에 올렸을 때 남이 내 API 키를 쓰지 못하게 하는 암호. 설정하면 화면에 암호 칸이 나와요. | 없음 (암호 없이 사용) |
| `CLAUDE_MODEL` | 사용할 모델 | `claude-opus-5-5` |
| `PORT` | 서버 포트 | `3000` |

## 휴대폰에서 쓰기 (자세히)

**같은 와이파이에서 잠깐 써 보기**: 컴퓨터에서 `npm start`를 한 뒤, 휴대폰 브라우저로 `http://컴퓨터IP:3000`을 엽니다. 이 방식은 https가 아니라서 홈 화면 앱 설치는 안 되지만, 기능은 모두 쓸 수 있어요.

**제대로 쓰기 (인터넷에 올리기)**: https 주소로 올리면 어디서나 열리고 앱처럼 설치됩니다. 예를 들어 [Render](https://render.com)라면 다음과 같아요.

1. 이 폴더를 GitHub 저장소에 올립니다 (`node_modules`는 빼고).
2. Render에서 **New → Web Service**로 저장소를 연결합니다.
3. Build Command는 `npm install`, Start Command는 `npm start`로 둡니다.
4. Environment에 `ANTHROPIC_API_KEY`와 `APP_PASSWORD`를 넣습니다.

Railway, Fly.io 같은 Node.js 호스팅도 같은 방식으로 됩니다.

**홈 화면에 설치**:
- 아이폰(사파리): 공유 버튼 → **홈 화면에 추가**
- 안드로이드(크롬): 메뉴 → **앱 설치** 또는 **홈 화면에 추가**

## 비용 참고

글 한 편마다 Claude API 요금이 듭니다. 사진 20장으로 보통 분량의 글을 쓰면 입력이 약 4~5만 토큰입니다. Claude Opus 5.5 기준($4 / 100만 입력 토큰, $20 / 100만 출력 토큰)으로 대략 **0.2~0.4달러**예요. 사진이 적으면 그만큼 줄어듭니다. "다시 쓰기"를 할 때마다 사진을 다시 보내므로 비슷한 비용이 들어요.

## 파일 구성

```
server.js                서버: 사진과 설정을 받아 Claude로 글을 써서 흘려보냄 (/api/write)
public/index.html        화면
public/app.js            사진 처리, 얼굴 블러, 글 미리보기, 다시 쓰기
public/style.css         디자인 (휴대폰 화면 포함)
public/manifest.webmanifest, sw.js, icon-*.png   홈 화면 앱 설치용
```

얼굴 인식에는 [@vladmandic/face-api](https://github.com/vladmandic/face-api) (MIT)를 씁니다. `npm install` 때 함께 설치되고, 서버가 `/vendor`, `/models` 경로로 브라우저에 내려줍니다.

## 참고

- 사진은 브라우저에서 긴 변 1568px로 줄인 뒤 서버로 보냅니다. 서버는 사진을 저장하지 않아요.
- 아이폰 HEIC 사진은 사파리에서는 보통 자동으로 JPG로 바뀌어 올라갑니다. 다른 브라우저에서 열리지 않으면 JPG로 바꿔 올려 주세요.
- 작은 얼굴, 옆얼굴, 가려진 얼굴은 놓칠 수 있어요. 올리기 전에 블러 결과를 꼭 확인하세요.
