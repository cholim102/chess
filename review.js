// 경기 리뷰: Stockfish로 모든 국면을 계산한 결과(P)를 받아 한 수씩 평가합니다.
import { Chess } from "./chess.js";
import { PN, VAL, see, features, pros, cons, voice, josa, at } from "./explain.js";

export const KIND = { // 이름, 기호, 색(중요한 수만 색을 씀)
  brilliant: ["탁월한 수", "!!", "#2b7a8a"], great: ["아주 좋은 수", "!", "#2b7a8a"], best: ["최선의 수", "★", "#6b6b6b"],
  excellent: ["훌륭한 수", "✓", "#6b6b6b"], good: ["좋은 수", "○", "#6b6b6b"], book: ["정석", "≡", "#6b6b6b"], forced: ["유일한 수", "→", "#6b6b6b"],
  inaccuracy: ["부정확한 수", "?!", "#a88430"], mistake: ["실수", "?", "#bd6a2e"], miss: ["놓친 기회", "✕", "#bd6a2e"], blunder: ["큰 실수", "??", "#b8433a"],
};
export const BAD = ["inaccuracy", "mistake", "miss", "blunder"];
const obj = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });

// 평가값 → 기대 승률(0~1). Lichess가 공개한 식입니다.
export const winOf = (l) => (l.mate != null ? (l.mate > 0 ? 1 : 0) : 1 / (1 + Math.exp(-0.00368208 * l.cp)));
export function evalText(l, whiteToMove) { // 백 기준 표기
  const s = whiteToMove ? 1 : -1;
  if (l.mate != null) return (l.mate * s > 0 ? "백" : "흑") + ` ${Math.abs(l.mate)}수 메이트`;
  const v = (l.cp * s) / 100; return (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1);
}
export function bookKey(fen) {
  const s = fen.split(" ").slice(0, 3).join(" "); let a = 0x811c9dc5, b = 0x1234567;
  for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 16777619); b = Math.imul(b ^ s.charCodeAt(i), 2246822519); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
