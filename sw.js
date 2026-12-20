// Modo offline e recebimento de arquivos pelo "Compartilhar" do Android.
const VERSION = "dgp-etiquetas-v1.1.2";
const FILES = [
  "./",
  "index.html",
  "css/app.css",
  "fonts/manrope.woff2",
  "fonts/plexmono-400.woff2",
  "fonts/plexmono-500.woff2",
  "fonts/plexmono-600.woff2",
  "js/app.js",
  "js/labels.js",
  "js/printer.js",
  "js/store.js",
  "manifest.webmanifest",
  "icons/logo-dgp.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
  "img/hero.webp",
  "vendor/zpl-renderer.js",
  "vendor/jspdf.umd.min.js",
  "vendor/pdfjs/pdf.min.mjs",
  "vendor/pdfjs/pdf.worker.min.mjs"
];

self.addEventListener("install", event => {
  // cache: "reload" ignora a cópia do navegador (o GitHub guarda até 10 min) e baixa a versão nova de verdade.
  event.waitUntil(caches.open(VERSION)
    .then(cache => cache.addAll(FILES.map(f => new Request(f, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith("dgp-etiquetas-") && k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);

  // Arquivo compartilhado de outro app (Android).
  if (event.request.method === "POST" && url.pathname.endsWith("/receber")) {
    event.respondWith((async () => {
      const form = await event.request.formData();
      const file = form.getAll("arquivo").find(f => f && typeof f !== "string");
      if (file) {
        const cache = await caches.open("dgp-compartilhado");
        await cache.put("arquivo", new Response(file, {
          headers: { "Content-Type": file.type || "application/octet-stream", "X-Nome": encodeURIComponent(file.name || "arquivo") }
        }));
      }
      return Response.redirect("./?compartilhado=1", 303);
    })());
    return;
  }

  if (event.request.method !== "GET" || url.origin !== location.origin) return;

  // Página: tenta a rede primeiro (pega atualização), senão usa a cópia salva.
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then(res => { const copy = res.clone(); caches.open(VERSION).then(c => c.put("index.html", copy)); return res; })
        .catch(() => caches.match("index.html", { ignoreSearch: true }))
    );
    return;
  }

  // Demais arquivos: cópia salva primeiro (rápido e offline).
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then(hit => hit || fetch(event.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(event.request, copy)); }
      return res;
    }))
  );
});
