// The mini window: a small always-on-top window (Chrome's Document
// Picture-in-Picture) to keep an eye on the ride while watching something else.
// Same numbers as the phone screen, in a small strip (three values side by side),
// without the battery, the workout name or the block text.
// A click on it pauses or lifts the pause, like a tap on the phone.

import { mountScreen } from './screen';
import type { ScreenState } from './remote';

interface DocumentPictureInPicture {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
}

let win: Window | null = null;
let update: ((d: ScreenState) => void) | null = null;
let last: ScreenState | null = null;

export async function openMini(onTap: () => void): Promise<void> {
  const api = (window as unknown as { documentPictureInPicture?: DocumentPictureInPicture }).documentPictureInPicture;
  if (!api) throw new Error('not supported');
  if (win) return;
  win = await api.requestWindow({ width: 340, height: 135 });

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
  const root = win.document.createElement('main');
  win.document.body.append(root);
  update = mountScreen(root, false);
  if (last) update(last);
  root.addEventListener('click', onTap);
  win.addEventListener('pagehide', () => {
    win = null;
    update = null;
  });
}

export function closeMini(): void {
  win?.close();
  win = null;
  update = null;
}

export function updateMini(d: ScreenState): void {
  last = d;
  update?.(d);
}
