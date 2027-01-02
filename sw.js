// 화면 파일을 저장해 두고 인터넷 없이도 열리게 합니다. 파일을 고치면 SHELL 번호를 올리세요.
const SHELL = "chess-shell-12", BIG = "chess-big-1";
const FILES = ["./", "index.html", "app.js", "levels.js", "pieces.js", "review.js", "explain.js", "boss.js", "learn.js", "bossart.js", "openings.json", "puzzles.json", "chess.js", "maia-worker.js", "stockfish-19-lite-single.js", "manifest.json", "icon-180.png", "icon-192.png", "icon-512.png", "LICENSES.txt"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("chess-") && k !== SHELL && k !== BIG).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((r) => r || (e.request.mode === "navigate" ? caches.match("index.html").then((i) => i || fetch(e.request)) : fetch(e.request))));
});
