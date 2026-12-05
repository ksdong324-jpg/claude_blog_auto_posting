"use strict";
{
const $ = id => document.getElementById(id);
const OPTS = {
  kind: ["일상", "여행", "맛집·카페", "리뷰", "정보"],
  tone: ["친근한 해요체", "담백한 -다체", "유쾌하게"],
  len: ["짧게", "보통", "길게"]
};
const FULL = 1568;   // Claude에게 보내고 저장할 때의 긴 변(px)
const VIEW = 720;    // 화면에 보이는 미리보기의 긴 변(px)
const SAMPLE = "제목: 비 오는 토요일, 골목 끝 작은 카페에서\n---\n주말 아침부터 비가 내려서 멀리 가는 대신 동네 골목을 걸었어요.\n\n## 우연히 들어간 곳\n창가 자리에 앉아 따뜻한 라떼를 시켰는데, 빗소리랑 잔잔한 음악이 꽤 잘 어울렸어요.\n\n사진을 올리면 이 자리에 실제 사진과 사진에 맞는 글이 들어갑니다.\n---\n태그: #일상 #카페 #비오는날 #주말기록";

let maxPhotos = 20;
let st = { kind: "일상", tone: "친근한 해요체", len: "보통" };
try { Object.assign(st, JSON.parse(localStorage.getItem("blogw.opts") || "{}")); $("memo").value = localStorage.getItem("blogw.memo") || ""; $("pw").value = localStorage.getItem("blogw.pw") || ""; } catch (e) {}

// photo: {name, blob (FULL 크기 JPEG), w, h (FULL 기준), view (미리보기 canvas), base (원본 미리보기 canvas), faces:[{x,y,w,h,on,manual}], scanned}
let photos = [];
let mosaic = false, strength = 3;
let versions = [], cur = -1, fixes = [];
let ctl = null, busy = false;

/* ---------- 설정 칩 ---------- */
for (const k of Object.keys(OPTS)) {
  const box = $(k);
  box.innerHTML = OPTS[k].map(v => `<button type="button" data-v="${v}">${v}</button>`).join("");
  const sync = () => box.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.v === st[k]));
  box.onclick = e => { const b = e.target.closest("button"); if (!b) return; st[k] = b.dataset.v; sync(); save(); };
  sync();
}
function save() { try { localStorage.setItem("blogw.opts", JSON.stringify(st)); localStorage.setItem("blogw.memo", $("memo").value); localStorage.setItem("blogw.pw", $("pw").value); } catch (e) {} }
$("memo").oninput = save; $("pw").oninput = save;

/* ---------- 사진 올리기 ---------- */
const drop = $("drop");
["dragenter", "dragover"].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", e => addFiles(e.dataTransfer.files));
$("file").onchange = e => { addFiles(e.target.files); e.target.value = ""; };

function fit(w, h, max) { const k = Math.min(1, max / Math.max(w, h)); return [Math.round(w * k), Math.round(h * k)]; }
function toBlob(c, q = .88) { return new Promise(r => c.toBlob(r, "image/jpeg", q)); }
async function decode(blob) { return createImageBitmap(blob, { imageOrientation: "from-image" }); }

async function addFiles(list) {
  const files = [...list].filter(f => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name));
  const room = maxPhotos - photos.length;
  const over = files.length > room;
  const fresh = [];
  for (const [i, f] of files.slice(0, Math.max(0, room)).entries()) {
    setStatus(`사진 준비 중… ${i + 1}/${Math.min(files.length, room)}`);
    try {
      const bmp = await decode(f);
      const [w, h] = fit(bmp.width, bmp.height, FULL);
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      c.getContext("2d").drawImage(bmp, 0, 0, w, h);
      bmp.close();
      const blob = await toBlob(c, .9);
      const [vw, vh] = fit(w, h, VIEW);
      const base = document.createElement("canvas"); base.width = vw; base.height = vh;
      base.getContext("2d").drawImage(c, 0, 0, vw, vh);
      c.width = c.height = 1; // 메모리 바로 반납
      const p = { name: f.name, blob, w, h, base, view: document.createElement("canvas"), faces: [], scanned: false };
      paint(p.view, p.base, p, vw / w);
      photos.push(p); fresh.push(p);
    } catch (e) { setStatus(`${f.name} 파일을 열 수 없어요. (HEIC는 JPG로 바꿔 올려 주세요)`, true); }
  }
  if (over) setStatus(`사진은 최대 ${maxPhotos}장까지예요. ${Math.max(0, room)}장만 추가했어요.`, true);
  else if (fresh.length) setStatus("");
  renderThumbs(); renderPost();
  if (mosaic) scanAll();
}

