const CACHE_NAME = "sakti-shell-v2";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./logo-sakti-192.png",
  "./logo-sakti-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(APP_SHELL.map((url) => cache.add(url)))
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  // Biarkan POST (GAS/Auth) dan domain eksternal (Firebase/CDN) langsung ke jaringan
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Network-First untuk aset aplikasi lokal
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === "basic") {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === "navigate") {
          return new Response(
            `<!DOCTYPE html><html lang="id"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SAKTI — Offline</title><style>body{font-family:sans-serif;background:#f1f5f9;color:#1e293b;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center}.card{background:#fff;padding:28px 24px;border-radius:16px;max-width:360px;box-shadow:0 8px 24px rgba(15,23,42,.08)}h1{margin:0 0 8px;color:#132F5B;font-size:20px}p{margin:0 0 18px;font-size:13px;color:#64748b;line-height:1.5}button{background:#132F5B;color:#fff;border:0;padding:10px 18px;border-radius:10px;font-weight:700;cursor:pointer}</style></head><body><div class="card"><h1>Koneksi Terputus</h1><p>SAKTI membutuhkan koneksi internet untuk memuat data kepegawaian. Periksa jaringan Anda lalu coba lagi.</p><button onclick="location.reload()">Muat Ulang</button></div></body></html>`,
            { headers: { "Content-Type": "text/html; charset=utf-8" } }
          );
        }
        return new Response("", { status: 503, statusText: "Offline" });
      })
  );
});