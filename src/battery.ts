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
export function renderBattery(el: HTMLElement, b: BatteryState | null, opts: { number?: 'always' | 'low' } = {}): void {
  el.hidden = !b;
  if (!b) return;
  const pct = Math.round(b.level * 100);
  const low = !b.charging && pct <= 20;
  const showNum = opts.number !== 'low' || low;
  el.className = `battery${low ? ' low' : ''}${b.charging ? ' charging' : ''}`;
  el.title = `Battery ${pct}%${b.charging ? ', plugged in' : ', on battery'}`;
  el.innerHTML = `<span class="bat-body"><span class="bat-fill" style="width:${Math.max(4, pct)}%"></span></span>${b.charging ? '<span class="bat-bolt">⚡</span>' : ''}${showNum ? `<span class="bat-pct">${pct}%</span>` : ''}`;
}
