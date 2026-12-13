// Battery level and whether the device is plugged in, on devices with a battery.
// Uses the Battery Status API: Chrome and Edge on a Mac or PC, Chrome on Android.
// Safari and every browser on iPhone/iPad don't offer it, so nothing shows there.

export interface BatteryState {
  level: number; // 0-1
  charging: boolean;
}

interface BatteryManager extends EventTarget {
  level: number;
  charging: boolean;
}

/** Calls fn now and on every change; never calls it where the browser can't tell. */
export function watchBattery(fn: (b: BatteryState) => void): void {
  const get = (navigator as unknown as { getBattery?: () => Promise<BatteryManager> }).getBattery;
  if (!get) return;
  get.call(navigator).then((bat) => {
    const send = () => fn({ level: bat.level, charging: bat.charging });
    send();
    for (const ev of ['levelchange', 'chargingchange']) bat.addEventListener(ev, send);
  }).catch(() => undefined);
}

/** Small battery: an outline filled to the level, the %, and a bolt when plugged in. */
export function renderBattery(el: HTMLElement, b: BatteryState | null): void {
  el.hidden = !b;
  if (!b) return;
  const pct = Math.round(b.level * 100);
  const low = !b.charging && pct <= 20;
  // Static: 4 bars, lit by quarters (1 bar up to 25%, 2 up to 50%, ...).
  const lit = Math.max(1, Math.ceil(pct / 25));
  const bars = [0, 1, 2, 3].map((i) => `<span class="bat-bar${i < lit ? ' on' : ''}"></span>`).join('');
  el.className = `battery${low ? ' low' : ''}${b.charging ? ' charging' : ''}`;
  el.title = `Battery ${pct}%${b.charging ? ', plugged in' : ', on battery'}`;
  el.innerHTML = `<span class="bat-body">${bars}</span>${b.charging ? '<span class="bat-bolt">⚡</span>' : ''}<span class="bat-pct">${pct}%</span>`;
}