// 임시 캔버스는 몇 개만 만들어 다시 쓰고, 다 쓰면 크기를 1로 줄여 메모리를 돌려준다
// (아이폰 사파리는 캔버스 메모리 한도가 작아서, 매번 새로 만들면 어느 순간 그리기가 조용히 실패한다)
function canvas(w, h) { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
const scratch = {};
function sc(name, w, h) { const c = scratch[name] || (scratch[name] = document.createElement("canvas")); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
function releaseScratch() { for (const c of Object.values(scratch)) { c.width = 1; c.height = 1; } }

// 캔버스 blur 필터가 실제로 그려지는지 픽셀로 확인 (값만 받아들이고 실제로는 무시하는 브라우저가 있다)
let canFilter = null;
function filterWorks() {
  if (canFilter !== null) return canFilter;
  try {
    const s = canvas(24, 24), g = s.getContext("2d");
    g.fillStyle = "#000"; g.fillRect(0, 0, 24, 24); g.fillStyle = "#fff"; g.fillRect(11, 11, 2, 2);
    const d = canvas(24, 24), dg = d.getContext("2d");
    dg.filter = "blur(3px)"; dg.drawImage(s, 0, 0); dg.filter = "none";
    const v = dg.getImageData(8, 12, 1, 1).data[0];   // 점에서 3px 떨어진 곳: 흐려졌다면 회색
    canFilter = v > 0 && v < 255;
    s.width = s.height = d.width = d.height = 1;
  } catch (e) { canFilter = false; }
  return canFilter;
}

// src의 (x,y,w,h) 영역을 반지름 r로 흐리게 해서 scratch "patch"(w×h)에 담아 돌려준다. 주변까지 함께 흐려 가장자리가 비지 않게 한다.
function blurRegion(src, x, y, w, h, r) {
  const m = Math.ceil(r * 2.5);
  const ax = Math.max(0, Math.floor(x - m)), ay = Math.max(0, Math.floor(y - m));
  const bx = Math.min(src.width, Math.ceil(x + w + m)), by = Math.min(src.height, Math.ceil(y + h + m));
  const aw = bx - ax, ah = by - ay;
  const a = sc("a", aw, ah), ag = a.getContext("2d");
  if (filterWorks()) {
    const b = sc("b", aw, ah), bg = b.getContext("2d");
    bg.filter = `blur(${r}px)`; bg.drawImage(src, ax, ay, aw, ah, 0, 0, aw, ah); bg.filter = "none";
    ag.filter = `blur(${r * .6}px)`; ag.drawImage(b, 0, 0); ag.filter = "none";   // 두 번 흐려 더 부드럽게
  } else {
    // 크게 줄였다가 단계적으로 키우면 부드럽게 번진 블러가 된다
    const s = Math.max(3, r * 1.3);
    let cur = sc("p0", aw / s, ah / s);
    let cg = cur.getContext("2d"); cg.imageSmoothingEnabled = true; cg.imageSmoothingQuality = "high";
    cg.drawImage(src, ax, ay, aw, ah, 0, 0, cur.width, cur.height);
    let flip = 1;
    for (let d = s / 2; d > 1.5; d /= 2) {
      const nx = sc("p" + flip, aw / d, ah / d), ng = nx.getContext("2d");
      ng.imageSmoothingEnabled = true; ng.imageSmoothingQuality = "high";
      ng.drawImage(cur, 0, 0, nx.width, nx.height); cur = nx; flip = 1 - flip;
    }
    ag.imageSmoothingEnabled = true; ag.imageSmoothingQuality = "high";
    ag.drawImage(cur, 0, 0, aw, ah);
  }
  const out = sc("patch", w, h);
  out.getContext("2d").drawImage(a, x - ax, y - ay, w, h, 0, 0, out.width, out.height);
  return out;
}

// src를 dst에 같은 크기로 그리고, 켜진 얼굴마다 가장자리가 부드러운 타원형 블러를 입힌다. k = dst 크기 / FULL 크기
function paint(dst, src, p, k) {
  dst.width = src.width; dst.height = src.height;
  const g = dst.getContext("2d");
  g.imageSmoothingEnabled = true;
  g.drawImage(src, 0, 0, dst.width, dst.height);
  if (!mosaic) return;
  const amount = [.07, .1, .13, .17, .22][strength - 1];
  for (const f of p.faces) {
    if (!f.on) continue;
    try {
      const fw = f.w * k, fh = f.h * k;
      const cx = (f.x + f.w / 2) * k, cy = (f.y + f.h / 2) * k;
      const rx = fw * .8, ry = fh * .9;              // 얼굴보다 넉넉한 타원 (머리선·턱까지)
      const x = Math.max(0, cx - rx), y = Math.max(0, cy - ry);
      const w = Math.min(dst.width, cx + rx) - x, h = Math.min(dst.height, cy + ry) - y;
      if (w < 2 || h < 2) continue;
      const r = Math.max(3, Math.max(fw, fh) * amount);
      const patch = blurRegion(src, x, y, w, h, r);
      // 타원 마스크: 안쪽 70%는 완전히 덮고, 바깥으로 갈수록 부드럽게 사라진다
      const pg = patch.getContext("2d");
      pg.save();
      pg.globalCompositeOperation = "destination-in";
      pg.translate(cx - x, cy - y);
      pg.scale(rx, ry);
      const grad = pg.createRadialGradient(0, 0, 0, 0, 0, 1);
      grad.addColorStop(0, "#000"); grad.addColorStop(.7, "#000"); grad.addColorStop(1, "rgba(0,0,0,0)");
      pg.fillStyle = grad;
      pg.fillRect(-1, -1, 2, 2);
      pg.restore();
      g.drawImage(patch, Math.round(x), Math.round(y), patch.width, patch.height);
    } catch (e) { console.warn("blur failed", e); }
  }
  releaseScratch();
}
function repaint(p) { paint(p.view, p.base, p, p.base.width / p.w); p.url = null; }

// 보내기·저장용: FULL 크기로 다시 그려 JPEG Blob을 만든다
async function fullBlob(p) {
  if (!mosaic || !p.faces.some(f => f.on)) return p.blob;
  const bmp = await decode(p.blob);
  const c = document.createElement("canvas");
  paint(c, bmp, p, 1);
  bmp.close();
  const b = await toBlob(c, .9);
  c.width = c.height = 1;
  return b;
}

function renderThumbs() {
  const box = $("thumbs");
  box.innerHTML = "";
  photos.forEach((p, i) => {
    const d = document.createElement("div"); d.className = "ph";
    d.append(p.view);
    const lay = document.createElement("div"); lay.className = "lay";
    if (mosaic) {
      p.faces.forEach((f, j) => {
        const b = document.createElement("button");
        b.className = "fb" + (f.on ? "" : " off");
        b.setAttribute("aria-label", `사진 ${i + 1} 얼굴 ${j + 1} 블러 ${f.on ? "끄기" : "켜기"}`);
        Object.assign(b.style, { left: f.x / p.w * 100 + "%", top: f.y / p.h * 100 + "%", width: f.w / p.w * 100 + "%", height: f.h / p.h * 100 + "%" });
        b.onclick = e => { e.stopPropagation(); if (f.manual && f.on) p.faces.splice(j, 1); else f.on = !f.on; repaint(p); renderThumbs(); renderPost(); };
        lay.append(b);
      });
      lay.onclick = e => {
        const r = lay.getBoundingClientRect();
        const s = Math.min(p.w, p.h) * .2, cx = (e.clientX - r.left) / r.width * p.w, cy = (e.clientY - r.top) / r.height * p.h;
        p.faces.push({ x: cx - s / 2, y: cy - s / 2, w: s, h: s, on: true, manual: true });
        repaint(p); renderThumbs(); renderPost();
      };
    }
    d.append(lay);
    const n = document.createElement("span"); n.className = "n"; n.textContent = "사진 " + (i + 1); d.append(n);
    if (mosaic && p.scanned) { const c = document.createElement("span"); c.className = "cnt"; c.textContent = `얼굴 ${p.faces.filter(f => f.on).length}`; d.append(c); }
    const x = document.createElement("button"); x.className = "x"; x.textContent = "×"; x.setAttribute("aria-label", "사진 " + (i + 1) + " 빼기");
    x.onclick = e => { e.stopPropagation(); photos.splice(i, 1); renderThumbs(); renderPost(); };
    d.append(x);
    box.append(d);
  });
  $("count").textContent = `${photos.length} / ${maxPhotos}`;
  $("save").hidden = !(mosaic && photos.length);
}

/* ---------- 얼굴 인식 (face-api.js, 이 기기 안에서 실행) ---------- */
let faceReady = null, scanning = false, rescan = false;
function loadFaceApi() {
  if (faceReady) return faceReady;
  faceReady = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "vendor/face-api.js"; s.onload = res; s.onerror = () => rej(new Error("script"));
    document.head.append(s);
  }).then(async () => {
    try { await faceapi.nets.ssdMobilenetv1.loadFromUri("models"); return "ssd"; }
    catch (e) { await faceapi.nets.tinyFaceDetector.loadFromUri("models"); return "tiny"; }
  });
  faceReady.catch(() => { faceReady = null; });
  return faceReady;
}
async function scanAll() {
  if (scanning) { rescan = true; return; }
  const todo = photos.filter(p => !p.scanned);
  if (!todo.length) return;
  scanning = true;
  const fn = $("faceNote"); fn.hidden = false; fn.textContent = "얼굴 인식 모델을 불러오는 중… (처음 한 번, 약 6MB)";
  try {
    let kind;
    try { kind = await loadFaceApi(); }
    catch (e) { fn.textContent = "얼굴 인식 모델을 불러오지 못했어요. 사진의 얼굴 부분을 눌러 직접 블러를 넣을 수 있어요."; todo.forEach(p => p.scanned = true); return; }
    for (const [i, p] of todo.entries()) {
      if (!photos.includes(p)) continue;
      fn.textContent = `얼굴 찾는 중… ${i + 1}/${todo.length}`;
      try {
        const bmp = await decode(p.blob);
        const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
        c.getContext("2d").drawImage(bmp, 0, 0); bmp.close();
        const opt = kind === "ssd" ? new faceapi.SsdMobilenetv1Options({ minConfidence: 0.35, maxResults: 100 }) : new faceapi.TinyFaceDetectorOptions({ inputSize: 608, scoreThreshold: 0.35 });
        const det = await faceapi.detectAllFaces(c, opt);
        c.width = c.height = 1;
        p.faces = p.faces.filter(f => f.manual).concat(det.map(d => ({ x: d.box.x, y: d.box.y, w: d.box.width, h: d.box.height, on: true })));
      } catch (e) {}
      p.scanned = true; repaint(p); renderThumbs();
      await new Promise(r => setTimeout(r, 0)); // 화면이 멈추지 않게 한 장마다 숨 고르기
    }
    const total = photos.reduce((a, p) => a + p.faces.filter(f => f.on).length, 0);
    fn.textContent = total ? `얼굴 ${total}개를 흐리게 했어요. 놓친 얼굴은 사진을 눌러 추가하세요.` : "찾은 얼굴이 없어요. 필요하면 사진을 눌러 직접 추가하세요.";
  } finally {
    scanning = false; renderThumbs(); renderPost();
    if (rescan) { rescan = false; if (mosaic) scanAll(); }
  }
}
$("mos").onclick = () => {
  mosaic = !mosaic;
  $("mos").setAttribute("aria-checked", mosaic);
  $("strW").hidden = !mosaic;
  if (!mosaic) $("faceNote").hidden = true;
  photos.forEach(repaint); renderThumbs(); renderPost();
  if (mosaic) scanAll();
};
$("str").oninput = e => { strength = +e.target.value; photos.forEach(repaint); renderThumbs(); renderPost(); };

