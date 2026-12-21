import * as ble from './ble';
import { getAverage, getReading } from './live';
import { Recorder, clearDraft, loadDraft, loadDraftPlan, saveDraftPlan, type RideData } from './recorder';
import { hrZone, loadSettings, parseZoneStarts, powerZone, saveSettings, shortcutOn, POWER_ZONES, SHORTCUTS, type ShortcutId } from './settings';
import { bestAverage, computeStats, formatDuration, plannedTss, type RideStats } from './stats';
import { curveRecords, renderChart, renderPowerCurve, renderWorkoutProfile, powerCurve } from './chart';
import { createGauge, createHrGauge, createRpmGauge } from './gauge';
import { openMini, closeMini, updateMini } from './mini';
import { addCalibration, deleteCalibration, isUnusual, listCalibrations, usualSpin } from './calibrations';
import { type Debrief, type SavedRide, deleteRide, listRides, saveRide, downloadFit, loadBestCurve, loadYearCurve, mergeCurves, saveBestCurve, addCurveHistory } from './storage';
import { simEnabled, startSim } from './sim';
import { beep as beepHere, primeAudio } from './beep';
// Beeps on the Mac (heard with the Mini window too) and on the phone.
const beep = (kind: 'soon' | 'now') => { beepHere(kind); sendBeep(kind); };
import { LIBRARY } from './library';
import { onPhonePause, sendBeep, sendScreen, sharingWasOn, startSharing, type BlockProgress, type NextStep, type ScreenState } from './remote';
import { renderProgress } from './progress';
import { renderBattery, watchBattery } from './battery';
import { detectBlocks } from './blocks';
import { attachChartHover, attachLiveChartHover, refreshChartHover, type HoverState } from './hover';
import QRCode from 'qrcode';
import { curvesFromLink, readWorkoutFile, workoutFromLink } from './import';
import { extensionReadsDays, fetchDays, fetchToday, hasExtension, onRefreshRequest, uploadToNolio } from './nolio';
import { calibrate, calibrationExtra, canControl, cancelCalibration, controlMissing, lastAnswer, lastCalibration, onAnswer, onControlChange, releaseControl, resistanceMode, setResistance, setTargetPower } from './control';
import { DEMO_WORKOUT, applyIntensity, formatStepDuration, stepPill, backStep, blocks, scaleStep, isUnstructured, stepColor, plannedFtpSeries, skipStep, stepAt, stepWatts, targetAt, targetRange, RANGE_HALF_FTP, cadenceRange, renderBlockList, totalSeconds, type Workout } from './workout';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let settings = loadSettings();
let recorder: Recorder | null = null;
let workout: Workout | null = null;
let wakeLock: WakeLockSentinel | null = null;
const gauge = createGauge();
$('gauge-slot').append(gauge.root);
const hrGauge = createHrGauge();
$('hr-gauge-slot').append(hrGauge.root);
const rpmGauge = createRpmGauge();
$('rpm-gauge-slot').append(rpmGauge.root);

// ---------- Devices ----------

function renderDevices(): void {
  for (const slot of document.querySelectorAll<HTMLElement>('[data-devices]')) {
    slot.replaceChildren(...(['trainer', 'hr'] as ble.Kind[]).map(deviceChip));
  }
}

function deviceChip(kind: ble.Kind): HTMLElement {
  const st = simEnabled() ? 'on' : ble.status(kind);
  const label = kind === 'trainer' ? 'Trainer' : 'Heart rate';
  const chip = document.createElement('button');
  chip.className = `chip ${st}`;
  const name = simEnabled() ? 'Simulated' : ble.deviceName(kind);
  const known = ble.rememberedName(kind);
  // Connected but not steerable (another app holds it, or the trainer said no): say so.
  const noControl = kind === 'trainer' && st === 'on' && !simEnabled() && controlMissing();
  if (noControl) chip.classList.add('nocontrol');
  chip.textContent = noControl ? `${label}: ${name} · no control` : st === 'on' ? `${label}: ${name}` : st === 'connecting' ? `${label}: connecting…` : known ? `Connect ${known}` : `Connect ${label.toLowerCase()}`;
  chip.title = noControl ? 'Trainic can’t set ERG or resistance. Close any other app connected to the trainer; Trainic keeps asking. Click to reconnect.' : st === 'on' ? 'Click to pick another device' : known ? 'Shift-click to pick another device' : '';
  chip.onclick = (e) => {
    if (simEnabled() || !ble.bluetoothAvailable()) return;
    // Connected: pick another device. Not connected: straight to the one paired before.
    ble.pair(kind, st === 'on' || e.shiftKey).catch((err) => console.warn('Pairing cancelled or failed', err));
  };
  return chip;
}

ble.onStatus(renderDevices);
onControlChange(() => {
  renderDevices();
  // Control (re)gained mid-ride: ease into the target over 5 s, never all at once.
  if (canControl()) spinningSince = null;
});

// ---------- Battery ----------
// Top right of the ride screen, where the browser can tell (Chrome on a Mac or PC).
watchBattery((b) => renderBattery($('battery'), b));

// ---------- Home ----------

function showHome(): void {
  $('home').hidden = false;
  $('ride').hidden = true;
  renderDevices();
  renderToday();
  renderHistory();
}

// Past rides kept in this browser, newest first, each with its .fit.
async function renderHistory(): Promise<void> {
  const rides = await listRides().catch(() => []);
  const draft = loadDraft();
  // An unfinished ride (crash, closed tab): continue it, save it as it is, or discard it.
  $('unfinished').hidden = !draft;
  $('open-history').classList.toggle('alert', !!draft);
  $('history-sub').textContent = draft
    ? `Unfinished ride (${formatDuration(draft.samples.length)}): continue it here`
    : rides.length ? `${rides.length} ride${rides.length > 1 ? 's' : ''}` : 'Your rides';
  if (draft) {
    const text = document.createElement('span');
    text.textContent = `Unfinished ride · ${formatDuration(draft.samples.length)}`;
    const btn = (label: string, primary: boolean, fn: () => void) => {
      const b = document.createElement('button');
      b.className = primary ? 'ghost primary' : 'ghost';
      b.textContent = label;
      b.onclick = () => {
        $<HTMLDialogElement>('history-dialog').close();
        fn();
      };
      return b;
    };
    $('unfinished').replaceChildren(
      text,
      btn('Continue', true, () => startRide(loadDraftPlan<Workout>(), draft)),
      btn('Save', false, () => finishRide(draft, loadDraftPlan<Workout>())),
      btn('Discard', false, () => { clearDraft(); renderHistory(); }),
    );
  }
  $('rides-count').textContent = rides.length ? String(rides.length) : '';
  renderCalibrations();
  $('history-empty').hidden = !!rides.length || !!draft;
  $('history-list').replaceChildren(...rides.map((r) => {
    const li = document.createElement('li');
    const d = new Date(r.id);
    const what = document.createElement('span');
    what.className = 'what';
    what.textContent = `${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · ${r.title ?? 'Ride'}`;
    li.classList.add('openable');
    li.title = 'Open this ride';
    li.onclick = (e) => {
      if (!(e.target as HTMLElement).closest('button')) openRide(r);
    };
    const nums = document.createElement('span');
    nums.className = 'nums';
    const face = r.debrief?.feel != null ? ['😫', '🙁', '😐', '🙂', '😄'][Math.round(r.debrief.feel / 25)] : '';
    nums.textContent = `${formatDuration(r.seconds)}${r.avgPower !== null ? ` · ${Math.round(r.avgPower)} W` : ''}${r.debrief?.rpe ? ` · RPE ${r.debrief.rpe}` : ''}${face ? ` ${face}` : ''}`;
    if (r.debrief?.note) nums.title = r.debrief.note;
    const dl = document.createElement('button');
    dl.className = 'ghost';
    dl.textContent = '.fit';
    dl.title = 'Download the .fit again';
    dl.onclick = () => downloadFit(r);
    // Delete: the X turns red on hover; a first click asks, a second one deletes.
    const del = document.createElement('button');
    del.className = 'ghost delete-ride';
    del.textContent = '×';
    del.title = 'Delete this ride';
    del.setAttribute('aria-label', 'Delete this ride');
    del.onclick = () => {
      if (!del.classList.contains('confirm')) {
        del.classList.add('confirm');
        del.textContent = 'Delete?';
        return;
      }
      deleteRide(r.id).then(renderHistory);
    };
    del.onblur = () => { del.classList.remove('confirm'); del.textContent = '×'; };
    // With the extension: Nolio ✓, or a button to send it (again).
    const nolio = document.createElement(r.uploaded ? 'span' : 'button');
    if (r.uploaded) {
      nolio.className = 'sent';
      nolio.textContent = 'Nolio ✓';
    } else {
      nolio.className = 'ghost';
      nolio.textContent = 'Send to Nolio';
      nolio.onclick = () => {
        nolio.textContent = 'Sending…';
        (nolio as HTMLButtonElement).disabled = true;
        sendToNolio(r, `${r.title ?? 'Ride'}:`);
      };
    }
    // Already uploaded by hand: mark it as sent, without sending it again.
    const mark = document.createElement('button');
    mark.className = 'ghost';
    mark.textContent = 'Mark as sent';
    mark.title = 'Already in Nolio (uploaded by hand): show it as sent';
    mark.onclick = async () => {
      r.uploaded = true;
      await saveRide(r).catch(() => undefined);
      renderHistory();
    };
    const nolioCtl = hasExtension() ? (r.uploaded ? [nolio] : [nolio, mark]) : [];
    li.append(what, nums, ...nolioCtl, dl, del);
    return li;
  }));
}

/** Screen pixels across a chart, so power gets one bar per pixel. */
function chartPixels(el: HTMLElement): number {
  return Math.max(200, Math.round((el.clientWidth || innerWidth) * devicePixelRatio));
}

