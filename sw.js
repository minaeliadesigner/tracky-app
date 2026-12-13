// Tracky service worker — offline app shell + phone notifications
const CACHE = "tracky-v6";
const SHELL = ["./", "index.html", "app.css", "app.js", "manifest.webmanifest", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// App files: show the cached copy instantly, update it in the background.
// Supabase requests always go to the network (never cached).
const SCOPE_PATH = new URL(self.registration.scope).pathname;
const STATIC_RE = /\.(js|css|png|webmanifest|html)$/i;

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(SCOPE_PATH)) return;
  const isPage = e.request.mode === "navigate";
  if (!isPage && !STATIC_RE.test(url.pathname)) return; // only the app's own files
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = isPage
        ? (await cache.match("./", { ignoreSearch: true })) || (await cache.match("index.html"))
        : await cache.match(e.request);
      const fresh = fetch(e.request)
        .then((res) => {
          if (res.ok) cache.put(e.request, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || fresh;
    }),
  );
});

// A notification arrives from your Supabase "push" function
self.addEventListener("push", (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { title: "Tracky", body: e.data?.text() }; }
  e.waitUntil(
    self.registration.showNotification(data.title || "Tracky", {
      body: data.body || "",
      icon: "icon-192.png",
      badge: "badge-96.png",
      tag: data.tag,
      renotify: true,
      data: { url: data.url, emailId: data.emailId },
    }),
  );
});

// Tap on a notification → open Tracky on that email
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const id = e.notification.data?.emailId;
  const target = new URL(id ? `./?email=${id}` : "./", self.registration.scope).href;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(self.registration.scope)) {
          c.postMessage({ type: "open-email", id });
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
