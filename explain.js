// 한 수가 판 위에서 실제로 무엇을 바꾸는지 찾아 한국어로 설명합니다. 모든 문장은 판을 계산해 확인된 사실만 씁니다.
import { Chess } from "./chess.js";

export const PN = { p: "폰", n: "나이트", b: "비숍", r: "룩", q: "퀸", k: "킹" };
export const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const other = (s) => (s === "w" ? "b" : "w");
const obj = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
const FILES = "abcdefgh";

/** 받침에 맞는 조사: josa("나이트", "을/를") */
export function josa(w, pair) {
  const [a, b] = pair.split("/"), c = w.replace(/[^가-힣0-9]+$/, "").slice(-1), D = { 0: 21, 1: 8, 3: 16, 6: 1, 7: 8, 8: 8 };
  const f = c >= "가" ? (c.charCodeAt(0) - 44032) % 28 : D[c] ?? 0;
  if (a === "으로") return w + (f && f !== 8 ? a : b);
  return w + (f ? a : b);
}

// side가 둘 차례인 판. 상대 킹이 이미 공격받는 자리면 만들 수 없음(null)
function withTurn(fen, side) {
  const p = fen.split(" ");
  if (p[1] === side) return new Chess(fen);
  p[1] = side; p[3] = "-";
  const c = new Chess(p.join(" ")), k = c.findPiece({ type: "k", color: other(side) })[0];
  return c.attackers(k, side).length ? null : c;
}
// chess.js 내부 표현(0x88). 화면 표시용 정보를 만들지 않아 훨씬 빠릅니다.
const idx = (sq) => FILES.indexOf(sq[0]) + (8 - sq[1]) * 16, name = (i) => FILES[i & 7] + (8 - (i >> 4));
// 한 칸에서 서로 잡고 잡을 때 둘 차례인 쪽이 얻는 기물 점수
export function see(c, sq) {
  const t = typeof sq === "number" ? sq : idx(sq), m = c._moves({ legal: true }).filter((x) => x.to === t && x.captured).sort((a, b) => VAL[a.piece] - VAL[b.piece])[0];
  if (!m) return 0;
  c._makeMove(m); const v = Math.max(0, VAL[m.captured] - see(c, t)); c._undoMove();
  return v;
}
// color의 기물 중 상대가 이득을 보며 잡을 수 있는 것
export function loose(fen, color) {
  const c = withTurn(fen, other(color)), out = new Map(); if (!c) return out;
  for (const sq of new Set(c._moves({ legal: true }).filter((m) => m.captured).map((m) => name(m.to)))) {
    const p = c.get(sq), g = p ? see(c, sq) : 0; if (g > 0) out.set(sq, { sq, type: p.type, g });
  }
  return out;
}
const DIRS = { b: [[1, 1], [1, -1], [-1, 1], [-1, -1]], r: [[1, 0], [-1, 0], [0, 1], [0, -1]] }; DIRS.q = [...DIRS.b, ...DIRS.r];
function lineTactic(c, sq, color) { // 핀과 스큐어
  const p = c.get(sq); if (!DIRS[p.type]) return null;
  const f = FILES.indexOf(sq[0]), r = +sq[1];
  for (const [dx, dy] of DIRS[p.type]) {
    const seen = [];
    for (let i = 1; i < 8 && seen.length < 2; i++) {
      const s = FILES[f + dx * i] && r + dy * i > 0 && r + dy * i < 9 ? FILES[f + dx * i] + (r + dy * i) : null; if (!s) break;
      const q = c.get(s); if (q) seen.push({ sq: s, ...q });
    }
    const [a, b] = seen; if (!a || !b || a.color === color || b.color === color) continue;
    if (a.type === "k" && VAL[b.type] >= 3 && (VAL[b.type] > VAL[p.type] || c.attackers(b.sq, b.color).every((x) => x === a.sq))) return { kind: "skewer", a, b };
    if (a.type !== "k" && a.type !== "p" && (b.type === "k" || VAL[b.type] > Math.max(VAL[a.type], VAL[p.type]))) return { kind: "pin", a, b };
  }
  return null;
}
const pawnsOn = (c, file, color) => [1, 2, 3, 4, 5, 6, 7, 8].filter((r) => { const p = c.get(file + r); return p?.type === "p" && p.color === color; });
function passed(c, sq, color) {
  const f = FILES.indexOf(sq[0]), r = +sq[1];
  return [f - 1, f, f + 1].every((x) => !FILES[x] || !pawnsOn(c, FILES[x], other(color)).some((y) => (color === "w" ? y > r : y < r)));
}
const reach = (fen, sq) => { const c = withTurn(fen, new Chess(fen).get(sq)?.color ?? "w"); return c ? c.moves({ square: sq }).length : null; };