export function describe(fen, uci) {
  const m = new Chess(fen).move(obj(uci));
  if (m.san.startsWith("O-O-O")) return { san: m.san, ko: "퀸 쪽 캐슬링" };
  if (m.san.startsWith("O-O")) return { san: m.san, ko: "킹 쪽 캐슬링" };
  const cap = m.captured ? `, ${PN[m.captured]} 잡기` : "";
  return { san: m.san, ko: `${PN[m.piece]} ${m.from}→${m.to}${cap}${m.promotion ? `, ${PN[m.promotion]} 승격` : ""}` };
}
function material(c, side) { let v = 0; for (const r of c.board()) for (const p of r) if (p) v += p.color === side ? VAL[p.type] : -VAL[p.type]; return v; }
// 예상 수순을 따라갔을 때 side의 기물 점수 변화(교환이 끝난 자리 기준)
function swing(fen, pv, side) {
  const c = new Chess(fen), base = material(c, side); let d = 0;
  for (let i = 0; i < Math.min(pv.length, 9); i++) {
    let m; try { m = c.move(obj(pv[i])); } catch { break; }
    d = material(c, side) - base;
    if (m.captured && !c.isGameOver()) d += (c.turn() === side ? 1 : -1) * see(c, m.to); // 아직 되잡을 수 있으면 반영
    if (i >= 5 && !m.captured) break;
  }
  return d;
}
// 예상 수순에서 되찾지 못하고 잃는 첫 기물(나이트 이상)
function laterLoss(fen, pv, side) {
  const c = new Chess(fen);
  for (let i = 0; i < Math.min(pv.length, 7); i++) {
    let m; try { m = c.move(obj(pv[i])); } catch { return null; }
    if (i && m.captured && m.color !== side && VAL[m.captured] >= 3 && pv[i + 1]?.slice(2, 4) !== m.to && pv[i - 1]?.slice(2, 4) !== m.to && see(c, m.to) === 0) return { sq: m.to, type: m.captured };
  }
  return null;
}
function sacrifices(fen, uci) {
  const c = new Chess(fen), m = c.move(obj(uci)); if (c.isGameOver()) return null;
  const got = m.captured ? VAL[m.captured] : 0; let worst = null;
  for (const r of c.board()) for (const p of r) if (p && p.color === m.color && VAL[p.type] >= 3) { const g = see(c, p.square); if (g - got >= 2 && g > (worst?.g ?? 0)) worst = { sq: p.square, type: p.type, g }; }
  return worst;
}
const STATE = [[0.9, "이기는 형세"], [0.7, "크게 유리한 형세"], [0.57, "조금 유리한 형세"], [0.43, "팽팽한 형세"], [0.3, "조금 불리한 형세"], [0.1, "크게 불리한 형세"], [-1, "지는 형세"]];
export const stateOf = (w) => STATE.find((x) => w >= x[0])[1];
const WORTH = { 1: "폰 하나", 2: "폰 두 개", 3: "나이트나 비숍 하나", 5: "룩 하나", 9: "퀸 하나" };
const points = (n) => `기물 ${n}점${WORTH[n] ? `(${WORTH[n]} 정도)` : ""}`;
const pct = (x) => Math.round(x * 100);
const TIP = {
  hang: "두기 전에 ‘이 수를 두면 상대가 무엇을 잡을 수 있지?’를 한 번만 확인해 보세요.",
  ignore: "상대가 둔 직후에는 내 기물 중 공격받는 것이 있는지부터 살펴보세요.",
  fork: "나이트나 퀸이 한 번에 두 기물을 노릴 수 있는 칸이 있는지 미리 확인하면 포크를 막을 수 있습니다.",
  mate: "킹 주변이 비어 있을 때는 상대가 체크할 수 있는 수를 모두 확인한 뒤에 두세요.",
  missmate: "유리할 때는 체크가 되는 수부터 하나씩 끝까지 따져 보세요. 메이트가 숨어 있을 때가 많습니다.",
  missgain: "매 수마다 ‘체크, 잡기, 위협’ 순서로 후보를 훑으면 이런 기회를 놓치지 않습니다.",
  king: "퀸이 남아 있는 동안에는 킹 앞 폰을 되도록 그대로 두고, 캐슬링을 먼저 해 두세요.",
  dev: "초반에는 나이트와 비숍을 모두 꺼내고 캐슬링하는 것을 먼저 하세요.",
  plan: "뚜렷한 전술이 없을 때는 가장 덜 움직이는 기물을 더 좋은 칸으로 옮기는 수를 찾아보세요.",
};
export const moveAcc = (loss) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss * 100) - 3.1669));

