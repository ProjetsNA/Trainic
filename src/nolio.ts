// Talking to the "Trainic for Nolio" Chrome extension, when it is installed.
// The extension reads today's workout and the rider's numbers from Nolio, and sends
// saved rides there, with the Nolio account signed in to that Chrome.

export interface NolioToday {
  ok: boolean;
  w?: string; // today's .zwo, base64url
  none?: boolean; // nothing planned today
  ftp?: number;
  maxhr?: number;
  hrz?: number[]; // starts of zones 2 to 5
  error?: string;
}

export interface NolioDays {
  ok: boolean;
  days?: Record<string, string[]>; // YYYY-MM-DD → that day's sessions as .zwo, base64url ([] = nothing planned)
  ftp?: number;
  maxhr?: number;
  hrz?: number[];
  error?: string;
}

export interface NolioUpload {
  ok: boolean;
  error?: string;
}

export const hasExtension = (): boolean => !!document.documentElement.dataset.trainicExt;

let nextId = 1;

function ask<T extends { ok: boolean; error?: string }>(type: string, payload: object, timeoutMs: number): Promise<T> {
  if (!hasExtension()) return Promise.resolve({ ok: false, error: 'The Trainic extension is not installed.' } as T);
  const id = `${Date.now()}-${nextId++}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      window.removeEventListener('message', onMessage);
      resolve({ ok: false, error: 'Nolio did not answer in time.' } as T);
    }, timeoutMs);
    function onMessage(e: MessageEvent): void {
      if (e.source !== window || e.data?.trainic !== 'ext' || e.data.id !== id) return;
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      const { trainic: _t, id: _i, ...rest } = e.data;
      resolve(rest as T);
    }
    window.addEventListener('message', onMessage);
    window.postMessage({ trainic: 'page', id, type, ...payload }, location.origin);
  });
}

/** Today's session and settings, for the rider's local date (YYYY-MM-DD). */
export const fetchToday = (date: string) => ask<NolioToday>('today', { date }, 30000);

/** Extension 1.2 and later read a range of days in one go. */
export function extensionReadsDays(): boolean {
  const [major, minor] = (document.documentElement.dataset.trainicExt ?? '0.0').split('.').map(Number);
  return major > 1 || (major === 1 && minor >= 2);
}

/** Every home trainer session from one day to another (both included), and settings. */
export const fetchDays = (from: string, to: string) => ask<NolioDays>('days', { from, to }, 60000);

/** Send a .fit to Nolio as a done session. */
export function uploadToNolio(name: string, fit: Uint8Array, date: string): Promise<NolioUpload> {
  let bin = '';
  for (let i = 0; i < fit.length; i += 0x8000) bin += String.fromCharCode(...fit.subarray(i, i + 0x8000));
  return ask<NolioUpload>('upload', { name, fit: btoa(bin), date }, 120000);
}

/** The extension's "Refresh from Nolio" button. */
export function onRefreshRequest(fn: () => void): void {
  window.addEventListener('message', (e) => {
    if (e.source === window && e.data?.trainic === 'ext' && e.data.type === 'refresh' && !e.data.id) fn();
  });
}
