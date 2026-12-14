// Trainic for Nolio: the extension's background worker.
// It only ever does four things, all with the Nolio account signed in to this Chrome:
//   1. read the home trainer sessions of a few days around today (their .zwo steps, or
//      their name and duration),
//   2. read FTP, max heart rate and heart rate zones,
//   3. open (or bring forward) Trainic,
//   4. send a saved ride's .fit to Nolio, the way Nolio's own "Import" button does.
// Nothing is stored here and nothing is tied to one account.

const NOLIO = 'https://www.nolio.io';
const TRAINIC = 'https://trainic-j25v.vercel.app/';
const TRAINIC_TABS = ['https://trainic-j25v.vercel.app/*', 'http://localhost/*'];

// Nolio (Django) checks where a change comes from. Requests sent from this worker say
// they come from Nolio's own site, like the ones its Import button makes.
chrome.declarativeNetRequest.updateSessionRules({
  removeRuleIds: [1],
  addRules: [{
    id: 1,
    priority: 1,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [
        { header: 'Origin', operation: 'set', value: NOLIO },
        { header: 'Referer', operation: 'set', value: `${NOLIO}/calendar/` },
      ],
    },
    condition: { requestDomains: ['nolio.io'], tabIds: [chrome.tabs.TAB_ID_NONE] },
  }],
}).catch((err) => console.warn('Trainic: header rule not set', err));

// The popup's two buttons. Open: bring Trainic forward, or open it (Trainic reads today's
// workout itself when it opens). Refresh: ask the open Trainic to read Nolio again.
async function trainicTab() {
  const tabs = await chrome.tabs.query({ url: TRAINIC_TABS });
  return tabs.find((t) => t.url?.startsWith(TRAINIC)) ?? tabs[0];
}

async function openTrainic() {
  const tab = await trainicTab();
  if (tab?.id != null) {
    await chrome.tabs.update(tab.id, { active: true });
    if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: TRAINIC });
  }
}

async function refresh() {
  const tab = await trainicTab();
  if (tab?.id == null) return openTrainic(); // a fresh Trainic reads Nolio on its own
  await chrome.storage.session.set({ lastRead: { at: Date.now(), label: 'Reading Nolio…', busy: true } });
  await chrome.tabs.sendMessage(tab.id, { trainic: 'refresh' }).catch(() => openTrainic());
}

/** What the popup shows under its buttons: when Nolio was last read, and what was found. */
const remember = (label) => chrome.storage.session.set({ lastRead: { at: Date.now(), label } }).catch(() => undefined);

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.url?.startsWith(chrome.runtime.getURL('')) && msg?.trainic === 'popup') {
    (msg.type === 'open' ? openTrainic() : refresh()).then(() => reply({ ok: true }), (err) => reply({ ok: false, error: String(err) }));
    return true;
  }
  if (!sender.tab || msg?.trainic !== 'page') return false;
  const work = msg.type === 'today'
    ? today(msg.date).then(
      (r) => { remember(r.none ? 'Nothing planned today' : r.name ?? 'Workout of the day'); return r; },
      (err) => { remember(err?.message ?? 'Nolio could not be read'); throw err; })
    : msg.type === 'days' ? days(msg.from, msg.to).then(
      (r) => { remember(`${Object.values(r.days).flat().length} sessions, ${msg.from} to ${msg.to}`); return r; },
      (err) => { remember(err?.message ?? 'Nolio could not be read'); throw err; })
    : msg.type === 'upload' ? upload(msg) : null;
  if (!work) return false;
  work.then(reply, (err) => reply({ ok: false, error: err?.message ?? String(err) }));
  return true; // answer comes later
});

// ---------- Reading from Nolio ----------

class NotSignedIn extends Error {
  constructor() { super('Sign in to nolio.io in Chrome, then try again.'); this.code = 'signin'; }
}

