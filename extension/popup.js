// The extension's small menu: open Trainic, or have it read Nolio again.
const status = document.getElementById('status');
const send = (type) => chrome.runtime.sendMessage({ trainic: 'popup', type });

function show(last) {
  if (!last) { status.textContent = 'Not read from Nolio yet'; return; }
  const time = new Date(last.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  status.textContent = last.busy ? last.label : `Last read ${time} · ${last.label}`;
}

chrome.storage.session.get('lastRead').then(({ lastRead }) => show(lastRead));
chrome.storage.session.onChanged.addListener((changes) => changes.lastRead && show(changes.lastRead.newValue));

document.getElementById('open').onclick = async () => {
  await send('open');
  window.close();
};
document.getElementById('refresh').onclick = async () => {
  status.textContent = 'Reading Nolio…';
  await send('refresh');
  // Trainic doesn't re-read Nolio during a ride.
  setTimeout(async () => {
    const { lastRead } = await chrome.storage.session.get('lastRead');
    if (lastRead?.busy) status.textContent = 'Trainic will read Nolio after the ride.';
  }, 15000);
};
