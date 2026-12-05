// 사진 블로그 작성기 - 서버
// 사진(브라우저에서 이미 줄이고, 필요하면 모자이크한 것)과 설정을 받아 Claude로 블로그 글을 써서 흘려보낸다.
import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
const APP_PASSWORD = process.env.APP_PASSWORD || ""; // 비워 두면 암호 없이 사용
const MAX_PHOTOS = 20;

const client = new Anthropic(); // ANTHROPIC_API_KEY 환경 변수를 읽는다
const app = express();
app.use(express.json({ limit: "40mb" }));

// 정적 파일: 화면, 얼굴 인식 라이브러리와 모델(브라우저에서 실행)
app.use(express.static(path.join(here, "public")));
const faceDir = path.join(here, "node_modules/@vladmandic/face-api");
app.get("/vendor/face-api.js", (req, res) => res.sendFile(path.join(faceDir, "dist/face-api.js")));
app.use("/models", express.static(path.join(faceDir, "model"), { maxAge: "30d" }));

app.get("/api/config", (req, res) => res.json({ maxPhotos: MAX_PHOTOS, needPassword: Boolean(APP_PASSWORD) }));

const LEN = { "짧게": 600, "보통": 1200, "길게": 2000 };
const KINDS = ["일상", "여행", "맛집·카페", "리뷰", "정보"];
const TONES = ["친근한 해요체", "담백한 -다체", "유쾌하게"];

function instructions(b, n) {
  const kind = KINDS.includes(b.kind) ? b.kind : "일상";
  const tone = TONES.includes(b.tone) ? b.tone : "친근한 해요체";
  const len = LEN[b.len] || 1200;
  const memo = String(b.memo || "").slice(0, 2000).trim();
  const fixes = (Array.isArray(b.fixes) ? b.fixes : []).map(f => String(f).slice(0, 1000).trim()).filter(Boolean).slice(-20);
  const draft = String(b.draft || "").slice(0, 20000);

  let t = [
    `너는 한국어 블로그 글을 잘 쓰는 작가야. 위에 첨부한 사진 ${n}장을 보고, 사진 속 실제 상황에 맞는 블로그 포스팅을 써줘.`,
    `각 사진 앞에 '사진 N' 라벨을 붙여 두었어.`,
    `글 종류: ${kind} / 말투: ${tone} / 본문 분량: 약 ${len}자`,
    `작성자 메모(사실로 취급): ${memo || "없음"}`,
    "",
    "규칙:",
    "- 사진에서 보이는 것과 메모·부연설명에 있는 사실만 구체적으로 써. 가게 이름, 지명, 가격, 날짜, 사람 관계처럼 확인할 수 없는 것은 지어내지 말고 자연스럽게 피해서 써.",
    "- 모든 사진을 본문에 정확히 한 번씩, 내용과 어울리는 자리에 [사진 N] 한 줄로 넣어. 순서는 글 흐름에 맞게 바꿔도 돼. 비슷한 사진은 한 문단에 연달아 넣어도 돼.",
    "- 소제목이 필요하면 '## 소제목' 한 줄로 써. 그 밖의 마크다운은 쓰지 마.",
    "- 모자이크 처리된 부분은 언급하지 마.",
    "",
    "출력 형식 (이 형식만, 다른 말 없이):",
    "제목: (제목)",
    "---",
    "(본문)",
    "---",
    "태그: #태그 #태그 … (5~10개)",
  ].join("\n");

  if (draft && fixes.length) {
    t += "\n\n아래는 네가 앞서 쓴 초안이야:\n<초안>\n" + draft + "\n</초안>\n\n" +
      "작성자가 실제와 다른 부분을 알려줬어. 부연설명은 사진에 대한 네 추측보다 항상 우선해:\n" +
      fixes.map((f, i) => `${i + 1}. ${f}`).join("\n") +
      "\n\n부연설명을 모두 반영해서 틀린 내용을 고치고, 필요하면 흐름과 소제목까지 글 전체를 자연스럽게 다시 구성해. 맞는 부분의 좋은 표현은 살려도 돼. 같은 출력 형식을 지켜.";
  } else if (fixes.length) {
    t += "\n\n작성자가 알려준 사실(사진 추측보다 우선):\n" + fixes.map((f, i) => `${i + 1}. ${f}`).join("\n");
  }
  return t;
}

app.post("/api/write", async (req, res) => {
  if (APP_PASSWORD && req.get("x-app-password") !== APP_PASSWORD) {
    return res.status(401).json({ error: "암호가 맞지 않아요." });
  }
  const b = req.body || {};
  const images = Array.isArray(b.images) ? b.images : [];
  if (!images.length) return res.status(400).json({ error: "사진이 없어요." });
  if (images.length > MAX_PHOTOS) return res.status(400).json({ error: `사진은 최대 ${MAX_PHOTOS}장이에요.` });

  const content = [];
  for (const [i, url] of images.entries()) {
    const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(url));
    if (!m) return res.status(400).json({ error: `사진 ${i + 1}을 읽을 수 없어요.` });
    content.push({ type: "text", text: `사진 ${i + 1}` });
    content.push({ type: "image", source: { type: "base64", media_type: m[1], data: m[2] } });
  }
  content.push({ type: "text", text: instructions(b, images.length) });

  // 응답: 한 줄에 JSON 하나 (NDJSON). {"t":"글 조각"} … 마지막에 {"done":true} 또는 {"error":"…"}
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("X-Accel-Buffering", "no");
  const send = o => res.write(JSON.stringify(o) + "\n");

  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 16000,
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // 안전 분류기가 거절하면 서버가 다른 모델로 이어서 쓴다
    messages: [{ role: "user", content }],
  });
  res.on("close", () => { if (!res.writableEnded) stream.abort(); });
  stream.on("text", t => send({ t }));

  try {
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") send({ error: "이 사진으로는 글을 쓸 수 없다고 해요. 사진이나 메모를 바꿔 보세요.", refusal: true });
    else send({ done: true, truncated: msg.stop_reason === "max_tokens" });
  } catch (e) {
    if (res.destroyed) return;
    let msg = "글을 쓰는 중에 문제가 생겼어요. 다시 시도해 주세요.";
    if (e instanceof Anthropic.AuthenticationError) msg = "서버의 Claude API 키가 없거나 잘못됐어요.";
    else if (e instanceof Anthropic.RateLimitError) msg = "요청이 많아요. 잠시 뒤에 다시 시도해 주세요.";
    else if (e instanceof Anthropic.BadRequestError) msg = "요청을 처리할 수 없어요: " + e.message;
    else if (e instanceof Anthropic.APIConnectionError) msg = "Claude 서버에 연결하지 못했어요.";
    console.error("[write]", e?.status ?? "", e?.message ?? e);
    send({ error: msg });
  }
  res.end();
});

app.listen(PORT, () => {
  console.log(`사진 블로그 작성기: http://localhost:${PORT}`);
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) console.log("주의: ANTHROPIC_API_KEY가 설정되지 않았어요 (ant auth login 프로필이 있으면 그걸 씁니다).");
});