// ---------- One past ride (from History) ----------

const rdHover: { state: HoverState | null } = { state: null };
const rdRefresh = attachChartHover($('rd-chart'), () => rdHover.state);
$('rd-close').onclick = () => $<HTMLDialogElement>('ride-dialog').close();

async function openRide(r: SavedRide): Promise<void> {
  const { readFit } = await import('./fitread');
  const read = readFit(r.fit);
  // Open first: the power curve measures itself to place its labels.
  const dlg = $<HTMLDialogElement>('ride-dialog');
  if (!dlg.open) dlg.showModal();
  // Numbers as they were on the day: the FTP the ride was saved with.
  const at = { ...settings, ftp: read.ftp ?? settings.ftp };
  const s = computeStats(read.samples, at);
  const d = new Date(r.id);
  $('rd-title').textContent = r.title ?? 'Ride';
  $('rd-when').textContent = d.toLocaleString(undefined, { weekday: 'long', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const face = r.debrief?.feel != null ? ['😫', '🙁', '😐', '🙂', '😄'][Math.round(r.debrief.feel / 25)] : '';
  $('rd-debrief').textContent = [face, r.debrief?.rpe ? `RPE ${r.debrief.rpe}` : ''].filter(Boolean).join(' ');
  $('rd-note').hidden = !r.debrief?.note;
  $('rd-note').textContent = r.debrief?.note ? `“${r.debrief.note}”` : '';
  const cells: [string, string][] = [
    ['Time', formatDuration(s.seconds)],
    ['Distance', `${s.distanceKm.toFixed(1)} km`],
    ['TSS', n(s.tss)],
    ['Work', `${n(s.kj)} kJ`],
    ['Avg power', `${n(s.avgPower)} W`],
    ['Norm. power', `${n(s.np)} W`],
    ['Max power', `${n(s.maxPower)} W`],
    ['Avg cadence', `${n(s.avgCadence)} rpm`],
    ['Avg HR', `${n(s.avgHr)} bpm`],
    ['Max HR', `${n(s.maxHr)} bpm`],
  ];
  $('rd-grid').replaceChildren(...cells.map(([label, value]) => cell(label, value)));
  // The curve against your bests as they are now (PR marks are left to the live menu).
  const ride = powerCurve(read.samples);
  $('rd-curve').replaceChildren(renderPowerCurve(ride, mergeCurves(loadBestCurve(), ride), mergeCurves(loadYearCurve(), ride)));
  $('rd-records').textContent = '';
  const plan = r.plan ?? null;
  $('rd-plot').replaceChildren(renderChart(read.samples, at, plan, true, { bars: chartPixels($('rd-plot')) }));
  // No plan and no laps (rides saved before plans were kept): blocks found in the power.
  const found = !plan && !read.laps.length;
  const laps = found ? detectBlocks(read.samples, at.ftp, (r.title ?? 'Free ride') === 'Free ride') : read.laps;
  rdHover.state = { samples: read.samples, workout: plan, laps, settings: at, whole: true, found };
  rdRefresh();
}

function showBanner(text: string, actions: [string, () => void][] = []): void {
  const banner = $('banner');
  const p = document.createElement('span');
  p.textContent = text;
  banner.replaceChildren(p, ...actions.map(([label, fn]) => {
    const b = document.createElement('button');
    b.className = 'ghost';
    b.textContent = label;
    b.onclick = fn;
    return b;
  }));
  banner.hidden = false;
}

const hideBanner = () => ($('banner').hidden = true);

$('free-ride').onclick = () => startRide(null);
// Workout: pick (or drop) the file exported from Nolio; the ride starts right away.
// ?sim&workout skips the file and uses a sample session.
const demoWorkout = simEnabled() && new URLSearchParams(location.search).has('workout');

async function startFromFile(file: File | undefined): Promise<void> {
  if (!file || recorder) return;
  try {
    startRide(await readWorkoutFile(file));
  } catch (err) {
    showBanner((err as Error).message);
  }
}
const workoutInput = $<HTMLInputElement>('workout-file');
workoutInput.onchange = () => {
  startFromFile(workoutInput.files?.[0]);
  workoutInput.value = '';
};
// Best power curves in the link (#pb=...&py=..., from Nolio) become the baselines
// of the menu's power curve. They are kept, so they leave the link once read.
const linkedCurves = curvesFromLink(location.hash);
if (linkedCurves.best || linkedCurves.dated.length) {
  if (linkedCurves.best) saveBestCurve(linkedCurves.best);
  addCurveHistory(linkedCurves.dated);
  for (const d of linkedCurves.dated) saveBestCurve(d.curve); // the all-time best covers them too
  const rest = new URLSearchParams(location.hash.slice(1));
  rest.delete('pb');
  rest.delete('py');
  history.replaceState(null, '', location.pathname + location.search + (rest.size ? `#${rest}` : ''));
  showBanner('Best power curves loaded from Nolio.');
}
// Settings from Nolio (Nolio is the source of truth), from the Trainic extension or from the
// link: #ftp=200&maxhr=185&hrz=111,130,148,167. Applied straight away; a note says what changed.
function applyNolioSettings(ftp: number, maxHr: number, zones: number[]): void {
  const next = { ...settings };
  if (ftp >= 50 && ftp <= 600) next.ftp = Math.round(ftp);
  if (maxHr >= 120 && maxHr <= 230) next.maxHr = Math.round(maxHr);
  if (zones.length) next.hrZoneStarts = zones;
  const changed: string[] = [];
  if (next.ftp !== settings.ftp) changed.push(`FTP ${settings.ftp} → ${next.ftp} W`);
  if (next.maxHr !== settings.maxHr) changed.push(`max HR ${settings.maxHr} → ${next.maxHr}`);
  if (next.hrZoneStarts.join() !== settings.hrZoneStarts.join()) changed.push(`HR zones ${next.hrZoneStarts.join(' / ')}`);
  if (changed.length) {
    settings = next;
    saveSettings(settings);
    showBanner(`Settings updated from Nolio: ${changed.join(', ')}.`);
  }
}
{
  const q = new URLSearchParams(location.hash.slice(1));
  applyNolioSettings(Number(q.get('ftp')), Number(q.get('maxhr')), parseZoneStarts(q.get('hrz') ?? ''));
  for (const k of ['ftp', 'maxhr', 'hrz']) q.delete(k);
  if (['ftp', 'maxhr', 'hrz'].some((k) => new URLSearchParams(location.hash.slice(1)).has(k))) {
    history.replaceState(null, '', location.pathname + location.search + (q.size ? `#${q}` : ''));
  }
}
// Planned sessions from 3 days back to 7 days ahead, kept in this browser so the
// Workout of the day tile can step through them. The extension reads them all from Nolio
// in one go; a link (#w=..., #today=none) still sets today's.
const TODAY_KEY = 'trainic.today'; // today's session from a link: { date, w } or { date, none }
const PLAN_KEY = 'trainic.plan'; // { days: { 'YYYY-MM-DD': [.zwo base64url, ...] } }, [] = nothing planned
const DAYS_BACK = 3;
const DAYS_AHEAD = 7;
let nolioState: '' | 'loading' | string = ''; // '', loading, or what went wrong
let nolioSyncedAt = 0;
const localDate = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString('en-CA'); // YYYY-MM-DD
};
try {
  const q = new URLSearchParams(location.hash.slice(1));
  const w = q.get('w');
  if (w && workoutFromLink(location.hash)) localStorage.setItem(TODAY_KEY, JSON.stringify({ date: localDate(), w }));
  // #today=none: Nolio has nothing planned today.
  else if (q.get('today') === 'none') localStorage.setItem(TODAY_KEY, JSON.stringify({ date: localDate(), none: true }));
  if (w || q.has('today')) history.replaceState(null, '', location.pathname + location.search);
} catch {
  showBanner("The workout in this link can't be read. Free ride, or pick one in the library.");
}

const readJson = <T,>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
};

/** What is known for each day of the window: its sessions ([] = nothing planned), or undefined. */
function plannedDays(): Map<string, string[] | undefined> {
  const plan = readJson<{ days?: Record<string, string[]> }>(PLAN_KEY)?.days ?? {};
  const link = readJson<{ date: string; w?: string; none?: boolean }>(TODAY_KEY);
  const out = new Map<string, string[] | undefined>();
  for (let i = -DAYS_BACK; i <= DAYS_AHEAD; i++) {
    const date = localDate(i);
    out.set(date, Array.isArray(plan[date]) ? plan[date] : undefined);
  }
  if (link?.date === localDate()) {
    const fromPlan = out.get(link.date) ?? [];
    // The link's workout comes first; Nolio's own copy of it is not repeated.
    if (link.w) out.set(link.date, [link.w, ...fromPlan.filter((w) => w !== link.w)]);
    else if (link.none && !fromPlan.length) out.set(link.date, []);
  }
  return out;
}

/** Keep the sessions Nolio sent, for the days of the window only (older days drop off). */
function savePlan(days: Record<string, string[]>): void {
  const keep: Record<string, string[]> = {};
  for (let i = -DAYS_BACK; i <= DAYS_AHEAD; i++) {
    const date = localDate(i);
    const list = days[date];
    if (Array.isArray(list)) keep[date] = list.filter((w) => typeof w === 'string' && !!workoutFromLink(`#w=${w}`));
  }
  localStorage.setItem(PLAN_KEY, JSON.stringify({ at: Date.now(), days: keep }));
  // Nolio is now the source for today too: an older link for today steps aside.
  if (keep[localDate()]) localStorage.removeItem(TODAY_KEY);
}