/** i번째 수(0부터)를 평가하고 설명합니다. prev는 직전 상대 수의 평가, user는 내 색. */
export function judge(fens, moves, P, i, prev, book, user) {
  const fen = fens[i], uci = moves[i], here = P[i], next = P[i + 1], before = new Chess(fen), side = before.turn();
  const best = here.lines[0], second = here.lines[1], bestUci = best.pv[0], after = new Chess(fens[i + 1]), mated = after.isCheckmate();
  const wBest = winOf(best), wAfter = mated ? 1 : next.end ? 0.5 : 1 - winOf(next.lines[0]);
  const isBest = uci === bestUci, loss = isBest || mated ? 0 : Math.max(0, wBest - wAfter);
  const legal = before.moves().length, bk = book && (i === 0 || prev?.kind === "book") ? book.pos[bookKey(fens[i + 1])] : undefined;
  const me = describe(fen, uci), bd = describe(fen, bestUci), gap = second ? wBest - winOf(second) : 0;
  const prevTo = i > 0 && new Chess(fens[i - 1]).get(moves[i - 1].slice(2, 4)) ? moves[i - 1].slice(2, 4) : "";
  const took = before.get(uci.slice(2, 4)), gain = took ? see(before, uci.slice(2, 4)) : 0, recap = !!took && prevTo === uci.slice(2, 4), sac = isBest || loss < 0.005 ? sacrifices(fen, uci) : null;
  let kind;
  if (mated) kind = "best";
  else if (legal === 1) kind = "forced";
  else if (bk !== undefined && loss < 0.1) kind = "book";
  else if (isBest || loss < 0.005) kind = sac && wAfter >= 0.5 && (!second || winOf(second) < 0.97) ? "brilliant" : isBest && gap >= 0.1 && !recap && gain < 2 && wAfter >= 0.35 ? "great" : isBest ? "best" : "excellent";
  else kind = loss < 0.02 ? "excellent" : loss < 0.05 ? "good" : loss < 0.1 ? "inaccuracy" : prev && prev.loss >= 0.1 && wAfter >= 0.35 ? "miss" : loss < 0.2 ? "mistake" : "blunder";
  const bad = BAD.includes(kind);
  // 자세한 설명은 화면에 필요할 때 한 번만 만듭니다.
  const build = () => {
  const V = voice(side, user), F = features(fen, uci, prevTo), B = isBest ? F : features(fen, bestUci, prevTo), good = pros(F, V), weak = cons(F, V);
  const reply = next.end || mated ? null : next.lines[0], RF = reply ? features(fens[i + 1], reply.pv[0], F.m.captured ? F.m.to : "") : null, RV = voice(F.opp, user);
  const rd = reply ? describe(fens[i + 1], reply.pv[0]) : null, who = side === user ? "내" : "AI";
  const text = []; let tip = "", brief = "", code = null; const say = (k, x) => { code ??= { k, ...x }; };

  if (!bad) {
    if (kind === "forced") text.push("둘 수 있는 수가 이것뿐이었습니다.");
    if (kind === "book") text.push("오프닝 이론에 나오는, 오래 검증된 수입니다.");
    if (kind === "brilliant") text.push(`${josa(at(sac), "을/를")} 내주는 희생입니다. 그런데도 엔진은 이 수를 ${isBest ? "가장 좋게" : "최선과 똑같이 좋게"} 봅니다.`);
    if (kind === "great") text.push(`이 자리에서 꼭 필요했던 수를 찾아냈습니다. 다음으로 좋은 수(${describe(fen, second.pv[0]).san})를 뒀다면 기대 승률이 ${pct(gap)}%p 낮았습니다.`);
    const g = kind === "brilliant" ? good.filter((x) => !x.includes("공짜")) : good;
    text.push(...g.slice(0, 3));
    if (!g.length && !["forced", "book"].includes(kind)) text.push(kind === "best" ? "눈에 띄는 전술은 없지만, 지금 형세를 가장 잘 지키는 수입니다." : "눈에 띄는 전술은 없지만 형세를 거의 그대로 지키는 수입니다.");
    if (best.mate > 1 && isBest && legal > 1) text.push(`여기서부터 ${best.mate}수 안에 체크메이트로 이어집니다.`);
    if (!mated && weak[0] && kind === "good") text.push(weak[0].t);
    brief = kind === "brilliant" ? `${josa(at(sac), "을/를")} 내준 희생` : good[0] ?? text[0];
  } else {
    if (good[0] && !(weak[0]?.g >= 2)) text.push(good[0]);
    const d = reply ? swing(fens[i + 1], reply.pv, side) + (F.m.captured ? VAL[F.m.captured] : 0) : 0, bg = swing(fen, best.pv, side), cause = [];
    const hit = weak.find((x) => x.sq && RF?.m.captured && RF.m.to === x.sq);
    if (reply?.mate > 0) { say("mate", { n: reply.mate }); cause.push(`${RV.ownS} ${reply.mate}수 안에 체크메이트할 수 있게 됐습니다.`); tip = TIP.mate; }
    else if (best.mate > 0) { say("missmate", { n: best.mate }); cause.push(`${best.mate}수 안에 끝낼 수 있는 체크메이트를 놓쳤습니다.`); tip = TIP.missmate; }
    if (next.end && !mated) cause.push("유리하게 이어 갈 수 있었는데 무승부가 됐습니다.");
    if (hit) { say(hit.k, { sq: hit.sq, type: after.get(hit.sq)?.type, moved: hit.sq === F.m.to }); cause.push(hit.t); tip ||= TIP[hit.k]; }
    else if (RF?.fork && !(reply.mate > 0)) { say("fork", { by: RF.m.piece, a: RF.fork[0], b: RF.fork[1] }); cause.push(`${RV.ownS} ${josa(PN[RF.m.piece], "으로/로")} ${josa(at(RF.fork[0]), "과/와")} ${josa(at(RF.fork[1]), "을/를")} 동시에 공격하는 포크를 허용했습니다.`); tip ||= TIP.fork; }
    if (d <= -1 && d < bg - 0.5 && !(reply?.mate > 0)) { const later = hit || RF?.fork ? null : laterLoss(fens[i + 1], reply.pv, side); say("loss", { n: -d, later }); cause.push(`${later ? `몇 수 뒤 ${V.oppS} ${josa(at(later), "을/를")} 잡게 됩니다. ` : ""}예상 수순대로면 ${points(-d)} 손해를 봅니다.`); tip ||= TIP.hang; }
    else if (B.gain >= 2 || (bg >= 2 && bg > d + 1)) {
      say("gain", { type: B.gain >= 2 ? B.m.captured : null }); if (!(best.mate > 0)) cause.push(B.gain >= 2 ? `잡을 수 있던 ${V.opp} ${josa(PN[B.m.captured], "을/를")} 놓쳤습니다.` : `더 좋은 수로 ${points(bg)}만큼 앞서 갈 기회가 있었습니다.`); tip ||= TIP.missgain;
    }
    const soft = weak.find((x) => !x.sq); if (soft && cause.length < 2) { say(soft.k, { t: soft.t }); cause.push(soft.t); tip ||= TIP[soft.k] ?? ""; }
    if (!cause.length && prev && BAD.includes(prev.kind)) cause.push(`${V.opp} 직전 수(${prev.me.san})가 정확하지 않았는데, 그 기회를 살리지 못했습니다.`);
    if (!cause.length) cause.push(`${side === user ? "AI" : "나"}에게 좋은 응수(${rd.san})를 허용합니다.`);
    if (text.length) cause[0] = "하지만 " + cause[0];
    text.push(...cause.slice(0, 3)); brief = cause[0].replace(/^하지만 /, "");
    const a = stateOf(wBest), b = stateOf(wAfter);
    const sh = (x) => ({ "이기는 형세": "승리 직전", "지는 형세": "패배 직전" })[x] ?? x.replace(/한 형세$/, "");
    text.push(a !== b ? `이 수로 ${who} 형세가 ‘${sh(a)}’에서 ‘${sh(b)}’${sh(b).endsWith("전") ? "으로" : sh(b) === "팽팽" ? "으로" : "로"} 바뀌었습니다.` : wAfter >= 0.57 ? `아직 ${b}지만 앞선 폭이 줄었습니다.` : wAfter <= 0.43 ? `${b}가 더 어려워졌습니다.` : "아직 승부는 팽팽합니다.");
    tip ||= TIP.plan;
  }
  const why = isBest ? [] : pros(B, V).slice(0, 3);
  if (!isBest && B.gain < 1 && !(best.mate > 0)) { const g = swing(fen, best.pv, side); if (g >= 1) why.push(`예상 수순대로면 ${points(g)} 이득으로 이어집니다.`); }
  if (!isBest && best.mate > 0) why.unshift(`${best.mate}수 안에 체크메이트로 끝낼 수 있습니다.`);
  if (!isBest && !why.length) why.push("눈에 띄는 전술은 없지만, 이어지는 수순에서 형세를 가장 잘 지킵니다.");
  return { text, tip: side === user ? tip : "", brief, code, F, RF, sac,
    better: isBest || kind === "forced" || kind === "book" || mated ? null : { ...bd, ev: evalText(best, side === "w"), why }, reply: rd ? { ...rd, why: pros(RF, RV).slice(0, 2) } : null };
  };
  let memo;
  return { kind, loss, side, me, isBest, bestUci, bad, wAfter, wBest, wWhite: side === "w" ? wAfter : 1 - wAfter, state: mated ? "" : stateOf(wAfter), get d() { return (memo ??= build()); },
    name: bk >= 0 ? book.names[bk] : prev?.kind === "book" && kind === "book" ? prev.name : undefined,
    evalNow: next.end || mated ? (mated ? "체크메이트" : "무승부") : evalText(next.lines[0], side !== "w") };
}