async function get(path, json = true) {
  const res = await fetch(NOLIO + path, { credentials: 'include', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
  if (res.redirected && /\/login/.test(res.url)) throw new NotSignedIn();
  if (res.status === 401 || res.status === 403) throw new NotSignedIn();
  if (!res.ok) throw Object.assign(new Error(`Nolio answered ${res.status} for ${path}`), { status: res.status });
  return json ? res.json() : res.text();
}

async function userId() {
  const html = await get('/calendar/', false);
  const id = /<meta name="user_id" content="(\d+)"/.exec(html)?.[1];
  if (!id) throw new NotSignedIn();
  return id;
}

const addDay = (date, n) => {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
};

const b64url = (text) => {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const escapeXml = (s) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

/** Today's session and the rider's numbers, for Trainic. date = the rider's YYYY-MM-DD. */
async function today(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) throw new Error('Bad date');
  const uid = await userId();
  const q = (extra) => `date_start=${date}&date_end=${addDay(date, 1)}&${extra}&treeview_ids%5B%5D=${uid}&treeview_prefix%5B%5D=a&mobile=false&is_table_view=false&frame_plan_id=0`;
  const [planned, numbers] = await Promise.all([
    get(`/calendar/events/prev/?${q('event_mode=sports')}`),
    settings(uid).catch(() => ({})),
  ]);
  const sessions = (Array.isArray(planned) ? planned : [])
    .filter((e) => String(e.start ?? '').startsWith(date) && homeTrainer(e))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const s = sessions[0];
  if (!s) return { ok: true, none: true, ...numbers };
  return { ok: true, w: await sessionZwo(s), name: s.title || 'Workout of the day', ...numbers };
}

/** One planned session as a .zwo (base64url): its steps, or its name and planned time. */
async function sessionZwo(s) {
  const pk = s.id.slice(3);
  const name = s.title || 'Workout of the day';
  let zwo = null;
  if (s.has_wb) {
    const xml = await get(`/event/wb/zwo/planned/${pk}/`, false).catch(() => null);
    if (xml && /<workout_file/i.test(xml)) {
      zwo = /<name>/i.test(xml) ? xml : xml.replace(/<workout_file([^>]*)>/i, `<workout_file$1><name>${escapeXml(name)}</name>`);
    }
  }
  // No steps in Nolio: Trainic shows the name and planned time, and it rides as a free ride.
  if (!zwo) {
    const secs = Math.max(60, Math.round(Number(s.duration) || 3600));
    zwo = `<workout_file><name>${escapeXml(name)}</name><sportType>bike</sportType><workout><FreeRide Duration="${secs}"/></workout></workout_file>`;
  }
  return b64url(zwo);
}

/** Home trainer sessions, any language: Nolio marks them with its "ht" sport icon. */
const homeTrainer = (e) => /\/ht\.png$/.test(e.logo ?? '') && /^tp-\d+$/.test(e.id ?? '');

/**
 * Every home trainer session from one day to another (YYYY-MM-DD, both included), and the
 * rider's numbers. One calendar request for the whole range, then one per session with steps.
 * Answer: days = { 'YYYY-MM-DD': [.zwo base64url, ...] }, every day of the range present
 * ([] = nothing planned).
 */
async function days(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? '') || from > to || addDay(from, 31) < to) throw new Error('Bad dates');
  const uid = await userId();
  const q = `date_start=${from}&date_end=${addDay(to, 1)}&event_mode=sports&treeview_ids%5B%5D=${uid}&treeview_prefix%5B%5D=a&mobile=false&is_table_view=false&frame_plan_id=0`;
  const [planned, numbers] = await Promise.all([get(`/calendar/events/prev/?${q}`), settings(uid).catch(() => ({}))]);
  const out = {};
  for (let d = from; d <= to; d = addDay(d, 1)) out[d] = [];
  const sessions = (Array.isArray(planned) ? planned : [])
    .filter((e) => homeTrainer(e) && out[String(e.start ?? '').slice(0, 10)])
    .sort((a, b) => String(a.start).localeCompare(String(b.start)) || (a.order ?? 0) - (b.order ?? 0));
  // A few at a time, so Nolio never sees a burst.
  const zwos = [];
  for (let i = 0; i < sessions.length; i += 3) zwos.push(...await Promise.all(sessions.slice(i, i + 3).map(sessionZwo)));
  sessions.forEach((s, i) => out[String(s.start).slice(0, 10)].push(zwos[i]));
  return { ok: true, days: out, ...numbers };
}


/** FTP and max heart rate from Nolio's metrics, and the heart rate zones. */
async function settings(uid) {
  const out = {};
  const [metrics, zones] = await Promise.all([
    get(`/metrics/user/${uid}/`).catch(() => null),
    get(`/customize/zones/user/${uid}/0/`).catch(() => null),
  ]);
  const list = metrics?.metrics ? Object.values(metrics.metrics).flat() : [];
  const val = (key) => Number(list.find((m) => m?.key === key)?.value) || 0;
  const ftp = val('FTP') || val('PUISSANCECRITIQUECYCLISME');
  if (ftp >= 50 && ftp <= 600) out.ftp = Math.round(ftp);
  const maxhr = val('FCMAXCYCLISME') || val('FCMAX');
  if (maxhr >= 120 && maxhr <= 230) out.maxhr = Math.round(maxhr);
  const hr = (zones?.heartrate?.zones ?? []).slice().sort((a, b) => a.order - b.order);
  if (hr.length >= 5) {
    const starts = hr.slice(1, 5).map((z) => Math.round(Number(z.min)));
    if (starts.every((n, i) => n > 0 && (i === 0 || n > starts[i - 1]))) out.hrz = starts;
  }
  return out;
}

// ---------- Sending a ride ----------

