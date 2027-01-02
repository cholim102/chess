import { Chess } from "./chess.js";
import { LEVELS, HOW } from "./levels.js";
import { PIECES } from "./pieces.js";
import { features, sayMine, sayAI, saySituation, situationDetail, setTone, T, josa, pros } from "./explain.js";
import { BOSSES, ZONES, perZone, FIRST, bossOf, pickStyled, pickLine } from "./boss.js";
import { face } from "./bossart.js";
import { RULES, COURSES, DRILLS, DETAIL, CHAPTERS, LINES } from "./learn.js";
import { KIND, BAD, judge, accuracy, winOf, explainStep, report, bookKey, grade as gradeWord } from "./review.js";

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
    ok: ["오프라인 가능", "비행기 모드에서도 같은 링크로 둘 수 있습니다."],
    fail: ["저장 안 됨", "저장을 끝내지 못했습니다. 인터넷이 될 때 새로고침하세요. 저장 공간이 부족해도 실패합니다."],
    never: ["온라인 전용", "이 주소에서는 브라우저가 오프라인 저장을 허용하지 않습니다. https 주소(예: GitHub Pages)에 올리면 됩니다."],
  }[offline];
  $("net").textContent = t[0]; $("net").className = offline === "ok" ? "ok" : "";
  $("offD").textContent = t[1]; $("bar").hidden = offline === "never" || offline === "ok";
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
    let cur = null, lines = [], chain = Promise.resolve();
    w.onerror = (e) => { sf = null; no(new Error(e.message || "Stockfish")); cur?.no(new Error("Stockfish")); };
    w.onmessage = ({ data }) => {
      const l = String(data);
      if (l === "uciok") {
        w.postMessage("setoption name Hash value 16");
        ok((fen, elo, go, multi = 1) => (chain = chain.catch(() => {}).then(() => new Promise((y, n) => {
          cur = { y, no: n }; lines = [];
          w.postMessage("setoption name MultiPV value " + multi);
          w.postMessage("setoption name UCI_LimitStrength value " + !!elo);
          if (elo) w.postMessage("setoption name UCI_Elo value " + elo);
          w.postMessage("position fen " + fen); w.postMessage(go);
        }))));
      } else if (l.startsWith("bestmove")) { cur?.y({ move: l.split(" ")[1], lines: lines.filter(Boolean) }); cur = null; }
      else if (l.startsWith("info") && l.includes(" pv ") && !l.includes("bound")) {
        const m = l.match(/ multipv (\d+) .*?score (cp|mate) (-?\d+).* pv (.+)$/);
        if (m) lines[m[1] - 1] = { [m[2]]: +m[3], pv: m[4].trim().split(" ").slice(0, 10) };
      }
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
        if (data.type === "ready") return ok((fen, prior, elo, temp, policy) => new Promise((y, n) => {
          const id = ++maiaId; maiaWait.set(id, { y, no: n });
          w.postMessage({ type: "move", id, fen, prior, elo, temp, policy });
        }));
        const p = maiaWait.get(data.id); maiaWait.delete(data.id);
        if (data.type === "move") p?.y(data.moves ?? data.uci);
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
async function aiMove(level, fen, prior, B, last) {
  const style = B?.style;
  if (G?.pr) return (await (await stockfish())(fen, 0, "go nodes 60000")).move;
  if (B?.sf) return (await (await stockfish())(fen, B.sf, `go depth ${sfDepth(B.sf)} nodes 50000`)).move;
  if (B?.pro) return pickLine(fen, (await (await stockfish())(fen, 0, `go nodes ${B.pro[0]}`, 5)).lines, B.pro[1], style, last);
  const L = LEVELS.find((x) => x.r === level) ?? LEVELS[0];
  if (L.e === "m") {
    const r = await (await maia3())(fen, prior, L.elo, L.t, !!style);
    return style ? pickStyled(fen, r, L.t, style, last) : r;
  }
  const go = await stockfish();
  return (await (L.elo ? go(fen, L.elo, `go depth ${sfDepth(L.elo)} nodes 50000`) : go(fen, 0, `go movetime ${G?.tc ? Math.round(Math.max(60, Math.min(1500, G.clk[chess.turn()] / 25))) : 1500}`))).move;
}

/* ---------- 대국 상태 ---------- */
const chess = new Chess();
let coachShown = Promise.resolve(); // 내 수의 평가가 화면에 나오면 끝나는 약속
let motion = store.get("motion", true), flies = [], shownT = null, lastSan = null, gameId = 0;
const waiting4 = [];
let G = store.get("game", null); // {moves, color, level, assisted, over}
let fens = [chess.fen()], view = 0, sel = null, flip = false, busy = 0, hintMv = null, token = 0;
let level = store.get("level", 1200), recs = store.get("recs", []), mine = store.get("mine", null);
if (!LEVELS.some((l) => l.r === level)) level = LEVELS.reduce((a, b) => (Math.abs(b.r - level) < Math.abs(a.r - level) ? b : a)).r;

const uciObj = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
function replay() {
  clearFly(); shownT = null; if (G) G.id = ++gameId;
  if (G?.start) chess.load(G.start); else chess.reset(); fens = [chess.fen()];
  for (const u of G?.moves ?? []) { chess.move(uciObj(u)); fens.push(chess.fen()); }
  view = fens.length - 1;
}
let held = G?.moves && !G.over ? G : null; // 두다 만 대국. 시작 화면에서 이어 둘 수 있음
G = null; replay();

let skin = store.get("skin", "soft"); if (!PIECES[skin]) skin = "soft";
let coachWant = store.get("coach", false), coach = coachWant, tc = store.get("tc", 0); if (![0, 1, 3, 5, 10].includes(tc)) tc = 0;
let R = null; // 경기 리뷰 {P: 국면별 엔진 계산, J: 수별 평가, line: 최선 수순 보기}
const NAME = { p: "폰", n: "나이트", b: "비숍", r: "룩", q: "퀸", k: "킹" };
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const study = (g) => !!(g && (g.pz || g.ln || g.pr || g.co || g.ls)); // 대국이 아닌 연습
const live = () => view === fens.length - 1;
const foe = (g) => bossOf(g?.boss)?.name ?? `AI ${+(g?.level ?? level)}`; // 상대 이름
const myTurn = () => G && !R && !G.pz?.wait && (!G.ls || G.ls.can) && !G.over && live() && chess.turn() === G.color;
/* ---------- 보스 도전 ---------- */
// 진행 기록 {id: {s: 얻은 별(1 승리, 2 도움 없이, 4 빠르게), l: 연속 패배 수, n: 도전 수}}
let prog = store.get("bosses", {}), mode = store.get("mode", "free"), bossWeak = false;
const star = (B) => prog[B.id]?.s ?? 0, stars = (s) => (s & 1) + ((s >> 1) & 1) + ((s >> 2) & 1);
const bossOpen = (B) => { const i = BOSSES.indexOf(B); return i === 0 || !!(star(BOSSES[i - 1]) & 1) || !!star(B) || !!prog[B.id]?.o; };
if (!store.get("bossV2", false)) { // 보스가 늘기 전에 이미 연 보스는 그대로 열어 둠
  FIRST.forEach((id, i) => { if (i && prog[FIRST[i - 1]]?.s & 1) (prog[id] ??= { s: 0, l: 0, n: 0 }).o = 1; }); store.set("bosses", prog); store.set("bossV2", true);
}
const nextUp = () => BOSSES.find((b) => bossOpen(b) && !star(b)) ?? BOSSES[0];
let bossSel = nextUp().id, bossZone = 0;
const pick = (id) => { bossSel = id; bossZone = Math.floor(BOSSES.indexOf(bossOf(id)) / perZone); };
pick(bossSel);
const SHUT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3M5.500 11h13v9h-13z"/></svg>';
const goals = (B) => [[1, "승리"], [2, "힌트·무르기 없이 승리"], [4, `${B.fast}수 안에 승리`]];
const starHtml = (s) => `<span class="st" role="img" aria-label="별 ${stars(s)}개">${[0, 1, 2].map((i) => `<i${i < stars(s) ? ' class="y"' : ""}>★</i>`).join("")}</span>`;
function setMode(m) { mode = m; store.set("mode", m); document.querySelectorAll("[name=mode]").forEach((x) => (x.checked = x.value === m)); }
function bossMenu() {
  const on = mode === "boss", pz = mode === "puzzle", lr = mode === "learn"; $("freeBox").hidden = $("coachBox").hidden = on || pz || lr; $("lnPick").hidden = !lr; $("start").hidden = lr; $("bossPick").hidden = !on; $("pzPick").hidden = !pz; $("colBox").hidden = $("times").hidden = pz || lr; $("start").disabled = false; $("start").textContent = "새 대국 시작";
  $("pzMiss").hidden = true;
  if (pz) return pzMenu();
  if (lr) return lnMenu();
  if (!on) return;
  const all = BOSSES.filter((b) => !b.secret || bossOpen(b)), list = all.filter((b) => Math.floor(BOSSES.indexOf(b) / perZone) === bossZone), B = bossOf(bossSel), open = bossOpen(B), P = prog[B.id] ?? {};
  $("bossAll").textContent = `${BOSSES.filter((b) => !b.secret && star(b) & 1).length}/${BOSSES.length - 1} 격파 · 별 ${all.reduce((a, b) => a + stars(star(b)), 0)}개`;
  $("zones").innerHTML = ZONES.map((z, i) => `<label><input type="radio" name="zone" value="${i}"${i === bossZone ? " checked" : ""}><span>${z}</span></label>`).join("");
  $("bossGrid").innerHTML = list.map((b) => { const o = bossOpen(b); return `<button data-b="${b.id}" class="${o ? "" : "no"}" aria-pressed="${b.id === B.id}" aria-label="${o ? `${b.name}, 별 ${stars(star(b))}개` : "아직 만나지 못한 보스"}">${face(b.id, star(b) & 1 ? "ko" : "normal")}<b>${o ? b.name : SHUT}</b>${o ? starHtml(star(b)) : ""}</button>`; }).join("");
  $("bossInfo").innerHTML = open
    ? `<b>${B.name}</b> <span class="sm">${B.title}</span><p class="sm">${B.r ? `실력 약 ${B.r} · ` : ""}${B.habit}</p><ul>${goals(B).map(([k, t]) => `<li class="${(P.s ?? 0) & k ? "y" : ""}">★ ${t}</li>`).join("")}</ul>`
    : `<b>???</b><p class="sm">앞의 보스를 쓰러뜨리면 만날 수 있습니다.</p>`;
  const w = open && (P.l ?? 0) >= 2 && !(P.s & 1) && B.weak !== B.base; if (!w) bossWeak = false;
  $("weakBox").hidden = !w; $("weak").checked = bossWeak;
  $("start").disabled = !open; $("start").textContent = open ? `${B.name}에게 도전` : "아직 잠겨 있습니다";
}
$("bossGrid").onclick = (e) => { const b = e.target.closest("[data-b]")?.dataset.b; if (b) { bossSel = b; bossWeak = false; bossMenu(); $("bossGrid").querySelector(`[data-b=${b}]`).focus({ preventScroll: true }); } };
$("zones").onchange = (e) => { bossZone = +e.target.value; const z = BOSSES.slice(bossZone * perZone, (bossZone + 1) * perZone); bossSel = (z.find((b) => bossOpen(b) && !star(b)) ?? z[0]).id; bossWeak = false; bossMenu(); $("zones").querySelector(":checked").focus({ preventScroll: true }); };
$("weak").onchange = (e) => { bossWeak = e.target.checked; };
document.querySelectorAll("[name=mode]").forEach((x) => (x.onchange = () => { setMode(x.value); lnView = null; if (mode === "boss") pick(nextUp().id); draw(); }));
setMode(mode);

// 체력: 남은 기물 점수 + 킹 10. 체크메이트면 0
const MAXHP = 49;
const hpOf = (p, c) => (p.isCheckmate() && p.turn() === c ? 0 : p.board().flat().reduce((a, x) => a + (x?.color === c ? VAL[x.type] : 0), 10));
let shownHp = null, mood = "normal", bossTok = 0, lastSay = "";
function setFace(m) { mood = m; const f = $("bFace"), k = G.boss + m; if (f.memo !== k) { f.memo = k; f.innerHTML = face(G.boss, m); } }
function hurt(box, bar, d) {
  if (!motion || matchMedia("(prefers-reduced-motion:reduce)").matches) return;
  const t = document.createElement("span"); t.className = "dmg" + (d > 0 ? " up" : ""); t.textContent = d > 0 ? `+${d}` : `−${-d}`; box.append(t);
  const big = d <= -5; t.animate([{ transform: "translateY(8px) scale(.5)", opacity: 0 }, { transform: `translateY(-4px) scale(${big ? 1.5 : 1.2})`, opacity: 1, offset: 0.2 }, { transform: "translateY(-8px) scale(1)", opacity: 1, offset: 0.7 }, { transform: "translateY(-22px)", opacity: 0 }], { duration: 1200, fill: "both" }); setTimeout(() => t.remove(), 1250);
  if (d < 0) bar.animate([0, -7, 7, -5, 5, -2, 0].map((x) => ({ transform: `translateX(${big ? x * 1.5 : x}px)` })), { duration: 380 });
}
function bossPaint(pos) {
  if (!G?.boss || R) { shownHp = null; return; }
  const B = bossOf(G.boss), info = busy && !G.over ? waiting() : G.weak ? "약하게 도전" : ""; if ($("bName").textContent !== B.name) $("bName").textContent = B.name; if ($("bInfo").textContent !== info) $("bInfo").textContent = info; setFace(mood);
  if (flies.length) return; // 말이 닿은 뒤에 체력이 줄어듭니다
  const op = G.color === "w" ? "b" : "w", now = { id: G.id, n: view }; now.op = hpOf(pos, op); now.me = hpOf(pos, G.color);
  if (G.over && live()) { if (G.score === 1) now.op = 0; if (G.score === 0) now.me = 0; }
  const was = shownHp; shownHp = now;
  if (was && was.op === now.op && was.me === now.me && was.id === now.id) return;
  for (const [k, bar, num] of [["op", "bHp", "bHpN"], ["me", "myHp", "myHpN"]]) {
    const v = now[k]; $(bar).firstElementChild.style.width = Math.min(100, (100 * v) / MAXHP) + "%"; $(bar).classList.toggle("low", v <= 20); $(num).textContent = v; $(bar).setAttribute("aria-label", `${k === "op" ? "보스" : "내"} 체력 ${v}`);
    if (was?.id === now.id && now.n === was.n + 1 && v !== was[k]) hurt($(bar).parentElement, k === "op" ? $("bFace") : $(bar), v - was[k]);
  }
}
// 보스의 표정과 한마디
async function bossSay() {
  const my = ++bossTok; if (!G?.boss || R) return;
  const B = bossOf(G.boss), n = G.moves.length; let k = "", m = "normal";
  if (G.over) { k = G.score === 1 ? "lose" : G.score ? "draw" : "win"; m = G.score === 1 ? "ko" : G.score ? "normal" : "happy"; }
  else if (!n || !lastSay || lastSay.id !== G.id) k = (prog[B.id]?.l ?? 0) > 0 || star(B) ? "again" : "intro";
  else {
    const san = chess.history().at(-1), mine = chess.turn() !== G.color, cap = san.includes("x"), chk = san.includes("+");
    k = mine ? (chk ? "inCheck" : cap ? "hit" : "") : chk ? "check" : cap ? "took" : ""; m = mine ? (chk || cap ? "hurt" : "normal") : cap || chk ? "happy" : "normal";
  }
  await settled(); if (my !== bossTok || !G?.boss) return;
  setFace(m); if (!k) return;
  const L = B.say[k], old = lastSay?.t, t = L.length > 1 ? L.filter((x) => x !== old)[Math.floor(Math.random() * (L.length - (L.includes(old) ? 1 : 0)))] : L[0];
  lastSay = { id: G.id, t }; const p = $("bSay"); p.textContent = t; if (motion) p.animate([{ transform: "scale(.94)", opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: 180 });
}
function bossEnd(score, why) {
  const B = bossOf(G.boss), P = (prog[B.id] ??= { s: 0, l: 0, n: 0 }), mv = Math.ceil((G.moves.length + (G.color === "w" ? 0 : -1)) / 2), had = P.s, first = !(had & 1);
  P.n++; if (score === 1) { P.l = 0; G.won = 1 | (!G.weak && !G.assisted ? 2 : 0) | (!G.weak && mv <= B.fast ? 4 : 0); P.s |= G.won; } else { P.l++; G.won = 0; }
  const nx = BOSSES[BOSSES.indexOf(B) + 1]; G.fresh = P.s & ~had; G.next = score === 1 && first && nx ? nx.id : null;
  store.set("bosses", prog);
  G.over = { text: score === 1 ? `${josa(B.name, "을/를")} 쓰러뜨렸습니다` : score ? `${josa(B.name, "과/와")} 비겼습니다` : `${B.name}에게 졌습니다`,
    detail: `${why}, 내 수 ${mv}번.` + (G.next ? (nx.secret ? " 숨어 있던 보스가 나타났습니다!" : " 새 보스가 열렸습니다!") : "") + (score !== 1 && P.l >= 2 && first && B.weak !== B.base ? " 보스 화면에서 ‘약하게 도전’을 켤 수 있습니다." : "") + (score === 1 && G.weak ? " 약하게 도전한 판이라 별은 1개까지입니다." : "") };
}
function bossResult() {
  const B = bossOf(G.boss); $("resB").hidden = !B; $("change").textContent = B ? "보스 고르기" : "상대 바꾸기"; $("again").textContent = B ? "다시 도전" : "다시 두기";
  const nx = B && G.score === 1 ? bossOf(G.next) ?? BOSSES[BOSSES.indexOf(B) + 1] : null; $("nextB").hidden = !nx; $("review").classList.toggle("go", !nx);
  if (!B) return;
  if (nx) { $("nextB").textContent = `다음 보스: ${nx.name}`; $("nextB").onclick = () => { home(); pick(nx.id); bossWeak = false; bossMenu(); }; }
  const key = G.id + "r"; if ($("resB").memo === key) return; $("resB").memo = key;
  $("resB").innerHTML = goals(B).map(([k, t]) => `<div class="${prog[B.id]?.s & k ? "y" : ""}"><i>★</i>${t}</div>`).join("");
  if (motion) [...$("resB").querySelectorAll("i")].forEach((e, i) => { if (G.fresh & (1 << i)) e.animate([{ transform: "scale(0) rotate(-90deg)" }, { transform: "scale(1.7) rotate(12deg)", offset: 0.6 }, { transform: "none" }], { duration: 480, delay: 350 + i * 260, fill: "backwards", easing: "ease-out" }); });
}

// 기물 SVG에는 그림자 효과가 있어 그릴 때마다 무겁습니다. 한 번만 비트맵으로 바꿔 두고 씁니다.
const sprites = {};
async function rasterize(k) {
  if (sprites[k]) return;
  try {
    const size = Math.min(192, Math.ceil((Math.min(innerWidth, 620) / 8) * Math.min(devicePixelRatio || 1, 3) * 1.1)), set = {};
    await Promise.all(Object.entries(PIECES[k]).map(async ([id, src]) => {
      const im = new Image(); im.src = src; await im.decode();
      const c = document.createElement("canvas"); c.width = c.height = size; c.getContext("2d").drawImage(im, 0, 0, size, size);
      const blob = await new Promise((r) => c.toBlob(r)); set[id] = URL.createObjectURL(blob);
      const warm = new Image(); warm.src = set[id]; await warm.decode();
    }));
    sprites[k] = set; draw();
  } catch {} // 실패하면 원래 SVG를 그대로 씀
}
const src = (p) => (sprites[skin] ?? PIECES[skin])[p.color + p.type];
const img = (p) => `<img src="${src(p)}" alt="" draggable="false">`;

const board = $("board"), cells = [];
let down = null, ghost = null, dragged = false;
for (let i = 0; i < 64; i++) { const b = document.createElement("button"); b.className = "sq"; board.append(b); cells.push(b); }
const arrows = document.createElement("div"); arrows.id = "arrows"; board.append(arrows);

/* 말이 판 위를 미끄러져 움직이는 효과. 도착할 때까지 도착 칸에는 원래 있던 말(잡히는 말)을 보여 줍니다. */
const cellOf = (s) => cells.find((c) => c.dataset.s === s);
function clearFly() { for (const f of flies) f.el.remove(); flies = []; for (const r of waiting4.splice(0)) r(); }
const tick = () => new Promise((r) => setTimeout(r, 0)); // 화면이 먼저 반응하도록 잠깐 양보
const settled = () => (flies.length ? new Promise((r) => waiting4.push(r)) : Promise.resolve()); // 말이 멈춘 뒤에 무거운 일을 하기 위함
function fly(piece, from, to, cap, start) { // start: 끌던 손가락 위치에서 시작할 때의 좌표
  const el = document.createElement("div"), f = { to, cap, el }, w = board.clientWidth / 8, B = board.getBoundingClientRect(), b = cellOf(to).getBoundingClientRect(), a = start ?? cellOf(from).getBoundingClientRect();
  const x = b.x - B.x, y = b.y - B.y, dx = a.x - b.x, dy = a.y - b.y, d = Math.hypot(dx, dy) / w;
  el.className = "fly"; el.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${w}px`; el.innerHTML = img(piece); board.append(el); flies.push(f);
  const ms = start ? 200 : Math.min(560, 270 + d * 50);
  el.animate([{ transform: `translate(${dx}px,${dy}px) scale(1)` }, { transform: `translate(${dx * 0.5}px,${dy * 0.5}px) scale(1.14)`, offset: 0.5 }, { transform: "none" }], { duration: ms, easing: "cubic-bezier(.4,0,.3,1)" });
  setTimeout(() => { if (!flies.includes(f)) return; flies = flies.filter((q) => q !== f); paintBoard(); el.remove(); if (!flies.length) for (const r of waiting4.splice(0)) r(); }, ms);
}
// 수 하나를 움직임으로 보여 줌. back이면 거꾸로 되돌림. skip이면 끌어서 이미 옮긴 말은 빼고 룩만
function slide(before, u, back, skip) {
  if (!motion) return;
  const c = new Chess(before), m = c.move(uciObj(u)), p = { color: m.color, type: m.piece };
  if (!skip) back ? fly(p, m.to, m.from) : fly(p, m.from, m.to, m.captured && !m.isEnPassant() ? { color: m.color === "w" ? "b" : "w", type: m.captured } : null);
  if (m.san.startsWith("O-O")) { const r = m.from[1], [a, b] = m.san.startsWith("O-O-O") ? ["a" + r, "d" + r] : ["h" + r, "f" + r], k = { color: m.color, type: "r" }; back ? fly(k, b, a) : fly(k, a, b); }
}
// anim: {before, uci, back, skip}의 목록
function draw(anim) {
  if (anim?.length) { clearFly(); paintBoard(); for (const x of anim) slide(x.before, x.uci, x.back, x.skip); }
  paint();
}
/* 평가 아이콘이 튀어나오는 효과: 아이콘이 통통 튀고, 고리가 퍼지고, 이름표가 떠오름 */
let shownBadge = "";
function pop(sq, kind) {
  if (!motion) return;
  const cell = cellOf(sq), em = cell.querySelector("em"), [name, , col] = KIND[kind] ?? PZK[kind], w = board.clientWidth / 8, B = board.getBoundingClientRect(), c = cell.getBoundingClientRect(), x = c.x - B.x + w / 2, y = c.y - B.y + w / 2;
  const bad = ["mistake", "miss", "blunder", "pzno"].includes(kind), star = ["brilliant", "great", "pzok"].includes(kind), big = bad || star || kind === "inaccuracy";
  const add = (cls, css) => { const e = document.createElement("div"); e.className = "fx " + cls; e.style.cssText = css; board.append(e); return e; };
  const run = (e, frames, o) => { const a = e.animate(frames, o); a.onfinish = () => e.remove(); setTimeout(() => e.remove(), (o.duration ?? 0) + (o.delay ?? 0) + 200); };
  em?.animate([{ transform: "scale(0) rotate(-40deg)" }, { transform: `scale(${big ? 1.7 : 1.4}) rotate(10deg)`, offset: 0.45 }, { transform: "scale(.88) rotate(-4deg)", offset: 0.7 }, { transform: "scale(1.08)", offset: 0.86 }, { transform: "none" }], { duration: big ? 560 : 420, easing: "ease-out" });
  if (kind === "blunder" || kind === "mistake" || kind === "pzno") cell.querySelector("img")?.animate([0, -5, 5, -4, 4, -2, 0].map((d) => ({ transform: `translateX(${d}%) rotate(${d * 0.9}deg)` })), { duration: 420, delay: 120 });
  for (let i = 0; i < (big ? 2 : 1); i++) run(add("ring", `left:${x - w / 2}px;top:${y - w / 2}px;width:${w}px;height:${w}px;border-color:${col}`), [{ transform: "scale(.5)", opacity: 0.95 }, { transform: `scale(${big ? 2.1 : 1.5})`, opacity: 0 }], { duration: 620, delay: i * 170, easing: "ease-out", fill: "both" });
  if (star) for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.283, d = w * (1.1 + (i % 3) * 0.25); run(add("spark", `left:${x - 4}px;top:${y - 4}px;background:${i % 2 ? col : "#ffd25e"}`), [{ transform: "none", opacity: 1 }, { transform: `translate(${Math.cos(a) * d}px,${Math.sin(a) * d}px) scale(.3)`, opacity: 0 }], { duration: 760, easing: "cubic-bezier(.1,.7,.3,1)", fill: "both" }); }
  if (!R) { // 리뷰에서는 아래 카드에 이름이 있으므로 대국 중에만
    const t = add("tag", `background:${col}`); t.textContent = name;
    const tw = t.offsetWidth, up = y > w * 1.9; t.style.left = Math.max(4, Math.min(board.clientWidth - tw - 4, x - tw / 2)) + "px"; t.style.top = (up ? y - w * 0.84 - t.offsetHeight : y + w * 0.62) + "px"; const s = up ? 1 : -1;
    run(t, [{ transform: `translateY(${14 * s}px) scale(.5)`, opacity: 0 }, { transform: `translateY(${-3 * s}px) scale(1.1)`, opacity: 1, offset: 0.13 }, { transform: "none", opacity: 1, offset: 0.2 }, { transform: "none", opacity: 1, offset: 0.82 }, { transform: `translateY(${-8 * s}px)`, opacity: 0 }], { duration: big ? 1700 : 1250, fill: "both" });
  }
}
function paint() { paintBoard(); panels(); }
function paintBoard() {
  showClock();
  document.body.classList.toggle("play", !!G && !R); document.body.classList.toggle("over", !!G?.over);
  document.body.classList.toggle("rv", !!R); document.body.classList.toggle("rep", R?.tab === "rep");
  const line = R?.line, pos = line ? new Chess(line.fens[line.k]) : live() ? chess : new Chess(fens[view]);
  const rev = (G?.color === "b") !== flip;
  const last = line ? (line.k ? uciObj(line.pv[line.k - 1]) : null) : view > 0 && G ? uciObj(G.moves[view - 1]) : null;
  const j = line || !view ? null : R ? R.J[view - 1] : coach && coachJ[view - 1]?.key === fens[view] && (view % 2 === 1) === (G.color === "w") ? coachJ[view - 1].j : null;
  let bj = j, bs = j ? last.to : null, bi = view - 1; // 표시할 평가, 칸, 몇 번째 수
  if (!bj && coach && G && !R && live() && view > 1 && coachJ[view - 2]?.key === fens[view - 1]) { const t = G.moves[view - 2].slice(2, 4); if (pos.get(t)?.color === G.color) { bj = coachJ[view - 2].j; bs = t; bi = view - 2; } }
  const pm = (G?.pz ?? G?.ln ?? G?.ls)?.mark; if (pm && pm.n === view) { bj = { kind: pm.k }; bs = pm.s; bi = view; }
  const kd = bj && (KIND[bj.kind] ?? PZK[bj.kind]), badge = bj ? { s: bs, col: kd[2], html: `<em style="background:${kd[2]}">${kd[1]}</em>` } : null;
  if (j) board.style.setProperty("--mark", KIND[j.kind][2]); else board.style.removeProperty("--mark");
  const arr = G?.ls && !R ? (flies.length ? "" : (view ? [] : lsPage().a ?? []).map((a) => arrow(a, rev, "#3f7fc0")).join("") + (G.ls.help && myTurn() ? arrow(G.ls.help, rev, "#2f8f86") : "")) : G?.ln?.arrow && live() && !flies.length && myTurn() ? arrow(G.ln.arrow, rev, "#2f8f86") : !j || !R ? "" : (j.d.better ? arrow(j.bestUci, rev, "#2f9468") : "") + (j.bad && R.P[view]?.lines ? arrow(R.P[view].lines[0].pv[0], rev, "#d0503f") : "");
  if (arrows.memo !== arr) arrows.innerHTML = arrows.memo = arr;
  const legal = sel ? chess.moves({ square: sel, verbose: true }) : [];
  const chk = pos.inCheck() ? pos.turn() : null;
  let bal = 0;
  cells.forEach((c, i) => {
    const f = rev ? 7 - (i % 8) : i % 8, r = rev ? (i >> 3) + 1 : 8 - (i >> 3);
    const s = "abcdefgh"[f] + r, p = pos.get(s), t = legal.find((m) => m.to === s);
    if (p) bal += p.color === "w" ? VAL[p.type] : -VAL[p.type];
    const cls = "sq" + ((f + r) % 2 ? " d" : "") + (last && (last.from === s || last.to === s) ? " last" : "") + (sel === s ? " sel" : "") +
      (hintMv && (hintMv.from === s || hintMv.to === s) ? " hint" : "") + (G?.ls && !R && !view && lsPage().h?.includes(s) ? " hl" : "") + (t ? " to" + (p || t.isEnPassant?.() ? " cap" : "") : "") + (p?.type === "k" && p.color === chk ? " chk" : "") + (ghost && down?.s === s ? " drag" : "") + (badge?.s === s ? " bd" + (i % 8 === 7 ? " er" : "") + (i < 8 ? " et" : "") : "");
    const fl = flies.find((x) => x.to === s);
    const html = (fl ? (fl.cap ? img(fl.cap) : "") : p ? img(p) : "") + (badge?.s === s && !fl ? badge.html : "") + (i % 8 === 0 ? `<i class="r">${r}</i>` : "") + (i > 55 ? `<i class="f">${"abcdefgh"[f]}</i>` : "");
    const o = c.memo ?? (c.memo = {});
    if (o.s !== s) { o.s = s; c.dataset.s = s; }
    if (o.cls !== cls) { o.cls = cls; c.className = cls; }
    if (o.html !== html) { o.html = html; c.innerHTML = html; }
    const label = s + (p ? ` ${p.color === "w" ? "흰" : "검은"} ${NAME[p.type]}` : " 빈칸") + (t ? ", 이동 가능" : "");
    if (o.label !== label) { o.label = label; c.setAttribute("aria-label", label); }
  });
  const bk = badge ? `${bi}${bj.kind}${G.id}${!!R}` : "";
  if (!badge) shownBadge = ""; else if (bk !== shownBadge && !flies.some((x) => x.to === bs)) { shownBadge = bk; pop(bs, bj.kind); }
  const me = G?.color === "b" ? -bal : bal;
  $("myInfo").textContent = me > 0 ? `기물 +${me}` : "";
  const think = busy && G && !G.over;
  $("opName").textContent = foe(G);
  bossPaint(pos);
  $("opInfo").textContent = R ? "" : think ? waiting() : me < 0 ? `기물 +${-me}` : "";
  $("turn").textContent = !G ? "상대를 고르세요" : G.over && live() ? "대국 종료" : !live() ? "지난 수를 보는 중" : chess.turn() === G.color ? (chk ? "체크입니다. 내 차례" : "내 차례") : "상대 차례";
}
function arrow(u, rev, col) { // 초록: 더 좋은 수, 빨강: 상대의 응수
  const xy = (s) => { const f = s.charCodeAt(0) - 97, r = +s[1] - 1; return rev ? [7.5 - f, r + 0.5] : [f + 0.5, 7.5 - r]; };
  const [x, y] = xy(u.slice(0, 2)), [X, Y] = xy(u.slice(2, 4)), n = Math.hypot(X - x, Y - y), a = (X - x) / n, b = (Y - y) / n;
  const hx = X - a * 0.42, hy = Y - b * 0.42;
  return `<svg viewBox="0 0 8 8"><path d="M${x + a * 0.25} ${y + b * 0.25}L${hx} ${hy}" stroke-width=".16" style="stroke:${col}"/><path d="M${X - a * 0.08} ${Y - b * 0.08}L${hx - b * 0.24} ${hy + a * 0.24}L${hx + b * 0.24} ${hy - a * 0.24}Z" style="stroke:none;fill:${col}"/></svg>`;
}
function waiting() {
  const L = LEVELS.find((x) => x.r === G.level);
  const need = L?.e === "m" ? ["ort-wasm-simd-threaded.wasm", "maia3_5m.onnx"] : [];
  const h = need.reduce((a, f) => a + (got[f] || 0), 0), t = need.reduce((a, f) => a + BIG[f], 0);
  return t && h < t ? `AI 내려받는 중 ${Math.floor((100 * h) / t)}%` : "생각 중";
}
setInterval(() => { if (busy && G && !G.over) { $("opInfo").textContent = waiting(); const t = $("typing"); if (t && waiting() !== "생각 중") t.textContent = waiting(); } }, 400);

let shownMoves = "", shownR = false;
function panels() {
  $("setup").hidden = !!G; $("game").hidden = !G;
  $("resume").hidden = !held; if (held) $("resume").textContent = `두던 대국 이어서 두기 · ${foe(held)}${held.tc ? ` · ${clkText(held.clk[held.color])} 남음` : ""}`;
  $("bossBox").hidden = !G?.boss || !!R; document.body.classList.toggle("bf", !!G?.boss && !R); document.body.classList.toggle("bm", !G && mode !== "free"); document.body.classList.toggle("pz", study(G) && !R); document.body.classList.toggle("co", !!G?.co); if (!G) bossMenu();
  $("ev").hidden = !R; $("coach").hidden = !coach || !G || !!R; document.body.classList.toggle("ch", coach && !!G && !R);
  $("pzTop").hidden = $("pzCard").hidden = !G?.pz; document.querySelector(".mv").hidden = !!(G?.pz || G?.ln || G?.co || G?.ls) && !(G.over && !G.co && !G.ls);
  $("lnTop").hidden = $("lnCard").hidden = !(G?.ln || G?.pr || G?.co || G?.ls) || !!R; document.body.classList.toggle("les", !!G?.ls);
  if (!G) return;
  if (G.pz) pzPanel(); else if (study(G) && !R) lnPanel();
  $("res").hidden = !G.over || !!R || study(G); $("tools").hidden = !!R || !!G.over || (study(G) && !G.pr); $("revCard").hidden = !R;
  if (G.over && !study(G)) { $("resT").textContent = G.over.text; $("resD").textContent = G.over.detail; bossResult(); }
  $("undo").disabled = !!G.over || G.moves.length < (G.color === (G.start?.split(" ")[1] ?? "w") ? 1 : 2);
  $("hint").disabled = !myTurn() || !!busy; $("resign").disabled = !!G.over;
  $("pv").disabled = view === 0; $("nx").disabled = live();
  if (R) drawReview();
  const key = G.moves.join() + view + (R ? "r" + R.J.length + !!R.deep : "");
  if (key !== shownMoves) {
    const o = G.start?.split(" ")[1] === "b" ? 1 : 0, box = $("moves"), old = box.querySelectorAll("button"), grow = !R && !shownR && live() && old.length && old.length === G.moves.length - 1 && shownT === G.id;
    shownMoves = key; shownR = !!R; shownT = G.id;
    if (grow) {
      const n = old.length; box.querySelector(".on")?.classList.remove("on");
      if (n % 2 === 0) { const e = document.createElement("span"); e.textContent = `${n / 2 + 1}.`; box.append(e); }
      const e = document.createElement("button"); e.dataset.i = n + 1; e.className = "on"; e.textContent = lastSan ?? chess.history().at(-1); box.append(e); box.scrollLeft = 1e6; return;
    }
    const san = chess.history();
    $("moves").innerHTML = san.length ? san.map((m, i) => ((i + o) % 2 ? (i || !o ? "" : "<span>1…</span>") : `<span>${(i + o) / 2 + 1}.</span>`) + `<button data-i="${i + 1}"${view === i + 1 ? ' class="on"' : ""}>${R?.J[i] && [...BAD, "brilliant", "great"].includes(R.J[i].kind) ? `<em style="background:${KIND[R.J[i].kind][2]}">${KIND[R.J[i].kind][1]}</em>` : ""}${m}</button>`).join("") : "<span>아직 둔 수가 없습니다</span>";
    const on = $("moves").querySelector(".on");
    $("moves").scrollLeft = on ? on.offsetLeft - $("moves").offsetLeft - $("moves").clientWidth / 2 : 0;
  }
}

const saveG = () => store.set("game", G && !G.over && !study(G) ? G : held);
// 리뷰용 기보 보관(최근 30판)
let games = store.get("games", []);
function keepGame(P) {
  let g = games.find((x) => x.t === G.t);
  if (!g) games.push((g = { t: G.t, moves: [...G.moves], color: G.color, level: G.level, boss: G.boss, over: G.over, score: G.score, tc: G.tc }));
  if (P) g.P = P;
  games = games.slice(-30); store.set("games", games);
}
function fail(e) {
  busy = 0; const box = $("err"); box.hidden = false;
  box.innerHTML = `<div></div><button id="retry" style="margin-top:8px;background:var(--card)">다시 시도</button>`;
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
  if (G.pr) return prEnd(score, why);
  const t = score === 1 ? "이겼습니다" : score ? "비겼습니다" : "졌습니다";
  const rated = !G.boss && !G.from && !G.assisted && (G.moves.length >= 10 || chess.isCheckmate());
  G.over = { text: t, detail: `${why}. ` + (rated ? "점수 보정에 반영했습니다." : G.from ? "배운 오프닝에서 이어 둔 판이라 점수 보정에는 넣지 않았습니다." : G.assisted ? "코치, 무르기, 힌트를 쓴 판이라 점수 보정에는 넣지 않았습니다." : "너무 짧아 점수 보정에는 넣지 않았습니다.") };
  G.t = Date.now(); G.score = score;
  if (G.boss) bossEnd(score, why);
  recs.push({ t: G.t, level: G.level, boss: G.boss, score, rated }); store.set("recs", recs); keepGame(); saveG(); rating();
}

function play(uci, dropped) {
  settleClock();
  lastSan = chess.move(uciObj(uci)).san; G.moves.push(uci); fens.push(chess.fen()); if (G.tc) (G.ch ??= []).push({ ...G.clk });
  view = fens.length - 1; sel = null; hintMv = null;
  if (!endCheck() && G.pr) prCheck(); saveG(); draw([{ before: fens[view - 1], uci, skip: dropped }]); coachSay(); bossSay();
}
async function aiTurn() {
  if (!G || G.over || chess.turn() === G.color) return;
  const my = ++token; busy = my; draw();
  const t0 = performance.now();
  try {
    await settled(); if (my !== token) return;
    const u = await aiMove(G.level, chess.fen(), fens.slice(-8, -1), G.weak ? { style: bossOf(G.boss).style } : bossOf(G.boss), G.moves.at(-1));
    if (coach) { const cap = G.tc ? Math.min(4000, G.clk[chess.turn()] / 10) : 4000; await Promise.race([coachShown, sleep(cap)]); await sleep(G.tc ? Math.min(600, cap) : 850); }
    if (my !== token) return;
    await sleep(Math.max(0, (G.tc ? thinkTime() : 800) - (performance.now() - t0)));
    if (my !== token) return;
    busy = 0; play(u);
  } catch (e) { if (my === token) fail(e); }
}
function human(from, to) {
  const ms = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!ms.length) return false;
  const act = (u, d) => { if (G.pz) pzMove(u, d); else if (G.ln) lnMove(u, d); else if (G.ls) lsMove(u, d); else { play(u, d); aiTurn(); } };
  if (!ms[0].promotion) { act(from + to, dragged); return true; }
  const d = document.createElement("div"); d.id = "promo";
  d.innerHTML = `<div role="dialog" aria-label="승격할 말 고르기">${["q", "n", "r", "b"].map((t) => `<button data-p="${t}" aria-label="${NAME[t]}">${img({ color: G.color, type: t })}</button>`).join("")}</div>`;
  d.onpointerdown = (e) => e.stopPropagation(); d.onpointerup = (e) => e.stopPropagation();
  const born = performance.now(); // 방금 누른 손가락의 클릭이 창을 닫지 않게 함
  d.onclick = (e) => { e.stopPropagation(); if (performance.now() - born < 350) return; const p = e.target.closest("[data-p]")?.dataset.p; d.remove(); sel = null; if (p) act(from + to + p); else draw(); };
  board.append(d); d.querySelector("button").focus();
  return true;
}

/* ---------- 체스 시계 ---------- */
// 백이 첫 수를 두면 시계가 돌기 시작하고, 둘 차례인 쪽의 시간만 줄어듭니다.
let clkAt = 0;
const clkOn = () => !!(G?.tc && !G.over && !R && G.moves.length && !(busy && waiting() !== "생각 중")); // AI 파일을 내려받는 동안은 멈춤
function settleClock() { const now = performance.now(); if (clkAt && clkOn()) G.clk[chess.turn()] -= now - clkAt; clkAt = now; }
const clkText = (ms) => { const t = Math.max(0, ms); return t < 20000 ? (Math.floor(t / 100) / 10).toFixed(1) : `${Math.floor(Math.ceil(t / 1000) / 60)}:${String(Math.ceil(t / 1000) % 60).padStart(2, "0")}`; };
const clkEls = [["opClk", "copClk", "bClk"], ["myClk", "cmyClk"]];
function showClock() {
  const on = !!(G?.tc && !R);
  clkEls.forEach((ids, i) => {
    const side = on ? (i ? G.color : G.color === "w" ? "b" : "w") : "w", ms = on ? G.clk[side] : 0, text = on ? clkText(ms) : "", run = on && !G.over && G.moves.length > 0 && chess.turn() === side;
    const cls = "clk" + (run ? " run" : "") + (on && ms < 20000 && !G.over ? " low" : "");
    for (const id of ids) { const e = $(id); if (e.hidden === on) e.hidden = !on; if (e.textContent !== text) e.textContent = text; if (e.className !== cls) e.className = cls; }
  });
}
function flagFall(side) {
  const win = side === "w" ? "b" : "w", bare = chess.board().flat().every((p) => !p || p.color !== win || p.type === "k");
  token++; busy = 0; G.clk[side] = 0; sel = hintMv = null; ghost?.remove(); ghost = down = null; $("promo")?.remove();
  if (bare) finish(0.5, side === G.color ? "내 시간이 끝났지만 상대에게 킹만 남음" : "상대 시간이 끝났지만 나에게 킹만 남음"); else finish(side === G.color ? 0 : 1, side === G.color ? "내 시간 초과" : "상대 시간 초과");
  draw(); coachSay(); bossSay();
}
setInterval(() => { if (!G?.tc) return; if (!document.hidden) settleClock(); showClock(); if (clkOn() && G.clk[chess.turn()] <= 0) flagFall(chess.turn()); }, 100);
document.addEventListener("visibilitychange", () => { // 앱을 벗어나면 멈추고 저장
  if (document.hidden) { settleClock(); clkAt = 0; if (G && !G.over) saveG(); } else clkAt = performance.now();
});
// AI가 이번 수에 쓸 시간(ms). 남은 시간이 적으면 빨리 둠
function thinkTime() {
  const rem = G.clk[chess.turn()], base = { 1: 900, 3: 1700, 5: 2400, 10: 3400 }[G.tc] ?? 2000, open = G.moves.length < 12 ? 0.55 : 1;
  return Math.max(200, Math.min(base * open * (0.4 + Math.random() * 1.4), rem / 14));
}

/* ---------- 입력: 누르기와 끌기 ---------- */
const at = (e) => document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.classList?.contains("sq"))?.dataset.s;
function tap(s) { // 한 번 눌렀을 때
  if (!myTurn() || !s) return;
  const p = chess.get(s);
  if (sel && sel !== s && human(sel, s)) return;
  sel = p?.color === G.color && sel !== s ? s : null; draw();
}
board.addEventListener("pointerdown", (e) => {
  if (G?.co) { if (!e.button) coTap(at(e)); return; }
  if (e.button || !myTurn()) return;
  const s = at(e), p = s && chess.get(s); dragged = false;
  down = { s, x: e.clientX, y: e.clientY, was: sel, own: p?.color === G.color, p, id: e.pointerId };
  if (down.own && sel !== s) { sel = s; draw(); }
});
addEventListener("pointermove", (e) => {
  if (!down?.own || e.pointerId !== down.id) return;
  if (!ghost && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 7) {
    ghost = document.createElement("div"); ghost.id = "ghost"; const w = board.clientWidth / 8;
    ghost.innerHTML = img(down.p); ghost.style.width = ghost.style.height = w + "px"; document.body.append(ghost);
    paintBoard();
  }
  if (ghost) { ghost.style.left = e.clientX + "px"; ghost.style.top = e.clientY + "px"; }
});
addEventListener("pointerup", (e) => {
  if (!down || e.pointerId !== down.id) return;
  const d = down, s = at(e); down = null;
  if (ghost) {
    const q = ghost.getBoundingClientRect(), w = board.clientWidth / 8, start = { x: q.x + (q.width - w) / 2, y: q.y + (q.height - w) / 2 };
    ghost.remove(); ghost = null; dragged = true;
    if (!s || s === d.s || !human(d.s, s)) { if (motion) fly(d.p, d.s, d.s, null, start); draw(); }
    dragged = false;
  }
  else if (s === d.s) { if (d.own) { if (d.was === s) { sel = null; draw(); } else if (d.was) { sel = s; draw(); } } else tap(s); }
});
addEventListener("pointercancel", () => { ghost?.remove(); ghost = down = null; draw(); });
board.addEventListener("click", (e) => { if (e.detail === 0) (G?.co ? coTap : tap)(e.target.closest(".sq")?.dataset.s); }); // 키보드

/* ---------- 버튼 ---------- */
function start() {
  const c = document.querySelector("[name=col]:checked").value;
  const B = mode === "boss" ? bossOf(bossSel) : null; if (B && !bossOpen(B)) return;
  held = null; R = null; G = { moves: [], color: c === "r" ? (Math.random() < 0.5 ? "w" : "b") : c, level: B ? (bossWeak ? B.weak : B.base || B.r) : level, assisted: false, over: null };
  if (B) { G.boss = B.id; G.weak = bossWeak; } coach = coachWant && !B;
  if (tc) { G.tc = tc; G.clk = { w: tc * 60000, b: tc * 60000 }; G.ch = []; } clkAt = performance.now();
  flip = false; sel = hintMv = null; token++; busy = 0; $("err").hidden = true; replay(); saveG(); rating(); draw(); coachSay(); bossSay(); aiTurn(); scrollTo(0, 0);
  if (LEVELS.find((x) => x.r === G.level)?.e === "m") maia3().catch(() => {}); // 첫 수가 늦지 않게 미리 준비
}
$("start").onclick = () => (mode === "puzzle" ? pzNext() : start());
$("again").onclick = () => { setMode(G.boss ? "boss" : "free"); if (G.boss) { bossSel = G.boss; bossWeak = !!G.weak; } start(); };
function home() {
  settleClock(); // 설정 화면으로. 두던 대국은 남겨 둠
  if (G && !G.over && !study(G)) held = G.moves.length ? G : null;
  if (G) setMode(G.ln || G.pr || G.co || G.ls || G.pz?.mine ? "learn" : G.pz ? "puzzle" : G.boss ? "boss" : "free");
  R = null; G = null; coach = coachWant; token++; coachTok++; busy = 0; sel = hintMv = null; flip = false; saveG(); replay(); rating(); draw(); $("sheet").close(); scrollTo(0, 0);
}
$("change").onclick = $("new").onclick = home;
$("resume").onclick = () => {
  G = held; held = null; flip = false; token++; busy = 0; clkAt = performance.now();
  try { replay(); } catch { G = null; replay(); }
  coach = coachWant && !G?.boss;
  saveG(); rating(); draw(); coachSay(); bossSay(); aiTurn(); scrollTo(0, 0);
};
$("undo").onclick = () => {
  token++; busy = 0; $("err").hidden = true;
  const back = [], pop = () => back.push({ before: fens[G.moves.length - 1], uci: G.moves.pop(), back: true });
  settleClock();
  pop(); if (G.moves.length && G.moves.length % 2 !== (G.color === (G.start?.split(" ")[1] ?? "w") ? 0 : 1)) pop();
  if (G.tc) { G.ch.length = G.moves.length; G.clk = G.ch.length ? { ...G.ch.at(-1) } : { w: G.tc * 60000, b: G.tc * 60000 }; }
  G.assisted = true; if (G.pr) G.pr.help = true; sel = hintMv = null; replay(); saveG(); draw(back); coachSay(); bossSay(); aiTurn();
};
$("hint").onclick = async () => {
  const my = ++token; busy = my; G.assisted = true; if (G.pr) G.pr.help = true; saveG(); $("hint").lastElementChild.textContent = "계산 중"; panels();
  try { const u = (await (await stockfish())(chess.fen(), 0, "go movetime 700")).move; if (my === token) hintMv = uciObj(u); }
  catch (e) { $("err").hidden = false; $("err").textContent = "힌트를 계산하지 못했습니다."; }
  if (my === token) busy = 0;
  $("hint").lastElementChild.textContent = "힌트"; draw();
};
$("flip").onclick = () => { clearFly(); flip = !flip; draw(); $("sheet").close(); };
$("opt").onclick = () => $("sheet").showModal();
for (const d of document.querySelectorAll("dialog")) d.onclick = (e) => { if (e.target === d || e.target.dataset.close !== undefined) d.close(); };
let armed = 0;
$("resign").onclick = () => {
  if (Date.now() - armed > 3000) { armed = Date.now(); $("resign").lastElementChild.textContent = "정말요?"; setTimeout(() => ($("resign").lastElementChild.textContent = "기권"), 3000); return; }
  armed = 0; $("resign").lastElementChild.textContent = "기권"; token++; busy = 0; finish(0, "기권"); draw(); bossSay();
};
const go = (i) => { clearFly(); if (R) { R.line = null; R.tab = "mv"; } view = Math.max(0, Math.min(fens.length - 1, i)); sel = null; draw(); };
$("pv").onclick = () => step(-1); $("nx").onclick = () => step(1);
function step(d) {
  const L = R?.line;
  if (L) {
    const k = Math.max(0, Math.min(L.pv.length, L.k + d)); if (k === L.k) return;
    const i = d > 0 ? L.k : k; L.k = k; return draw([{ before: L.fens[i], uci: L.pv[i], back: d < 0 }]);
  }
  const to = view + d; if (to < 0 || to >= fens.length) return;
  const i = d > 0 ? view : to; view = to; sel = null; draw([{ before: fens[i], uci: G.moves[i], back: d < 0 }]);
}
$("moves").onclick = (e) => { const i = e.target.closest("button")?.dataset.i; if (i) go(+i); };
addEventListener("keydown", (e) => { if (!G || e.target.matches?.("input")) return; if (e.key === "ArrowLeft") step(-1); if (e.key === "ArrowRight") step(1); });
$("copy").onclick = async () => {
  const s = G.score ?? recs.at(-1)?.score, w = s === 0.5 ? "1/2-1/2" : (s === 1) === (G.color === "w") ? "1-0" : "0-1";
  const names = G.color === "w" ? ["나", foe(G)] : [foe(G), "나"];
  const pgn = `[White "${names[0]}"]\n[Black "${names[1]}"]\n[Result "${w}"]\n${G.tc ? `[TimeControl "${G.tc * 60}"]\n` : ""}\n` + chess.history().map((m, i) => (i % 2 ? m : `${i / 2 + 1}. ${m}`)).join(" ") + " " + w;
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
  $("estD").textContent = !e.n ? "점수를 적고 대국을 끝내면, 승패로 AI의 표시 점수를 내 점수 기준으로 고쳐 보여 줍니다. 코치, 무르기, 힌트를 쓴 판은 빠집니다."
    : `${e.n}판 반영. 지금 비슷한 상대는 AI ${near}입니다. ` + (e.n < 20 ? "20판쯤 쌓일 때까지는 참고용으로 보세요." : "");
  $("recs").innerHTML = recs.slice(-10).reverse().map((r) => `<li><b class="${r.score === 1 ? "w" : ""}">${r.score === 1 ? "승" : r.score ? "무" : "패"}</b><span>${foe(r)}${r.boss ? "" : r.rated ? "" : " (제외)"}</span><span class="sm">${new Date(+r.t).toLocaleDateString("ko-KR", { month: "short", day: "numeric" })}</span>${games.some((g) => g.t === r.t && g.moves.length) ? `<button data-t="${+r.t}">리뷰</button>` : "<span></span>"}</li>`).join("");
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
  recs = []; games = []; store.set("recs", recs); store.set("games", games); rating();
};
$("how").textContent = HOW;

/* ---------- 경기 리뷰 ---------- */
let book = null;
const loadBook = () => (book ??= fetch("openings.json").then((r) => r.json()).catch(() => null));
async function openReview(g, deep) {
  if (!g?.moves.length) return;
  token++; busy = 0;
  if (g !== G) { G = { moves: [...g.moves], color: g.color, level: g.level, boss: g.boss, assisted: false, over: g.over, score: g.score, t: g.t, tc: g.tc, clk: { w: 0, b: 0 } }; saveG(); flip = false; replay(); }
  G.t ??= recs.at(-1)?.t ?? Date.now();
  const saved = games.find((x) => x.t === G.t)?.P;
  const my = (R = { tab: "rep", P: deep ? [] : [...(saved ?? [])], J: [], line: null, deep, err: null, busy: true });
  sel = hintMv = null; view = 0; draw(); scrollTo(0, 0);
  const bk = await loadBook(); if (R !== my) return;
  let shown = 0;
  const n = G.moves.length, terminal = chess.isGameOver();
  const grade = () => { while (my.J.length < n && my.P[my.J.length + 1]) { const i = my.J.length; my.J.push(judge(fens, G.moves, my.P, i, my.J[i - 1], bk, G.color)); } };
  try {
    if (my.P.length <= n) {
      const sfgo = await stockfish();
      const look = async (i, x) => {
        const r = await sfgo(fens[i], 0, `go nodes ${(deep ? 900000 : 150000) * x} movetime ${(deep ? 6000 : 2000) * Math.min(x, 3)}`, 2);
        if (!r.lines.length) throw new Error("평가값 없음");
        return r.lines;
      };
      for (let i = my.P.length; i <= n; i++) {
        if (i === n && terminal) my.P.push({ end: true });
        else {
          my.P.push({ lines: await look(i, 1) }); if (R !== my) return;
        }
        // 실제로 둔 수 다음의 계산이 앞 국면의 예상과 어긋나면, 앞 국면을 더 깊게 다시 봅니다.
        for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
          const nx = my.P[k + 1], best = my.P[k].lines[0], after = nx.end ? (chess.isCheckmate() ? 1 : 0.5) : 1 - winOf(nx.lines[0]), diff = winOf(best) - after;
          if (!(diff < -0.06 || (Math.abs(diff) > 0.06 && best.pv[0] === G.moves[k]))) break;
          const lines = await look(k, 5); if (R !== my) return;
          my.P[k] = { lines }; my.J.length = Math.min(my.J.length, Math.max(0, k - 1));
        }
        grade(); if (performance.now() - shown > 200) { shown = performance.now(); draw(); }
      }
      keepGame(my.P); rating();
    } else grade();
  } catch (e) { if (R !== my) return; my.err = String(e?.message || e); }
  my.busy = false; draw();
}
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
const badgeEl = (k) => { const e = el("em", "", KIND[k][1]); e.style.background = KIND[k][2]; return e; };
const moveNo = (i) => `${(i >> 1) + 1}${i % 2 ? "…" : "."}`;
const per = (x) => Math.round(x * 100) + "%";
// 엔진 예상 수순을 기보 표기로
function sanLine(fen, pv, max = 6) {
  const c = new Chess(fen), o = { pv: [], san: [], fens: [c.fen()] };
  for (const u of pv.slice(0, max)) { try { o.san.push(c.move(uciObj(u)).san); } catch { break; } o.pv.push(u); o.fens.push(c.fen()); }
  return o;
}
function lineBox(cls, title, sub, why, fen, pv, name) {
  const b = el("section", "lb " + cls), h = el("h3", "", title); if (sub) h.append(el("span", "", sub)); b.append(h);
  if (why.length) b.append(el("p", "", why.join(" ")));
  const L = sanLine(fen, pv, 8), r = el("div", "ln"), t = el("span", "", L.san.slice(0, 5).join("  ") + (L.san.length > 5 ? " …" : "")), v = el("button", "", "판에서 보기");
  v.onclick = () => { R.line = { ...L, k: 1, name }; draw([{ before: L.fens[0], uci: L.pv[0] }]); scrollTo(0, 0); };
  r.append(t, v); b.append(r); return b;
}
function drawReview() {
  const n = G.moves.length, done = R.J.length, j = view ? R.J[view - 1] : null, L = R.line, rep = R.tab === "rep", ai = G.color === "w" ? "b" : "w";
  // 아래 버튼
  $("rNext").textContent = rep ? "한 수씩 보기" : L ? "다음" : view === n ? "리포트 보기" : "다음";
  $("rPrev").hidden = $("rKey").hidden = rep; $("rPrev").disabled = L ? !L.k : view === 0; $("rNext").disabled = L ? L.k === L.pv.length : rep && !done;
  $("rKey").textContent = L ? "경기로" : "다음 실수"; $("rKey").disabled = !L && !R.J.some((x, i) => i >= view && x.side === G.color && x.bad);
  $("rT").textContent = rep ? "경기 리포트" : L ? L.name : R.busy ? `분석 중 ${done}/${n}` : `${Math.min(view, n)} / ${n}수`;
  $("rS").hidden = rep;
  // 형세 막대
  const pi = R.P[view], bw = pi?.lines ? winOf(pi.lines[0]) : 0.5, w = j ? j.wWhite : view % 2 ? 1 - bw : bw;
  $("ev").firstElementChild.style.width = w * 100 + "%"; $("ev").setAttribute("aria-label", `백의 기대 승률 ${per(w)}`);
  if (rep) return drawReport();
  const card = $("revCard"); card.replaceChildren();
  if (R.err) return card.append(el("p", "", `분석하지 못했습니다(${R.err}). 리뷰를 닫았다가 다시 열어 보세요.`));
  if (L) {
    const x = L.k ? explainStep(L.fens[L.k - 1], L.pv[L.k - 1], L.k > 1 ? L.pv[L.k - 2].slice(2, 4) : "", G.color) : null;
    const h = el("div", "rh"), t = el("div"); t.append(el("b", "", x ? x.san : "수순 시작"), el("span", "", x ? `${x.side === G.color ? "나" : "AI"} · ${x.ko}` : "")); h.append(t, el("strong", "", `${L.k}/${L.pv.length}`));
    card.append(h, el("p", "", x ? x.why.join(" ") : "다음을 누르면 엔진이 예상한 수순을 한 수씩 보여 줍니다."));
    const r = el("p", "sq2"); L.san.forEach((s, i) => { const b = el("button", i === L.k - 1 ? "on" : "", s); b.onclick = () => { L.k = i + 1; draw(); }; r.append(b); }); card.append(r);
    return card.append(el("p", "nt", "엔진이 예상한 진행이며, 실제로 둔 수가 아닙니다."));
  }
  if (!view) return card.append(el("p", "", "시작 국면입니다. ‘다음’을 누르면 첫 수부터 살펴봅니다."));
  if (!j) return card.append(el("p", "", "이 수는 아직 분석 중입니다. 잠시만 기다려 주세요."));
  const mine = j.side === G.color, d = j.d, h = el("div", "rh"), t = el("div");
  t.append(el("b", "", `${moveNo(view - 1)} ${j.me.san}`), el("span", "", `${mine ? "나" : "AI"} · ${j.me.ko}`));
  const k = el("strong", "", KIND[j.kind][0]); 
  h.append(badgeEl(j.kind), t, k); card.append(h, el("p", "main", d.text.join(" ")));
  card.append(el("p", "nt", [`평가 ${j.evalNow}`, j.state && `${mine ? "나" : "AI"} ${j.state}`, j.loss >= 0.02 ? `기대 승률 ${per(j.wBest)} → ${per(j.wAfter)}` : `기대 승률 ${per(j.wAfter)}`].filter(Boolean).join(" · ")));
  if (j.name) card.append(el("p", "nt", `오프닝: ${j.name}`));
  const next = R.P[view]?.lines?.[0], who = mine ? "AI" : "나";
  if (j.bad && d.reply) card.append(lineBox("red", `${who}의 가장 좋은 응수`, d.reply.san, d.reply.why, fens[view], next.pv, `${who}의 응수`));
  if (d.better) card.append(lineBox("green", j.bad ? "더 좋은 수" : "엔진의 첫 선택", `${d.better.san} (${d.better.ko}) · ${d.better.ev}`, d.better.why, fens[view - 1], R.P[view - 1].lines[0].pv, "더 좋은 수순"));
  if (!j.bad && d.reply) card.append(lineBox("", `예상되는 ${who}의 응수`, d.reply.san, [], fens[view], next.pv, "예상 수순"));
  if (d.tip) { const b = el("section", "lb tip"); b.append(el("h3", "", "기억할 점"), el("p", "", d.tip)); card.append(b); }
}
function drawReport() {
  const box = $("report"), n = G.moves.length, done = R.J.length, me = G.color, ai = me === "w" ? "b" : "w"; box.replaceChildren();
  const hero = el("section", "hero"), res = G.score === 1 ? "이겼습니다" : G.score === 0.5 ? "비겼습니다" : G.score === 0 ? "졌습니다" : G.over?.text ?? "";
  hero.append(el("h2", "", res), el("p", "sm", `${foe(G)} · ${G.tc ? `${G.tc}분 · ` : ""}${Math.ceil(n / 2)}수 · 나는 ${me === "w" ? "백" : "흑"}`)); box.append(hero);
  if (R.err) return box.append(el("p", "pad", `분석하지 못했습니다(${R.err}). 리뷰를 닫았다가 다시 열어 보세요.`));
  const W = 300, H = 90, X = (i) => (i / n) * W, pts = [0.5, ...R.J.map((x) => x.wWhite)].map((v, i) => `${X(i).toFixed(1)},${(H - v * H).toFixed(1)}`);
  const graph = el("div", "graph");
  graph.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path class="w" d="M0,${H}L${pts.join("L")}L${X(done).toFixed(1)},${H}Z"/><path class="m" d="M0,${H / 2}H${W}"/></svg>` +
    R.J.map((x, i) => (x.side === me && (x.bad && x.kind !== "inaccuracy" || x.kind === "brilliant" || x.kind === "great") ? `<i style="left:${(100 * (i + 1)) / n}%;top:${100 - x.wWhite * 100}%;background:${KIND[x.kind][2]}"></i>` : "")).join("");
  graph.onclick = (e) => { const r = graph.getBoundingClientRect(); go(Math.max(1, Math.min(done, Math.round(((e.clientX - r.x) / r.width) * n)))); };
  if (R.busy) {
    const p = el("section", "pad"), b = el("div", "pg"), i = el("i"); i.style.width = (100 * done) / n + "%"; b.append(i);
    p.append(el("p", "", `${R.deep ? "더 깊게 " : ""}한 수씩 분석하고 있습니다. ${done}/${n}`), b, graph); return box.append(p);
  }
  const acc = accuracy(R.J), rp = report(R.J, fens, me), f = (v) => (v == null ? "–" : v.toFixed(1));
  const ac = el("section", "acc"); for (const [t, s] of [["나", me], [foe(G), ai]]) { const d = el("div", s === "w" ? "wh" : "bl"); d.append(el("span", "", t), el("b", "", f(acc[s])), el("span", "", "정확도")); ac.append(d); } box.append(ac);
  // 총평
  const say = [], mv = (j) => `${moveNo(j.i)} ${j.me.san}`;
  if (rp.name) say.push(`오프닝은 ${rp.name}이고, ${Math.ceil(rp.bookEnd / 2)}수까지 이론대로 진행됐습니다.`);
  if (rp.worst) say.push(`가장 아쉬웠던 장면은 ${mv(rp.worst)}입니다. ${rp.worst.d.brief} 기대 승률이 ${per(rp.worst.wBest)}에서 ${per(rp.worst.wAfter)}로 떨어졌습니다.`);
  else say.push("기대 승률이 크게 떨어진 실수 없이 안정적으로 뒀습니다.");
  if (rp.gift && R.J[rp.gift.i + 1]) say.push(`AI는 ${mv(rp.gift)}에서 가장 크게 흔들렸고, 나는 그 기회를 ${R.J[rp.gift.i + 1].bad ? "바로 살리지 못했습니다" : "잘 살렸습니다"}.`);
  const ph = rp.phases.filter((x) => x.me != null).sort((a, b) => a.me - b.me); if (ph.length > 1 && ph.at(-1).me - ph[0].me >= 8) say.push(`구간별로는 ${ph[0].t}에서 실수가 가장 많았습니다.`);
  const co = el("section", "pad"); co.append(el("h3", "", "총평"), el("p", "", say.join(" ")), graph, el("p", "sm", "밝은 쪽이 넓을수록 백이 유리합니다. 누르면 그 수로 갑니다.")); box.append(co);
  if (rp.keys.length) {
    const s = el("section", "pad"); s.append(el("h3", "", "다시 볼 장면"));
    for (const j of rp.keys) { const b = el("button", "key"), t = el("span"); t.append(el("b", "", `${mv(j)} · ${KIND[j.kind][0]}`), el("span", "", j.d.brief)); b.append(badgeEl(j.kind), t); b.onclick = () => { go(j.i + 1); scrollTo(0, 0); }; s.append(b); }
    box.append(s);
  }
  const cnt = (k, s) => R.J.filter((x) => x.kind === k && x.side === s).length, t = el("section", "pad"), tb = el("table"); t.append(el("h3", "", "수 평가"), tb); box.append(t);
  tb.innerHTML = `<tr><th>나</th><th></th><th>AI</th></tr>` + rp.phases.map((x) => `<tr><td>${gradeWord(x.me)}</td><th>${x.t}</th><td>${gradeWord(x.ai)}</td></tr>`).join("") +
    Object.entries(KIND).map(([k, v]) => [v, cnt(k, me), cnt(k, ai)]).filter((x) => x[1] + x[2]).map(([v, a, b]) => `<tr><td>${a}</td><th><em style="background:${v[2]}">${v[1]}</em>${v[0]}</th><td>${b}</td></tr>`).join("");
  lnReport();
  const e = el("section", "pad"); if (!R.deep) { const b = el("button", "wide", "더 깊게 다시 분석"); b.onclick = () => openReview(G, true); e.append(b); }
  e.append(el("p", "sm", "엔진(Stockfish)의 계산으로 매긴 평가입니다. chess.com과 분류는 비슷하지만 결과는 다를 수 있습니다.")); box.append(e);
}
$("review").onclick = () => openReview(G);
$("rX").onclick = () => { R = null; view = fens.length - 1; draw(); scrollTo(0, 0); };
$("rS").onclick = () => { R.line = null; R.tab = "rep"; draw(); scrollTo(0, 0); };
$("rPrev").onclick = () => { step(-1); scrollTo(0, 0); };
$("rNext").onclick = () => { if (R.tab === "rep") go(1); else if (!R.line && view === G.moves.length) { R.tab = "rep"; draw(); } else step(1); scrollTo(0, 0); };
$("rKey").onclick = () => { if (R.line) { R.line = null; draw(); } else { const i = R.J.findIndex((x, i) => i >= view && x.side === G.color && x.bad); if (i >= 0) go(i + 1); } scrollTo(0, 0); };
$("recs").onclick = (e) => {
  const t = +e.target.dataset?.t, g = games.find((x) => x.t === t); if (!g) return;
  if (G && !G.over) { e.target.textContent = "대국 중"; setTimeout(rating, 1500); return; }
  openReview(g);
};
/* ---------- 코치와 두기 ---------- */
const evalCache = new Map(); // 국면별 엔진 계산
function lookAt(fen) {
  if (!evalCache.has(fen)) {
    if (evalCache.size > 400) evalCache.clear();
    const p = new Chess(fen).isGameOver() ? Promise.resolve({ end: true }) : stockfish().then((go) => go(fen, 0, "go nodes 70000 movetime 1000", 2)).then((r) => { if (!r.lines.length) throw new Error("평가값 없음"); return { lines: r.lines }; });
    p.catch(() => evalCache.delete(fen)); evalCache.set(fen, p);
  }
  return evalCache.get(fen);
}
let coachTok = 0, coachJ = [], coachDone = null;
// i번째 수를 평가. 앞 수의 평가가 있으면 이어서 씁니다.
async function coachJudge(i, my) {
  const key = fens[i + 1]; if (coachJ[i]?.key === key) return coachJ[i].j;
  const [a, b, bk] = await Promise.all([lookAt(fens[i]), lookAt(key), loadBook()]); if (my !== coachTok) return null;
  const P = []; P[i] = a; P[i + 1] = b;
  const known = i && coachJ[i - 1]?.key === fens[i] ? coachJ[i - 1].j : null, inBook = bk && fens.slice(1, i + 1).every((f) => bk.pos[bookKey(f)] !== undefined);
  const prev = known ?? (i ? { kind: inBook ? "book" : "", loss: 0, me: { san: "" } } : undefined), j = judge(fens, G.moves, P, i, prev, bk, G.color);
  coachJ[i] = { key, j }; return j;
}
const lastPrev = (i) => (i && new Chess(fens[i - 1]).get(G.moves[i - 1].slice(2, 4)) ? G.moves[i - 1].slice(2, 4) : "");
async function coachSay() {
  const my = ++coachTok; if (!coach || !G || R) return;
  const n = G.moves.length; if (!G.over && n) { G.assisted = true; saveG(); }
  coachDone?.(); if (n && chess.turn() !== G.color && !G.over) coachShown = new Promise((r) => (coachDone = r));
  const mine = [n - 1, n - 2].find((i) => i >= 0 && (i % 2 === 0) === (G.color === "w")), aiI = n && mine !== n - 1 ? n - 1 : -1;
  const cached = (i) => (i >= 0 && coachJ[i]?.key === fens[i + 1] ? coachJ[i].j : null), detail = [];
  const render = (failed) => {
    if (my !== coachTok) return;
    const box = $("coachT"), talk = []; let mineTalk = null, mineKind = null; detail.length = 0;
    if (!n) talk.push(G.color === "w" ? T("안녕! 네가 먼저야. 편하게 둬.", "안녕하세요! 먼저 두세요.") : T("안녕! 내가 먼저 둘게.", "안녕하세요! 제가 먼저 둘게요."));
    if (mine !== undefined) {
      const j = cached(mine), old = cached(mine - 1);
      if (j) {
        const say = sayMine(j, mine >> 1, j.name && j.name !== old?.name && j.name !== coachJ[mine - 2]?.j.name ? j.name : "");
        talk.push([say, saySituation(j, fens[mine + 1], (mine >> 1) + 1, cached(mine - 2)?.wAfter ?? null)].filter(Boolean).join(" ")); mineTalk = talk.at(-1); mineKind = j.kind;
        // 진행 중에는 상대의 구체적인 다음 수를 알려 주지 않습니다.
        const t = j.d.text.map((x) => (G.over ? x : x.replace(/좋은 응수\([^)]*\)/, "좋은 응수").replace(/ 첫 수는 .*?입니다\./, ""))), b = j.d.better;
        if (j.bad && b) t.push(`더 좋은 수는 ${b.san}(${b.ko})였습니다. ${b.why.join(" ")}`);
        detail.push([j.kind, `내 ${j.me.san} · ${KIND[j.kind][0]}`, t.join(" ")], [null, "지금 형세", situationDetail(j, fens[mine + 1])]);
      } else if (failed) talk.push(T("지금은 엔진을 못 써서 이 수를 평가하지 못했어.", "지금은 엔진을 쓸 수 없어서 이 수를 평가하지 못했어요."));
      else if (aiI < 0) talk.push(null);
    }
    if (aiI >= 0) {
      talk.push(sayAI(features(fens[aiI], G.moves[aiI], lastPrev(aiI)), aiI >> 1));
    }
    if (!G.over && n && chess.turn() !== G.color && talk.at(-1) !== null) talk.push(null);
    box.replaceChildren(...talk.slice(-2).map((t) => { const p = el("p", t ? "" : "dots", t ?? ""); if (t && t === mineTalk && mineKind) { p.classList.add("k"); p.style.setProperty("--k", KIND[mineKind][2]); } if (!t) { p.id = "typing"; p.textContent = "···"; p.setAttribute("aria-label", "생각 중"); } return p; }));
    $("coachX").hidden = !detail.length;
    $("coachX").onclick = () => { const d = $("detT"); d.replaceChildren(); for (const [k, h, t] of detail) { const r = el("div", "h"); if (k) r.append(badgeEl(k)); r.append(el("b", "", h)); d.append(r, el("p", "", t)); } $("det").showModal(); };
  };
  // 형세 막대
  const bar = (p, at) => {
    if (my !== coachTok) return; const wt = fens[at].split(" ")[1] === "w", l = p.lines?.[0], over = new Chess(fens[at]).isCheckmate();
    const w = l ? (wt ? winOf(l) : 1 - winOf(l)) : over ? (wt ? 0 : 1) : 0.5, t = l ? (l.mate != null ? `M${Math.abs(l.mate)}` : ((v) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1))((l.cp * (wt ? 1 : -1)) / 100)) : over ? (wt ? "0-1" : "1-0") : "½";
    const e = $("cev"); e.firstElementChild.style.width = 100 * w + "%"; e.lastElementChild.textContent = t; e.className = w >= 0.5 ? "" : "blk"; e.setAttribute("aria-label", `백의 기대 승률 ${Math.round(w * 100)}%`);
  };
  await settled(); if (my !== coachTok) return;
  render();
  try {
    if (mine !== undefined) { await Promise.all([lookAt(fens[mine]), lookAt(fens[mine + 1])]); await settled(); if (my !== coachTok) return; if (mine) { await coachJudge(mine - 1, my); await tick(); } const mj = await coachJudge(mine, my); if (my !== coachTok) return; paintBoard(); await tick(); mj.d; await tick(); if (my !== coachTok) return; render(); coachDone?.(); }
    bar(await lookAt(fens[(mine ?? -1) + 1]), (mine ?? -1) + 1); if (my !== coachTok) return;
    if (!G.over) await lookAt(fens[n]);
  } catch { render(true); coachDone?.(); }
}
function setCoach(on) { coachWant = on; coach = on && !G?.boss; if (!on) coachDone?.(); store.set("coach", on); $("coachOn").checked = $("coachOn2").checked = on; showTone(); draw(); coachSay(); if (G) scrollTo(0, 0); }
$("coachOn").checked = $("coachOn2").checked = coachWant;
let tone = store.get("tone", "friend"); setTone(tone);
const tonePick = document.querySelectorAll(".tone");
tonePick.forEach((box, i) => {
  box.innerHTML = [["friend", "친구 말투"], ["polite", "존댓말"]].map(([k, n]) => `<label><input type="radio" name="tone${i}" value="${k}"${k === tone ? " checked" : ""}><span>${n}</span></label>`).join("");
  box.onchange = (e) => { tone = e.target.value; store.set("tone", tone); setTone(tone); document.querySelectorAll(`.tone [value=${tone}]`).forEach((x) => (x.checked = true)); coachSay(); };
});
const showTone = () => tonePick.forEach((x) => (x.hidden = !coachWant)); showTone();
$("times").innerHTML = [[0, "무제한"], [1, "1분"], [3, "3분"], [5, "5분"], [10, "10분"]].map(([k, n]) => `<label><input type="radio" name="tc" value="${k}"${k === tc ? " checked" : ""}><span>${n}</span></label>`).join("");
$("times").onchange = (e) => { tc = +e.target.value; store.set("tc", tc); };
$("motionOn").checked = motion; $("motionOn").onchange = (e) => { motion = e.target.checked; store.set("motion", motion); };
$("coachOn").onchange = $("coachOn2").onchange = (e) => setCoach(e.target.checked);