/* ---------- 글 미리보기 ---------- */
function parse(t) {
  const title = (t.match(/^\s*제목\s*[:：]\s*(.+)$/m) || [])[1] || "";
  const tagLine = (t.match(/^\s*태그\s*[:：]\s*(.+)$/m) || [])[1] || "";
  const body = t.split("\n").filter(l => !/^\s*(제목|태그)\s*[:：]/.test(l) && !/^\s*-{3,}\s*$/.test(l)).join("\n").trim();
  const tags = tagLine.split(/\s+/).filter(Boolean).map(s => s.startsWith("#") ? s : "#" + s);
  return { title, body, tags };
}
function photoUrl(p) { if (!p.url) p.url = p.view.toDataURL("image/jpeg", .85); return p.url; }
function renderPost(text, writing) {
  const post = $("post");
  const isSample = cur < 0 && !writing;
  const t = text ?? (cur >= 0 ? versions[cur].text : SAMPLE);
  const { title, body, tags } = parse(t);
  post.innerHTML = "";
  const meta = document.createElement("div"); meta.className = "meta";
  const a = document.createElement("span"); a.textContent = isSample ? "예시 글 · 사진을 올리고 ‘글 쓰기’를 누르세요" : (writing ? "작성 중…" : `버전 ${cur + 1}`);
  const b = document.createElement("span"); b.textContent = new Date().toLocaleDateString("ko-KR");
  meta.append(a, b); post.append(meta);
  if (writing && !t) { const p = document.createElement("p"); p.className = "think"; p.textContent = `사진 ${photos.length}장을 살펴보는 중… (보통 20초~1분)`; post.append(p); return; }
  const h = document.createElement("h2"); h.className = "tt"; h.textContent = title || "제목 없음"; post.append(h);
  const used = new Set();
  let para = [];
  const flush = () => { if (!para.length) return; const p = document.createElement("p"); para.forEach((l, i) => { if (i) p.append(document.createElement("br")); p.append(l); }); post.append(p); para = []; };
  for (const raw of body.split("\n")) {
    const l = raw.trim();
    const m = l.match(/^\[\s*사진\s*(\d+)\s*\]$/);
    if (!l) { flush(); continue; }
    if (m) { flush(); const p = photos[+m[1] - 1]; if (p && !isSample) { used.add(p); post.append(fig(p, +m[1])); } continue; }
    if (/^#{2,3}\s/.test(l)) { flush(); const h3 = document.createElement("h3"); h3.textContent = l.replace(/^#+\s*/, ""); post.append(h3); continue; }
    para.push(l.replace(/\*\*/g, ""));
  }
  flush();
  if (!writing && cur >= 0) photos.forEach((p, i) => { if (!used.has(p)) post.append(fig(p, i + 1)); });
  if (tags.length) { const d = document.createElement("div"); d.className = "tags"; tags.forEach(s => { const sp = document.createElement("span"); sp.textContent = s; d.append(sp); }); post.append(d); }
}
function fig(p, n) {
  const f = document.createElement("figure"), img = document.createElement("img"), c = document.createElement("figcaption");
  img.src = photoUrl(p); img.alt = "사진 " + n; c.textContent = "사진 " + n;
  f.append(img, c); return f;
}

/* ---------- 버전 ---------- */
function renderVers() {
  const v = $("vers"); v.innerHTML = "";
  if (!versions.length) { const s = document.createElement("span"); s.className = "note"; s.textContent = "아직 없음"; v.append(s); }
  versions.forEach((x, i) => {
    const b = document.createElement("button");
    b.textContent = `v${i + 1}` + (x.fix ? " · 수정" : "");
    b.title = x.fix || "처음 쓴 글";
    b.setAttribute("aria-current", i === cur);
    b.onclick = () => { cur = i; fixes = x.fixes.slice(); renderPost(); renderVers(); };
    v.append(b);
  });
  $("redo").disabled = $("again").disabled = busy || cur < 0;
  $("copy").disabled = cur < 0;
}

/* ---------- 글쓰기 요청 ---------- */
function setStatus(m, err) { const s = $("status"); s.textContent = m || ""; s.className = "note" + (err ? " err" : ""); }
function blobToDataUrl(b) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); }); }

