import { Chess } from "./chess.js";
import { LEVELS, HOW } from "./levels.js";

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("chess." + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("chess." + k, JSON.stringify(v)); } catch {} },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- 파일 내려받기와 오프라인 저장 ---------- */
const BIG_CACHE = "chess-big-1";
const BIG = { "stockfish-19-lite-single.wasm": 1845971, "ort-wasm-simd-threaded.wasm": 14848852, "maia3_5m.onnx": 22550022 };
const TOTAL = Object.values(BIG).reduce((a, b) => a + b, 0);
const got = {};
const canOffline = "serviceWorker" in navigator && window.isSecureContext && location.origin !== "null";
let offline = canOffline ? "loading" : "never";

function showNet() {
  const pct = Math.min(offline === "ok" ? 100 : 99, Math.floor((100 * Object.values(got).reduce((a, b) => a + b, 0)) / TOTAL));
  $("bar").firstElementChild.style.width = pct + "%";
  const t = {
    loading: [`저장 중 ${pct}%`, `AI 파일 약 40MB를 기기에 저장하고 있습니다(${pct}%). 끝날 때까지 이 화면을 열어 두세요.`],
    ok: ["오프라인 준비 완료", "비행기 모드에서도 같은 링크로 둘 수 있습니다."],
    fail: ["저장 안 됨", "저장을 끝내지 못했습니다. 인터넷이 될 때 새로고침하세요. 저장 공간이 부족해도 실패합니다."],
    never: ["온라인 전용", "이 주소에서는 브라우저가 오프라인 저장을 허용하지 않습니다. https 주소(예: GitHub Pages)에 올리면 됩니다."],
  }[offline];
  $("net").textContent = t[0]; $("net").className = offline === "ok" ? "ok" : "";
  $("offD").textContent = t[1]; $("bar").hidden = offline === "never";
}

