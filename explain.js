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
// 친구 말투(반말)와 존댓말 두 가지. 말하는 이는 코치(AI)입니다.
// 코치 자신의 수는 의도나 빈틈을 알려 주지 않고, 사용자의 수와 형세만 자세히 말합니다.
const pick = (n, ...a) => a[n % a.length];
const nm = (x) => PN[x.type];
const minors = (c, side) => { const h = side === "w" ? "1" : "8"; return ["b", "g", "c", "f"].filter((f, i) => { const p = c.get(f + h); return !(p?.color === side && p.type === (i < 2 ? "n" : "b")); }).length; };
const matDiff = (c, side) => { let v = 0; for (const r of c.board()) for (const p of r) if (p) v += p.color === side ? VAL[p.type] : -VAL[p.type]; return v; };

let polite = false;
export const setTone = (t) => { polite = t === "polite"; };
export const T = (friend, formal) => (polite ? formal : friend); // 친구 말투, 존댓말

export function sayMine(j, n, newName) {
  const { F: f, code: c, better: b, sac } = j.d, me = PN[f.m.piece], cap = PN[f.m.captured], my = T("내", "제");
  if (f.mate) return T("체크메이트! 와, 내가 졌다. 진짜 잘 뒀어.", "체크메이트! 제가 졌네요. 정말 잘 두셨어요.");
  if (j.bad) {
    const lead = {
      inaccuracy: pick(n, T("음, 살짝 아쉬워.", "조금 아쉬워요."), T("나쁘진 않은데 딱 맞는 수는 아니야.", "나쁘진 않지만 정확하진 않아요.")),
      mistake: pick(n, T("어, 그건 실수야.", "음, 실수예요."), T("이 수는 별로였어.", "이 수는 좋지 않아요.")),
      miss: T("아, 좋은 기회였는데 놓쳤어.", "아, 좋은 기회를 놓쳤어요."),
      blunder: pick(n, T("앗, 그건 큰 실수야!", "앗, 큰 실수예요!"), T("어어, 그거 위험한 수야!", "이런, 위험한 수예요!")),
    }[j.kind];
    const why = !c ? pick(n, T("자리가 조금 나빠졌어.", "자리가 조금 나빠졌어요."), T("내가 두기 편해졌거든.", "제가 두기 편해졌거든요.")) : {
      mate: () => T("킹 주변이 아주 위험해졌어.", "킹 주변이 아주 위험해졌어요."),
      missmate: () => `${c.n}수 만에 끝내는 체크메이트가 ${T("있었거든.", "있었거든요.")}`,
      hang: () => (c.moved ? `${c.sq}에 간 ${josa(nm(c), "이/가")} 그냥 잡힐 수 있는 ${T("자리야.", "자리예요.")}` : `${josa(me, "을/를")} 옮기면서 ${c.sq} ${josa(nm(c), "을/를")} 지켜 주는 게 ${T("없어졌어.", "없어졌어요.")}`),
      ignore: () => `${c.sq} ${josa(nm(c), "이/가")} 공격받고 있었는데 그대로 ${T("뒀어.", "두셨어요.")}`,
      fork: () => T("네 기물 둘이 한꺼번에 걸릴 수 있는 모양이 됐어.", "기물 둘이 한꺼번에 걸릴 수 있는 모양이 됐어요."),
      loss: () => `이대로 가면 기물 ${c.n}점쯤 손해 볼 수 ${T("있어.", "있어요.")}`,
      gain: () => (c.type ? `${my} ${josa(PN[c.type], "을/를")} 잡을 수 ${T("있었거든.", "있었거든요.")}` : T("기물을 더 벌 수 있는 자리였어.", "기물을 더 벌 수 있는 자리였어요.")),
      king: () => (f.lostCastle ? T("킹이 움직여서 이제 캐슬링을 못 해.", "킹이 움직여서 이제 캐슬링을 못 해요.") : T("킹 앞 폰을 밀어서 킹 주변이 좀 허전해졌어.", "킹 앞 폰을 밀어서 킹 주변이 조금 허전해졌어요.")),
      dev: () => (f.earlyQueen ? T("나이트보다 퀸이 먼저 나오면 쫓겨 다니기 쉬워.", "나이트보다 퀸이 먼저 나오면 쫓겨 다니기 쉬워요.") : T("기물이 뒤로 물러나서 시간을 잃었어.", "기물이 뒤로 물러나서 시간을 잃었어요.")),
      pawn: () => T("같은 줄에 폰이 겹쳐서 약해졌어.", "같은 줄에 폰이 겹쳐서 약해졌어요."),
    }[c.k]?.() ?? "";
    return `${lead} ${why}${b ? ` ${b.san}(${b.ko.replace(/,.*$/, "")}) 쪽이 더 ${T("좋았어.", "좋았어요.")}` : ""}`;
  }
  const out = [], add = (a, z) => out.push(T(a, z));
  if (j.kind === "brilliant") add(`와, ${josa(at(sac), "을/를")} 내주다니! 대단한 수야.`, `와, ${josa(at(sac), "을/를")} 내주시다니! 대단한 수예요.`);
  else if (j.kind === "great") add(pick(n, "오, 이걸 찾았네! 여기서 꼭 필요한 수였어.", "잘 봤다! 이 수 아니었으면 많이 달라졌을 거야."), pick(n, "이걸 찾으셨네요! 여기서 꼭 필요한 수였어요.", "훌륭해요. 이 수가 아니면 많이 달라졌을 거예요."));
  else if (newName) add(`${newName}네. 이론에 있는 진행이야.`, `${newName}이네요. 이론에 있는 진행이에요.`);
  if (f.castle) add("킹을 안전하게 옮겼네. 좋은 습관이야.", "킹을 안전하게 옮기셨네요. 좋은 습관이에요.");
  else if (f.recapture) add(pick(n, "바로 되잡았네. 정확해.", "잡힌 만큼 바로 되찾았어."), pick(n, "바로 되잡으셨네요. 정확해요.", "잡힌 만큼 바로 되찾았어요."));
  else if (f.gain >= 2) add(pick(n, `내 ${josa(cap, "을/를")} 가져갔네. 잘 봤어!`, `아, 내 ${josa(cap, "이/가")} 비어 있었구나.`), pick(n, `제 ${josa(cap, "을/를")} 가져가셨네요. 잘 보셨어요!`, `아, 제 ${josa(cap, "이/가")} 비어 있었네요.`));
  else if (f.gain === 1 && f.m.captured === "p") add("폰 하나 챙겼네.", "폰 하나를 챙기셨네요.");
  else if (f.m.captured) f.m.captured === f.m.piece ? add(`${cap}끼리 바꿨네.`, `${cap}끼리 바꾸셨네요.`) : add(`내 ${josa(cap, "을/를")} 잡았네.`, `제 ${josa(cap, "을/를")} 잡으셨네요.`);
  const t = f.threats[0], F2 = f.fork;
  if (F2) add(`포크다! 내 ${josa(PN[F2[0].type], "과/와")} ${josa(PN[F2[1].type], "을/를")} 한꺼번에 노렸어.`, `포크예요! 제 ${josa(PN[F2[0].type], "과/와")} ${josa(PN[F2[1].type], "을/를")} 한꺼번에 노리셨네요.`);
  else if (f.line?.kind === "pin") add(`내 ${josa(at(f.line.a), "을/를")} 핀으로 묶었네. 함부로 못 움직이겠다.`, `제 ${josa(at(f.line.a), "을/를")} 핀으로 묶으셨네요. 함부로 못 움직이겠어요.`);
  else if (t) f.develop ? add(`기물을 꺼내면서 내 ${josa(at(t), "을/를")} 노렸네. 일석이조야.`, `기물을 꺼내면서 제 ${josa(at(t), "을/를")} 노리셨네요. 아주 좋아요.`) : add(`내 ${josa(at(t), "을/를")} 노리는 수구나.`, `제 ${josa(at(t), "을/를")} 노리는 수군요.`);
  else if (f.fled) add(`공격받던 ${josa(nm(f.fled), "을/를")} 안전하게 옮겼어.`, `공격받던 ${josa(nm(f.fled), "을/를")} 안전하게 옮기셨어요.`);
  else if (f.saved[0]) add(`${josa(at(f.saved[0]), "을/를")} 잘 지켰어.`, `${josa(at(f.saved[0]), "을/를")} 잘 지키셨어요.`);
  else if (f.develop) add(pick(n, `${josa(me, "을/를")} 꺼냈네. 순조로워.`, `${me} 전개, 좋아.`), pick(n, `${josa(me, "을/를")} 꺼내셨네요. 순조로워요.`, `${me} 전개, 좋아요.`));
  else if (f.center) add(pick(n, "가운데를 바로 차지했네. 기물이 나갈 길도 넓어졌어.", "중앙 공간을 잡았네. 좋아."), pick(n, "가운데를 바로 차지하셨네요. 기물이 나갈 길도 넓어졌어요.", "중앙 공간을 잡으셨네요. 좋아요."));
  else if (f.opens) add("비숍이 나갈 길을 열었네.", "비숍이 나갈 길을 여셨네요.");
  else if (f.file) add(`룩이 활동하기 좋은 ${f.m.to[0]}파일로 갔네.`, `룩이 활동하기 좋은 ${f.m.to[0]}파일로 갔네요.`);
  else if (f.passed) add("통과한 폰이 전진하네. 막기 까다로운데.", "통과한 폰이 전진하네요. 막기 까다로워요.");
  else if (f.check) add("체크네!", "체크네요!");
  if (!out.length) {
    const w = { best: [pick(n, "나라도 이렇게 뒀을 거야.", "지금 자리에서 가장 좋은 수야."), pick(n, "저라도 이렇게 뒀을 거예요.", "지금 자리에서 가장 좋은 수예요.")], excellent: [pick(n, "아주 좋아. 최선이랑 거의 같아.", "탄탄한 수야."), pick(n, "아주 좋아요. 최선과 거의 같아요.", "탄탄한 수예요.")], good: ["무난한 수야.", "무난한 수예요."], forced: ["둘 수 있는 수가 이것뿐이었지.", "둘 수 있는 수가 이것뿐이었죠."], book: ["이론에 있는 수야.", "이론에 있는 수예요."] }[j.kind] ?? ["좋아.", "좋아요."];
    add(...w);
  }
  if (j.kind === "good" && b) add(`${b.san}도 생각해 볼 만했어.`, `${b.san}도 생각해 볼 만했어요.`);
  return out.slice(0, 3).join(" ");
}