// The tile's stops: one per session, or one "nothing planned" per day. Today and days
// Trainic knows about only; the arrows walk through them.
interface Stop { date: string; w?: string }
function stops(): Stop[] {
  const today = localDate();
  const out: Stop[] = [];
  for (const [date, list] of plannedDays()) {
    if (list === undefined) {
      if (date === today) out.push({ date });
    } else if (!list.length) out.push({ date });
    else for (const w of list) out.push({ date, w });
  }
  return out;
}
let shown: Stop | null = null; // the stop the tile shows; null = today's first

function currentStop(list = stops()): { stop: Stop; index: number } {
  let index = shown ? list.findIndex((s) => s.date === shown!.date && s.w === shown!.w) : -1;
  if (index < 0 && shown) index = list.findIndex((s) => s.date === shown!.date);
  if (index < 0) index = Math.max(0, list.findIndex((s) => s.date === localDate()));
  return { stop: list[index] ?? { date: localDate() }, index };
}

function shownWorkout(): Workout | null {
  if (demoWorkout) return DEMO_WORKOUT;
  const { stop } = currentStop();
  try {
    return stop.w ? workoutFromLink(`#w=${stop.w}`) : null;
  } catch {
    return null;
  }
}

/** "Workout of the day", "Tomorrow", "Yesterday", "Thu 18 Dec". */
function dayLabel(date: string): string {
  if (date === localDate()) return 'Workout of the day';
  if (date === localDate(1)) return 'Tomorrow';
  if (date === localDate(-1)) return 'Yesterday';
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

function stepDay(dir: -1 | 1): void {
  const list = stops();
  const { index } = currentStop(list);
  const next = list[index + dir];
  if (!next) return;
  shown = next.date === localDate() && next === list.find((s) => s.date === next.date) ? null : next;
  renderToday();
}

// Workout of the day: ready to start, or waiting for Nolio (or Claude's "my ride").
function renderToday(): void {
  const list = stops();
  const { stop, index } = currentStop(list);
  const today = shownWorkout();
  const tile = $('today');
  const isToday = stop.date === localDate();
  tile.classList.toggle('primary', !!today);
  tile.classList.toggle('waiting', !today);
  tile.classList.toggle('other-day', !isToday);
  $('free-ride').classList.toggle('primary', !today && isToday);
  $('today-title').textContent = dayLabel(stop.date);
  $('day-prev').hidden = index <= 0;
  $('day-next').hidden = index >= list.length - 1;
  const sameDay = list.filter((s) => s.date === stop.date && s.w);
  const nth = sameDay.length > 1 ? ` · ${sameDay.findIndex((s) => s.w === stop.w) + 1} of ${sameDay.length}` : '';
  // No steps in Nolio: name and duration only, ridden as a free ride.
  const structured = !!today && !isUnstructured(today);
  tile.classList.toggle('has-profile', structured);
  if (today) {
    $('today-sub').textContent = (structured ? workoutSummary(today) : `${today.name} · ${formatPlanned(totalSeconds(today))} · free ride`) + nth;
    $('today-profile').replaceChildren(...(structured ? [renderWorkoutProfile(today, settings)] : []));
  } else if (plannedDays().get(stop.date)?.length === 0) {
    $('today-sub').textContent = 'Nothing planned.';
    $('today-profile').replaceChildren();
  } else {
    $('today-sub').textContent = nolioState === 'loading' ? 'Loading from Nolio…'
      : nolioState ? nolioState
      : hasExtension() ? 'Not loaded yet.' : 'Not loaded yet. Ask Claude “my ride”.';
    $('today-profile').replaceChildren();
  }
}

/** "Sweet spot 3x12 · 1h05 · TSS 72" */
function formatPlanned(seconds: number): string {
  const mins = Math.round(seconds / 60);
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')}`;
}

function workoutSummary(w: Workout): string {
  const dur = formatPlanned(totalSeconds(w));
  const tss = plannedTss(plannedFtpSeries(w, settings.ftp));
  return `${w.name} · ${dur}${tss !== null ? ` · TSS ${tss}` : ''}`;
}
$('today').onclick = () => {
  const w = shownWorkout();
  if (w) startRide(w);
  else if (hasExtension() && nolioState !== 'loading') syncFromNolio();
};
// The tile's thin arrow strips: a step back or forward through the planned days.
for (const [id, dir] of [['day-prev', -1], ['day-next', 1]] as const) {
  $(id).onclick = (e) => {
    e.stopPropagation();
    stepDay(dir);
  };
}
// Back on Trainic after midnight, or after a while away: the tile shows today again.
let shownSince = localDate();
function backToToday(): void {
  if (shownSince !== localDate()) {
    shownSince = localDate();
    shown = null;
  }
}

// With the Trainic extension, the planned sessions, FTP and heart rate zones come straight
// from Nolio: when Trainic opens, and again when you come back to it after 10 minutes.
// One read covers 3 days back to 7 days ahead; an older extension reads today only.
async function syncFromNolio(): Promise<void> {
  if (!hasExtension() || recorder) return;
  nolioSyncedAt = Date.now();
  nolioState = 'loading';
  renderToday();
  const from = localDate(-DAYS_BACK);
  const to = localDate(DAYS_AHEAD);
  const res = extensionReadsDays() ? await fetchDays(from, to) : await fetchToday(localDate());
  nolioState = res.ok ? '' : res.error ?? 'Nolio could not be read.';
  if (res.ok) {
    if ('days' in res && res.days) savePlan(res.days);
    else if ('w' in res && res.w && workoutFromLink(`#w=${res.w}`)) localStorage.setItem(TODAY_KEY, JSON.stringify({ date: localDate(), w: res.w }));
    else if ('none' in res && res.none) localStorage.setItem(TODAY_KEY, JSON.stringify({ date: localDate(), none: true }));
    if (!recorder) applyNolioSettings(res.ftp ?? 0, res.maxhr ?? 0, parseZoneStarts((res.hrz ?? []).join(',')));
  }
  if (!recorder) renderToday();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || recorder) return;
  backToToday();
  if (Date.now() - nolioSyncedAt > 10 * 60_000) syncFromNolio();
  else renderToday();
});
onRefreshRequest(() => syncFromNolio());
window.addEventListener('storage', (e) => (e.key === TODAY_KEY || e.key === PLAN_KEY) && !recorder && renderToday());
$('workout').onclick = () => openLibrary();
$('open-history').onclick = () => {
  showHistoryTab(false);
  renderHistory();
  $<HTMLDialogElement>('history-dialog').showModal();
};
$('history-close').onclick = () => $<HTMLDialogElement>('history-dialog').close();

// Workout library: the built-in sessions (FTP tests included), or a file from Nolio.
function openLibrary(): void {
  $('library-list').replaceChildren(...LIBRARY.map(({ workout: w, about }) => {
    const b = document.createElement('button');
    b.className = 'lib-item';
    const title = document.createElement('b');
    title.textContent = workoutSummary(w);
    const small = document.createElement('small');
    small.textContent = about;
    b.title = about;
    b.append(title, small, renderWorkoutProfile(w, settings));
    b.onclick = () => {
      $<HTMLDialogElement>('library').close();
      startRide(w);
    };
    return b;
  }));
  $<HTMLDialogElement>('library').showModal();
}
$('from-file').onclick = () => {
  $<HTMLDialogElement>('library').close();
  workoutInput.click();
};
$('library-close').onclick = () => $<HTMLDialogElement>('library').close();
document.addEventListener('dragover', (e) => {
  if (!recorder) e.preventDefault();
});
document.addEventListener('drop', (e) => {
  if (recorder) return;
  e.preventDefault();
  startFromFile(e.dataTransfer?.files[0]);
});

const openSettings = () => {
  $<HTMLInputElement>('ftp').value = String(settings.ftp);
  $<HTMLInputElement>('weight').value = String(settings.weight);
  $<HTMLInputElement>('maxhr').value = String(settings.maxHr);
  $<HTMLInputElement>('hrzones').value = settings.hrZoneStarts.join(', ');
  $<HTMLInputElement>('resistance').value = String(settings.resistance);
  $<HTMLInputElement>('hrgauge').checked = settings.hrGauge;
  $<HTMLInputElement>('rpmgauge').checked = settings.rpmGauge;
  $<HTMLInputElement>('autostart').checked = settings.autoStart !== false;
  $('reconnect-note').textContent = ble.canAutoReconnect()
    ? 'Trainer and strap reconnect by themselves when Trainic opens.'
    : 'Chrome needs a click to connect the trainer and strap. To skip it, turn on chrome://flags/#enable-web-bluetooth-new-permissions-backend and restart Chrome.';
  $('resistance-value').textContent = String(settings.resistance);
  showTrainerMode();
  $('shortcut-list').replaceChildren(...SHORTCUTS.map(({ id, keys, what }) => {
    const label = document.createElement('label');
    label.className = 'check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.dataset.shortcut = id;
    box.checked = shortcutOn(settings, id);
    const k = document.createElement('kbd');
    k.textContent = keys;
    label.append(box, k, what);
    return label;
  }));
  $<HTMLDialogElement>('settings').showModal();
};
$('open-settings').onclick = openSettings;
// How to use Trainic: from the home ⓘ and from Settings.
const guide = $<HTMLDialogElement>('guide');
$('open-guide').onclick = () => guide.showModal();
$('settings-guide').onclick = () => guide.showModal();
$('guide-close').onclick = () => guide.close();

// Phone screen: a QR code to open the live numbers on the phone.
const screenStatus = (text: string) => ($('screen-status').textContent = text);
async function openScreen(): Promise<void> {
  $<HTMLDialogElement>('screen-dialog').showModal();
  screenStatus('Getting ready…');
  try {
    const link = await startSharing(screenStatus);
    const canvas = document.createElement('canvas');
    await QRCode.toCanvas(canvas, link, { width: 240, margin: 1 });
    $('screen-qr').replaceChildren(canvas);
  } catch (err) {
    screenStatus(`Couldn't start the phone screen (${(err as Error).message ?? err}).`);
  }
}
$('open-screen').onclick = openScreen;
$('pause-screen').onclick = openScreen;
$('screen-close').onclick = () => $<HTMLDialogElement>('screen-dialog').close();
// Shared before: be findable again right away, so the phone reconnects on its own.
if (sharingWasOn()) startSharing(() => undefined).catch(() => undefined);
// A tap on the phone screen pauses or lifts the pause, like the space bar.
onPhonePause(() => togglePause());

