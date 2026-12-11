// ═══════════════════════════════════════════════════════════════════════════════
// MRI 배그코치 /pubg-app 오프라인 서비스워커 (Item #61 · Phase 4 · 2026-12-03)
//   등록: pubg-app.html 이 scope "/pubg-app" 으로만 등록한다(사이트의 다른 페이지는 건드리지 않음).
//   원칙:
//   · /api/ 요청과 다른 출처(Railway API · 글꼴 CDN) 요청은 절대 가로채지 않는다 → 언제나 네트워크 그대로
//     (개인 데이터 · 커뮤니티 글 · 통계는 캐시에 남지 않는다)
//   · 캐시하는 것은 정적 앱 셸(페이지 · 매니페스트 · 앱 아이콘)뿐 · GET + 같은 출처 + 200 응답만 저장
//   · 페이지 이동은 네트워크 우선 → 끊기면 캐시된 셸로 대체(오프라인에서도 앱이 열린다)
//   · 버전이 바뀌면 이전 셸 캐시를 지운다
// ═══════════════════════════════════════════════════════════════════════════════
"use strict";

const SHELL_CACHE = "mri-pubg-app-shell-v11";
const SHELL_PREFIX = "mri-pubg-app-shell-";
const SHELL_PAGE = "/pubg-app";
const SCENE_PREFIX = "/pubg-app-scenes/";
const OFFLINE_SCENE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540"><rect width="960" height="540" fill="#0f172a"/></svg>';
const SHELL_ASSETS = [
  SHELL_PAGE,
  "/pubg-app.webmanifest",
  "/img/pubg-app/icon-192.png",
  "/img/pubg-app/icon-512.png",
  "/favicon-32.png",
];
const SHELL_SET = new Set(SHELL_ASSETS);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      // 한 파일이 없어도 설치가 깨지지 않게 하나씩 담는다
      .then((cache) => Promise.all(SHELL_ASSETS.map((url) => cache.add(new Request(url, { cache: "reload" })).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(SHELL_PREFIX) && k !== SHELL_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isAppPage(url) {
  return url.pathname === SHELL_PAGE || url.pathname === "/pubg-app/" || url.pathname === "/pubg-app.html";
}

function putShell(request, response) {
  if (!response || response.status !== 200 || response.type !== "basic") return;
  const copy = response.clone();
  caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  let url;
  try { url = new URL(req.url); } catch { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // 앱 페이지: 네트워크 우선 → 실패하면 캐시된 셸
  if (req.mode === "navigate" && isAppPage(url)) {
    event.respondWith(
      fetch(req)
        .then((res) => { putShell(new Request(SHELL_PAGE), res); return res; })
        .catch(() => caches.match(SHELL_PAGE).then((hit) => hit || Response.error()))
    );
    return;
  }

  // 정적 셸 자산: 캐시 우선 → 없으면 네트워크(받은 김에 저장)
  if (SHELL_SET.has(url.pathname)) {
    event.respondWith(
      caches.match(url.pathname).then((hit) => hit || fetch(req).then((res) => { putShell(new Request(url.pathname), res); return res; }))
    );
    return;
  }

  // 브리핑 실사 장면 WebP: 캐시 우선 → 네트워크(받은 김에 저장) → 오프라인 미캐시 시 무오류 다크 폴백
  if (url.pathname.startsWith(SCENE_PREFIX) && url.pathname.endsWith(".webp")) {
    event.respondWith(
      caches.match(url.pathname).then((hit) => hit || fetch(req)
        .then((res) => { putShell(new Request(url.pathname), res); return res; })
        .catch(() => new Response(OFFLINE_SCENE_SVG, { status: 200, headers: { "Content-Type": "image/svg+xml" } })))
    );
  }
});

// 데이터 초기화 화면이 보내는 신호 — 셸 캐시를 모두 지운다
self.addEventListener("message", (event) => {
  if (!event.data || event.data.type !== "mri-pubg-app-clear") return;
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(SHELL_PREFIX)).map((k) => caches.delete(k)))));
});