/** 내 수를 둔 뒤의 형세. fen은 그 국면, n은 내 몇 번째 수인지 */
export function saySituation(j, fen, n, prevW) {
  if (j.d.F.mate) return "";
  const me = j.side, c = new Chess(fen), w = j.wAfter, d = matDiff(c, me), quiet = !j.d.F.m.captured && !j.bad, out = [], add = (a, z) => out.push(T(a, z));
  const rank = (x) => (x >= 0.9 ? 3 : x >= 0.7 ? 2 : x >= 0.57 ? 1 : x > 0.43 ? 0 : x > 0.3 ? -1 : x > 0.1 ? -2 : -3), lean = rank(w);
  const same = prevW != null && rank(prevW) === lean && !j.bad && n % 3 !== 0; // 형세가 그대로면 가끔만 말함
  const D = Math.abs(d);
  if (same);
  else if (quiet && d === 0 && Math.abs(lean) >= 2) lean > 0 ? add("기물 수는 같은데 자리는 네가 훨씬 좋아.", "기물 수는 같지만 자리는 훨씬 좋으세요.") : add("기물 수는 같은데 자리는 내가 훨씬 좋아.", "기물 수는 같지만 자리는 제가 훨씬 좋아요.");
  else if (quiet && d > 0 && lean <= 0) add(`기물은 네가 ${D}점 앞서는데 ${lean < 0 ? "자리는 내가 더 좋아." : "형세는 팽팽해."}`, `기물은 ${D}점 앞서시는데 ${lean < 0 ? "자리는 제가 더 좋아요." : "형세는 팽팽해요."}`);
  else if (quiet && d < 0 && lean >= 0) add(`기물은 내가 ${D}점 앞서는데 ${lean > 0 ? "자리는 네가 더 좋아." : "형세는 팽팽해."}`, `기물은 제가 ${D}점 앞서는데 ${lean > 0 ? "자리는 더 좋으세요." : "형세는 팽팽해요."}`);
  else {
    add(...{ 3: ["지금은 네가 거의 이긴 판이야.", "지금은 거의 이기신 판이에요."], 2: ["지금은 네가 꽤 유리해.", "지금은 꽤 유리하세요."], 1: ["지금은 네가 조금 유리해.", "지금은 조금 유리하세요."], 0: pick(n, ["아직은 팽팽해.", "아직은 팽팽해요."], ["형세는 비슷비슷해.", "형세는 비슷비슷해요."]), "-1": ["지금은 내가 조금 유리해.", "지금은 제가 조금 유리해요."], "-2": ["지금은 내가 꽤 유리해.", "지금은 제가 꽤 유리해요."], "-3": ["지금은 내가 거의 이긴 판이야.", "지금은 제가 거의 이긴 판이에요."] }[lean]);
    if (quiet && d) d > 0 ? add(`기물은 네가 ${D}점 앞서 있어.`, `기물은 ${D}점 앞서 계세요.`) : add(`기물은 내가 ${D}점 앞서 있어.`, `기물은 제가 ${D}점 앞서 있어요.`);
  }
  if (n >= 4 && n <= 12 && n % 2 === 0 && Math.abs(lean) < 3) { // 초반에는 내 전개 상황도 이야기
    const a = minors(c, me), b = minors(c, other(me)), r = c.getCastlingRights(me);
    if (a < b - 1) add("기물 꺼내는 건 네가 좀 늦었어.", "기물 전개가 저보다 조금 늦으세요.");
    else if (a <= 2) add(`나이트랑 비숍이 아직 ${4 - a}개 남아 있어.`, `나이트와 비숍이 아직 ${4 - a}개 남아 있어요.`);
    else if (r.k || r.q) add("이제 캐슬링도 슬슬 생각해 봐.", "이제 캐슬링도 슬슬 생각해 보세요.");
  }
  return out.join(" ");
}

