// The mini window: a small always-on-top window (Chrome's Document
// Picture-in-Picture) to keep an eye on your zone while watching something else.

import type { Zone } from './settings';

interface MiniData {
  power: number | null;
  hr: number | null;
  time: string;
  zone: Zone | null;
  paused: boolean;
}

interface DocumentPictureInPicture {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
  window: Window | null;
}

let win: Window | null = null;

export async function openMini(): Promise<void> {
  const api = (window as unknown as { documentPictureInPicture?: DocumentPictureInPicture }).documentPictureInPicture;
  if (!api) throw new Error('not supported');
  if (win) return;
  win = await api.requestWindow({ width: 240, height: 200 });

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
    <div class="mini-power"><span data-power>--</span><small>W</small></div>
    <div class="mini-zone" data-zone></div>
    <div class="mini-row"><span data-hr>--</span><span data-time>0:00</span></div>`;
  win.addEventListener('pagehide', () => (win = null));
}

export function closeMini(): void {
  win?.close();
  win = null;
}

export function updateMini(d: MiniData): void {
  if (!win) return;
  const q = (sel: string) => win!.document.querySelector<HTMLElement>(sel)!;
  q('[data-power]').textContent = d.power === null ? '--' : String(Math.round(d.power));
  q('[data-zone]').textContent = d.paused ? 'Paused' : d.zone ? `Z${d.zone.n} ${d.zone.name}` : '';
  q('[data-hr]').textContent = d.hr === null ? '-- bpm' : `${Math.round(d.hr)} bpm`;
  q('[data-time]').textContent = d.time;
  win.document.body.style.background = d.zone && !d.paused ? d.zone.color : '#1a1d22';
}