/** 최선 수순을 한 수씩 볼 때의 설명 */
export function explainStep(fen, uci, prevTo, user) {
  const side = new Chess(fen).turn(), f = features(fen, uci, prevTo), t = pros(f, voice(side, user)).slice(0, 2);
  return { ...describe(fen, uci), side, why: t.length ? t : ["다음을 준비하는 조용한 수입니다."] };
}

/** 경기 전체 요약 */
export function report(J, fens, user) {
  const opp = user === "w" ? "b" : "w", n = J.length, npm = (f) => [...f.split(" ")[0]].reduce((a, c) => a + ({ n: 3, b: 3, r: 5, q: 9 }[c.toLowerCase()] ?? 0), 0);
  let bookEnd = 0; while (J[bookEnd]?.kind === "book") bookEnd++;
  let end = fens.findIndex((f) => npm(f) <= 26); if (end < 0) end = n;
  const op = Math.min(end, Math.max(bookEnd, 16));
  const avg = (a, b, s) => { const x = J.slice(a, b).filter((j) => j.side === s).map((j) => moveAcc(j.loss)); return x.length >= 2 ? x.reduce((p, q) => p + q, 0) / x.length : null; };
  const phases = [["오프닝", 0, op], ["미들게임", op, end], ["엔드게임", end, n]].map(([t, a, b]) => ({ t, me: avg(a, b, user), ai: avg(a, b, opp) })).filter((x) => x.me != null || x.ai != null);
  const idx = J.map((j, i) => ({ ...j, i })), mine = idx.filter((j) => j.side === user), theirs = idx.filter((j) => j.side === opp);
  const top = (a) => a.filter((j) => j.loss >= 0.1).sort((x, y) => y.loss - x.loss)[0];
  const keys = [...mine.filter((j) => ["mistake", "miss", "blunder"].includes(j.kind)).sort((a, b) => b.loss - a.loss).slice(0, 4), ...mine.filter((j) => j.kind === "brilliant" || j.kind === "great").slice(0, 2)].sort((a, b) => a.i - b.i);
  return { phases, keys, worst: top(mine), gift: top(theirs), name: J.slice(0, bookEnd).map((j) => j.name).filter(Boolean).at(-1), bookEnd };
}
export const grade = (a) => (a == null ? "–" : a >= 92 ? "아주 정확" : a >= 82 ? "좋음" : a >= 68 ? "보통" : a >= 50 ? "아쉬움" : "불안정");

/** 정확도(0~100). Lichess가 공개한 방식: 변동성 가중 평균과 조화 평균의 평균. */
export function accuracy(J, startWin = 0.5) {
  const wins = [startWin, ...J.map((j) => j.wWhite)].map((x) => x * 100), n = J.length, size = Math.min(8, Math.max(2, Math.floor(n / 10)));
  const sd = (a) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
  const res = {};
  for (const side of "wb") {
    let sw = 0, s = 0, h = 0, k = 0;
    J.forEach((j, i) => {
      if (j.side !== side) return;
      const acc = moveAcc(j.loss);
      const from = Math.max(0, Math.min(wins.length - size, i + 2 - size)), w = Math.min(12, Math.max(0.5, sd(wins.slice(from, from + size))));
      sw += w; s += acc * w; h += 1 / Math.max(acc, 1); k++;
    });
    res[side] = k ? (s / sw + k / h) / 2 : null;
  }
  return res;
}