/** 자세히 창에 보여 줄 형세 설명 */
export function situationDetail(j, fen) {
  const me = j.side, c = new Chess(fen), d = matDiff(c, me), o = other(me), n = +fen.split(" ")[5], t = [`내 기대 승률은 약 ${Math.round(j.wAfter * 100)}%로, ${j.state || "경기가 끝난 상태"}입니다.`];
  t.push(d ? `기물은 ${d > 0 ? "내가" : "상대가"} ${Math.abs(d)}점 앞서 있습니다.` : "기물 점수는 같습니다.");
  if (n <= 15) {
    const k = (s) => { const q = c.findPiece({ type: "k", color: s })[0], r = c.getCastlingRights(s); return "gc".includes(q[0]) && q[1] === (s === "w" ? "1" : "8") ? "킹을 옆으로 옮겼고" : r.k || r.q ? "킹이 아직 가운데에 있고" : "캐슬링할 수 없고"; };
    t.push(`나는 ${k(me)} 나이트·비숍을 ${minors(c, me)}개 꺼냈습니다. 상대는 ${k(o)} ${minors(c, o)}개 꺼냈습니다.`);
  }
  return t.join(" ");
}

/** 코치가 둔 뒤의 짧은 한마디. 판에서 바로 보이는 것만 말하고 의도는 숨깁니다. */
export function sayAI(f, n) {
  const cap = PN[f.m.captured], p = (...a) => T(...pick(n, ...a));
  if (f.mate) return T("체크메이트! 재밌었어. 리뷰에서 같이 돌아보자.", "체크메이트예요. 수고하셨어요! 리뷰에서 같이 돌아봐요.");
  if (f.check) return p(["체크!", "체크예요!"], ["자, 체크야.", "자, 체크입니다."]);
  if (f.castle) return T("난 캐슬링할게.", "저는 캐슬링할게요.");
  if (f.m.promotion) return `${PN[f.m.promotion]} 승격${T("!", "이에요!")}`;
  if (f.recapture) return p(["나도 되잡을게.", "저도 되잡을게요."], ["그럼 나도 가져가야지.", "그럼 저도 가져갈게요."]);
  if (f.m.captured) return f.m.captured === f.m.piece ? p(["하나씩 바꾸자.", "하나씩 바꿔요."], [`${cap}끼리 바꿔 볼까?`, `${cap}끼리 바꿔 볼까요?`]) : p([`이 ${josa(cap, "은/는")} 내가 가져갈게.`, `이 ${josa(cap, "은/는")} 제가 가져갈게요.`], [`${cap} 하나 잡았다!`, `${cap} 하나 잡을게요.`]);
  return T(...pick(n * 7 + f.m.to.charCodeAt(0) + +f.m.to[1], ["음… 난 여기.", "음… 저는 여기요."], ["내 차례네. 이렇게 둘게.", "제 차례네요. 이렇게 둘게요."], ["이건 어때?", "이건 어떠세요?"], ["흠, 그럼 난 이쪽.", "흠, 그럼 저는 이쪽이요."], ["좋아, 계속 가 보자.", "좋아요, 계속 가 볼까요?"], ["잠깐 고민했어. 여기로!", "잠깐 고민했어요. 여기로 할게요."], ["자, 네 차례야.", "자, 두실 차례예요."], ["이번엔 이쪽으로 가 볼게.", "이번엔 이쪽으로 가 볼게요."], ["오, 재밌어지는데?", "오, 재미있어지네요."], ["난 이렇게 가 볼래.", "저는 이렇게 가 볼게요."], ["어디 보자… 여기!", "어디 볼까요… 여기요!"]));
}
