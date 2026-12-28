// 경기 리뷰: Stockfish로 모든 국면을 계산한 결과(P)를 받아 한 수씩 평가합니다.
import { Chess } from "./chess.js";

export const KIND = {
  brilliant: ["탁월한 수", "!!", "#17908b"], great: ["아주 좋은 수", "!", "#3f72b8"], best: ["최선의 수", "★", "#4f8a3c"],
  excellent: ["훌륭한 수", "✓", "#6b9550"], good: ["좋은 수", "○", "#7d9a78"], book: ["정석", "≡", "#94704f"], forced: ["유일한 수", "→", "#6d7689"],
  inaccuracy: ["부정확한 수", "?!", "#b98412"], mistake: ["실수", "?", "#cb6a22"], miss: ["놓친 기회", "✕", "#c45578"], blunder: ["큰 실수", "??", "#bf342c"],
};
export const BAD = ["inaccuracy", "mistake", "miss", "blunder"];
export const PNAME = { p: "폰", n: "나이트", b: "비숍", r: "룩", q: "퀸", k: "킹" };
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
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
  const cap = m.captured ? `, ${PNAME[m.captured]} 잡기` : "";
  return { san: m.san, ko: `${PNAME[m.piece]} ${m.from}→${m.to}${cap}${m.promotion ? `, ${PNAME[m.promotion]} 승격` : ""}` };
}
function material(c, side) { let v = 0; for (const r of c.board()) for (const p of r) if (p) v += p.color === side ? VAL[p.type] : -VAL[p.type]; return v; }
// 예상 수순을 따라갔을 때 side의 기물 점수 변화와 처음 잡히는 기물
function swing(fen, pv, side) {
  const c = new Chess(fen), base = material(c, side); let first = null, d = 0;
  for (let i = 0; i < Math.min(pv.length, 9); i++) {
    let m; try { m = c.move(obj(pv[i])); } catch { break; }
    if (m.captured && m.color !== side) first ??= m;
    d = material(c, side) - base;
    if (i >= 5 && !m.captured) break; // 교환이 끝난 조용한 자리에서 멈춤
  }
  return { d, first };
}
// 한 칸에서 벌어지는 교환의 이득
function see(c, sq) {
  const caps = c.moves({ verbose: true }).filter((m) => m.to === sq && m.captured).sort((a, b) => VAL[a.piece] - VAL[b.piece]);
  if (!caps.length) return 0;
  const m = caps[0], n = new Chess(c.fen()); n.move({ from: m.from, to: m.to, promotion: m.promotion });
  return Math.max(0, VAL[m.captured] - see(n, sq));
}
function sacrifices(fen, uci) {
  const c = new Chess(fen), m = c.move(obj(uci)); if (c.isGameOver()) return false;
  const got = m.captured ? VAL[m.captured] : 0; let worst = 0;
  for (const r of c.board()) for (const p of r) if (p && p.color === m.color && VAL[p.type] >= 3) worst = Math.max(worst, see(c, p.square));
  return worst - got >= 2;
}

