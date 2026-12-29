// 보스 도전 모드: 보스의 실력, 두는 버릇, 대사. 그림은 bossart.js에 있습니다.
import { Chess } from "./chess.js";
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

// base: levels.js의 단계, style: 두는 버릇, r: 대국으로 잰 실력, weak: 약하게 도전할 때의 단계, fast: 빠른 승리 기준(내 수)
// say: 시작, 다시 도전, 보스 말이 잡힘, 내 말을 잡음, 체크를 함, 체크를 당함, 보스 승리, 보스 패배, 무승부. 두는 수에 대한 힌트는 말하지 않습니다.
export const BOSSES = [
  { id: "snail", name: "느릿이", title: "들판의 졸음쟁이", base: 600, weak: 600, r: 550, fast: 40, style: "pawn", habit: "폰만 느긋하게 미는 버릇",
    say: { intro: ["하아암… 벌써 시작이야? 천천히 하자…"], again: ["또 왔네… 나 아직 안 깼는데…"], hit: ["어… 방금 뭐가 없어졌는데…", "아야… 천천히 좀 해…"], took: ["어라, 내가 잡았네…?", "느려도… 닿긴 닿지…"], check: ["저기… 이거 체크래…"], inCheck: ["앗… 껍데기로 숨을래…"], win: ["느려도 끝까지 가면… 이기는 거야…"], lose: ["졌다… 이제 자도 되지…?"], draw: ["비겼네… 낮잠이나 자자…"] } },
  { id: "squirrel", name: "쟁여두", title: "욕심 많은 수집가", base: 700, weak: 600, r: 750, fast: 40, style: "greedy", habit: "잡을 수 있으면 일단 잡는 버릇",
    say: { intro: ["네 말들, 내 창고에 딱 어울리겠는데?"], again: ["또 갖다 주러 왔어? 고마워라!"], hit: ["내 거야! 돌려줘!", "안 돼, 아껴 둔 건데!"], took: ["하나 더! 창고로 직행!", "이건 겨울 내내 두고 봐야지."], check: ["체크! 왕도 수집할 거야!"], inCheck: ["잠깐, 왕은 비매품이야!"], win: ["오늘 수확, 최고 기록이야!"], lose: ["내 창고가… 텅 비었어…"], draw: ["반씩 나누자는 거지? 흥."] } },
  { id: "frog", name: "폴짝이", title: "연못의 도약꾼", base: 900, weak: 700, r: 900, fast: 45, style: "hop", habit: "나이트로 뛰어다니는 버릇",
    say: { intro: ["폴짝! 어디로 튈지 맞혀 봐!"], again: ["개굴! 이번엔 더 높이 뛴다!"], hit: ["꾸엑! 착지를 잘못했어!", "앗, 밟혔다!"], took: ["폴짝, 그리고 꿀꺽!", "여기까지 닿을 줄 몰랐지?"], check: ["개굴! 체크다!"], inCheck: ["으악, 연못으로 피신!"], win: ["내 점프가 한 수 위였지!"], lose: ["다리에 힘이 풀렸어… 개굴…"], draw: ["둘 다 같은 연잎에 앉았네."] } },
  { id: "boar", name: "쿵쿵이", title: "앞만 보는 돌격대장", base: 1000, weak: 800, r: 1050, fast: 45, style: "charge", habit: "체크와 돌격을 멈추지 않는 버릇",
    say: { intro: ["돌격! 작전? 그게 작전이다!"], again: ["다시 왔나! 좋다, 또 돌격!"], hit: ["이 정도론 안 멈춘다!", "크윽! 그래도 앞으로!"], took: ["들이받았다! 하하!", "비켜라, 비켜!"], check: ["체크! 왕 나와라!"], inCheck: ["뭐냐! 뒤에서 치다니!"], win: ["돌격 앞에 장사 없다!"], lose: ["브레이크를… 안 달았군…"], draw: ["둘 다 머리만 아프구만."] } },
  { id: "turtle", name: "돌담 할배", title: "백 년을 버틴 문지기", base: 1100, weak: 900, r: 1150, fast: 50, style: "wall", habit: "좀처럼 먼저 나오지 않는 버릇",
    say: { intro: ["서두를 것 없네. 문은 백 년째 닫혀 있으니."], again: ["또 왔구먼. 차나 한잔하겠나?"], hit: ["허허, 벽돌 하나 빠졌구먼.", "제법이야, 젊은이."], took: ["담을 넘으면 그리되지.", "성급하면 손해라네."], check: ["체크일세. 놀랐는가?"], inCheck: ["어이쿠, 문을 두드리는군."], win: ["버티는 게 이기는 거라네."], lose: ["백 년 만에 문이 열렸구먼… 지나가게."], draw: ["담은 그대로, 자네도 그대로구먼."] } },
  { id: "fox", name: "살랑", title: "안개 숲의 꾀쟁이", base: 1300, weak: 1000, r: 1350, fast: 50, style: "queen", habit: "퀸을 자주 휘두르는 버릇",
    say: { intro: ["어머, 손님이네? 살살 할게. 아마도."], again: ["나한테 홀렸나 봐? 또 왔네."], hit: ["그건 미끼였…을걸?", "어머, 그걸 봤어?"], took: ["고마워, 잘 받을게.", "한눈팔았지?"], check: ["체크. 안개 속은 조심해야지."], inCheck: ["꼬리가 밟혔네?"], win: ["다음엔 안개 걷힐 때 와."], lose: ["내가 홀렸네… 인정할게."], draw: ["여우랑 비기다니, 너도 꾀쟁이구나."] } },
  { id: "crow", name: "먹구름", title: "대각선의 점쟁이", base: 1500, weak: 1200, r: 1550, fast: 55, style: "bishop", habit: "비숍으로 먼 곳을 노리는 버릇",
    say: { intro: ["까악. 네 앞날에 먹구름이 보인다."], again: ["돌아올 줄 알았다. 점괘에 나왔거든."], hit: ["이건… 점괘에 없던 일인데.", "까악! 깃털이!"], took: ["예언대로다.", "그 말은 떠날 운명이었다."], check: ["체크. 불길한 기운이 닿았다."], inCheck: ["수정 구슬이 흐려졌다!"], win: ["미래는 정해져 있었다. 까악."], lose: ["점괘가… 빗나갔다고?"], draw: ["점괘가 말하길, 반반."] } },
  { id: "bear", name: "쇠주먹", title: "강철 대장간의 주인", base: 1700, weak: 1400, r: 1750, fast: 55, style: "rook", habit: "룩을 앞세워 밀어붙이는 버릇",
    say: { intro: ["모루 앞에 섰으면 각오는 됐겠지."], again: ["식기 전에 다시 두드리자."], hit: ["좋은 망치질이다.", "투구가 울리는군."], took: ["덜 달궈졌군.", "부러졌다. 다음."], check: ["체크. 망치가 내려간다."], inCheck: ["투구를 노리다니, 배짱 있군."], win: ["더 단단해져서 와라."], lose: ["완벽한 담금질이었다. 네가 이겼다."], draw: ["쇠와 쇠가 부딪혔군."] } },
  { id: "dragon", name: "홍염", title: "화산 꼭대기의 주인", base: 2000, weak: 1600, r: 2000, fast: 60, style: "", habit: "빈틈을 잘 놓치지 않습니다",
    say: { intro: ["여기까지 온 인간은 오랜만이군."], again: ["재가 되고도 다시 일어났나."], hit: ["비늘 하나쯤은 주지.", "감히…!"], took: ["뜨겁지?", "한 줌 재로군."], check: ["체크. 불길을 피해 봐라."], inCheck: ["내 둥지를 넘보다니!"], win: ["화산은 오늘도 조용하구나."], lose: ["이 불꽃을 꺼뜨리다니… 네가 새 주인이다."], draw: ["불도 꺼지지 않고, 너도 타지 않는군."] } },
  { id: "owl", name: "왕관 부엉이", title: "코치의 숨겨진 모습", base: 2300, weak: 1800, r: 2300, fast: 60, style: "", habit: "지금까지는 봐준 거였습니다",
    say: { intro: ["그동안 많이 늘었더군요. 이제 진심으로 두겠습니다."], again: ["복습은 하고 오셨겠지요?"], hit: ["훌륭합니다. 가르친 보람이 있군요.", "좋은 눈입니다."], took: ["이건 수업료입니다.", "집중하셔야지요."], check: ["체크입니다. 당황하지 마세요."], inCheck: ["왕관이 흔들렸군요."], win: ["오늘 수업은 여기까지입니다."], lose: ["더 가르칠 것이 없습니다. 왕관을 받으세요."], draw: ["비겼군요. 이제 동료라고 불러야겠습니다."] } },
  { id: "star", name: "이름 없는 별", title: "체스판 너머에서 온 것", base: 3000, weak: 2500, r: 0, fast: 80, style: "", habit: "힘을 제한하지 않은 엔진입니다. 사람이 이기기는 거의 불가능합니다", secret: true,
    say: { intro: ["………왕관을 가진 자여. 보러 왔다."], again: ["………또 왔구나."], hit: ["………계산 범위 안이다."], took: ["………하나 꺼졌다."], check: ["………체크."], inCheck: ["………흥미롭다."], win: ["………별은 지지 않는다."], lose: ["………별이, 졌다."], draw: ["………같은 빛이구나."] } },
];
export const bossOf = (id) => BOSSES.find((b) => b.id === id);