/** 한 수의 특징 */
export function features(fen, uci, prevTo) {
  const c = new Chess(fen), side = c.turn(), opp = other(side), n = +fen.split(" ")[5], rights = c.getCastlingRights(side);
  const m = c.move(obj(uci)), after = c.fen(), f = { m, side, opp, fen, after, n, mate: c.isCheckmate(), check: c.inCheck(), castle: /^O-O/.test(m.san) };
  const ownB = loose(fen, side), ownA = f.mate ? new Map() : loose(after, side), oppB = loose(fen, opp), oppA = f.mate ? new Map() : loose(after, opp);
  f.ownA = ownA; f.ownB = ownB;
  f.gain = m.captured ? (m.isEnPassant() ? 1 : oppB.get(m.to)?.g ?? 0) : 0;
  f.recapture = !!m.captured && prevTo === m.to;
  const homeA = ownA.get(m.to), homeB = ownB.get(m.from);
  f.fled = homeB && !homeA && homeB.type !== "p" ? homeB : null;
  f.saved = f.check ? [] : [...ownB.values()].filter((x) => x.sq !== m.from && !ownA.has(x.sq) && c.get(x.sq)?.color === side && (x.g >= 2 || x.type === "p")).sort((a, b) => b.g - a.g);
  f.dropped = [...ownA.values()].filter((x) => (x.sq === m.to ? x.g > (m.captured ? VAL[m.captured] : 0) : !ownB.has(x.sq))).sort((a, b) => b.g - a.g);
  f.ignored = [...ownA.values()].filter((x) => x.sq !== m.to && ownB.has(x.sq) && x.g >= 2).sort((a, b) => b.g - a.g);
  f.threats = [...oppA.values()].filter((x) => !oppB.has(x.sq) && (x.g >= 2 || x.type === "p")).sort((a, b) => b.g - a.g);
  f.missed = [...oppB.values()].filter((x) => x.sq !== m.to && x.g >= 2).sort((a, b) => b.g - a.g);
  // 포크
  if (!homeA && !f.mate) {
    const t = []; for (const row of c.board()) for (const p of row) if (p && p.color === opp && p.type !== "p" && c.attackers(p.square, side).includes(m.to) && (p.type === "k" || VAL[p.type] > VAL[c.get(m.to).type] || !c.attackers(p.square, opp).length)) t.push(p);
    if (t.length >= 2) f.fork = t.sort((a, b) => (b.type === "k") - (a.type === "k") || VAL[b.type] - VAL[a.type]).slice(0, 2);
    f.line = lineTactic(c, m.to, side);
  }
  f.discover = f.threats.find((x) => !c.attackers(x.sq, side).includes(m.to)) && f.threats.find((x) => !c.attackers(x.sq, side).includes(m.to) && new Chess(fen).attackers(x.sq, side).length < c.attackers(x.sq, side).length);
  const home = side === "w" ? "1" : "8";
  f.develop = n <= 14 && (m.piece === "n" || m.piece === "b") && m.from[1] === home && m.to[1] !== home;
  f.undevelop = n <= 20 && (m.piece === "n" || m.piece === "b") && m.to[1] === home && !m.captured && !f.fled;
  f.center = m.piece === "p" && ["d4", "e4", "d5", "e5"].includes(m.to) && n <= 12;
  f.earlyQueen = m.piece === "q" && n <= 6 && !m.captured && ["b", "g"].filter((x) => c.get(x + home)?.type === "n" && c.get(x + home).color === side).length > 0;
  f.lostCastle = m.piece === "k" && !f.castle && (rights.k || rights.q) && n <= 20;
  const king = c.findPiece({ type: "k", color: side })[0], fd = Math.abs(FILES.indexOf(king[0]) - FILES.indexOf(m.from[0]));
  f.shield = m.piece === "p" && king[1] === home && "abcfgh".includes(m.from[0]) && !"de".includes(king[0]) && fd <= 1 && m.from[1] === (side === "w" ? "2" : "7") && c.findPiece({ type: "q", color: opp }).length > 0;
  if (m.piece === "r" && !m.captured) { const own = pawnsOn(c, m.to[0], side).length, ene = pawnsOn(c, m.to[0], opp).length; if (!own && m.to[0] !== m.from[0]) f.file = ene ? "half" : "open"; }
  if (m.piece === "p" && !m.captured && n <= 12) {
    const b = withTurn(fen, side), a = withTurn(after, side), cnt = (x, q) => x.moves({ square: q }).length;
    f.opens = a && b ? c.findPiece({ type: "b", color: side }).find((q) => q[1] === (side === "w" ? "1" : "8") && !cnt(b, q) && cnt(a, q)) : undefined;
  }
  if (m.piece === "p") {
    f.passed = passed(c, m.to, side) && (side === "w" ? +m.to[1] >= 5 : +m.to[1] <= 4);
    if (m.from[0] !== m.to[0] && pawnsOn(c, m.to[0], side).length >= 2) f.doubled = true;
  }
  if (!f.mate && !m.captured && m.piece !== "p" && m.piece !== "k") { const a = reach(fen, m.from), b = reach(after, m.to); if (a != null && b != null) f.reach = [a, b]; }
  return f;
}