const files = {};
function getFile(name) {
  files[name] ??= (async () => {
    let cache = null;
    try { cache = await caches.open(BIG_CACHE); } catch {}
    const url = new URL(name, document.baseURI).href;
    const hit = await cache?.match(url).catch(() => null);
    if (hit) { got[name] = BIG[name]; showNet(); return hit.blob(); }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${name} (${res.status})`);
    const type = res.headers.get("content-type") || "application/octet-stream";
    const parts = []; let n = 0;
    for (const rd = res.body.getReader(); ;) {
      const { done, value } = await rd.read();
      if (done) break;
      parts.push(value); n += value.length; got[name] = n; showNet();
    }
    const blob = new Blob(parts, { type: name.endsWith(".wasm") ? "application/wasm" : type });
    try { await cache?.put(url, new Response(blob, { headers: { "content-type": blob.type } })); } catch (e) { if (offline === "loading") offline = "fail"; }
    return blob;
  })();
  files[name].catch(() => delete files[name]);
  return files[name];
}

async function prepareOffline() {
  showNet();
  if (!canOffline) return;
  try {
    await navigator.serviceWorker.register("sw.js");
    await navigator.serviceWorker.ready;
    navigator.storage?.persist?.().catch(() => {});
    for (const f in BIG) await getFile(f);
    const c = await caches.open(BIG_CACHE);
    const all = await Promise.all(Object.keys(BIG).map((f) => c.match(new URL(f, document.baseURI).href)));
    offline = all.every(Boolean) ? "ok" : "fail";
  } catch { offline = "fail"; }
  showNet();
}

/* ---------- 엔진 ---------- */
let sf, maia, maiaId = 0;
const maiaWait = new Map();

function stockfish() {
  sf ??= new Promise((ok, no) => {
    const w = new Worker("stockfish-19-lite-single.js");
    let cur = null, chain = Promise.resolve();
    w.onerror = (e) => { sf = null; no(new Error(e.message || "Stockfish")); cur?.no(new Error("Stockfish")); };
    w.onmessage = ({ data }) => {
      const l = String(data);
      if (l === "uciok") {
        w.postMessage("setoption name Hash value 16");
        ok((fen, elo, go) => (chain = chain.catch(() => {}).then(() => new Promise((y, n) => {
          cur = { y, no: n };
          w.postMessage("setoption name UCI_LimitStrength value " + !!elo);
          if (elo) w.postMessage("setoption name UCI_Elo value " + elo);
          w.postMessage("position fen " + fen); w.postMessage(go);
        }))));
      } else if (l.startsWith("bestmove")) { cur?.y(l.split(" ")[1]); cur = null; }
    };
    w.postMessage("uci");
  });
  return sf;
}

function maia3() {
  maia ??= (async () => {
    await getFile("ort-wasm-simd-threaded.wasm");
    const bytes = await (await getFile("maia3_5m.onnx")).arrayBuffer();
    return new Promise((ok, no) => {
      const w = new Worker("maia-worker.js", { type: "module" });
      w.onerror = (e) => { no(new Error(e.message || "Maia")); for (const x of maiaWait.values()) x.no(new Error("Maia")); maiaWait.clear(); };
      w.onmessage = ({ data }) => {
        if (data.type === "ready") return ok((fen, prior, elo, temp) => new Promise((y, n) => {
          const id = ++maiaId; maiaWait.set(id, { y, no: n });
          w.postMessage({ type: "move", id, fen, prior, elo, temp });
        }));
        const p = maiaWait.get(data.id); maiaWait.delete(data.id);
        if (data.type === "move") p?.y(data.uci);
        else (p?.no ?? no)(new Error(data.message));
      };
      w.postMessage({ type: "load", base: document.baseURI, bytes }, [bytes]);
    });
  })();
  maia.catch(() => { maia = null; });
  return maia;
}

// Stockfish가 점수 제한 때 실제로 수를 고르는 깊이까지만 계산해, 기기 속도와 상관없이 같은 실력을 냅니다.
function sfDepth(elo) {
  const e = (elo - 1320) / 1870;
  return 2 + Math.ceil(Math.min(19, Math.max(0, ((37.2473 * e - 40.8525) * e + 22.2943) * e - 0.311438)));
}
async function aiMove(level, fen, prior) {
  const L = LEVELS.find((x) => x.r === level) ?? LEVELS[0];
  if (L.e === "m") return (await maia3())(fen, prior, L.elo, L.t);
  const go = await stockfish();
  return L.elo ? go(fen, L.elo, `go depth ${sfDepth(L.elo)} nodes 50000`) : go(fen, 0, "go movetime 1500");
}

/* ---------- 대국 상태 ---------- */
const chess = new Chess();
let G = store.get("game", null); // {moves, color, level, assisted, over}
let fens = [chess.fen()], view = 0, sel = null, flip = false, busy = 0, hintMv = null, token = 0;
let level = store.get("level", 1200), recs = store.get("recs", []), mine = store.get("mine", null);
if (!LEVELS.some((l) => l.r === level)) level = LEVELS.reduce((a, b) => (Math.abs(b.r - level) < Math.abs(a.r - level) ? b : a)).r;

const uciObj = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
function replay() {
  chess.reset(); fens = [chess.fen()];
  for (const u of G?.moves ?? []) { chess.move(uciObj(u)); fens.push(chess.fen()); }
  view = fens.length - 1;
}
if (G) { try { replay(); } catch { G = null; chess.reset(); fens = [chess.fen()]; view = 0; } }

const NAME = { p: "폰", n: "나이트", b: "비숍", r: "룩", q: "퀸", k: "킹" };
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const live = () => view === fens.length - 1;
const myTurn = () => G && !G.over && live() && chess.turn() === G.color;
const svg = (p) => `<svg><use href="#${p.color}${p.type}"/></svg>`;

const board = $("board"), cells = [];
for (let i = 0; i < 64; i++) { const b = document.createElement("button"); b.className = "sq"; board.append(b); cells.push(b); }

function draw(anim) {
  const pos = live() ? chess : new Chess(fens[view]);
  const rev = (G?.color === "b") !== flip;
  const last = view > 0 && G ? uciObj(G.moves[view - 1]) : null;
  const legal = sel ? chess.moves({ square: sel, verbose: true }) : [];
  const chk = pos.inCheck() ? pos.turn() : null;
  let bal = 0;
  cells.forEach((c, i) => {
    const f = rev ? 7 - (i % 8) : i % 8, r = rev ? (i >> 3) + 1 : 8 - (i >> 3);
    const s = "abcdefgh"[f] + r, p = pos.get(s), t = legal.find((m) => m.to === s);
    if (p) bal += p.color === "w" ? VAL[p.type] : -VAL[p.type];
    c.dataset.s = s;
    c.className = "sq" + ((f + r) % 2 ? " d" : "") + (last && (last.from === s || last.to === s) ? " last" : "") + (sel === s ? " sel" : "") +
      (hintMv && (hintMv.from === s || hintMv.to === s) ? " hint" : "") + (t ? " to" + (p || t.isEnPassant?.() ? " cap" : "") : "") + (p?.type === "k" && p.color === chk ? " chk" : "");
    c.innerHTML = (p ? svg(p) : "") + (i % 8 === 0 ? `<i class="r">${r}</i>` : "") + (i > 55 ? `<i class="f">${"abcdefgh"[f]}</i>` : "");
    c.setAttribute("aria-label", s + (p ? ` ${p.color === "w" ? "흰" : "검은"} ${NAME[p.type]}` : " 빈칸") + (t ? ", 이동 가능" : ""));
  });
  if (anim && last && !matchMedia("(prefers-reduced-motion:reduce)").matches) {
    const a = cells.find((c) => c.dataset.s === last.from), b = cells.find((c) => c.dataset.s === last.to);
    const A = a.getBoundingClientRect(), B = b.getBoundingClientRect(), g = b.querySelector("svg");
    b.style.zIndex = 2;
    g?.animate?.([{ transform: `translate(${A.x - B.x}px,${A.y - B.y}px)` }, { transform: "none" }], { duration: 170, easing: "ease-out" }).finished.finally(() => (b.style.zIndex = "")).catch(() => {});
  }
  const me = G?.color === "b" ? -bal : bal;
  $("myInfo").textContent = me > 0 ? `기물 +${me}` : "";
  const think = busy && G && !G.over;
  $("opName").textContent = `AI ${G ? G.level : level}`;
  $("opInfo").textContent = think ? waiting() : me < 0 ? `기물 +${-me}` : "";
  $("turn").textContent = !G ? "상대를 골라 시작하세요" : G.over && live() ? "대국 종료" : !live() ? "지난 수를 보는 중" : chess.turn() === G.color ? (chk ? "체크입니다. 내 차례" : "내 차례") : "상대 차례";
  panels();
}
function waiting() {
  const L = LEVELS.find((x) => x.r === G.level);
  const need = L?.e === "m" ? ["ort-wasm-simd-threaded.wasm", "maia3_5m.onnx"] : [];
  const h = need.reduce((a, f) => a + (got[f] || 0), 0), t = need.reduce((a, f) => a + BIG[f], 0);
  return t && h < t ? `AI 내려받는 중 ${Math.floor((100 * h) / t)}%` : "생각 중";
}
setInterval(() => { if (busy && G && !G.over) $("opInfo").textContent = waiting(); }, 400);

let shownMoves = "";
function panels() {
  $("setup").hidden = !!G; $("game").hidden = !G;
  if (!G) return;
  $("res").hidden = !G.over;
  if (G.over) { $("resT").textContent = G.over.text; $("resD").textContent = G.over.detail; }
  $("undo").disabled = !!G.over || G.moves.length < (G.color === "w" ? 1 : 2);
  $("hint").disabled = !myTurn() || !!busy; $("resign").disabled = !!G.over;
  $("pv").disabled = view === 0; $("nx").disabled = live();
  const key = G.moves.join() + view;
  if (key !== shownMoves) {
    shownMoves = key;
    const san = chess.history();
    $("moves").innerHTML = san.length ? san.map((m, i) => (i % 2 ? "" : `<span>${i / 2 + 1}.</span>`) + `<button data-i="${i + 1}"${view === i + 1 ? ' class="on"' : ""}>${m}</button>`).join("") : "<span>아직 둔 수가 없습니다</span>";
    const on = $("moves").querySelector(".on");
    $("moves").scrollLeft = on ? on.offsetLeft - $("moves").offsetLeft - $("moves").clientWidth / 2 : 0;
  }
}

const saveG = () => store.set("game", G);
function fail(e) {
  busy = 0; const box = $("err"); box.hidden = false;
  box.innerHTML = `<div></div><button id="retry" style="margin-top:8px;color:#fff">다시 시도</button>`;
  box.firstChild.textContent = `AI를 실행하지 못했습니다(${e?.message || e}). 인터넷 연결을 확인하거나, 다른 점수대의 상대를 골라 보세요.`;
  $("retry").onclick = () => { box.hidden = true; aiTurn(); };
  draw();
}

function endCheck() {
  if (!chess.isGameOver()) return false;
  if (chess.isCheckmate()) finish(chess.turn() !== G.color ? 1 : 0, "체크메이트");
  else finish(0.5, chess.isStalemate() ? "스테일메이트" : chess.isInsufficientMaterial() ? "기물 부족" : chess.isThreefoldRepetition() ? "같은 국면 3회 반복" : "50수 규칙");
  return true;
}
function finish(score, why) {
  const t = score === 1 ? "이겼습니다" : score ? "비겼습니다" : "졌습니다";
  const rated = !G.assisted && (G.moves.length >= 10 || chess.isCheckmate());
  G.over = { text: t, detail: `${why}. ` + (rated ? "점수 보정에 반영했습니다." : G.assisted ? "무르기나 힌트를 써서 점수 보정에는 넣지 않았습니다." : "너무 짧아 점수 보정에는 넣지 않았습니다.") };
  recs.push({ t: Date.now(), level: G.level, score, rated }); store.set("recs", recs); saveG(); rating();
}

function play(uci, anim = true) {
  chess.move(uciObj(uci)); G.moves.push(uci); fens.push(chess.fen());
  view = fens.length - 1; sel = null; hintMv = null;
  endCheck(); saveG(); draw(anim);
}
async function aiTurn() {
  if (!G || G.over || chess.turn() === G.color) return;
  const my = ++token; busy = my; draw();
  const t0 = performance.now();
  try {
    const u = await aiMove(G.level, chess.fen(), fens.slice(-8, -1));
    await sleep(Math.max(0, 550 - (performance.now() - t0)));
    if (my !== token) return;
    busy = 0; play(u);
  } catch (e) { if (my === token) fail(e); }
}
function human(from, to) {
  const ms = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!ms.length) return false;
  if (!ms[0].promotion) { play(from + to, !dragged); aiTurn(); return true; }
  const d = document.createElement("div"); d.id = "promo";
  d.innerHTML = `<div role="dialog" aria-label="승격할 말 고르기">${["q", "n", "r", "b"].map((t) => `<button data-p="${t}" aria-label="${NAME[t]}">${`<svg viewBox="0 0 40 40" width="100%" height="100%"><use href="#${G.color}${t}"/></svg>`}</button>`).join("")}</div>`;
  d.onpointerdown = (e) => e.stopPropagation(); d.onpointerup = (e) => e.stopPropagation();
  const born = performance.now(); // 방금 누른 손가락의 클릭이 창을 닫지 않게 함
  d.onclick = (e) => { e.stopPropagation(); if (performance.now() - born < 350) return; const p = e.target.closest("[data-p]")?.dataset.p; d.remove(); sel = null; if (p) { play(from + to + p); aiTurn(); } else draw(); };
  board.append(d); d.querySelector("button").focus();
  return true;
}

/* ---------- 입력: 누르기와 끌기 ---------- */
let down = null, ghost = null, dragged = false;
const at = (e) => document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.classList?.contains("sq"))?.dataset.s;
function tap(s) { // 한 번 눌렀을 때
  if (!myTurn() || !s) return;
  const p = chess.get(s);
  if (sel && sel !== s && human(sel, s)) return;
  sel = p?.color === G.color && sel !== s ? s : null; draw();
}
board.addEventListener("pointerdown", (e) => {
  if (e.button || !myTurn()) return;
  const s = at(e), p = s && chess.get(s); dragged = false;
  down = { s, x: e.clientX, y: e.clientY, was: sel, own: p?.color === G.color, p, id: e.pointerId };
  if (down.own && sel !== s) { sel = s; draw(); }
});
addEventListener("pointermove", (e) => {
  if (!down?.own || e.pointerId !== down.id) return;
  if (!ghost && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 7) {
    ghost = document.createElement("div"); ghost.id = "ghost"; const w = board.clientWidth / 8;
    ghost.innerHTML = `<svg width="${w}" height="${w}"><use href="#${down.p.color}${down.p.type}"/></svg>`; document.body.append(ghost);
    cells.find((c) => c.dataset.s === down.s).classList.add("drag");
  }
  if (ghost) { ghost.style.left = e.clientX + "px"; ghost.style.top = e.clientY + "px"; }
});
addEventListener("pointerup", (e) => {
  if (!down || e.pointerId !== down.id) return;
  const d = down, s = at(e); down = null;
  if (ghost) { ghost.remove(); ghost = null; dragged = true; if (!s || s === d.s || !human(d.s, s)) draw(); dragged = false; }
  else if (s === d.s) { if (d.own) { if (d.was === s) { sel = null; draw(); } else if (d.was) { sel = s; draw(); } } else tap(s); }
});
addEventListener("pointercancel", () => { ghost?.remove(); ghost = down = null; draw(); });
board.addEventListener("click", (e) => { if (e.detail === 0) tap(e.target.closest(".sq")?.dataset.s); }); // 키보드

/* ---------- 버튼 ---------- */
function start() {
  const c = document.querySelector("[name=col]:checked").value;
  G = { moves: [], color: c === "r" ? (Math.random() < 0.5 ? "w" : "b") : c, level, assisted: false, over: null };
  flip = false; sel = hintMv = null; token++; busy = 0; $("err").hidden = true; replay(); saveG(); rating(); draw(); aiTurn();
}
$("start").onclick = $("again").onclick = start;
$("change").onclick = () => { G = null; token++; busy = 0; sel = null; flip = false; saveG(); replay(); rating(); draw(); };
$("undo").onclick = () => {
  token++; busy = 0; $("err").hidden = true;
  G.moves.pop(); if (G.moves.length % 2 !== (G.color === "w" ? 0 : 1)) G.moves.pop();
  G.assisted = true; sel = hintMv = null; replay(); saveG(); draw(); aiTurn();
};
$("hint").onclick = async () => {
  const my = ++token; busy = my; G.assisted = true; saveG(); $("hint").textContent = "계산 중"; panels();
  try { const u = await (await stockfish())(chess.fen(), 0, "go movetime 700"); if (my === token) hintMv = uciObj(u); }
  catch (e) { $("err").hidden = false; $("err").textContent = "힌트를 계산하지 못했습니다."; }
  if (my === token) busy = 0;
  $("hint").textContent = "힌트"; draw();
};
$("flip").onclick = () => { flip = !flip; draw(); };
let armed = 0;
$("resign").onclick = () => {
  if (Date.now() - armed > 3000) { armed = Date.now(); $("resign").textContent = "정말요?"; setTimeout(() => ($("resign").textContent = "기권"), 3000); return; }
  armed = 0; $("resign").textContent = "기권"; token++; busy = 0; finish(0, "기권"); draw();
};
const go = (i) => { view = Math.max(0, Math.min(fens.length - 1, i)); sel = null; draw(); };
$("pv").onclick = () => go(view - 1); $("nx").onclick = () => go(view + 1);
$("moves").onclick = (e) => { const i = e.target.dataset?.i; if (i) go(+i); };
addEventListener("keydown", (e) => { if (!G || e.target.matches?.("input")) return; if (e.key === "ArrowLeft") go(view - 1); if (e.key === "ArrowRight") go(view + 1); });
$("copy").onclick = async () => {
  const s = recs.at(-1)?.score, w = s === 0.5 ? "1/2-1/2" : (s === 1) === (G.color === "w") ? "1-0" : "0-1";
  const names = G.color === "w" ? ["나", `AI ${G.level}`] : [`AI ${G.level}`, "나"];
  const pgn = `[White "${names[0]}"]\n[Black "${names[1]}"]\n[Result "${w}"]\n\n` + chess.history().map((m, i) => (i % 2 ? m : `${i / 2 + 1}. ${m}`)).join(" ") + " " + w;
  try { await navigator.clipboard.writeText(pgn); $("copy").textContent = "복사했습니다"; } catch { $("copy").textContent = "복사 실패"; }
  setTimeout(() => ($("copy").textContent = "기보 복사"), 1800);
};

/* ---------- 점수 보정 ---------- */
// AI 눈금에서 내 실력 r을 베이즈 방식으로 추정합니다. 내 chess.com 점수 U를 알면 AI 표시 점수에 (U - r)을 더해 보정합니다.
function estimate() {
  const rs = recs.filter((r) => r.rated).slice(-60), mu = mine ?? 1200, sd = mine ? 250 : 600;
  let sum = 0, m = 0, v = 0; const ps = [];
  for (let r = 0; r <= 3600; r += 10) {
    let l = -((r - mu) ** 2) / (2 * sd * sd);
    for (const g of rs) { const p = 1 / (1 + 10 ** ((g.level - r) / 400)); l += g.score * Math.log(p) + (1 - g.score) * Math.log(1 - p); }
    ps.push([r, l]);
  }
  const top = Math.max(...ps.map((x) => x[1]));
  for (const x of ps) { x[1] = Math.exp(x[1] - top); sum += x[1]; m += x[0] * x[1]; }
  m /= sum; for (const [r, w] of ps) v += ((r - m) ** 2 * w) / sum;
  return { n: rs.length, r: m, err: 1.96 * Math.sqrt(v) };
}
const r10 = (x) => Math.round(x / 10) * 10;
function rating() {
  const e = estimate(), off = mine ? mine - e.r : 0;
  const L = LEVELS.find((x) => x.r === level);
  $("lvOut").textContent = level; $("lv").value = LEVELS.indexOf(L);
  $("lvWhat").textContent = (L.e === "m" ? "사람처럼 두는 Maia-3" : L.elo ? "점수를 제한한 Stockfish" : "제한 없는 Stockfish") + (e.n && mine ? ` · 내 chess.com 기준 약 ${r10(level + off)}점` : "");
  $("est").textContent = !e.n ? "아직 반영된 대국이 없습니다." : mine
    ? `AI ${G?.level ?? level}: 내 chess.com 기준 약 ${r10((G?.level ?? level) + off)}점 (±${r10(e.err)})`
    : `AI 눈금에서 내 실력은 약 ${r10(e.r)}점 (±${r10(e.err)})`;
  const near = LEVELS.reduce((a, b) => (Math.abs(b.r - e.r) < Math.abs(a.r - e.r) ? b : a)).r;
  $("estD").textContent = !e.n ? "점수를 적고 대국을 끝내면, 승패로 AI의 표시 점수를 내 점수 기준으로 고쳐 보여 줍니다. 무르기나 힌트를 쓴 판은 빠집니다."
    : `${e.n}판 반영. 지금 비슷한 상대는 AI ${near}입니다. ` + (e.n < 20 ? "20판쯤 쌓일 때까지는 참고용으로 보세요." : "");
  $("recs").innerHTML = recs.slice(-5).reverse().map((r) => `<li><b class="${r.score === 1 ? "w" : ""}">${r.score === 1 ? "승" : r.score ? "무" : "패"}</b><span>AI ${+r.level}${r.rated ? "" : " (제외)"}</span><span class="sm">${new Date(+r.t).toLocaleDateString("ko-KR", { month: "short", day: "numeric" })}</span></li>`).join("");
  $("wipe").hidden = !recs.length;
  if (!G) $("opName").textContent = `AI ${level}`;
}
function setLevel(i) { level = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, i))].r; store.set("level", level); rating(); }
$("lv").min = 0; $("lv").max = LEVELS.length - 1; $("lv").step = 1;
$("lv").oninput = (e) => setLevel(+e.target.value);
$("lvDn").onclick = () => setLevel(+$("lv").value - 1); $("lvUp").onclick = () => setLevel(+$("lv").value + 1);
$("mine").value = mine ?? "";
$("mine").oninput = (e) => {
  const v = +e.target.value.replace(/\D/g, ""); mine = v >= 100 && v <= 3500 ? v : null; store.set("mine", mine);
  if (mine && !recs.length) setLevel(LEVELS.reduce((a, b, i) => (Math.abs(b.r - mine) < Math.abs(LEVELS[a].r - mine) ? i : a), 0)); else rating();
};
let wipeArmed = 0;
$("wipe").onclick = () => {
  if (Date.now() - wipeArmed > 3000) { wipeArmed = Date.now(); $("wipe").textContent = "한 번 더 누르면 지웁니다"; setTimeout(() => ($("wipe").textContent = "기록 지우기"), 3000); return; }
  recs = []; store.set("recs", recs); rating();
};
$("how").textContent = HOW;

rating(); draw(); aiTurn(); prepareOffline();