// 버릇에 따라 후보 수의 가중치를 바꿈
const STYLE = {
  pawn: (m) => (m.piece === "p" ? 3 : 1),
  greedy: (m) => (m.captured ? 2.5 + VAL[m.captured] : 1),
  hop: (m) => (m.piece === "n" ? 3.5 : 1),
  charge: (m, up) => (/[+#]/.test(m.san) ? 4 : 1) * (m.captured ? 1.6 : 1) * (up(m.to) > up(m.from) && up(m.to) >= 5 ? 2 : 1),
  wall: (m, up) => (m.san.startsWith("O-O") ? 6 : 1) * (up(m.to) <= 4 ? 2 : 1) * (m.captured ? 0.8 : 1),
  queen: (m) => (m.piece === "q" ? 3 : 1),
  bishop: (m) => (m.piece === "b" ? 3 : 1),
  rook: (m) => (m.piece === "r" ? 2.5 : 1),
};
/** policy: {수: 확률}. 사람이 둘 법한 수 가운데서 버릇에 맞춰 고름 */
export function pickStyled(fen, policy, temp, style, rnd = Math.random) {
  const c = new Chess(fen), side = c.turn(), up = (s) => (side === "w" ? +s[1] : 9 - s[1]), f = STYLE[style] ?? (() => 1);
  const top = Math.max(...Object.values(policy)), list = [];
  for (const m of c.moves({ verbose: true })) {
    const u = m.from + m.to + (m.promotion ?? ""), p = policy[u] ?? 0;
    if (p >= top * 0.03) list.push([u, p ** (1 / temp) * f(m, up)]);
  }
  let x = rnd() * list.reduce((a, b) => a + b[1], 0);
  for (const [u, w] of list) if ((x -= w) <= 0) return u;
  return list.at(-1)?.[0];
}