async function run(mode) {
  if (busy) return;
  if (!photos.length) { setStatus("먼저 사진을 올려 주세요.", true); return; }
  if (mosaic && (scanning || photos.some(p => !p.scanned))) { setStatus("얼굴 블러를 마치는 중이에요. 잠시 뒤에 눌러 주세요.", true); return; }
  let fixText = "", sendFixes = fixes.slice(), draft = "";
  if (mode === "fix") {
    fixText = $("fix").value.trim();
    if (!fixText) { setStatus("어떤 부분이 다른지 적어 주세요.", true); $("fix").focus(); return; }
    sendFixes.push(fixText); draft = versions[cur].text;
  }
  busy = true; ctl = new AbortController();
  $("gen").disabled = true; $("stop").hidden = false; renderVers();
  setStatus("사진을 보내는 중…");
  renderPost("", true);
  if (matchMedia("(max-width:860px)").matches) $("post").scrollIntoView({ behavior: "smooth", block: "start" });
  let text = "";
  try {
    const images = [];
    for (const p of photos) images.push(await blobToDataUrl(await fullBlob(p)));
    const res = await fetch("api/write", {
      method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "application/json", "X-App-Password": $("pw").value },
      body: JSON.stringify({ images, memo: $("memo").value, kind: st.kind, tone: st.tone, len: st.len, fixes: sendFixes, draft })
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      if (res.status === 401) $("pwW").hidden = false;
      if (res.status === 413) throw new Error("사진 용량이 너무 커요. 장수를 줄여 주세요.");
      throw new Error(j.error || `서버 오류 (${res.status})`);
    }
    setStatus(mode === "fix" ? "부연설명을 반영해 다시 쓰는 중…" : "글을 쓰는 중…");
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = "", end = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n"); buf = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const o = JSON.parse(line);
        if (o.t) text += o.t;
        if (o.done || o.error) end = o;
      }
      renderPost(text, true);
    }
    if (!end) throw new Error("연결이 끊겼어요. 다시 시도해 주세요.");
    if (end.error) throw new Error(end.error);
    versions.push({ text, fixes: sendFixes, fix: fixText });
    cur = versions.length - 1; fixes = sendFixes.slice();
    if (mode === "fix") $("fix").value = "";
    setStatus(end.truncated ? "글이 길어서 중간에 끊겼어요. 분량을 줄여 다시 써 보세요." : "다 썼어요. 다른 부분이 있으면 아래에 알려 주세요.");
  } catch (e) {
    setStatus(e.name === "AbortError" ? "멈췄어요." : (e.message || "문제가 생겼어요."), e.name !== "AbortError");
  } finally {
    busy = false; ctl = null;
    $("gen").disabled = false; $("stop").hidden = true;
    renderPost(); renderVers();
  }
}
$("gen").onclick = () => { fixes = []; run("new"); };
$("again").onclick = () => run("again");
$("redo").onclick = () => run("fix");
$("stop").onclick = () => ctl?.abort();