// Spin-down calibration, from History (Calibrations tab) or the Trainer section of the settings.
// Never during a ride. Each one is logged with the coast time Trainic measures itself.
function runCalibration(status: (text: string) => void): void {
  status('Starting…');
  let speedTimer: ReturnType<typeof setInterval> | undefined;
  let coastAt: number | null = null;
  let fromKmh: number | null = null;
  const log = (ok: boolean) => {
    addCalibration({
      at: Date.now(), ok, trainer: ble.rememberedName('trainer'), fromKmh,
      spinS: ok && coastAt !== null ? Math.round((performance.now() - coastAt) / 100) / 10 : null,
      raw: calibrationExtra(),
    });
    autoArmed = false; // no ride from the pedalling just done: wait for a still moment first
    renderCalibrations();
  };
  calibrate((s) => {
    clearInterval(speedTimer);
    if (s.step === 'speedup') {
      const show = () => status(`Pedal up to ${Math.round(s.high)} km/h (now ${Math.round(getReading('speed') ?? 0)} km/h)`);
      show();
      speedTimer = setInterval(show, 500);
    } else if (s.step === 'coast') {
      coastAt = performance.now();
      const v = getReading('speed');
      fromKmh = v !== null ? Math.round(v * 10) / 10 : null;
      status('Stop pedaling and let the flywheel spin down…');
    } else if (s.step === 'done') {
      log(true);
      status('Calibrated ✓');
    } else if (s.step === 'failed') {
      log(false);
      status('Calibration failed. Try again.');
    } else if (s.step === 'unsupported') status('Your trainer calibrates itself: no spin-down needed.');
    else if (s.step === 'nocontrol') status('Connect the trainer first.');
  });
}
const calStatus = (text: string) => ($('cal-status').textContent = text);
$('calibrate').onclick = () => runCalibration(calStatus);
$<HTMLDialogElement>('settings').addEventListener('close', () => {
  cancelCalibration();
  calStatus('');
});
const calNowStatus = (text: string) => {
  $('cal-now-status').textContent = text;
  $('cal-now-status').hidden = !text;
};
$('calibrate-now').onclick = () => runCalibration(calNowStatus);
$<HTMLDialogElement>('history-dialog').addEventListener('close', () => {
  cancelCalibration();
  calNowStatus('');
});

// History tabs: rides, calibrations.
function showHistoryTab(cals: boolean): void {
  $('tab-rides').classList.toggle('on', !cals);
  $('tab-cals').classList.toggle('on', cals);
  $('tab-rides').setAttribute('aria-selected', String(!cals));
  $('tab-cals').setAttribute('aria-selected', String(cals));
  $('rides-panel').hidden = cals;
  $('cals-panel').hidden = !cals;
}
$('tab-rides').onclick = () => showHistoryTab(false);
$('tab-cals').onclick = () => showHistoryTab(true);

const calDate = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
function daysAgo(at: number): string {
  const d = Math.floor((Date.now() - at) / 86_400_000);
  return d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
}

function renderCalibrations(): void {
  const list = listCalibrations();
  const usual = usualSpin(list);
  $('cals-count').textContent = list.length ? String(list.length) : '';
  const last = list.find((c) => c.ok);
  const summary: (string | Node)[] = [];
  if (lastCalibration() === 'self') summary.push('Your trainer calibrates itself');
  else if (last) {
    const b = document.createElement('b');
    b.textContent = daysAgo(last.at);
    summary.push('Last: ', b);
  }
  const rest = [last?.trainer, usual !== null ? `usual spin-down ${usual.toFixed(1)} s` : null].filter(Boolean).join(' · ');
  if (rest) summary.push(summary.length ? ` · ${rest}` : rest);
  $('cal-summary').replaceChildren(...summary);
  $('cal-empty').hidden = !!list.length;
  $('cal-list').replaceChildren(...list.map((c) => {
    const li = document.createElement('li');
    const what = document.createElement('span');
    what.className = 'what';
    what.textContent = calDate(c.at);
    what.title = new Date(c.at).toLocaleString() + (c.raw ? `\nTrainer sent: ${c.raw}` : '');
    const nums = document.createElement('span');
    nums.className = c.ok ? 'nums' : 'nums failed';
    nums.textContent = !c.ok ? 'Failed'
      : [c.spinS !== null ? `Spin-down ${c.spinS.toFixed(1)} s` : 'Done', c.fromKmh !== null ? `from ${c.fromKmh.toFixed(1)} km/h` : ''].filter(Boolean).join(' · ');
    const extra: HTMLElement[] = [];
    if (isUnusual(c, usual)) {
      li.classList.add('unusual');
      const flag = document.createElement('span');
      flag.className = 'flag';
      flag.textContent = 'Unusual';
      flag.title = `Usual spin-down is ${usual!.toFixed(1)} s: this one may be off. Calibrate again.`;
      extra.push(flag);
    }
    const del = document.createElement('button');
    del.className = 'ghost delete-ride';
    del.textContent = '×';
    del.title = 'Delete this calibration';
    del.setAttribute('aria-label', 'Delete this calibration');
    del.onclick = () => {
      if (!del.classList.contains('confirm')) {
        del.classList.add('confirm');
        del.textContent = 'Delete?';
        return;
      }
      deleteCalibration(c.at);
      renderCalibrations();
      renderReady();
    };
    del.onblur = () => { del.classList.remove('confirm'); del.textContent = '×'; };
    li.append(what, nums, ...extra, del);
    return li;
  }));
}
$('pause-settings').onclick = openSettings;

$<HTMLDialogElement>('settings').addEventListener('close', () => {
  const dialog = $<HTMLDialogElement>('settings');
  resistancePreview = null;
  if (dialog.returnValue !== 'save') return;
  settings = {
    ftp: Number($<HTMLInputElement>('ftp').value) || settings.ftp,
    weight: Number($<HTMLInputElement>('weight').value) || settings.weight,
    maxHr: Number($<HTMLInputElement>('maxhr').value) || settings.maxHr,
    hrZoneStarts: parseZoneStarts($<HTMLInputElement>('hrzones').value),
    resistance: Number($<HTMLInputElement>('resistance').value),
    hrGauge: $<HTMLInputElement>('hrgauge').checked,
    rpmGauge: $<HTMLInputElement>('rpmgauge').checked,
    autoStart: $<HTMLInputElement>('autostart').checked,
    shortcutsOff: [...document.querySelectorAll<HTMLInputElement>('#shortcut-list input')]
      .filter((b) => !b.checked)
      .map((b) => b.dataset.shortcut as ShortcutId),
  };
  saveSettings(settings);
  if (recorder) renderRecap();
  else showHome();
});

// Moving the slider during a ride changes the trainer right away; Cancel puts it back.
let resistancePreview: number | null = null;
$<HTMLInputElement>('resistance').oninput = () => {
  const v = $<HTMLInputElement>('resistance').value;
  $('resistance-value').textContent = v;
  resistancePreview = Number(v);
};

/** Under the slider: how the trainer gets the resistance, and its last answer. */
function showTrainerMode(): void {
  const mode = resistanceMode();
  const a = lastAnswer;
  const how = mode === 'level' ? 'Sent to the trainer as a brake level' : mode === 'slope' ? 'Sent to the trainer as a virtual slope' : 'Trainer not connected';
  const answer = !a || mode === 'none' ? '' : a.ok ? ` · last command (${a.op}) accepted` : ` · trainer refused ${a.op} (${CODE_TEXT[a.code] ?? `code ${a.code}`})`;
  $('trainer-mode').textContent = how + answer;
}
const CODE_TEXT: Record<number, string> = { 2: 'not supported', 3: 'invalid value', 4: 'failed', 5: 'control not permitted' };
onAnswer(() => {
  if ($<HTMLDialogElement>('settings').open) showTrainerMode();
});

// ---------- Ride ----------

// ERG: with a workout, the trainer holds the target power (times the intensity).
// Outside a target (free ride, free steps, after the plan, ERG off) it uses the resistance setting.
let ergOn = false; // off by default: turn it on per ride
let intensity = 1;
// Free ride cruise control: ERG on holds this wattage; arrows up/down move it by 5 W.
let cruise = 0;
const CRUISE_STEP = 5;

function targetWatts(seconds: number): number | null {
  if (!workout) return ergOn ? cruise : null;
  if (!ergOn) return null;
  const at = stepAt(workout, seconds);
  const t = targetAt(workout, seconds);
  if (!at || t === null || workout.steps[at.index].free) return null;
  if (isSprint(workout, workout.steps[at.index])) return null; // sprints ride on the resistance setting
  return workout.unit === 'ftp' ? t * settings.ftp : t; // intensity is already in the steps
}

// Sprints leave ERG: ERG reacts too slowly for short, hard efforts, so a block of
// 60 s or less at 150% FTP or more rides on the resistance setting (shift gears),
// and ERG comes back on its own after it. The ERG button flashes red from 3 s before
// the sprint to 3 s into it.
const SPRINT_FTP = 1.5;
const SPRINT_MAX_S = 60;
const FLASH_S = 3;
function isSprint(w: Workout, s: Workout['steps'][number]): boolean {
  return !s.free && s.seconds <= SPRINT_MAX_S && Math.max(...stepWatts(w, s, settings.ftp)) >= SPRINT_FTP * settings.ftp;
}
/** ERG on but handed over to a sprint right now. */
function inSprint(seconds: number): boolean {
  const at = workout && ergOn ? stepAt(workout, seconds) : null;
  return !!at && isSprint(workout!, workout!.steps[at.index]);
}
/** From 3 s before a sprint starts to 3 s after. */
function sprintFlash(seconds: number): boolean {
  if (!workout || !ergOn) return false;
  const at = stepAt(workout, seconds);
  if (!at) return false;
  const s = workout.steps[at.index];
  if (isSprint(workout, s) && seconds - at.start < FLASH_S) return true;
  const next = workout.steps[at.index + 1];
  const startsIn = at.start + s.seconds - seconds;
  return !!next && !isSprint(workout, s) && isSprint(workout, next) && startsIn <= FLASH_S;
}

