// Keeps Trainic on this computer, so it opens without internet.
// Pages: from the network when it answers, else the copy kept here.
// Built files (/assets/, names carry a hash): the copy kept here, else the network.
const CACHE = 'trainic-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return; // Nolio, phone link broker: leave alone
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => keep(req, res))),
    );
    return;
  }
  e.respondWith(
    fetch(req)
      .then((res) => keep(req, res))
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('/', { ignoreSearch: true }) : undefined))
          .then((hit) => hit || Response.error()),
      ),
  );
});

function keep(req, res) {
  if (res.ok) {
    const copy = res.clone();
    const key = req.mode === 'navigate' ? '/' : req; // one copy of the page, whatever the ?query
    caches.open(CACHE).then((c) => c.put(key, copy));
  }
  return res;
}
