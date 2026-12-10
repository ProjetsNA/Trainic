// The mini window: a small always-on-top window (Chrome's Document
// Picture-in-Picture) to keep an eye on your numbers while watching something
// else. Power, heart rate and cadence, like a tiny focus mode.

import type { Zone } from './settings';

interface MiniData {
  power: number | null;
  hr: number | null;
  cadence: number | null;
  time: string;
  zone: Zone | null;
  hrColor: string | null;
  paused: boolean;
}

interface DocumentPictureInPicture {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
}

let win: Window | null = null;

export async function openMini(): Promise<void> {
  const api = (window as unknown as { documentPictureInPicture?: DocumentPictureInPicture }).documentPictureInPicture;
  if (!api) throw new Error('not supported');
  if (win) return;
  win = await api.requestWindow({ width: 360, height: 170 });

  // Bring the page's styles along.
  for (const sheet of document.styleSheets) {
    try {
      const style = win.document.createElement('style');
      style.textContent = [...sheet.cssRules].map((r) => r.cssText).join('\n');
      win.document.head.append(style);
    } catch {
      /* cross-origin sheet, skip */
    }
  }
  win.document.body.className = 'mini';
  win.document.body.innerHTML = `
    <div class="mini-tiles">
      <div class="mini-tile mini-power-tile"><span class="v" data-power>--</span><span class="l" data-zone>W</span></div>
      <div class="mini-tile"><span class="v" data-hr>--</span><span class="l">bpm</span></div>
      <div class="mini-tile"><span class="v" data-cad>--</span><span class="l">rpm</span></div>
    </div>
    <div class="mini-time" data-time>0:00</div>`;
  win.addEventListener('pagehide', () => (win = null));
}

export function closeMini(): void {
  win?.close();
  win = null;
}

const fmt = (v: number | null) => (v === null ? '--' : String(Math.round(v)));

export function updateMini(d: MiniData): void {
  if (!win) return;
  const q = (sel: string) => win!.document.querySelector<HTMLElement>(sel)!;
  q('[data-power]').textContent = fmt(d.power);
  q('[data-zone]').textContent = d.zone ? `W · Z${d.zone.n}` : 'W';
  q('[data-hr]').textContent = fmt(d.hr);
  q('[data-hr]').style.color = d.hrColor ?? '';
  q('[data-cad]').textContent = fmt(d.cadence);
  q('[data-time]').textContent = d.paused ? `Paused · ${d.time}` : d.time;
  const lit = !!d.zone && !d.paused;
  q('.mini-power-tile').style.background = lit ? d.zone!.color : '';
  q('.mini-power-tile').classList.toggle('lit', lit);
}