/* ---------- 복사 · 저장 ---------- */
$("copy").onclick = async () => {
  if (cur < 0) return;
  const { title, body, tags } = parse(versions[cur].text);
  try { await navigator.clipboard.writeText(`${title}\n\n${body}\n\n${tags.join(" ")}`); $("actNote").textContent = "복사했어요."; }
  catch (e) { $("actNote").textContent = "복사할 수 없어요. 글을 길게 눌러 직접 복사해 주세요."; }
};
$("save").onclick = async () => {
  $("actNote").textContent = "사진 만드는 중…";
  const files = [];
  for (const [i, p] of photos.entries()) {
    const b = await fullBlob(p);
    files.push(new File([b], `blur_${String(i + 1).padStart(2, "0")}.jpg`, { type: "image/jpeg" }));
  }
  // 휴대폰: 공유 시트로 '이미지 저장' / 컴퓨터: 파일 내려받기
  if (navigator.canShare && navigator.canShare({ files }) && matchMedia("(pointer:coarse)").matches) {
    try { await navigator.share({ files }); $("actNote").textContent = ""; return; }
    catch (e) { if (e.name === "AbortError") { $("actNote").textContent = ""; return; } }
  }
  for (const f of files) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    await new Promise(r => setTimeout(r, 250));
  }
  $("actNote").textContent = `${files.length}장을 저장했어요.`;
};

/* ---------- 시작 ---------- */
renderThumbs(); renderPost(); renderVers();
fetch("api/config").then(r => r.json()).then(c => {
  maxPhotos = c.maxPhotos || 20;
  $("pwW").hidden = !c.needPassword;
  renderThumbs();
}).catch(() => {});
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
}