async function upload(msg) {
  if (typeof msg.fit !== 'string' || !msg.fit || !/^\d{4}-\d{2}-\d{2}$/.test(msg.date ?? '')) throw new Error('Bad ride');
  const args = { uid: await userId(), fit: msg.fit, name: String(msg.name || 'Trainic ride').replace(/[^\w .-]/g, '') + '.fit', date: msg.date };
  const first = await nolioUpload(NOLIO, args);
  if (first.status !== 403) return first;
  // Nolio refused the worker's request: do the same upload from a Nolio tab, then close it.
  return uploadFromTab(args);
}

async function uploadFromTab(args) {
  const tab = await chrome.tabs.create({ url: `${NOLIO}/calendar/`, active: false });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Nolio did not load')), 30000);
      const done = (id, info) => {
        if (id === tab.id && info.status === 'complete') {
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(done);
          resolve();
        }
      };
      chrome.tabs.onUpdated.addListener(done);
    });
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: nolioUpload, args: ['', args] });
    return res?.result ?? { ok: false, error: 'No answer from the Nolio tab' };
  } finally {
    chrome.tabs.remove(tab.id).catch(() => undefined);
  }
}

/**
 * Nolio's own import, step by step: open the import, send the file in parts, confirm it,
 * then submit it as a done session (Nolio reads the date and sport from the .fit).
 * Self-contained, so it can also run inside a Nolio tab (base '').
 */
async function nolioUpload(base, { uid, fit, name, date }) {
  const xhr = { 'X-Requested-With': 'XMLHttpRequest' };
  const send = (path, init) => fetch(base + path, { credentials: 'include', ...init });
  const fail = (res, text) => ({ ok: false, status: res.status, error: res.status === 403 ? 'Nolio refused the upload (sign in to nolio.io?)' : (text || `Nolio answered ${res.status}`).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) });

  const modal = await send(`/external/import/modal/real/?date_start=${date}`, { headers: xhr });
  if (modal.redirected && /\/login/.test(modal.url)) return { ok: false, status: 403, error: 'Sign in to nolio.io in Chrome, then send again.' };
  if (!modal.ok) return fail(modal);
  const html = await modal.text();
  const csrf = /name="csrfmiddlewaretoken" value="([^"]+)"/.exec(html)?.[1];
  if (!csrf) return { ok: false, status: 403, error: 'Sign in to nolio.io in Chrome, then send again.' };
  const catForm = html.slice(html.indexOf('category_frame_form'));
  const category = /<option[^>]*value="(\d+)"[^>]*selected/.exec(catForm)?.[1] ?? /<option[^>]*value="(\d+)"/.exec(catForm)?.[1] ?? '';
  const headers = { ...xhr, 'X-CSRFToken': csrf };
  const form = { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' };

  const bin = atob(fit);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const token = 'trainic' + Math.random().toString(36).slice(2, 12);
  const fileId = crypto.randomUUID();
  const CHUNK = 8 * 1024 * 1024;
  const chunks = Math.max(1, Math.ceil(bytes.length / CHUNK));
  for (let i = 0; i < chunks; i++) {
    const part = new Blob([bytes.slice(i * CHUNK, (i + 1) * CHUNK)]);
    const fd = new FormData();
    fd.append('file', part);
    fd.append('dzuuid', fileId);
    fd.append('dzchunkindex', String(i));
    fd.append('dzchunksize', String(part.size));
    const res = await send(`/external/import/upload/part/${token}/`, { method: 'POST', headers, body: fd });
    if (!res.ok) return fail(res);
  }
  const done = await send(`/external/import/upload/done/${token}/`, {
    method: 'POST',
    headers: form,
    body: new URLSearchParams({ totalChunks: String(chunks), expectedBytes: String(bytes.length), dzIdentifier: fileId, fileName: name, file_formset_index: '0' }),
  });
  if (!done.ok) return fail(done);
  const row = await done.text();
  const nolioFileId = /name="file-0-file_id" value="([^"]+)"/.exec(row)?.[1];
  if (!nolioFileId) return { ok: false, status: 500, error: 'Nolio did not accept the file.' };

  const body = new URLSearchParams({
    csrfmiddlewaretoken: csrf,
    'file-TOTAL_FORMS': '1',
    'file-INITIAL_FORMS': '0',
    'file-MIN_NUM_FORMS': '0',
    'file-MAX_NUM_FORMS': '1000',
    'file-0-file_name': name,
    'file-0-file_id': nolioFileId,
    'file-0-date_start': '',
    category,
    import_type: 'real',
    force_import: 'false',
    default_date_start: date,
  });
  body.append('treeview_ids[]', uid);
  body.append('treeview_prefix[]', 'a');
  const submit = await send(`/external/import/modal/submit/${token}/`, { method: 'POST', headers: form, body });
  if (submit.ok) return { ok: true };
  const text = await submit.text().catch(() => '');
  send(`/external/import/clean_chunk/${token}/`, { method: 'POST', headers: form, body: '' }).catch(() => undefined);
  return fail(submit, submit.status === 409 ? text : '');
}