// Soft start: from a standstill (start of the ride, after a pause or a stop), the
// trainer stays at its lightest until you spin above 50 rpm, then eases into the
// target (ERG from half the target) or the resistance setting over 5 seconds.
const SOFT_RPM = 50;
const SOFT_MS = 5000;
let spinningSince: number | null = null;
function softStart(): number {
  const cadence = getReading('cadence') ?? 0;
  if (recorder?.state !== 'running' || cadence < 20) {
    spinningSince = null;
    return 0;
  }
  if (spinningSince === null) {
    if (cadence < (easing ? EASE_BACK_RPM : SOFT_RPM)) return 0;
    spinningSince = performance.now();
  }
  return Math.min(1, (performance.now() - spinningSince) / SOFT_MS);
}

// Spiral guard: in ERG, cadence held under 55 rpm for 3 s means the trainer is about
// to bog you down (low cadence = more torque for the same watts). It goes light until
// you spin back above 70 rpm, then eases into the target as after a stop.
const SPIRAL_RPM = 55;
const SPIRAL_MS = 3000;
const EASE_BACK_RPM = 70;
let lowSince: number | null = null;
let easing = false;
/** Returns true when the guard has just stepped in. */
function spiralGuard(w: number | null, k: number): boolean {
  const cadence = getReading('cadence') ?? 0;
  if (w === null) {
    lowSince = null;
    easing = false;
    return false;
  }
  if (easing && k >= 1) easing = false;
  if (easing || k < 1 || cadence < 20 || cadence >= SPIRAL_RPM) {
    lowSince = null;
    return false;
  }
  lowSince ??= performance.now();
  if (performance.now() - lowSince < SPIRAL_MS) return false;
  easing = true;
  lowSince = null;
  spinningSince = null; // back through the soft start
  return true;
}

function driveTrainer(seconds: number): void {
  const w = targetWatts(seconds);
  let k = softStart();
  if (spiralGuard(w, k)) k = softStart();
  if (w !== null && k > 0) setTargetPower(w * (0.5 + 0.5 * k));
  else setResistance(w !== null ? 0 : (resistancePreview ?? settings.resistance) * k);
}

// Two beeps around each block change: a small one 3 s before, one on the change.
let beepedAt = -1;
function beepForBlocks(t: number): void {
  if (!workout || t === beepedAt || t === 0) return;
  beepedAt = t;
  const at = stepAt(workout, t);
  if (!at) {
    if (t === totalSeconds(workout)) beep('now'); // the plan ends
    return;
  }
  if (at.start === t) beep('now');
  else if (at.start + workout.steps[at.index].seconds - t === 3) beep('soon');
}

function setIntensity(v: number): void {
  intensity = Math.min(1.5, Math.max(0.5, Math.round(v * 100) / 100));
  if (recorder && workout) {
    applyIntensity(workout, recorder.movingSeconds, intensity);
    liveStatsAt = -1; // redraw the plan now
    saveDraftPlan(workout);
  }
  renderRide();
}
function setCruise(w: number): void {
  cruise = Math.min(1500, Math.max(50, Math.round(w / CRUISE_STEP) * CRUISE_STEP));
  renderRide();
}
/** Up/down: intensity in a workout, the held wattage in a free ride. */
function nudge(up: boolean): void {
  if (workout) setIntensity(intensity + (up ? 0.01 : -0.01));
  else if (ergOn) setCruise(cruise + (up ? CRUISE_STEP : -CRUISE_STEP));
}
$('int-up').onclick = () => nudge(true);
$('int-down').onclick = () => nudge(false);
$('erg-toggle').onclick = () => {
  ergOn = !ergOn;
  // Free ride: hold the power you're riding at (3 s average), or 60% FTP from a standstill.
  if (ergOn && !workout) setCruise(getAverage('power', 3000) || settings.ftp * 0.6);
  renderRide();
};
function moveInPlan(move: (w: Workout, t: number) => boolean): void {
  if (recorder && workout && move(workout, recorder.movingSeconds)) {
    liveStatsAt = -1; // redraw the plan now
    saveDraftPlan(workout);
    renderRide();
  }
}
$('skip').onclick = () => moveInPlan(skipStep);
// Free ride: laps take the place of Back and Next.
function newLap(): void {
  if (recorder && !workout && recorder.lap()) liveStatsAt = -1;
}
$('lap').onclick = newLap;
$('back').onclick = () => moveInPlan(backStep);

// A planned session with no steps: ridden as a free ride (laps and all), under its name.
let freePlan: Workout | null = null;

function startRide(plan: Workout | null, resumeFrom?: RideData): void {
  // Interval averages start afresh with each ride.
  stepKey = '';
  setFirst = -1;
  setAvgs.clear();
  freePlan = plan && isUnstructured(plan) ? plan : null;
  if (freePlan) plan = null;
  // A copy: skipping a step edits the plan for this ride only.
  workout = plan && { ...plan, steps: plan.steps.map((st, i) => ({ orig: i, ...st })) };
  // Keep the plan as written, so the interval bar shows every planned rep whatever Next/Back do.
  if (workout && !workout.original) workout.original = plan!.steps.map((st) => ({ ...st }));
  saveDraftPlan(workout ?? freePlan);
  ergOn = false;
  // A resumed ride picks up the intensity it had.
  intensity = (workout && resumeFrom && stepAt(workout, resumeFrom.samples.length) && workout.steps[stepAt(workout, resumeFrom.samples.length)!.index].k) || 1;
  beepedAt = -1;
  lastHr = null;
  primeAudio();
  hideBanner();
  autoArmed = false;
  stillSince = null;
  $('home').hidden = true;
  $('ride').hidden = false;
  recorder = new Recorder(renderRide, () => settings.weight, resumeFrom);
  recorder.begin();
  navigator.wakeLock?.request('screen').then((l) => (wakeLock = l)).catch(() => undefined);
  renderDevices();
  renderRide();
}

// The plan list: the block under way and up to 9 after it, as many whole blocks as fit
// its box (the top half of the left column). Blocks already done leave from the top first,
// so the one under way stays in view. No block is ever cut in half.
const LIST_ROWS = 10;
function fitBlockList(): void {
  const list = $('block-list');
  const rows = [...list.querySelectorAll<HTMLElement>('li')];
  rows.forEach((r) => (r.hidden = false));
  list.scrollTop = 0;
  const current = Math.max(0, rows.findIndex((r) => r.classList.contains('current')));
  let top = 0;
  let bottom = rows.length - 1;
  // Done blocks first, then the far end of the plan, until 10 are left.
  while (bottom - top + 1 > LIST_ROWS && top < current) rows[top++].hidden = true;
  while (bottom - top + 1 > LIST_ROWS) rows[bottom--].hidden = true;
  const over = () => list.scrollHeight > list.clientHeight + 1;
  while (over() && top < current) rows[top++].hidden = true;
  while (over() && bottom > Math.max(top, current)) rows[bottom--].hidden = true;
}

let lastHr: number | null = null;
const n = (v: number | null) => (v === null ? '--' : String(Math.round(v)));

let liveStats: RideStats | null = null;
let liveStatsAt = -1;
let recapAt = -1;
let menuOpen = false;

