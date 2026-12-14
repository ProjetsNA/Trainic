// Runs in Trainic's page. Tells Trainic the extension is here, and carries its two
// requests (the planned sessions, upload a ride) to the extension's background worker.
document.documentElement.dataset.trainicExt = chrome.runtime.getManifest().version;

window.addEventListener('message', (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const msg = e.data;
  if (!msg || msg.trainic !== 'page' || !['today', 'days', 'upload'].includes(msg.type)) return;
  chrome.runtime.sendMessage(msg).then(
    (reply) => window.postMessage({ trainic: 'ext', id: msg.id, ...reply }, location.origin),
    (err) => window.postMessage({ trainic: 'ext', id: msg.id, ok: false, error: String(err?.message ?? err) }, location.origin),
  );
});

// The popup's "Refresh from Nolio": Trainic reads today's workout and settings again.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.trainic === 'refresh') window.postMessage({ trainic: 'ext', type: 'refresh' }, location.origin);
});