/* ---------- 퍼즐 ---------- */
// 문제: Lichess 공개 퍼즐(CC0). 첫 수는 상대가 두고, 그다음부터 내가 최선의 수를 찾습니다.
const PZK = { lnok: ["좋아요", "✓", "#4f9a58"], pzok: ["정답", "✓", "#4f9a58"], pzno: ["다시", "✕", "#d0503f"] };
const PZT = { mate: ["체크메이트", "킹이 피할 수 없게 몰아붙이는 문제입니다."], fork: ["포크", "기물 하나로 둘 이상을 동시에 공격합니다."], pin: ["핀", "뒤에 더 중요한 기물이 있어 움직이지 못하게 묶습니다."], skewer: ["스큐어", "앞의 중요한 기물이 비키면 뒤의 기물을 잡습니다."], discoveredAttack: ["디스커버드 어택", "앞의 기물이 비키면서 뒤에 있던 기물의 공격이 열립니다."], doubleCheck: ["더블 체크", "두 기물이 동시에 체크합니다. 킹이 움직이는 수밖에 없습니다."], sacrifice: ["희생", "기물을 일부러 내주고 더 큰 것을 얻습니다."], hangingPiece: ["공짜 기물", "지켜지지 않는 기물을 잡습니다."], trappedPiece: ["갇힌 기물", "달아날 칸이 없는 기물을 노립니다."], defensiveMove: ["방어", "위험을 막아 내는 정확한 수를 찾습니다."], endgame: ["엔드게임", "기물이 적게 남은 후반입니다."] };
const PZF = [["", "전체"], ["mate", "메이트"], ["fork", "포크"], ["pin skewer", "핀·스큐어"], ["discoveredAttack doubleCheck", "숨은 공격"], ["sacrifice", "희생"], ["defensiveMove", "방어"], ["endgame", "엔드게임"]];
let pzS = { r: 1000, n: 0, ok: 0, streak: 0, best: 0, seen: [], miss: [], kind: "", diff: 0, ...store.get("puzzle", {}) }, pzAll = null, pzRedo = false;
const pzSave = () => store.set("puzzle", pzS);
const pzLoad = () => (pzAll ??= fetch("puzzles.json").then((r) => r.json()).then((l) => l.map((x) => { const [id, fen, mv, r, t] = x.split("|"); return { id, fen, sol: mv.split(" "), r: +r, t: t ? t.split(" ") : [] }; })).catch((e) => { pzAll = null; throw e; }));
function pzMenu() {
  $("start").textContent = "퍼즐 풀기"; $("pzR").textContent = pzS.r;
  $("pzN").textContent = pzS.n ? `${pzS.n}문제 중 ${pzS.ok}문제 정답 · 연속 ${pzS.streak} (최고 ${pzS.best})` : "내 퍼즐 점수. 풀수록 맞춰집니다";
  $("pzFirst").hidden = pzS.n > 0; $("pzMiss").hidden = !pzS.miss.length; $("pzMiss").textContent = `틀린 문제 다시 풀기 (${pzS.miss.length})`;
  document.querySelectorAll("[name=pzf]").forEach((x) => (x.checked = +x.value === pzS.r)); document.querySelectorAll("[name=pzk]").forEach((x) => (x.checked = x.value === pzS.kind)); document.querySelectorAll("[name=pzd]").forEach((x) => (x.checked = +x.value === pzS.diff));
}
const segs = (name, l) => l.map(([v, t]) => `<label><input type="radio" name="${name}" value="${v}"><span>${t}</span></label>`).join("");
$("pzFirst").lastElementChild.innerHTML = segs("pzf", [[600, "입문"], [1000, "초급"], [1400, "중급"], [1800, "고급"]]); $("pzKind").innerHTML = segs("pzk", PZF); $("pzDiff").innerHTML = segs("pzd", [[-250, "쉽게"], [0, "내 수준"], [250, "어렵게"]]);
$("pzFirst").onchange = (e) => { pzS.r = +e.target.value; pzSave(); pzMenu(); };
$("pzKind").onchange = (e) => { pzS.kind = e.target.value; pzSave(); }; $("pzDiff").onchange = (e) => { pzS.diff = +e.target.value; pzSave(); };
$("pzMiss").onclick = () => { pzRedo = true; pzNext(true); };
async function pzNext(redo) {
  if (redo === "mine") { const l = myMiss(), p = l.find((x) => x.id !== G?.pz?.id) ?? l[0]; if (!p) return home(); pzRedo = true; return pzStart(p); }
  pzRedo = redo === true; let all; const at0 = ++token;
  try { all = await pzLoad(); } catch { $("pzN").textContent = "퍼즐 파일을 불러오지 못했습니다. 인터넷에 연결한 뒤 다시 열어 주세요."; return; }
  if (at0 !== token) return;
  let p;
  if (pzRedo) { const last = G?.pz?.id, ids = pzS.miss.filter((x) => x !== last); p = all.find((x) => x.id === (ids[0] ?? pzS.miss[0])); if (!p) return home(); }
  else {
    const k = pzS.kind.split(" "), can = all.filter((x) => (!pzS.kind || x.t.some((t) => k.includes(t))) && x.id !== G?.pz?.id), seen = new Set(pzS.seen);
    let pool = can.filter((x) => !seen.has(x.id)); if (!pool.length) { pool = can; const s = new Set(can.map((x) => x.id)); pzS.seen = pzS.seen.filter((x) => !s.has(x)); } // 다 풀었으면 처음부터
    const want = pzS.r + pzS.diff; pool.sort((a, b) => Math.abs(a.r - want) - Math.abs(b.r - want)); p = pool[Math.floor(Math.random() * Math.min(24, pool.length))];
  }
  pzStart(p);
}
async function pzStart(p) {
  R = null; coach = false; busy = 0; sel = hintMv = null; flip = false; $("err").hidden = true;
  G = { moves: [], color: p.fen.split(" ")[1] === "w" ? "b" : "w", start: p.fen, level: 0, assisted: true, over: null, pz: { ...p, rated: !pzRedo, msg: ["", "상대가 두는 중입니다"] } };
  const my = ++token; replay(); draw(); scrollTo(0, 0);
  await sleep(750); if (my !== token) return;
  G.pz.msg = ["", "최선의 수를 찾으세요"]; pzPush(p.sol[0]);
}
function pzPush(u, dropped) {
  lastSan = chess.move(uciObj(u)).san; G.moves.push(u); fens.push(chess.fen()); view = fens.length - 1; sel = hintMv = null;
  draw([{ before: fens[view - 1], uci: u, skip: dropped }]);
}
// 결과를 한 번만 기록. s: 1 정답, 0 오답, null 힌트를 써서 점수는 그대로
function pzScore(s) {
  const z = G.pz; if (z.scored) return; z.scored = true;
  if (z.mine) { if (s === 1) { lnS.fix[z.id] = 1; lnSave(); } return; }
  if (s === 1) pzS.miss = pzS.miss.filter((x) => x !== z.id); else if (!pzS.miss.includes(z.id)) pzS.miss = [...pzS.miss, z.id].slice(-200);
  if (z.rated) {
    if (!pzS.seen.includes(z.id)) pzS.seen.push(z.id);
    pzS.n++; if (s === 1) pzS.ok++; pzS.streak = s === 1 ? pzS.streak + 1 : s === 0 ? 0 : pzS.streak; pzS.best = Math.max(pzS.best, pzS.streak);
    if (s !== null) { const k = pzS.n <= 10 ? 80 : pzS.n <= 30 ? 40 : 20, was = pzS.r; pzS.r = Math.max(300, Math.min(2900, Math.round(was + k * (s - 1 / (1 + 10 ** ((z.r - was) / 400)))))); z.delta = pzS.r - was; }
  }
  pzSave();
}
async function pzMove(u, dropped) {
  if (G.pz.mine && u !== G.pz.sol[G.moves.length]) { // 내 실수: 최선과 거의 같은 수는 모두 정답
    const z = G.pz, my = ++token, c = new Chess(chess.fen()), here = chess.fen(); c.move(uciObj(u)); sel = null; z.msg = ["", "엔진으로 확인하는 중입니다"]; z.wait = true; draw();
    try { const [a, b] = await Promise.all([lookAt(here), lookAt(c.fen())]); if (my !== token) return; if (a.lines && winOf(a.lines[0]) - (b.end ? (c.isCheckmate() ? 1 : 0.5) : 1 - winOf(b.lines[0])) < 0.05) z.sol = [z.sol[0], u]; } catch { if (my !== token) return; }
    z.wait = false;
  }
  const z = G.pz, before = chess.fen(), t = new Chess(before), m = t.move(uciObj(u)), ok = u === z.sol[G.moves.length] || t.isCheckmate(), my = ++token;
  z.mark = { s: u.slice(2, 4), k: ok ? "pzok" : "pzno", n: G.moves.length + 1 };
  if (ok) {
    const end = t.isCheckmate() || G.moves.length + 1 >= z.sol.length; z.msg = ["ok", end ? "정답입니다!" : "맞습니다. 계속 이어 가세요"]; pzPush(u, dropped);
    await settled(); await sleep(end ? 500 : 750); if (my !== token) return;
    if (end) return pzDone();
    return pzPush(z.sol[G.moves.length]);
  }
  pzScore(0); z.msg = ["no", `${m.san}: 최선이 아닙니다`]; pzPush(u, dropped);
  await settled(); await sleep(800); if (my !== token) return;
  const after = fens.at(-1); chess.undo(); G.moves.pop(); fens.pop(); view = fens.length - 1; z.mark = null; draw([{ before, uci: u, back: true }]);
  z.msg = ["no", `${m.san}: 최선이 아닙니다. 다시 찾아보세요`]; panels();
  try { // 왜 안 되는지: 상대의 응수를 엔진으로 확인
    const r = await lookAt(after); if (my !== token) return;
    const c = new Chess(after), l = r.lines?.[0], san = l && c.move(uciObj(l.pv[0])).san;
    z.msg = ["no", !l ? `${m.san}: 비기고 맙니다. 다시 찾아보세요` : 1 - winOf(l) < 0.55 ? `${m.san}에는 상대의 ${san} 응수가 있습니다. 다시 찾아보세요` : `${m.san}도 나쁘지 않지만 더 강한 수가 있습니다`]; panels();
  } catch {}
}
function pzDone() { const z = G.pz; if (!z.shown) pzScore(1); G.over = { text: "", detail: "" }; draw(); }
$("pzHint").onclick = () => {
  const z = G.pz, u = z.sol[G.moves.length]; if (!myTurn() || !u) return;
  pzScore(null); z.hint = z.hintAt === G.moves.length ? 2 : 1; z.hintAt = G.moves.length;
  hintMv = z.hint === 1 ? { from: u.slice(0, 2), to: u.slice(0, 2) } : uciObj(u); z.msg = ["", z.hint === 1 ? "표시된 말을 움직여 보세요" : "표시된 칸으로 옮기면 됩니다"]; sel = null; draw();
};
$("pzShow").onclick = async () => {
  const z = G.pz; if (!myTurn()) return; pzScore(0); z.shown = true; z.msg = ["", "정답을 보여 드립니다"]; const my = ++token; hintMv = null; z.mark = null; panels();
  while (G.moves.length < z.sol.length) { pzPush(z.sol[G.moves.length]); await settled(); await sleep(650); if (my !== token) return; }
  pzDone();
};
$("pzQuit").onclick = $("pzHome").onclick = home; $("pzGo").onclick = () => pzNext(G.pz.mine ? "mine" : pzRedo);
function pzPanel() {
  const z = G.pz, side = G.color === "w" ? "백" : "흑", done = !!G.over; $("pzSide").textContent = `${side}으로 풀기`; $("pzNow").textContent = z.mine ? z.mine.who : pzRedo ? "복습 · 점수 변화 없음" : `내 점수 ${pzS.r}${pzS.streak > 1 ? ` · 연속 ${pzS.streak}` : ""}`;
  const clean = !z.shown && z.scored && (z.delta > 0 || (!z.rated && (z.mine ? lnS.fix[z.id] : !pzS.miss.includes(z.id))));
  $("pzMsg").textContent = done ? (z.shown ? "정답을 확인했습니다" : clean ? "정답입니다!" : "풀었습니다") : z.msg[1]; $("pzMsg").className = done ? (z.shown ? "" : "ok") : z.msg[0];
  $("pzTools").hidden = done; $("pzEnd").hidden = !done; $("pzHint").disabled = $("pzShow").disabled = !myTurn(); $("pzHint").lastElementChild.textContent = z.hintAt === G.moves.length ? "어디로?" : "힌트";
  if (!done || z.told) return; z.told = true;
  if (z.mine) $("pzRes").textContent = `실제 대국에서는 ${josa(z.mine.san, "을/를")} 뒀습니다.` + (lnS.fix[z.id] ? " 이제 찾아냈습니다!" : " 다음에 다시 나옵니다."); else $("pzRes").textContent = `문제 난이도 ${z.r}` + (z.delta != null ? ` · 내 점수 ${pzS.r} (${z.delta >= 0 ? "+" : "−"}${Math.abs(z.delta)})` : z.rated ? " · 힌트를 써서 점수는 그대로입니다" : pzS.miss.includes(z.id) ? " · 다음 복습에 다시 나옵니다" : " · 복습 완료");
  const V = { own: "내", opp: "상대", oppS: "상대가", ownS: "내가" }, box = $("pzWhy"); box.replaceChildren();
  const kinds = pzS.kind.split(" "), th = z.t.find((t) => kinds.includes(t)) ?? z.t.find((t) => t !== "endgame" && PZT[t]) ?? z.t.find((t) => PZT[t]); if (th) { const p = el("p"); p.append(el("b", "", PZT[th][0]), " " + PZT[th][1]); box.append(p); }
  for (let i = 1, k = 0; i < G.moves.length && k < 3; i += 2, k++) {
    const f = features(fens[i], G.moves[i], G.moves[i - 1].slice(2, 4)), rep = G.moves[i + 1], H = chess.history();
    const gave = rep?.slice(2, 4) === f.m.to && G.moves[i + 2] && VAL[f.m.piece] > (f.m.captured ? VAL[f.m.captured] : 0) && VAL[f.m.piece] > 1; // 내준 말을 상대가 잡음
    const w = (gave ? [`${josa(NAME[f.m.piece], "을/를")} 일부러 내주는 수입니다. 상대가 ${H[i + 1]}로 잡으면 ${H[i + 2]}${H[i + 2].endsWith("#") ? "로 끝납니다" : "가 이어집니다"}.`] : pros(f, V).slice(0, 2)).join(" "); if (!w) continue;
    const p = el("p"); p.append(el("b", "", chess.history()[i]), " " + w); box.append(p);
  }
}