function renderRide(): void {
  if (!recorder) return;
  const power = getAverage('power', 3000);
  const hr = getReading('hr');
  const cadence = getReading('cadence');
  const seconds = recorder.movingSeconds;
  // Session numbers only change once per recorded second.
  if (liveStatsAt !== seconds) {
    liveStats = computeStats(recorder.data.samples, settings);
    liveStatsAt = seconds;
    $('live-plot').replaceChildren(renderChart(recorder.data.samples, settings, workout, false, { bars: chartPixels($('live-plot')) }));
    refreshChartHover();
    beepForBlocks(seconds);
    if (workout) {
      const left = Math.max(0, totalSeconds(workout) - seconds);
      const target = targetWatts(seconds);
      // After the plan, the ride carries on as a free ride until you quit.
      $('workout-line').textContent = left === 0
        ? `${workout.name} · done · free ride`
        : `${workout.name} · ${formatDuration(left)} left${target !== null ? ` · target ${Math.round(target)} W` : ''}`;
      $('block-list').replaceChildren(renderBlockList(workout, seconds, settings));
    } else {
      $('block-list').replaceChildren(...renderLaps(recorder.data));
      const left = freePlan ? Math.max(0, totalSeconds(freePlan) - seconds) : 0;
      $('workout-line').textContent = !freePlan ? '' : left ? `${freePlan.name} · ${formatDuration(left)} left` : `${freePlan.name} · done`;
    }
    $('lap').hidden = !!workout;
    $('back').hidden = $('skip').hidden = !workout;
    fitBlockList();
  }
  const st = liveStats!;
  const has = seconds > 0;
  driveTrainer(seconds);
  // Free ride: the ERG button, and once it's on the held wattage with its -/+.
  for (const id of ['int-down', 'intensity', 'int-up']) $(id).hidden = !workout && !ergOn;
  $('int-down').textContent = workout ? '−1%' : `−${CRUISE_STEP} W`;
  $('int-up').textContent = workout ? '+1%' : `+${CRUISE_STEP} W`;
  const sprint = inSprint(seconds);
  const showEase = easing;
  $('erg-toggle').textContent = !ergOn || sprint ? 'ERG off' : showEase ? 'ERG easing' : 'ERG on';
  $('erg-toggle').classList.toggle('on', ergOn && !sprint && !showEase);
  $('erg-toggle').classList.toggle('easing', showEase);
  $('erg-toggle').classList.toggle('flash', sprintFlash(seconds));
  $('intensity').textContent = workout ? `${Math.round(intensity * 100)}%` : `${cruise} W`;

  const cruiseBand: [number, number] | null = !workout && ergOn ? [cruise - RANGE_HALF_FTP * settings.ftp, cruise + RANGE_HALF_FTP * settings.ftp] : null;
  gauge.update(power, settings, workout ? targetRange(workout, seconds, settings.ftp) : cruiseBand);
  $('time').textContent = formatDuration(seconds);
  // HR dropout: keep the last value, greyed out, until the strap is back.
  if (hr !== null) lastHr = hr;
  const hrShown = hr ?? lastHr;
  $('hr').textContent = n(hrShown);
  $('hr-box').classList.toggle('stale', hr === null && lastHr !== null);
  // HR zones on: a small gauge coloured by zone, in place of the plain number.
  $('hr-gauge-slot').hidden = !settings.hrGauge;
  $('hr').hidden = $('hr-label').hidden = settings.hrGauge;
  if (settings.hrGauge) hrGauge.update(hrShown, settings);
  $('cadence').textContent = n(cadence);
  // Cadence gauge: when turned on, or by itself during a block with a cadence target.
  const cadRange = workout ? cadenceRange(workout, seconds) : null;
  const rpmOn = settings.rpmGauge || !!cadRange;
  $('rpm-gauge-slot').hidden = !rpmOn;
  $('cadence').hidden = $('cad-label').hidden = rpmOn;
  if (rpmOn) rpmGauge.update(cadence, settings, cadRange);
  // Session numbers, bare: average / NP / max for power, average / max for HR and cadence.
  $('power-sub').textContent = has ? `${n(st.avgPower)} / ${n(st.np)} / ${n(st.maxPower)}` : '';
  $('hr-sub').textContent = has && st.avgHr !== null ? `${n(st.avgHr)} / ${n(st.maxHr)}` : '';
  $('cadence-sub').textContent = has && st.avgCadence !== null ? `${n(st.avgCadence)} / ${n(st.maxCadence)}` : '';
  $('hint').hidden = recorder.state !== 'waiting';
  renderRideNotes(seconds);
  $('time-sub').textContent = has ? `${st.distanceKm.toFixed(1)} km · TSS ${n(st.tss)}` : '';

  const paused = recorder.state === 'paused' || recorder.state === 'autopaused';
  $('pause-sign').hidden = !paused;
  $('dash').classList.toggle('paused', paused);
  // Pause (Space or 10 s auto pause) and the menu are independent: a pause only shows the sign.
  const showMenu = menuOpen;
  if (showMenu && ($('recap').hidden || liveStatsAt !== recapAt)) renderRecap();
  $('recap').hidden = !showMenu;
  $('pause-sign').classList.toggle('over-menu', showMenu);

  const at = workout ? stepAt(workout, seconds) : null;
  const blockEl = $('block-list').querySelector('.current');
  // Above the gauge: rep, target, countdown, and one segment per step of the block.
  const progress = workout ? blockProgress(workout, seconds) : null;
  renderProgress($('block-prog'), progress);
  // The phone and the Mini window show the same screen.
  const screen: ScreenState = {
    power,
    hr: hrShown,
    cadence,
    time: formatDuration(seconds),
    zoneColor: power === null ? null : powerZone(power, settings).color,
    paused,
    powerSub: $('power-sub').textContent ?? '',
    hrSub: $('hr-sub').textContent ?? '',
    cadSub: $('cadence-sub').textContent ?? '',
    line: workout ? $('workout-line').textContent ?? '' : '',
    block: at && blockEl ? [blockEl.querySelector('.block-text')?.textContent, blockEl.querySelector('.block-left')?.textContent].filter(Boolean).join(' · ') : '',
    progress,
    next: workout && at ? nextStep(workout, at, seconds) : null,
    ftp: settings.ftp,
    range: workout ? targetRange(workout, seconds, settings.ftp) : cruiseBand,
  };
  sendScreen(screen);
  updateMini(screen);
  // Screenshot checks (tests/visual) read this to draw the phone and the Mini window.
  if (simEnabled()) (window as { trainicScreen?: ScreenState }).trainicScreen = screen;
}

/** The step after the one under way (or free ride once the plan ends), for the phone. */
function nextStep(w: Workout, at: { index: number; start: number }, t: number): NextStep {
  const s = w.steps[at.index + 1];
  const inS = formatDuration(Math.max(0, at.start + w.steps[at.index].seconds - t));
  if (!s) return { pill: 'free', color: '#6b7280', length: 'Free ride', watts: '', in: inS };
  const pill = stepPill(w, s, settings);
  const [a, b] = stepWatts(w, s, settings.ftp);
  return {
    pill: pill.textContent ?? '',
    color: pill.style.background,
    length: formatStepDuration(s.seconds),
    watts: s.free ? '' : a === b ? `${Math.round(a)} W` : `${Math.round(a)}→${Math.round(b)} W`,
    in: inS,
  };
}

// Where the step under way began in the recorded samples, for its average power.
// A new step (or Back restarting this one) starts a new average.
let stepKey = '';
let stepFrom = 0;
// Averages of this set's intervals, by planned step, kept until the next set begins.
let setFirst = -1;
const setAvgs = new Map<number, string>();

function stepAverage(key: string): string {
  if (!recorder) return '';
  const samples = recorder.data.samples;
  if (key !== stepKey || stepFrom > samples.length) {
    stepKey = key;
    stepFrom = samples.length;
  }
  let sum = 0;
  let count = 0;
  for (let i = stepFrom; i < samples.length; i++) {
    const w = samples[i].power;
    if (w !== null) { sum += w; count++; }
  }
  return count >= 3 ? String(Math.round(sum / count)) : '';
}

/**
 * One label per segment of the set: the average of every interval ridden so far
 * (the one under way updating live). Rests get none.
 */
function setAverages(plan: Workout, block: { steps: Workout['steps'] }, first: number, n: number, o: number, now: string): string[] {
  if (first !== setFirst) {
    setFirst = first;
    setAvgs.clear();
  }
  if (now) setAvgs.set(o, now);
  // Easy steps (below 75% of FTP, or free) are rests: no average. Over-unders keep both.
  const easy = block.steps.map((s) => { const [a, b] = stepWatts(plan, s, settings.ftp); return s.free || (a + b) / 2 < 0.75 * settings.ftp; });
  const isRest = (i: number) => easy[i % block.steps.length];
  // The step under way always shows its average, easy or not (an endurance block too).
  return Array.from({ length: n }, (_, i) => (isRest(i) && first + i !== o ? '' : setAvgs.get(first + i) ?? ''));
}

function blockProgress(w: Workout, t: number): BlockProgress | null {
  const at = stepAt(w, t);
  if (!at) return null;
  const step = w.steps[at.index];
  const stepStart = at.start;
  const plan: Workout = { ...w, steps: w.original ?? w.steps };
  const o = w.original && step.orig !== undefined ? step.orig : at.index;
  // The block of the plan as written that holds this step, and its first step's index there.
  let first = 0;
  let block = null as ReturnType<typeof blocks>[number] | null;
  for (const b of blocks(plan)) {
    const n = b.steps.length * b.reps;
    if (o < first + n) { block = b; break; }
    first += n;
  }
  if (!block) return null;
  const n = block.steps.length * block.reps;
  const rep = Math.floor((o - first) / block.steps.length) + 1;
  // How much of each planned step was ridden: the current go for this step,
  // the best earlier go for the others. Skipped parts stay dark.
  const ridden = new Map<number, number>();
  w.steps.forEach((s, i) => {
    const j = w.original ? s.orig : i;
    if (j !== undefined && i < at.index && j !== o) ridden.set(j, Math.max(ridden.get(j) ?? 0, s.seconds));
  });
  // Colours follow the intensity: the current one from here on, the one ridden before.
  const kOf = new Map<number, number>();
  w.steps.forEach((s, i) => { const j = w.original ? s.orig : i; if (j !== undefined && i < at.index && s.k) kOf.set(j, s.k); });
  const segs = plan.steps.slice(first, first + n).map((s, i) => ({
    flex: s.seconds,
    color: stepColor(plan, w.original ? scaleStep({ ...s, base: undefined }, first + i >= o ? (step.k ?? 1) : (kOf.get(first + i) ?? step.k ?? 1)) : s, settings),
    fill: first + i === o ? Math.min(1, (t - stepStart) / s.seconds)
      : Math.min(1, (ridden.get(first + i) ?? 0) / s.seconds),
  }));
  let target = 'Free ride';
  if (!step.free) {
    const k = (t - stepStart) / step.seconds;
    const [a, b] = stepWatts(w, step, settings.ftp);
    const now = a + (b - a) * k;
    target = `<b>${Math.round(now)} W</b> · ${Math.round((now / settings.ftp) * 100)}%`;
    if (b !== a) target += ` <span class="bp-ramp">${b > a ? '↗' : '↘'} ${Math.round(b)} W</span>`;
  }
  if (step.cadence) {
    const [lo, hi] = step.cadence;
    target += ` · <b>${lo === hi ? lo : `${lo}–${hi}`}</b> rpm`;
  }
  // A coach note shows for 20 s from its time in the step.
  const into = t - stepStart;
  const avgNow = stepAverage(`${at.index}:${stepStart}`);
  const note = [...(step.notes ?? [])].reverse().find((n) => n.at <= into && into - n.at < 20)?.text ?? '';
  return {
    rep: block.reps > 1 ? `Rep <b>${rep}/${block.reps}</b>` : '',
    target,
    left: formatDuration(Math.max(0, stepStart + step.seconds - t)),
    avgs: setAverages(plan, block, first, n, o, avgNow),
    avg: avgNow,
    note,
    segs,
  };
}