export const at = (x) => `${x.sq ?? x.square} ${PN[x.type]}`;
/** 말하는 사람 기준 호칭. 나(user)와 AI */
export const voice = (side, user) => (side === user ? { own: "내", opp: "AI의", oppS: "AI가", ownS: "내가" } : { own: "AI의", opp: "내", oppS: "내가", ownS: "AI가" });

/** 이 수의 장점을 문장 목록으로 */
export function pros(f, V) {
  const o = [], me = PN[f.m.piece], add = (s) => o.push(s);
  if (f.mate) return ["체크메이트입니다. 킹이 공격받고 있고, 피할 칸도 막을 방법도 없습니다."];
  if (f.castle) add(`킹을 구석으로 옮겨 안전하게 하고, ${f.m.san.startsWith("O-O-O") ? "룩을 중앙의 d파일로" : "룩을 중앙 가까이로"} 꺼냅니다.`);
  if (f.m.captured) {
    const cap = PN[f.m.captured];
    if (f.recapture) add(`방금 ${V.oppS} 잡아 간 것을 바로 되찾습니다.`);
    else if (f.gain >= VAL[f.m.captured] && f.gain >= 2) add(`제대로 지켜지지 않던 ${V.opp} ${josa(cap, "을/를")} 공짜로 잡습니다.`);
    else if (f.gain >= 2) add(`${V.opp} ${josa(cap, "을/를")} 잡아 기물 ${f.gain}점만큼 이득을 봅니다.`);
    else if (f.gain === 1) add(f.m.captured === "p" ? `${V.opp} 폰 하나를 얻습니다.` : `${V.opp} ${josa(cap, "을/를")} 잡으며 조금 이득을 봅니다.`);
    else if (VAL[f.m.captured] === VAL[f.m.piece] || (VAL[f.m.captured] === 3 && VAL[f.m.piece] === 3)) add(f.m.captured === f.m.piece ? `${cap}끼리 맞바꿉니다.` : `${josa(me, "을/를")} ${V.opp} ${josa(cap, "과/와")} 맞바꿉니다.`);
    else add(`${V.opp} ${josa(cap, "을/를")} 잡습니다.${f.ownA.has(f.m.to) ? ` 다만 ${josa(me, "이/가")} 되잡힐 수 있습니다.` : ""}`);
  }
  if (f.fork) add(`포크입니다. ${me} 하나로 ${josa(at(f.fork[0]), "과/와")} ${josa(at(f.fork[1]), "을/를")} 동시에 공격합니다.`);
  if (f.line?.kind === "pin") add(`${josa(at(f.line.a), "을/를")} 핀으로 묶습니다. 그 기물이 비키면 뒤에 있는 ${josa(PN[f.line.b.type], "이/가")} 공격받습니다.`);
  if (f.line?.kind === "skewer") add(`스큐어입니다. 킹이 피하면 뒤에 있는 ${josa(at(f.line.b), "이/가")} 위험해집니다.`);
  if (f.fled) add(`공격받던 ${josa(PN[f.fled.type], "을/를")} 안전한 칸으로 옮깁니다.`);
  if (f.saved.length) add(`위협받던 ${josa(at(f.saved[0]), "을/를")} 지켜 냅니다.`);
  const t = f.threats.filter((x) => !f.fork?.some((y) => y.square === x.sq));
  if (t.length && !f.fork) add(f.discover && f.discover.sq === t[0].sq ? `길을 열어 뒤에 있던 기물로 ${V.opp} ${josa(at(t[0]), "을/를")} 노립니다.` : `다음에 ${V.opp} ${josa(at(t[0]), "을/를")} 잡겠다고 위협합니다.`);
  else if (f.check && !f.fork && o.length < 3) add("체크로 상대가 둘 수 있는 수를 크게 줄입니다.");
  if (f.develop && !f.m.captured) add(`${josa(me, "을/를")} 첫 줄에서 꺼내 전개합니다.`);
  if (f.center && !f.m.captured) add("폰으로 중앙을 차지해 기물이 움직일 공간을 넓힙니다.");
  if (f.opens && !f.center) add("갇혀 있던 비숍이 나갈 길을 엽니다.");
  if (f.file) add(f.file === "open" ? `룩을 폰이 없는 ${f.m.to[0]}파일에 놓아 활동 범위를 넓힙니다.` : `룩을 자기 폰이 가로막지 않는 ${f.m.to[0]}파일에 놓아 활동 범위를 넓힙니다.`);
  if (f.passed) add("앞을 막을 상대 폰이 없는 통과한 폰을 전진시킵니다.");
  if (!o.length && f.reach && f.reach[1] >= f.reach[0] + 3) add(`${josa(me, "이/가")} 갈 수 있는 칸이 ${f.reach[0]}칸에서 ${f.reach[1]}칸으로 늘어 더 활발해집니다.`);
  return o;
}
/** 엔진 평가와 별개로 이 수가 남기는 약점 */
export function cons(f, V) {
  const o = [], me = PN[f.m.piece];
  const d = f.dropped[0], g = f.ignored[0];
  if (d && d.sq === f.m.to && d.g >= 1) o.push({ k: "hang", t: `${josa(me, "을/를")} 옮긴 ${d.sq} 칸은 ${V.oppS} 이득을 보며 잡을 수 있는 자리입니다.`, sq: d.sq, g: d.g });
  else if (d && (d.g >= 2 || d.type === "p")) o.push({ k: "hang", t: `이 수를 두면서 ${V.own} ${josa(at(d), "이/가")} 제대로 지켜지지 않게 됐습니다.`, sq: d.sq, g: d.g });
  if (g && (!d || g.g > d.g)) o.unshift({ k: "ignore", t: `이미 공격받고 있던 ${V.own} ${josa(at(g), "을/를")} 그대로 뒀습니다.`, sq: g.sq, g: g.g });
  if (f.lostCastle) o.push({ k: "king", t: "킹을 직접 움직여 이제 캐슬링할 수 없습니다." });
  if (f.shield) o.push({ k: "king", t: "킹 앞을 지키던 폰을 밀어 킹 주변이 조금 약해졌습니다." });
  if (f.undevelop) o.push({ k: "dev", t: `${josa(me, "을/를")} 첫 줄로 되돌려 시간을 잃었습니다.` });
  if (f.earlyQueen) o.push({ k: "dev", t: "나이트를 꺼내기 전에 퀸부터 나와, 공격받으면 다시 옮겨야 할 수 있습니다." });
  if (f.doubled) o.push({ k: "pawn", t: "같은 줄에 폰이 겹쳐 서로 지켜 주기 어려워졌습니다." });
  return o;
}