/* ---------- 학습 ---------- */
// lnS.L: 오프닝 갈래별 {s: 1 따라 둠, 2 혼자 성공, b: 복습 단계, d: 다음 복습 시각}, end: 엔드게임 최소 수, co: 좌표 최고 기록, fix: 다시 풀어 맞힌 내 실수
let lnS = { L: {}, end: {}, co: {}, fix: {}, les: {}, side: "w", ...store.get("learn", {}) }, lnView = null;
const lnSave = () => store.set("learn", lnS), lnOf = (k) => LINES.find((l) => l.key === k), DAY = 864e5, GAP = [1, 3, 7, 16, 35];
const lnDue = () => LINES.filter((l) => lnS.L[l.key]?.s === 2 && lnS.L[l.key].d <= Date.now()).sort((a, b) => lnS.L[a.key].d - lnS.L[b.key].d);
const lnGot = (c) => c.lines.filter((l) => lnS.L[l.key]?.s === 2).length;
const SIDE = { w: "백", b: "흑" };
// 저장된 경기 리뷰에서 크게 잘못 둔 내 수를 모음
function myMiss() {
  const o = [];
  for (const g of games) {
    if (!g.P) continue; const c = new Chess(), f = [c.fen()]; try { for (const u of g.moves) { c.move(uciObj(u)); f.push(c.fen()); } } catch { continue; }
    for (let i = 1; i < g.moves.length; i++) {
      const id = `${g.t}.${i}`, a = g.P[i]?.lines, n = g.P[i + 1]; if (f[i].split(" ")[1] !== g.color || !a || !n || lnS.fix[id] || a[0].pv[0] === g.moves[i]) continue;
      const best = winOf(a[0]), now = n.end ? (i === g.moves.length - 1 && c.isCheckmate() ? 1 : 0.5) : 1 - winOf(n.lines[0]);
      if (best - now >= 0.12) o.push({ id, fen: f[i - 1], sol: [g.moves[i - 1], a[0].pv[0]], r: 0, t: [], mine: { san: new Chess(f[i]).move(uciObj(g.moves[i])).san, who: `${g.boss ? josa(foe(g), "과/와") : foe(g) + "과"} 둔 대국` } });
    }
  }
  return o.reverse();
}
const row = (act, t, sub, right = "", cls = "") => `<button class="lr ${cls}" data-go="${act}"><span><b>${t}</b><small>${sub}</small></span>${right}</button>`;
const dots = (c) => `<i class="dots" role="img" aria-label="${c.lines.length}갈래 중 ${lnGot(c)}갈래 익힘">${c.lines.map((l) => `<u class="${["", "a", "b"][lnS.L[l.key]?.s ?? 0]}"></u>`).join("")}</i>`;
function lnMenu() {
  const box = $("lnPick"), V = lnView;
  if (V?.c) {
    const c = COURSES.find((x) => x.id === V.c);
    box.innerHTML = `<button class="bk" data-go="root">‹ 학습</button><h2>${c.name}</h2><p class="sm">${c.side ? `${SIDE[c.side]}으로 둘 때 · ` : ""}${c.sub}</p><ol class="idea">${c.ideas.map((x) => `<li>${x}</li>`).join("")}</ol><p class="lab">상대의 대답에 따라 갈래를 나눴습니다</p>` +
      c.lines.map((l) => { const p = lnS.L[l.key]; return row((p ? "solo." : "see.") + l.key, l.name, l.sub, `<em class="${["", "a", "b"][p?.s ?? 0]}">${["배우기", "혼자 두기", "익힘"][p?.s ?? 0]}</em>`); }).join("");
  } else if (V === "les") {
    box.innerHTML = `<button class="bk" data-go="root">‹ 학습</button><h2>그림 강의</h2><p class="sm">판을 보며 읽고, 바로 풀어 봅니다. 한 강의에 2~3분이면 됩니다.</p>` +
      CHAPTERS.map(([n, l]) => `<p class="lab">${n}</p>` + l.map((x) => row("ls." + x.id, x.name, x.sub, lnS.les[x.id] ? '<em class="b">마침</em>' : `<em>${x.pages.length}쪽</em>`)).join("")).join("");
  } else if (V === "end") {
    const G4 = { mate: "체크메이트하기", queen: "폰을 안전하게 승격하기", draw: "비기기" };
    box.innerHTML = `<button class="bk" data-go="root">‹ 학습</button><h2>메이트와 엔드게임</h2><p class="sm">이긴 판을 끝까지 이기는 연습입니다. 상대는 가장 강한 엔진입니다.</p>` +
      DRILLS.map((d) => row("pr." + d.id, d.name, `${SIDE[d.fen.split(" ")[1]]}으로 ${G4[d.goal]}`, lnS.end[d.id] ? `<em class="b">${d.goal === "draw" ? "성공" : `최고 ${lnS.end[d.id]}수`}</em>` : `<em>도전</em>`)).join("");
  } else {
    const due = lnDue(), miss = myMiss(), list = COURSES.filter((c) => (lnS.side === "t" ? !c.side : c.side === lnS.side)), rest = COURSES.every((c) => !lnGot(c));
    box.innerHTML = (due.length ? row("due", `오늘 복습 ${due.length}개`, "잊기 전에 한 번씩 다시 둡니다", "<em>시작</em>", "hot") : "") +
      `<details class="rule"${rest ? " open" : ""}><summary>외우기 전에: 오프닝 원칙 5가지</summary><ol>${RULES.map(([a, b]) => `<li><b>${a}</b> ${b}</li>`).join("")}</ol></details>` +
      `<p class="lab">강의</p>` + row("les", "그림 강의", "전술, 체크메이트 모양, 전략, 엔드게임", `<em>${ALL.filter((x) => lnS.les[x.id]).length}/${ALL.length}</em>`) +
      `<p class="lab">오프닝</p><div class="seg" role="radiogroup" aria-label="어느 쪽 오프닝">${[["w", "백일 때"], ["b", "흑일 때"], ["t", "함정"]].map(([v, t]) => `<label><input type="radio" name="lns" value="${v}"${lnS.side === v ? " checked" : ""}><span>${t}</span></label>`).join("")}</div>` +
      list.map((c) => row("c." + c.id, c.name, `${c.tag} · ${c.sub}`, dots(c))).join("") +
      `<p class="lab">다른 연습</p>` + row("end", "메이트와 엔드게임", "이긴 판을 확실히 끝내기", `<em>${Object.keys(lnS.end).length}/${DRILLS.length}</em>`) +
      row("mine", "내 실수 다시 풀기", miss.length ? "내 대국에서 놓친 최선의 수를 찾습니다" : "경기 리뷰를 하면 큰 실수가 여기에 모입니다", miss.length ? `<em>${miss.length}개</em>` : "") +
      row("co", "좌표 익히기", "30초 동안 불러 주는 칸 누르기", lnS.co.w || lnS.co.b ? `<em>최고 ${Math.max(lnS.co.w ?? 0, lnS.co.b ?? 0)}</em>` : "");
  }
}
$("lnPick").onclick = (e) => {
  const a = e.target.closest("[data-go]")?.dataset.go; if (!a) return; const [k, ...r] = a.split("."), x = r.join(".");
  if (k === "root") lnView = null; else if (k === "c") lnView = { c: x }; else if (k === "end") lnView = "end"; else if (k === "les") lnView = "les"; else if (k === "ls") return lsStart(x);
  else if (k === "see" || k === "solo") return lnStart(x, k === "solo"); else if (k === "due") return lnStart(lnDue()[0].key, true, true);
  else if (k === "pr") return prStart(x); else if (k === "co") return coStart(); else if (k === "mine") { if (myMiss().length) pzNext("mine"); return; }
  lnMenu(); scrollTo(0, 0); $("lnPick").querySelector("button")?.focus({ preventScroll: true });
};
$("lnPick").onchange = (e) => { if (e.target.name === "lns") { lnS.side = e.target.value; lnSave(); lnMenu(); $("lnPick").querySelector("[name=lns]:checked").focus({ preventScroll: true }); } };
function studyStart(g) {
  settleClock(); if (G && !G.over && !study(G)) held = G.moves.length ? G : null;
  R = null; coach = false; busy = 0; sel = hintMv = null; flip = false; $("err").hidden = true; token++;
  G = { moves: [], level, assisted: true, over: null, ...g }; replay(); saveG(); draw(); scrollTo(0, 0);
}
/* 오프닝 따라 두기와 혼자 두기 */
function lnStart(key, solo, due) {
  const l = lnOf(key); lnView = { c: l.c.id };
  studyStart({ color: l.side, ln: { key, l, solo, due, err: 0, miss: 0, opp: "", msg: "" } }); lnNext();
}
const lnNo = (i) => `${(i >> 1) + 1}${i % 2 ? "…" : "."}`;
async function lnNext() {
  const z = G.ln, i = G.moves.length, m = z.l.m[i], my = ++token; z.arrow = null; z.miss = 0; z.cls = "";
  if (!m) return lnDone();
  if (chess.turn() === G.color) {
    if (z.solo) z.msg = i < 2 ? "배운 대로 두어 보세요" : "다음 수는 무엇일까요?"; else { z.msg = `<b>${m[1]}</b> ${m[2]}`; z.arrow = m[0]; }
    return draw();
  }
  if (!i) { z.msg = "상대가 먼저 둡니다"; draw(); }
  await settled(); await sleep(i ? (z.solo ? 350 : 500) : 700); if (my !== token) return;
  z.mark = null; z.opp = `상대 ${lnNo(i)}${m[1]}` + (m[2] && !z.solo ? ` · ${m[2]}` : ""); pzPush(m[0]); await settled(); if (my === token) lnNext();
}
async function lnMove(u, dropped) {
  const z = G.ln, i = G.moves.length, m = z.l.m[i], before = chess.fen(), ok = u === m[0], my = ++token;
  if (ok) { if (z.solo) z.mark = { s: u.slice(2, 4), k: "lnok", n: i + 1 }; z.arrow = null; if (z.solo) { z.cls = "ok"; z.msg = `<b>${m[1]}</b> ${m[2]}`; } pzPush(u, dropped); await settled(); await sleep(z.solo ? 900 : 150); if (my === token) lnNext(); return; }
  const san = new Chess(before).move(uciObj(u)).san; z.arrow = null; if (z.solo) { if (!z.miss++) z.err++; z.mark = { s: u.slice(2, 4), k: "pzno", n: i + 1 }; }
  pzPush(u, dropped); await settled(); await sleep(z.solo ? 550 : 200); if (my !== token) return;
  const after = fens.at(-1); chess.undo(); G.moves.pop(); fens.pop(); view = fens.length - 1; z.mark = null;
  if (!z.solo) { z.arrow = m[0]; return draw([{ before, uci: u, back: true }]); }
  z.cls = "no"; lnHelp(); const clue = z.msg; z.msg = `${josa(san, "은/는")} 배운 수가 아닙니다. ${clue}`; draw([{ before, uci: u, back: true }]);
  try { const [a, b] = await Promise.all([lookAt(before), lookAt(after)]); if (my !== token || !a.lines) return; if (b.lines && winOf(a.lines[0]) - (1 - winOf(b.lines[0])) < 0.03) { z.msg = `${san}도 좋은 수입니다. 다만 여기서는 배운 수를 찾아보세요. ${clue}`; panels(); } } catch {}
}
// 혼자 두기에서 막혔을 때: 처음엔 이유와 움직일 말, 다음엔 화살표
function lnHelp() {
  const z = G.ln, m = z.l.m[G.moves.length]; const two = z.helpAt === G.moves.length; z.helpAt = G.moves.length;
  if (two) { z.arrow = m[0]; hintMv = null; z.msg = `<b>${m[1]}</b> ${m[2]}`; } else { hintMv = { from: m[0].slice(0, 2), to: m[0].slice(0, 2) }; z.msg = `힌트: ${m[2].replace(new RegExp(m[1].replace(/[+#]/g, ""), "g"), "이 수")}`; }
}
function lnDone() {
  const z = G.ln, p = (lnS.L[z.key] ??= { s: 0, b: 0, d: 0 }); z.arrow = z.mark = null;
  if (!z.solo) p.s = Math.max(p.s, 1);
  else if (!z.err) { const early = p.s === 2 && p.d > Date.now(); p.s = 2; if (!early) { p.d = Date.now() + GAP[Math.min(p.b, GAP.length - 1)] * DAY - DAY / 4; p.b++; } z.days = Math.max(1, Math.round((p.d - Date.now()) / DAY)); }
  else if (p.s === 2) { p.b = 0; p.d = Date.now(); } else p.s = Math.max(p.s, 1);
  lnSave(); G.over = { text: "", detail: "" }; draw();
}
/* 메이트와 엔드게임 */
function prStart(id) {
  const d = DRILLS.find((x) => x.id === id); let fen = d.fen; lnView = "end";
  if (d.mix) for (let n = 0; n < 200; n++) { // 매번 다른 자리에서 시작
    const S = [...Array(64).keys()].sort(() => Math.random() - 0.5), k = S.find((x) => [2, 3, 4, 5].includes(x % 8) && [2, 3, 4, 5].includes(x >> 3)), b = Array(64).fill(""); b[k] = "k";
    const r = S.filter((x) => x >> 3 >= 6 && !b[x]); ["K", ...d.mix].forEach((p, i) => (b[r[i]] = p));
    const f = [0, 1, 2, 3, 4, 5, 6, 7].map((y) => b.slice(y * 8, y * 8 + 8).map((x) => x || "1").join("").replace(/1+/g, (x) => x.length)).join("/") + " w - - 0 1", t = new Chess(f);
    if (!t.attackers(t.findPiece({ type: "k", color: "b" })[0], "w").length && t.moves({ verbose: true }).some((m) => m.piece !== "k")) { fen = f; break; }
  }
  studyStart({ color: fen.split(" ")[1], start: fen, level: 3000, pr: { id, d } });
}
// 폰이 안전하게 승격했는지, 오래 버텨 비겼는지. play() 뒤에 확인
function prCheck() {
  const d = G.pr.d, n = Math.ceil(G.moves.length / 2), me = chess.board().flat().filter((p) => p?.color === G.color), op = chess.board().flat().filter((p) => p && p.color !== G.color);
  if (d.goal === "queen") {
    const big = me.some((p) => p.type === "q" || (p.type === "r" && d.id !== "lucena"));
    if (big && chess.turn() === G.color) return finish(1, "승격"), true; // 상대가 잡지 못하고 내 차례가 돌아옴
    if (!me.some((p) => p.type === "p" || p.type === "q")) return finish(0.5, "폰을 잃음"), true;
  }
  if (d.goal === "draw" && (n >= 30 || !op.some((p) => p.type !== "k"))) return finish(0.5, "끝까지 막음"), true;
  if (d.goal === "draw" && op.some((p) => p.type === "q")) return finish(0, "상대 폰이 승격"), true;
  return false;
}
function prEnd(score, why) {
  const { id, d } = G.pr, n = Math.ceil(G.moves.length / 2), win = d.goal === "draw" ? score >= 0.5 : score === 1; busy = 0;
  G.pr.win = win; G.pr.why = why; G.pr.n = n; G.score = score; if (win && !G.pr.help) lnS.end[id] = Math.min(lnS.end[id] ?? 999, n); lnSave(); G.over = { text: "", detail: "" };
}
/* 좌표 익히기 */
let coIv = 0;
function coStart() { lnView = null; const c = lnS.coSide ?? "w"; studyStart({ color: c, co: { n: 0, bad: 0, end: Date.now() + 30000, q: coPick() } }); clearInterval(coIv); const g = G; coIv = setInterval(() => { if (G !== g || g.over) return clearInterval(coIv); if (Date.now() >= g.co.end) { clearInterval(coIv); lnS.co[g.color] = Math.max(lnS.co[g.color] ?? 0, g.co.n); lnSave(); g.over = { text: "", detail: "" }; draw(); } else $("lnSide").nextElementSibling.textContent = `${Math.ceil((g.co.end - Date.now()) / 1000)}초 · ${g.co.n}개`; }, 200); }
const coPick = (old) => { let s; do s = "abcdefgh"[Math.floor(Math.random() * 8)] + (1 + Math.floor(Math.random() * 8)); while (s === old); return s; };
function coTap(s) {
  const z = G.co; if (G.over || !s) return; const ok = s === z.q, c = cellOf(s);
  c.animate([{ boxShadow: `inset 0 0 0 99px ${ok ? "#4f9a58" : "#d0503f"}` }, { boxShadow: "inset 0 0 0 99px transparent" }], { duration: 420 });
  if (ok) { z.n++; z.q = coPick(z.q); z.say = ""; } else { z.bad++; z.say = `그 칸은 ${s}입니다`; } lnPanel();
}
/* 학습 화면 위아래 글 */
const btns = (l) => l.map(([id, t, go]) => `<button data-do="${id}" class="wide${go ? " go" : ""}">${t}</button>`).join("");
function lnPanel() {
  if (G.ls) return lsPanel();
  const { ln: z, pr, co } = G, over = !!G.over, msg = $("lnMsg"), set = (e, h) => { if (e.memo !== h) { e.memo = h; e.innerHTML = h; } }, right = $("lnSide").nextElementSibling;
  $("lnTools").hidden = over || !!pr; $("lnEnd").hidden = !over; $("lnBack").hidden = $("lnMore").hidden = !z || z.solo; $("lnMore").disabled = !myTurn(); $("lnHelpB").hidden = !z; $("lnCard").classList.toggle("two2", !!co); let cls = "", end = "";
  if (z) {
    const L = z.l.m, mineN = L.filter((_, i) => (i % 2 === 0) === (G.color === "w")).length, k = G.moves.filter((_, i) => (i % 2 === 0) === (G.color === "w")).length;
    $("lnSide").textContent = `${z.l.c.name} · ${z.l.name}`; right.textContent = `${z.solo ? "혼자" : "따라"} ${Math.min(k, mineN)}/${mineN}`; set($("lnOpp"), over ? "" : z.opp);
    $("lnHelpB").lastElementChild.textContent = z.solo ? (z.helpAt === G.moves.length ? "정답 보기" : "힌트") : "대신 두기"; $("lnHelpB").disabled = !myTurn(); $("lnBack").disabled = !myTurn() || G.moves.length < 2;
    cls = over ? "ok" : z.cls ?? "";
    if (!over) set(msg, z.msg);
    else {
      const due = z.due ? lnDue().filter((x) => x.key !== z.key || z.err) : [], sib = z.l.c.lines.map((x) => lnOf(x.key)), nx = sib.find((x) => (lnS.L[x.key]?.s ?? 0) < 2 && x.key !== z.key);
      set(msg, !z.solo ? "끝까지 따라 뒀습니다!" : z.err ? `거의 다 왔습니다. ${z.err}번 막혔습니다` : "한 번도 안 틀리고 뒀습니다!"); if (z.solo && z.err) cls = "";
      end = `<p>${!z.solo ? "이제 화살표 없이 기억나는 대로 두어 보세요. 막히면 힌트가 나옵니다." : z.err ? "바로 한 번 더 두면 훨씬 잘 기억납니다." : chess.isCheckmate() ? `체크메이트까지 익혔습니다. ${z.days}일 뒤에 다시 물어보겠습니다.` : `${z.days}일 뒤에 다시 물어보겠습니다. 여기서부터는 아래 계획대로 두면 됩니다.`}</p>` +
        `<div class="plan"><b>${chess.isGameOver() ? "기억할 점" : "여기서부터의 계획"}</b><ul>${z.l.plan.map((x) => `<li>${x}</li>`).join("")}</ul></div>` +
        btns([!z.solo || z.err ? ["solo", z.solo ? "한 번 더 두기" : "혼자 두어 보기", 1] : due.length ? ["due", `다음 복습 (${due.length}개 남음)`, 1] : nx ? ["next", `다음 갈래: ${nx.name}`, 1] : ["list", "목록으로", 1],
          ...(z.solo && !chess.isGameOver() ? [["play", `이 자리부터 AI ${level}과 두기`]] : []), ["see", "설명 다시 보기"], ...(z.solo && !z.err && !due.length && !nx ? [] : [["list", "그만하기"]])]);
      $("lnEnd").nx = nx?.key;
    }
  } else if (pr) {
    const d = pr.d; $("lnSide").textContent = d.name; right.textContent = `${Math.ceil(G.moves.length / 2)}수`; set($("lnOpp"), "");
    if (!over) set(msg, `<ol>${d.tip.map((t) => `<li>${t}</li>`).join("")}</ol>`);
    else {
      cls = pr.win ? "ok" : "no"; set(msg, pr.win ? `성공했습니다! ${pr.n}수` : `아쉽습니다. ${pr.why}`);
      end = `<p>${pr.win ? (pr.help ? "힌트나 무르기를 써서 최고 기록에는 넣지 않았습니다." : `내 최고 기록은 ${lnS.end[pr.id]}수입니다.`) : pr.why === "스테일메이트" ? "상대가 체크는 아닌데 둘 곳이 없어 무승부가 됐습니다. 상대 킹이 갈 칸을 하나 남겨 두세요." : d.tip.at(-1)}</p>` + btns([["pr", d.mix ? "다른 자리에서 다시" : "다시 하기", 1], ["list", "목록으로"]]);
    }
  } else if (co) {
    $("lnSide").textContent = `${SIDE[G.color]} 쪽에서 보기`; set($("lnOpp"), co.say ?? "");
    if (!over) { set(msg, `<strong>${co.q}</strong>`); if (!right.textContent.includes("초")) right.textContent = "30초 · 0개"; }
    else { cls = "ok"; right.textContent = ""; set(msg, `${co.n}칸을 찾았습니다`); end = `<p>틀린 횟수 ${co.bad}번. 최고 기록은 ${lnS.co[G.color]}칸입니다. 가로는 a~h, 세로는 1~8입니다.</p>` + btns([["co", "다시 하기", 1], ["coF", `${SIDE[G.color === "w" ? "b" : "w"]} 쪽에서 하기`], ["list", "그만하기"]]); }
  }
  msg.className = (co && !over ? "big " : "") + (pr && !over ? "tips " : "") + cls; if (over) set($("lnEnd"), end);
}
$("lnEnd").onclick = (e) => {
  const a = e.target.closest("[data-do]")?.dataset.do, z = G?.ln; if (!a) return; if (G.ls) return lsAct(a);
  if (a === "solo") lnStart(z.key, true, z.due); else if (a === "see") lnStart(z.key, false); else if (a === "next") lnStart($("lnEnd").nx, lnS.L[$("lnEnd").nx]?.s >= 1); else if (a === "due") lnStart((lnDue().find((x) => x.key !== z.key) ?? lnDue()[0]).key, true, true);
  else if (a === "play") lnPlay(); else if (a === "pr") prStart(G.pr.id); else if (a === "co") coStart(); else if (a === "coF") { lnS.coSide = G.color === "w" ? "b" : "w"; coStart(); } else home();
};
$("lnQuit").onclick = home;
// 지금 둘 수를 자세히: 하는 일, 깊은 설명, 자주 하는 실수, 다른 좋은 수
$("lnMore").onclick = () => {
  const z = G.ln, i = G.moves.length, m = z.l.m[i]; if (!myTurn() || !m) return; const d = DETAIL[m[3]] ?? {}, box = $("detT"); box.replaceChildren(el("h3", "", `${lnNo(i)}${m[1]} 자세히 보기`), el("p", "", m[2]));
  const sec = (t) => box.append(el("b", "dh", t)), V = { own: "내", opp: "상대", oppS: "상대가", ownS: "내가" };
  const does = pros(features(chess.fen(), m[0], G.moves.at(-1)?.slice(2, 4) ?? ""), V).slice(0, 3); if (does.length) { sec("이 수가 하는 일"); const u = el("ul"); for (const x of does) u.append(el("li", "", x)); box.append(u); }
  if (d.w) { sec("조금 더 깊이"); box.append(el("p", "", d.w)); }
  if (d.s) { sec("자주 하는 실수"); for (const [san, p, why] of d.s) { const e = el("p", "slip"); e.append(el("b", "", san), p >= 5 ? el("i", "", `약 ${p}%가 둠`) : "", el("span", "", why)); box.append(e); } if (d.s.some((x) => x[1] >= 5)) box.append(el("p", "nt", "비율은 1000~1300점대를 흉내 내는 AI로 계산한 값입니다.")); }
  if (d.g) { sec("이 수도 좋습니다"); box.append(el("p", "", `${d.g.join(", ")}. 이 갈래에서는 ${josa(m[1], "을/를")} 배웁니다.`)); }
  $("det").showModal(); $("det").scrollTop = 0;
};
/* 그림 강의 */
const ALL = CHAPTERS.flatMap(([c, l]) => l.map((x) => ({ ...x, c })));
const lsPage = () => G.ls.l.pages[G.ls.i];
function lsStart(id, i = 0) {
  const l = ALL.find((x) => x.id === id), p = l.pages[i], own = l.pages.find((x) => x.m)?.f.split(" ")[1] ?? "w"; lnView = "les";
  studyStart({ color: own, start: p.f, ls: { l, i, can: !!p.m, miss: 0, msg: p.t, cls: "", order: p.q ? p.q.map((_, k) => k).sort(() => Math.random() - 0.5) : null, got: !p.m && !p.q } });
}
async function lsMove(u, dropped) {
  const z = G.ls, p = lsPage(), before = chess.fen(), t = new Chess(before), m = t.move(uciObj(u)), my = ++token, ok = p.m.includes(u) || (p.mate && t.isCheckmate()); z.help = null;
  z.mark = { s: u.slice(2, 4), k: ok ? "pzok" : "pzno", n: 1 }; if (ok) z.can = false; pzPush(u, dropped); await settled(); await sleep(ok ? 500 : 650); if (my !== token) return;
  if (ok) {
    if (u === p.m[0]) for (const r of p.r ?? []) { z.mark = null; pzPush(r); await settled(); await sleep(650); if (my !== token) return; }
    z.got = true; z.cls = "ok"; z.msg = p.ok; return draw();
  }
  chess.undo(); G.moves.pop(); fens.pop(); view = 0; z.mark = null; z.miss++; z.cls = "no"; z.msg = `${m.san}보다 좋은 수가 있습니다. ${p.t}`; if (z.miss > 1) z.help = p.m[0]; draw([{ before, uci: u, back: true }]);
}
function lsPanel() {
  const z = G.ls, p = lsPage(), n = z.l.pages.length, msg = $("lnMsg"), last = z.i === n - 1, set = (e, h) => { if (e.memo !== h) { e.memo = h; e.innerHTML = h; } };
  $("lnTools").hidden = true; $("lnEnd").hidden = false; $("lnSide").textContent = `${z.l.c} · ${z.l.name}`; $("lnSide").nextElementSibling.textContent = `${z.i + 1}/${n}`; set($("lnOpp"), "");
  set(msg, z.msg); msg.className = "page " + z.cls;
  const nav = z.fin ? "" : `<div class="lsn"><button data-do="prev">${z.i ? "이전" : "그만하기"}</button><button data-do="fwd" class="${z.got ? "go" : ""}">${z.got ? (last ? "마치기" : "다음") : "건너뛰기"}</button></div>`;
  let h = "";
  if (z.fin) { const nx = ALL[ALL.findIndex((x) => x.id === z.l.id) + 1], k = z.l.kind; h = btns([nx ? ["lsnx", `다음 강의: ${nx.name}`, 1] : ["list", "목록으로", 1], ...(k ? [["lspz", k.startsWith("pr.") ? "직접 끝까지 해 보기" : "이 주제 퍼즐 풀기"]] : []), ["lsre", "처음부터 다시"], ...(nx ? [["list", "그만하기"]] : [])]); $("lnEnd").nx = nx?.id; }
  else if (p.q) h = `<div class="opts">${z.order.map((k) => `<button data-do="q${k}" class="${z.got ? (k === p.k ? "y" : k === z.pick ? "x" : "") : ""}"${z.got ? " disabled" : ""}>${p.q[k]}</button>`).join("")}</div>`;
  else if (p.m && !z.got) h = `<p class="sm">판에서 직접 두어 보세요.${z.miss > 1 ? " 화살표가 정답입니다." : ""}</p>`;
  set($("lnEnd"), h + nav);
}
function lsAct(a) {
  const z = G.ls, p = lsPage(); token++;
  if (a === "prev") return z.i ? lsStart(z.l.id, z.i - 1) : home();
  if (a === "fwd") { if (z.i < z.l.pages.length - 1) return lsStart(z.l.id, z.i + 1); lnS.les[z.l.id] = 1; lnSave(); z.fin = true; z.can = false; z.cls = "ok"; z.msg = `‘${z.l.name}’ 강의를 마쳤습니다.${z.l.kind ? " 바로 연습하면 훨씬 오래 기억납니다." : ""}`; return draw(); }
  if (a[0] === "q" && !z.got) { z.pick = +a.slice(1); z.got = true; const ok = z.pick === p.k; z.cls = ok ? "ok" : "no"; z.msg = `${ok ? "맞습니다." : `정답은 ‘${p.q[p.k]}’입니다.`} ${p.ok}`; return draw(); }
  if (a === "lsnx") return lsStart($("lnEnd").nx); if (a === "lsre") return lsStart(z.l.id);
  if (a === "lspz") { const k = z.l.kind; if (k.startsWith("pr.")) return prStart(k.slice(3)); pzS.kind = k; pzS.diff = -250; pzSave(); setMode("puzzle"); return pzNext(); }
  home();
}
$("lnHelpB").onclick = () => { const z = G.ln; if (!myTurn()) return; if (!z.solo) return lnMove(z.l.m[G.moves.length][0]); if (!z.miss++) z.err++; z.cls = ""; lnHelp(); sel = null; draw(); };
$("lnBack").onclick = () => { if (!myTurn() || G.moves.length < 2) return; const back = []; for (let k = 0; k < 2; k++) { back.push({ before: fens[G.moves.length - 1], uci: G.moves.pop(), back: true }); } const z = G.ln; replay(); const o = z.l.m[G.moves.length - 1]; z.opp = o ? `상대 ${lnNo(G.moves.length - 1)}${o[1]}` + (o[2] ? ` · ${o[2]}` : "") : ""; draw(back); lnNext(); };
// 배운 자리부터 지금 고른 상대와 이어 두기
function lnPlay() {
  const m = [...G.moves], c = G.color, from = G.ln.key; setMode("free"); held = null; coach = coachWant;
  G = { moves: m, color: c, level, assisted: false, over: null, from }; flip = false; sel = hintMv = null; token++; busy = 0; replay(); saveG(); rating(); draw(); coachSay(); aiTurn(); scrollTo(0, 0);
}
// 리포트: 배운 오프닝을 어디까지 따라갔는지
function lnReport() {
  let best = null; for (const l of LINES) { if (l.side !== G.color || !l.c.side) continue; let k = 0; while (k < l.m.length && l.m[k][0] === G.moves[k]) k++; if (k >= 3 && (!best || k > best.k)) best = { l, k }; }
  if (!best || G.start) return;
  const { l, k } = best, mineOff = k < l.m.length && k < G.moves.length && (k % 2 === 0) === (G.color === "w"), b = el("section", "pad lnr"), san = chess.history();
  b.append(el("h3", "", `오프닝: ${l.c.name}`), el("p", "", k >= l.m.length ? `‘${l.name}’ 갈래를 끝까지 배운 대로 뒀습니다.` : mineOff ? `${lnNo(k)}${san[k]}에서 배운 수와 달라졌습니다. 이 자리에서는 ${l.m[k][1]}: ${l.m[k][2]}` : k < G.moves.length ? `${lnNo(k)}${san[k]}에서 상대가 다른 길로 갔습니다. 그때부터는 원칙대로 두면 됩니다.` : "여기까지는 배운 대로입니다."));
  const go = el("button", "wide", lnS.L[l.key]?.s ? "이 갈래 혼자 두어 보기" : "이 갈래 배우기"); go.onclick = () => lnStart(l.key, !!lnS.L[l.key]?.s); b.append(go); $("report").append(b);
}