/** i번째 수(0부터)를 평가. prev는 직전 상대 수의 평가 결과. */
export function judge(fens, moves, P, i, prev, book) {
  const fen = fens[i], uci = moves[i], here = P[i], next = P[i + 1], before = new Chess(fen), side = before.turn();
  const best = here.lines[0], second = here.lines[1], bestUci = best.pv[0], after = new Chess(fens[i + 1]);
  const wBest = winOf(best), wAfter = after.isCheckmate() ? 1 : next.end ? 0.5 : 1 - winOf(next.lines[0]);
  const isBest = uci === bestUci, loss = isBest || after.isCheckmate() ? 0 : Math.max(0, wBest - wAfter);
  const legal = before.moves().length, bk = book && (i === 0 || prev?.kind === "book") ? book.pos[bookKey(fens[i + 1])] : undefined;
  const me = describe(fen, uci), bd = describe(fen, bestUci), gap = second ? wBest - winOf(second) : 0;
  const lastTo = i > 0 ? moves[i - 1].slice(2, 4) : "", took = before.get(uci.slice(2, 4)), gain = took ? VAL[took.type] : me.san.includes("x") ? 1 : 0,
    recapture = gain > 0 && lastTo === uci.slice(2, 4) && !!new Chess(fens[i - 1]).get(lastTo);
  const pct = (x) => Math.round(x * 100);
  let kind, text;
  if (after.isCheckmate()) { kind = "best"; text = "체크메이트로 경기를 끝냈습니다."; }
  else if (legal === 1) { kind = "forced"; text = "둘 수 있는 수가 이것뿐이었습니다."; }
  else if (bk !== undefined && loss < 0.1) { kind = "book"; text = "오프닝 이론에 나오는 수입니다."; }
  else if (isBest || loss < 0.005) {
    if (wAfter >= 0.5 && (!second || winOf(second) < 0.97) && sacrifices(fen, uci)) { kind = "brilliant"; text = "기물을 내주는데도 엔진이 가장 좋게 본 수입니다."; }
    else if (isBest && gap >= 0.1 && !recapture && !(gain >= 3 && see(before, uci.slice(2, 4)) >= 2) && wAfter >= 0.35) { kind = "great"; text = `이 자리의 핵심 수입니다. 다음으로 좋은 ${describe(fen, second.pv[0]).san}만 해도 기대 승률이 ${pct(gap)}%p 낮습니다.`; }
    else if (isBest) { kind = "best"; text = recapture ? "잡힌 기물을 바로 되찾는 정확한 수입니다." : me.ko.includes("캐슬링") ? "킹을 안전한 곳으로 옮긴, 엔진의 첫 선택입니다." : me.san.includes("x") ? "엔진도 이렇게 잡는 것을 가장 좋게 봤습니다." : "엔진의 첫 선택과 같습니다."; }
    else { kind = "excellent"; text = "최선과 사실상 차이가 없습니다."; }
  } else if (loss < 0.02) { kind = "excellent"; text = "최선과 거의 차이가 없습니다."; }
  else if (loss < 0.05) { kind = "good"; text = "무난하지만 조금 더 좋은 수가 있었습니다."; }
  else {
    kind = loss < 0.1 ? "inaccuracy" : loss < 0.2 ? "mistake" : "blunder";
    if (loss >= 0.1 && prev && prev.loss >= 0.1 && wAfter >= 0.35) kind = "miss";
    const reply = next.end ? null : next.lines[0], a = reply ? swing(fens[i + 1], reply.pv, side) : { d: 0 }, b = swing(fen, best.pv, side);
    a.d += gain; // 이 수로 잡은 기물까지 합산
    const rs = reply ? describe(fens[i + 1], reply.pv[0]).san : "";
    if (reply?.mate > 0) text = `상대가 ${reply.mate}수 안에 체크메이트할 수 있게 됐습니다. 첫 수는 ${rs}입니다.`;
    else if (best.mate > 0) text = `${best.mate}수 안에 끝낼 수 있는 체크메이트를 놓쳤습니다.`;
    else if (next.end) text = "유리하게 둘 수 있었는데 무승부가 됐습니다.";
    else if (a.d <= -2 && a.d < b.d - 1) text = `상대가 응수(${rs})하면 ${!gain && a.first && VAL[a.first.captured] === -a.d ? PNAME[a.first.captured] + (a.first.captured === "n" ? "를" : "을") + " 잃습니다." : `기물에서 ${-a.d}점쯤 손해를 봅니다.`}`;
    else if (b.d >= 2 && b.d > a.d + 1) text = `더 좋은 수(${bd.san})로 기물 ${b.d}점쯤을 벌 수 있었는데 지나쳤습니다.`;
    else if (a.d === -1 && !gain && b.d >= 0) text = `상대가 응수(${rs})하면 폰 하나를 잃습니다.`;
    else text = `형세가 나빠지는 수입니다. 상대의 가장 좋은 응수는 ${rs}입니다.`;
  }
  if (best.mate > 1 && isBest && legal > 1) text += ` ${best.mate}수 안에 체크메이트로 이어집니다.`;
  if (loss >= 0.02) text += ` 기대 승률 ${pct(wBest)}% → ${pct(wAfter)}%.`;
  return { kind, text, loss, side, me, best: bd, bestUci, isBest, wAfter, wBest, wWhite: side === "w" ? wAfter : 1 - wAfter, name: bk >= 0 ? book.names[bk] : prev?.kind === "book" && kind === "book" ? prev.name : undefined,
    evalNow: next.end ? (after.isCheckmate() ? "체크메이트" : "무승부") : evalText(next.lines[0], side !== "w"), evalBest: evalText(best, side === "w") };
}

/** 정확도(0~100). Lichess가 공개한 방식: 변동성 가중 평균과 조화 평균의 평균. */
export function accuracy(J, startWin = 0.5) {
  const wins = [startWin, ...J.map((j) => j.wWhite)].map((x) => x * 100), n = J.length, size = Math.min(8, Math.max(2, Math.floor(n / 10)));
  const sd = (a) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
  const res = {};
  for (const side of "wb") {
    let sw = 0, s = 0, h = 0, k = 0;
    J.forEach((j, i) => {
      if (j.side !== side) return;
      const acc = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * j.loss * 100) - 3.1669));
      const from = Math.max(0, Math.min(wins.length - size, i + 2 - size)), w = Math.min(12, Math.max(0.5, sd(wins.slice(from, from + size))));
      sw += w; s += acc * w; h += 1 / Math.max(acc, 1); k++;
    });
    res[side] = k ? (s / sw + k / h) / 2 : null;
  }
  return res;
}