/** Free ride laps: time and average power of each, the one under way highlighted. */
function renderLaps(data: RideData): HTMLElement[] {
  const laps = data.laps ?? [];
  if (!laps.length) return [];
  const starts = [0, ...laps];
  const list = document.createElement('ol');
  list.className = 'blocks laps';
  starts.forEach((from, i) => {
    const slice = data.samples.slice(from, starts[i + 1] ?? data.samples.length);
    const watts = slice.filter((x) => x.power !== null);
    const avgW = watts.length ? watts.reduce((a, x) => a + (x.power ?? 0), 0) / watts.length : null;
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = `Lap ${i + 1}`;
    const nums = document.createElement('span');
    nums.className = i === starts.length - 1 ? 'block-left' : '';
    nums.textContent = `${formatDuration(slice.length)}${avgW !== null ? ` · ${Math.round(avgW)} W` : ''}`;
    li.append(name, nums);
    if (i === starts.length - 1) li.className = 'current';
    list.append(li);
  });
  return [list];
}

function renderRecap(): void {
  if (!recorder) return;
  recapAt = liveStatsAt;
  const s = computeStats(recorder.data.samples, settings);
  $('recap-title').textContent =
    !$('debrief').hidden ? 'Debrief'
    : recorder.state === 'autopaused' ? 'Stats · paused, pedal to continue'
    : recorder.state === 'paused' ? 'Stats · paused, space bar to continue'
    : 'Stats';
  const cells: [string, string][] = [
    ['Time', formatDuration(s.seconds)],
    ['Distance', `${s.distanceKm.toFixed(1)} km`],
    ['TSS', n(s.tss)],
    ['Work', `${n(s.kj)} kJ`],
    ['Avg power', `${n(s.avgPower)} W`],
    ['Norm. power', `${n(s.np)} W`],
    ['Max power', `${n(s.maxPower)} W`],
    ['Avg cadence', `${n(s.avgCadence)} rpm`],
    ['Avg HR', `${n(s.avgHr)} bpm`],
    ['Max HR', `${n(s.maxHr)} bpm`],
  ];
  $('recap-grid').replaceChildren(...cells.map(([label, value]) => cell(label, value)));
  // Leave the curve alone while the pointer is reading it.
  if (!$('chart').matches(':hover')) {
    const ride = powerCurve(recorder.data.samples);
    const before = { best: loadBestCurve(), year: loadYearCurve() };
    const records = curveRecords(ride, before);
    $('chart').replaceChildren(renderPowerCurve(ride, mergeCurves(before.best, ride), mergeCurves(before.year, ride), records));
    const count = (k: number, emoji: string, one: string, many: string) => (k ? `${emoji} ${k} ${k === 1 ? one : many}` : '');
    $('cp-records').textContent = [count(records.pr.size, '🏆', 'new PR', 'new PRs'), count(records.year.size, '⭐', 'best in 365 days', 'bests in 365 days')].filter(Boolean).join(' · ');
  }
  if ($('recap').hidden) showShortPrompt(false, false);
}

function cell(label: string, value: string): HTMLElement {
  const d = document.createElement('div');
  const l = document.createElement('span');
  const v = document.createElement('span');
  l.className = 'label';
  v.className = 'value';
  l.textContent = label;
  v.textContent = value;
  d.append(l, v);
  return d;
}

// ---------- Debrief at Quit: feeling, effort (1-10), note. All optional. ----------

let feel: number | null = null;
let rpe: number | null = null;
/** Effort colours as in Nolio: green at 1, blue at 4, red at 10, blended in between. */
function rpeColor(i: number): string {
  const stops: [number, number[]][] = [[1, [34, 197, 94]], [4, [59, 130, 246]], [10, [239, 68, 68]]];
  const k = i <= 4 ? 0 : 1;
  const [[a, ca], [b, cb]] = [stops[k], stops[k + 1]];
  const t = (i - a) / (b - a);
  return `rgb(${ca.map((c, j) => Math.round(c + (cb[j] - c) * t)).join(', ')})`;
}
for (let i = 1; i <= 10; i++) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = String(i);
  b.dataset.rpe = String(i);
  b.style.setProperty('--rpe', rpeColor(i));
  $('rpe-row').append(b);
}
function markDebrief(): void {
  for (const b of $('feel-row').querySelectorAll<HTMLElement>('button')) b.classList.toggle('on', Number(b.dataset.feel) === feel);
  for (const b of $('rpe-row').querySelectorAll<HTMLElement>('button')) b.classList.toggle('on', Number(b.dataset.rpe) === rpe);
}
$('feel-row').onclick = (e) => {
  const v = (e.target as HTMLElement).closest<HTMLElement>('[data-feel]')?.dataset.feel;
  if (v !== undefined) feel = feel === Number(v) ? null : Number(v);
  markDebrief();
};
$('rpe-row').onclick = (e) => {
  const v = (e.target as HTMLElement).closest<HTMLElement>('[data-rpe]')?.dataset.rpe;
  if (v !== undefined) rpe = rpe === Number(v) ? null : Number(v);
  markDebrief();
};

function showShortPrompt(show: boolean, rerender = true): void {
  $('pause-actions').hidden = show;
  $('debrief').hidden = !show;
  $('recap').classList.toggle('debriefing', show);
  if (show) {
    feel = rpe = null;
    $<HTMLTextAreaElement>('debrief-note').value = '';
    markDebrief();
  }
  if (rerender) renderRecap();
}

function togglePause(): void {
  if (!recorder) return;
  if (recorder.state === 'paused') recorder.resume();
  else recorder.pause();
}

function setMenu(open: boolean): void {
  menuOpen = open;
  if (!open) showShortPrompt(false);
  renderRide();
}

$('menu').onclick = () => setMenu(!menuOpen);
$('resume').onclick = () => setMenu(false);

const SHORT_RIDE_S = 300;

function quit(save: boolean): void {
  if (!recorder) return;
  const note = $<HTMLTextAreaElement>('debrief-note').value.trim();
  const debrief: Debrief = { feel, rpe, note: note || null };
  const data = recorder.end();
  const plan = workout ?? freePlan;
  endRide();
  if (save) finishRide(data, plan, debrief);
}

// Quit: the debrief first, always with Save and Discard. Discard is immediate under
// 5 min; past that it asks once more on the button itself, so a long ride isn't lost to a misclick.
$('finish').onclick = () => {
  if (!recorder) return;
  resetDiscard();
  showShortPrompt(true);
};
function resetDiscard(): void {
  $('discard').textContent = 'Discard';
  $('discard').classList.remove('confirm');
}
$('discard').onclick = () => {
  if (!recorder) return;
  if (recorder.movingSeconds >= SHORT_RIDE_S && !$('discard').classList.contains('confirm')) {
    $('discard').textContent = `Discard ${formatDuration(recorder.movingSeconds)}? Click again`;
    $('discard').classList.add('confirm');
    return;
  }
  quit(false);
};
$('save-ride').onclick = () => quit(true);
$('short-back').onclick = () => { resetDiscard(); showShortPrompt(false); };

// Keyboard shortcuts on the ride screen; each one can be turned off in settings.
document.addEventListener('keydown', (e) => {
  if (!recorder || document.querySelector('dialog[open]') || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return; // leave Cmd+F and friends to the browser
  const on = (id: ShortcutId) => shortcutOn(settings, id);
  const act = (fn: () => void) => {
    e.preventDefault();
    fn();
  };
  if (e.code === 'Escape' && on('menu')) act(() => setMenu(!menuOpen));
  else if (e.code === 'Space' && on('pause')) act(togglePause);
  else if (e.code === 'KeyF' && on('fullscreen')) act(toggleFullscreen);
  else if (e.code === 'KeyM' && on('mini')) act(startMini);
  else if ((workout || ergOn) && on('intensity') && (e.code === 'ArrowUp' || e.code === 'ArrowDown'))
    act(() => nudge(e.code === 'ArrowUp'));
  else if (workout && on('blocks') && (e.code === 'ArrowRight' || e.code === 'ArrowLeft'))
    act(() => moveInPlan(e.code === 'ArrowRight' ? skipStep : backStep));
  else if (!workout && on('lap') && e.code === 'KeyL') act(newLap);
});

function toggleFullscreen(): void {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => undefined);
    return;
  }
  document.documentElement
    .requestFullscreen()
    // Keep Esc for the menu while in full screen (holding Esc still exits).
    .then(() => {
      if (shortcutOn(settings, 'menu')) return (navigator as unknown as { keyboard?: { lock(keys: string[]): Promise<void> } }).keyboard?.lock(['Escape']);
    })
    .catch(() => undefined);
}
$('fullscreen').onclick = toggleFullscreen;

const startMini = () =>
  openMini(togglePause, () => {
    // No alert mid-ride (it would freeze the page): the button says it for a few seconds.
    const btn = $('mini');
    const text = btn.textContent;
    const title = btn.title;
    btn.textContent = 'Mini closed by Chrome';
    btn.title = 'Chrome shut the Mini window as soon as it opened. Chrome keeps one picture-in-picture window at a time: a video playing in picture-in-picture (YouTube, for example) takes its place. Close that one, then click Mini. Some extensions (ad blockers) can also close it.';
    setTimeout(() => {
      btn.textContent = text;
      btn.title = title;
    }, 8000);
  }).catch((err) => alert(`The mini window needs Chrome 116 or later. (${err.message})`));
$('mini').onclick = startMini;