/* ---------- 기물 모양 ---------- */
$("skins").innerHTML = [["soft", "부드러운"], ["warm", "따뜻한"], ["classic", "기존"]].map(([k, n]) => `<label><input type="radio" name="skin" value="${k}"${k === skin ? " checked" : ""}><span><i><img src="${PIECES[k].wn}" alt=""><img src="${PIECES[k].bq}" alt=""></i>${n}</span></label>`).join("");
$("skins").onchange = (e) => { skin = e.target.value; store.set("skin", skin); draw(); rasterize(skin); };
const setBoard = (k) => { document.documentElement.dataset.board = k; };
let boardCol = store.get("board", "sage"); if (!["sage", "wood", "sky", "gray"].includes(boardCol)) boardCol = "sage"; setBoard(boardCol);
$("boards").innerHTML = [["sage", "청록"], ["wood", "나무"], ["sky", "하늘"], ["gray", "회색"]].map(([k, n]) => `<label data-board="${k}"><input type="radio" name="board" value="${k}"${k === boardCol ? " checked" : ""}><span><i></i>${n}</span></label>`).join("");
$("boards").onchange = (e) => { setBoard(e.target.value); store.set("board", e.target.value); };
if (canOffline && navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener("controllerchange", () => location.reload()); // 새 버전 바로 적용

rating(); draw(); rasterize(skin); prepareOffline();