/* ---------- 코치의 말투 ---------- */
// 코치(AI)가 직접 말하는 짧은 문장. n은 말투를 바꿔 주는 번호(수 번호)
const pick = (n, ...a) => a[n % a.length];
const nm = (x) => PN[x.type];
export function sayMine(j, n, newName) {
  const { F: f, code: c, better: b, sac, RF } = j.d, me = PN[f.m.piece], cap = PN[f.m.captured];
  if (f.mate) return "체크메이트! 멋지게 끝냈어요. 제가 졌네요.";
  if (j.bad) {
    const lead = { inaccuracy: pick(n, "조금 아쉬워요.", "나쁘진 않지만 정확하진 않아요."), mistake: pick(n, "음, 실수예요.", "이 수는 좋지 않아요."), miss: "아, 기회를 놓쳤어요.", blunder: pick(n, "앗, 큰 실수예요!", "이런, 위험한 수예요!") }[j.kind];
    const why = !c ? (RF?.gain === 1 && RF.m.captured === "p" ? `제가 ${RF.m.to} 폰을 공짜로 잡을 수 있어요.` : `제게 좋은 응수(${j.d.reply?.san ?? ""})가 생겼어요.`) : {
      mate: () => `이제 제가 ${c.n}수 안에 체크메이트할 수 있어요.`, missmate: () => `${c.n}수 안에 끝내는 체크메이트가 있었어요.`,
      hang: () => (c.moved ? `${c.sq}로 간 ${josa(nm(c), "을/를")} 제가 잡을 수 있어요.` : `${c.sq} ${josa(nm(c), "이/가")} 제대로 지켜지지 않게 됐어요.`),
      ignore: () => `공격받던 ${c.sq} ${josa(nm(c), "을/를")} 그대로 뒀어요.`,
      fork: () => `제가 ${josa(PN[c.by], "으로/로")} ${josa(at(c.a), "과/와")} ${josa(at(c.b), "을/를")} 한꺼번에 노릴 수 있어요.`,
      loss: () => (c.later ? `몇 수 뒤에 ${josa(at(c.later), "을/를")} 잃게 돼요.` : `이대로면 기물 ${c.n}점을 잃게 돼요.`),
      gain: () => (c.type ? `제 ${josa(PN[c.type], "을/를")} 잡을 수 있었거든요.` : "기물을 더 벌 수 있는 자리였어요."),
      king: () => (f.lostCastle ? "킹이 움직여서 이제 캐슬링을 못 해요." : "킹 앞 폰을 밀어서 킹이 조금 허전해졌어요."),
      dev: () => (f.earlyQueen ? "퀸이 너무 일찍 나오면 쫓겨 다니기 쉬워요." : "기물이 뒤로 물러나 시간을 잃었어요."),
      pawn: () => "같은 줄에 폰이 겹쳐서 약해졌어요.",
    }[c.k]?.() ?? "";
    return `${lead} ${why}${b ? ` ${b.san}(${b.ko.replace(/,.*$/, "")}) 쪽이 더 좋았어요.` : ""}`;
  }
  const out = [];
  if (j.kind === "brilliant") out.push(`와, ${josa(at(sac), "을/를")} 내주다니 대단한 수예요!`);
  else if (j.kind === "great") out.push(pick(n, "이걸 찾았네요! 여기서 꼭 필요한 수였어요.", "훌륭해요. 이 수가 아니면 많이 달라졌을 거예요."));
  else if (newName) out.push(`${newName}, 이론에 있는 진행이에요.`);
  if (f.castle) out.push("킹을 안전하게 옮겼네요. 좋은 습관이에요.");
  else if (f.recapture) out.push(pick(n, "바로 되잡았네요. 정확해요.", "잡힌 만큼 바로 되찾았어요."));
  else if (f.gain >= 2) out.push(pick(n, `제 ${josa(cap, "을/를")} 가져갔네요. 잘 봤어요!`, `아, 제 ${josa(cap, "이/가")} 비어 있었네요.`));
  else if (f.gain === 1 && f.m.captured === "p") out.push("폰 하나를 챙겼네요.");
  else if (f.m.captured) out.push(f.m.captured === f.m.piece ? `${cap}끼리 바꾸는군요.` : `제 ${josa(cap, "을/를")} 잡았네요.`);
  if (f.fork) out.push(`포크예요! 제 ${josa(PN[f.fork[0].type], "과/와")} ${josa(PN[f.fork[1].type], "을/를")} 한꺼번에 노렸어요.`);
  else if (f.line?.kind === "pin") out.push(`제 ${josa(at(f.line.a), "을/를")} 핀으로 묶었네요. 함부로 못 움직이겠어요.`);
  else if (f.threats[0]) out.push(f.develop ? `기물을 꺼내면서 제 ${josa(at(f.threats[0]), "을/를")} 노렸네요. 좋아요.` : `제 ${josa(at(f.threats[0]), "을/를")} 노리는군요.`);
  else if (f.fled) out.push(`공격받던 ${josa(nm(f.fled), "을/를")} 안전하게 옮겼어요.`);
  else if (f.saved[0]) out.push(`${josa(at(f.saved[0]), "을/를")} 잘 지켰어요.`);
  else if (f.develop) out.push(pick(n, `${josa(me, "을/를")} 꺼냈네요. 순조로워요.`, `${me} 전개, 좋아요.`));
  else if (f.center) out.push(pick(n, "중앙을 바로 차지했어요. 좋은 출발이에요.", "가운데 공간을 잡았네요."));
  else if (f.opens) out.push("비숍이 나갈 길을 열었네요.");
  else if (f.file) out.push("룩이 활동하기 좋은 줄로 갔어요.");
  else if (f.passed) out.push("통과한 폰이 전진하네요. 막기 까다로워요.");
  else if (f.check) out.push("체크네요!");
  if (!out.length) out.push({ best: pick(n, "저라도 이렇게 뒀을 거예요.", "지금 자리에서 가장 좋은 수예요."), excellent: pick(n, "아주 좋아요. 최선과 거의 같아요.", "탄탄한 수예요."), good: "무난한 수예요.", forced: "둘 수 있는 수가 이것뿐이었죠.", book: "이론에 있는 수예요." }[j.kind] ?? "좋아요.");
  if (j.kind === "good" && b) out.push(`${b.san}도 생각해 볼 만했어요.`);
  return out.slice(0, 2).join(" ");
}
export function sayAI(f, n) {
  const cap = PN[f.m.captured], me = PN[f.m.piece], out = [];
  if (f.mate) return "체크메이트예요. 수고했어요! 리뷰에서 같이 돌아봐요.";
  if (f.castle) out.push("저는 캐슬링으로 킹부터 안전하게 둘게요.");
  else if (f.recapture) out.push(pick(n, "바로 되잡을게요.", "저도 되찾아야죠."));
  else if (f.gain >= 2) out.push(`지켜지지 않은 ${josa(cap, "을/를")} 가져갈게요.`);
  else if (f.gain === 1 && f.m.captured === "p") out.push("폰 하나 잡을게요.");
  else if (f.m.captured) out.push(f.m.captured === f.m.piece ? `${cap}끼리 바꿔요.` : `${josa(cap, "을/를")} 잡을게요.`);
  if (f.fork) out.push(`포크예요. ${josa(at(f.fork[0]), "과/와")} ${josa(at(f.fork[1]), "을/를")} 동시에 노려요.`);
  else if (f.line?.kind === "pin") out.push(`${josa(at(f.line.a), "을/를")} 핀으로 묶었어요.`);
  else if (f.threats[0]) out.push(`다음엔 ${josa(at(f.threats[0]), "을/를")} 잡으려고 해요. 조심하세요.`);
  else if (f.fled) out.push(`공격받은 ${josa(nm(f.fled), "을/를")} 옮길게요.`);
  else if (f.saved[0]) out.push(`제 ${josa(at(f.saved[0]), "을/를")} 지킬게요.`);
  else if (f.develop && !f.m.captured) out.push(pick(n, `저도 ${josa(me, "을/를")} 꺼낼게요.`, `${josa(me, "이/가")} 나갈 차례네요.`));
  else if (f.center && !f.m.captured) out.push(pick(n, "저도 중앙을 차지할게요.", "가운데를 그냥 내줄 순 없죠."));
  else if (f.opens) out.push("비숍이 나갈 길을 만들게요.");
  else if (f.file) out.push(`룩을 ${f.m.to[0]}파일로 옮길게요.`);
  else if (f.passed) out.push("제 통과한 폰을 밀게요.");
  if (f.check && !f.fork) out.unshift("체크예요!");
  if (!out.length) out.push(pick(n, "천천히 준비할게요.", "자리를 조금 다듬을게요.", "저는 이렇게 둘게요."));
  return out.slice(0, 2).join(" ");
}