function endRide(): void {
  releaseControl();
  recorder = null;
  menuOpen = false;
  workout = null;
  freePlan = null;
  liveStatsAt = -1;
  closeMini();
  wakeLock?.release().catch(() => undefined);
  wakeLock = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
  $('recap').hidden = true;
  showHome();
}

// True from Quit until the ride is stored in the browser, so leaving the page asks first.
let savingRide = false;

async function finishRide(data: RideData, plan: Workout | null = null, debrief?: Debrief): Promise<void> {
  savingRide = true;
  try {
    await storeRide(data, plan, debrief);
  } finally {
    savingRide = false;
  }
}

async function storeRide(data: RideData, plan: Workout | null, debrief?: Debrief): Promise<void> {
  if (data.samples.length < 5) {
    clearDraft();
    showBanner('That ride was too short to save.');
    return;
  }
  const { buildFit } = await import('./fit'); // loaded only when needed
  const stats = computeStats(data.samples, settings);
  const start = new Date(data.samples[0].ts);
  const pad = (x: number) => String(x).padStart(2, '0');
  const name = `Trainic ${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())} ${pad(start.getHours())}h${pad(start.getMinutes())}`;
  const fit = buildFit(data, stats, settings, debrief);
  const curve = powerCurve(data.samples);
  saveBestCurve(curve);
  addCurveHistory([{ date: new Date().toISOString().slice(0, 10), curve }]);
  const ride = { id: start.toISOString(), name, title: plan?.name ?? (data.samples.length ? 'Free ride' : 'Ride'), fit, seconds: stats.seconds, avgPower: stats.avgPower, uploaded: false, debrief, ...(plan ? { plan: JSON.parse(JSON.stringify(plan)) as Workout } : {}) };
  await saveRide(ride).catch((err) => console.warn('Could not keep the ride in the browser', err));
  clearDraft();
  renderHistory();
  // What the banner says about the ride; the Nolio part is added once it is sent.
  let text = `Ride saved: ${formatDuration(stats.seconds)}, ${Math.round(stats.avgPower ?? 0)} W average.`;
  const actions: [string, () => void][] = [];
  const bests = plan?.test === 'cp5' || plan?.test === 'cpShort' ? cpBests(plan.test, data) : null;
  const ftp = plan?.test === 'ramp' || plan?.test === 'ftp20' ? ftpFromTest(plan.test, data) : null;
  if (bests) text = `Test done: ${bests}.`;
  else if (ftp) {
    text = `Test done: your FTP is about ${ftp} W (now ${settings.ftp} W).`;
    actions.push([`Use ${ftp} W`, () => {
      settings = { ...settings, ftp };
      saveSettings(settings);
      hideBanner();
    }]);
  }
  if (!hasExtension()) {
    // No extension: the .fit downloads, to drop into Nolio by hand.
    downloadFit(ride);
    showBanner(text, [...actions, ['Download .fit again', () => downloadFit(ride)]]);
    return;
  }
  showBanner(`${text} Sending to Nolio…`, actions);
  sendToNolio(ride, text, actions);
}

/** Send a saved ride to Nolio (Trainic extension). If it fails, the .fit downloads as a backup. */
async function sendToNolio(ride: SavedRide, text: string, actions: [string, () => void][] = []): Promise<void> {
  const res = await uploadToNolio(ride.name, ride.fit, new Date(ride.id).toLocaleDateString('en-CA'));
  if (res.ok) {
    ride.uploaded = true;
    await saveRide(ride).catch(() => undefined);
    showBanner(`${text} Sent to Nolio ✓`, [...actions, ['Open in Nolio', () => window.open('https://www.nolio.io/calendar/', '_blank')]]);
  } else {
    downloadFit(ride);
    showBanner(`${text} Not sent to Nolio: ${res.error ?? 'unknown error'} The .fit was downloaded.`, [
      ...actions,
      ['Retry', () => { showBanner(`${text} Sending to Nolio…`, actions); sendToNolio(ride, text, actions); }],
    ]);
  }
  renderHistory();
}

/** CP tests: the best average power over the tested durations. */
function cpBests(test: 'cp5' | 'cpShort', data: RideData): string | null {
  const power = data.samples.map((x) => x.power ?? 0);
  const durations: [number, string][] = test === 'cp5' ? [[300, '5 min']] : [[5, '5 s'], [30, '30 s'], [60, '1 min']];
  const parts = durations.map(([d, label]) => {
    const best = bestAverage(power, d);
    return best ? `best ${label} ${Math.round(best)} W` : null;
  });
  return parts.every(Boolean) ? parts.join(' · ') : null;
}

/** Ramp test: 75% of the best minute. 20 min test: 95% of the best 20 minutes. */
function ftpFromTest(test: 'ramp' | 'ftp20', data: RideData): number | null {
  const power = data.samples.map((x) => x.power ?? 0);
  const best = bestAverage(power, test === 'ramp' ? 60 : 1200);
  return best ? Math.round(best * (test === 'ramp' ? 0.75 : 0.95)) : null;
}

// The screen stays awake for the whole ride. Chrome drops the lock when the tab is
// hidden, so take it again when it comes back.
document.addEventListener('visibilitychange', () => {
  if (recorder && document.visibilityState === 'visible' && (!wakeLock || wakeLock.released)) {
    navigator.wakeLock?.request('screen').then((l) => (wakeLock = l)).catch(() => undefined);
  }
});

// Keep the numbers moving even between sensor updates.
setInterval(() => recorder && renderRide(), 500);

// ---------- Hands-free start ----------
// On the home screen, pedalling for 3 s starts the ride: the workout the Workout of the
// day tile shows, else a free ride. Right after a ride it waits for the pedals to stop
// for 10 s first, so a cool-down on the home screen never starts a new ride.
const AUTO_START_MS = 3000;
const REARM_MS = 10_000;
let autoArmed = true;
let pedalSince: number | null = null;
let stillSince: number | null = performance.now();

function pedalling(): boolean {
  return (getReading('cadence') ?? 0) > 0 || (getReading('power') ?? 0) > 0;
}

function autoStartPlan(): Workout | null {
  return shownWorkout();
}

function canAutoStart(): boolean {
  return settings.autoStart !== false && autoArmed && !recorder && !$('home').hidden && !loadDraft()
    && !document.querySelector('dialog[open]') && (simEnabled() || ble.status('trainer') === 'on');
}

function tickHome(): void {
  if (recorder || $('home').hidden) return;
  const now = performance.now();
  if (pedalling()) {
    stillSince = null;
    pedalSince ??= now;
  } else {
    pedalSince = null;
    stillSince ??= now;
    if (now - stillSince >= REARM_MS) autoArmed = true;
  }
  if (pedalSince !== null && canAutoStart() && now - pedalSince >= AUTO_START_MS) {
    startRide(autoStartPlan());
    return;
  }
  renderReady();
}

/** What could go wrong in this ride, said before it starts: no HR strap, calibration overdue. */
function preRideNotes(): string[] {
  if (simEnabled()) return [];
  const notes: string[] = [];
  if (ble.status('hr') !== 'on' && getReading('hr') === null) {
    const known = ble.rememberedName('hr');
    notes.push(ble.status('hr') === 'connecting' ? 'Heart rate strap connecting…' : known ? `${known} not found. Wet the strap and put it on.` : 'No heart rate strap connected.');
  }
  const cal = lastCalibration();
  if (cal !== 'self') {
    const days = cal === null ? null : Math.floor((Date.now() - cal) / 86_400_000);
    if (days === null || days >= CAL_DUE_DAYS) {
      const when = days === null ? 'Not calibrated yet' : `Last calibration ${days} days ago`;
      notes.push(`${when}: calibrate from History.`);
    }
  }
  return notes;
}
const CAL_DUE_DAYS = 14;

function renderReady(): void {
  let start = '';
  if (settings.autoStart !== false && (simEnabled() || ble.status('trainer') === 'on')) {
    start = autoArmed ? `Pedal to start · ${autoStartPlan()?.name ?? 'Free ride'}` : 'Stop pedalling for a moment to start another ride';
  }
  const notes = preRideNotes();
  $('ready-start').textContent = start;
  $('ready-start').hidden = !start;
  $('ready-notes').replaceChildren(...notes.map((t) => {
    const el = document.createElement('span');
    el.textContent = t;
    return el;
  }));
  $('ready').hidden = !start && !notes.length;
}

// On the ride screen: the same notes again for the first 30 s, then gone.
// Read live, so a strap that connects meanwhile drops off the list.
function renderRideNotes(seconds: number): void {
  const notes = seconds < 30 ? preRideNotes() : [];
  $('ride-notes').hidden = !notes.length;
  if (notes.length) $('ride-notes').textContent = notes.map((t) => `⚠ ${t}`).join('\n');
}

setInterval(tickHome, 250);

// ---------- Start ----------

if (simEnabled()) startSim(settings.ftp);

else if (!ble.bluetoothAvailable()) $('bt-warning').hidden = false;
else ble.reconnectRemembered();
showHome();
syncFromNolio();
attachLiveChartHover($('live-chart'), () =>
  recorder ? { samples: recorder.data.samples, workout, laps: recorder.data.laps ?? [], settings } : null);

// A new workout link opened in this same tab: reload to pick it up (never mid-ride).
window.addEventListener('hashchange', () => {
  if (!recorder && /(^#|&)(w|pb|py|today|ftp|maxhr|hrz)=/.test(location.hash)) location.reload();
});

// Closing, reloading or leaving the page during a ride (riding, paused, or on the Quit
// screen before Save) or while it is being saved: the browser asks first.
window.addEventListener('beforeunload', (e) => {
  if (!recorder && !savingRide) return;
  e.preventDefault();
  e.returnValue = ''; // older Chrome needs this to show the prompt
});

// Offline: a service worker keeps the app on this computer (production only, not in `npm run dev`).
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => undefined);
