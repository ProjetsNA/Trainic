// One screen for the phone and the Mini window: the same numbers, the same layout.
// The only difference: the phone shows its own battery, the Mini window doesn't
// (the Mac's battery is already on the ride screen).

import { renderProgress } from './progress';
import { renderBattery, watchBattery } from './battery';
import { createGauge } from './gauge';
import type { Settings } from './settings';
import type { ScreenState } from './remote';

// Mock variants while Nicolas picks (?v=a or ?v=b); the pick stays, the other goes.
export const LAYOUT = new URLSearchParams(location.search).get('v') === 'b' ? 'v-b' : 'v-a';

export function screenMarkup(withBattery: boolean): string {
  return `
    <div class="phone">
      ${withBattery ? '<div class="phone-bat"><span data-battery hidden></span></div>' : ''}
      <div class="phone-line" data-line></div>
      <div class="phone-block" data-block></div>
      <div class="block-prog phone-prog" data-prog hidden>
        <div class="bp-info"><span data-bp-rep></span><span data-bp-target></span><span class="bp-avg" data-bp-avg></span><span class="bp-left" data-bp-left></span></div>
        <div class="bp-segs" data-bp-segs></div>
        <div class="bp-note" data-bp-note hidden></div>
      </div>
      <div class="phone-power" data-power-tile><div class="phone-gauge" data-gauge></div><small data-power-sub></small></div>
      <div class="phone-row">
        <div class="phone-hr"><span data-hr>--</span><small>bpm</small><small class="phone-sub" data-hr-sub></small></div>
        <div class="phone-cad"><span data-cad>--</span><small>rpm</small><small class="phone-sub" data-cad-sub></small></div>
      </div>
      <div class="phone-next" data-next hidden><span class="phone-next-label">Next</span><span class="pill" data-next-pill></span><b data-next-len></b><span class="phone-next-when" data-next-when></span></div>
      <div class="phone-time" data-time>0:00</div>
      <div class="phone-status" data-status></div>
      <div class="phone-cal" data-cal hidden>
        <div class="cal-label">Calibration</div>
        <div class="cal-big" data-cal-big></div>
        <div class="cal-main" data-cal-main></div>
        <div class="cal-sub" data-cal-sub></div>
      </div>
      ${withBattery ? `<div class="phone-awake" data-awake hidden>Tap the screen to keep it on</div>
      <div class="phone-full" data-full hidden>Full screen: Share ⬆︎ › Add to Home Screen, then open Trainic from there</div>` : ''}
      <div class="pause-sign phone-pause" data-pause hidden><span></span><span></span></div>
    </div>`;
}

/** Fills the screen in, then returns the function that updates it. */
export function mountScreen(root: HTMLElement, withBattery: boolean): (d: ScreenState) => void {
  root.innerHTML = screenMarkup(withBattery);
  const q = (sel: string) => root.querySelector<HTMLElement>(sel)!;
  const fmt = (v: number | null) => (v === null ? '--' : String(Math.round(v)));
  if (withBattery) watchBattery((b) => renderBattery(q('[data-battery]'), b));
  // Power on the same gauge as the ride screen: zones around it, target band, fill by zone.
  const gauge = createGauge();
  q('[data-gauge]').append(gauge.root);
  return (d) => {
    gauge.update(d.power, { ftp: d.ftp ?? 200 } as Settings, d.range ?? null);
    q('[data-power-sub]').textContent = d.powerSub;
    q('[data-hr]').textContent = fmt(d.hr);
    q('[data-hr-sub]').textContent = d.hrSub;
    q('[data-cad]').textContent = fmt(d.cadence);
    q('[data-cad-sub]').textContent = d.cadSub;
    q('[data-time]').textContent = d.time;
    q('[data-pause]').hidden = !d.paused;
    q('.phone').classList.toggle('paused', d.paused);
    q('.phone').classList.toggle('calibrating', !!d.cal);
    q('[data-cal]').hidden = !d.cal;
    if (d.cal) {
      q('[data-cal-big]').textContent = d.cal.big;
      q('[data-cal-main]').textContent = d.cal.main;
      q('[data-cal-sub]').textContent = d.cal.sub;
    }
    renderProgress(q('[data-prog]'), d.progress);
    q('[data-line]').textContent = d.line;
    q('[data-block]').textContent = d.block;
    q('[data-next]').hidden = !d.next;
    if (d.next) {
      q('[data-next-pill]').textContent = d.next.pill;
      q('[data-next-pill]').style.background = d.next.color;
      q('[data-next-len]').textContent = d.next.length;
      q('[data-next-when]').textContent = [d.next.watts, `in ${d.next.in}`].filter(Boolean).join(' · ');
    }
  };
}
