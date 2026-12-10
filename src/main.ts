// Placeholder: confirms the deploy works and that this browser can reach a trainer.
const statusEl = document.querySelector<HTMLParagraphElement>('#status')!;

const hasBluetooth = 'bluetooth' in navigator;
const secure = window.isSecureContext;

statusEl.textContent = hasBluetooth && secure
  ? 'Web Bluetooth is available. Ready to connect a trainer.'
  : `Web Bluetooth unavailable (bluetooth: ${hasBluetooth}, secure context: ${secure}). Use Chrome over HTTPS.`;
