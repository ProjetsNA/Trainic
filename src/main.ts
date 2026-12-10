import './style.css';
import * as ble from './ble';
import { getAverage, getReading } from './live';
import { Recorder, clearDraft, loadDraft, type RideData } from './recorder';
import { hrZone, loadSettings, powerZone, saveSettings, POWER_ZONES } from './settings';
import { computeStats, formatDuration } from './stats';
import { createGauge } from './gauge';
import { openMini, closeMini, updateMini } from './mini';
import { saveRide, downloadFit } from './storage';
import { simEnabled, startSim } from './sim';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let settings = loadSettings();
let recorder: Recorder | null = null;
let wakeLock: WakeLockSentinel | null = null;
const gauge = createGauge();
$('gauge-slot').append(gauge.root);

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
  chip.textContent = st === 'on' ? `${label}: ${name}` : st === 'connecting' ? `${label}: connecting…` : `Connect ${label.toLowerCase()}`;
  chip.title = st === 'on' ? 'Click to pick another device' : '';
  chip.onclick = () => {
    if (simEnabled() || !ble.bluetoothAvailable()) return;
    ble.pair(kind).catch((err) => console.warn('Pairing cancelled or failed', err));
  };
  return chip;
}

ble.onStatus(renderDevices);

// ---------- Home ----------

function showHome(): void {
  $('home').hidden = false;
  $('ride').hidden = true;
  $('ftp-label').textContent = String(settings.ftp);
  $('maxhr-label').textContent = String(settings.maxHr);
  const draft = loadDraft();
  if (draft) {
    showBanner(`You have an unfinished ride (${formatDuration(draft.samples.length)}).`, [
      ['Save it', () => finishRide(draft)],
      ['Discard', () => { clearDraft(); hideBanner(); }],
    ]);
  }
  renderDevices();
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

$('free-ride').onclick = () => startRide();

$('open-settings').onclick = () => {
  $<HTMLInputElement>('ftp').value = String(settings.ftp);
  $<HTMLInputElement>('maxhr').value = String(settings.maxHr);
  $<HTMLDialogElement>('settings').showModal();
};

$<HTMLDialogElement>('settings').addEventListener('close', () => {
  const dialog = $<HTMLDialogElement>('settings');
  if (dialog.returnValue !== 'save') return;
  settings = {
    ftp: Number($<HTMLInputElement>('ftp').value) || settings.ftp,
    maxHr: Number($<HTMLInputElement>('maxhr').value) || settings.maxHr,
  };
  saveSettings(settings);
  showHome();
});

// ---------- Ride ----------

function startRide(): void {
  hideBanner();
  $('home').hidden = true;
  $('ride').hidden = false;
  recorder = new Recorder(renderRide);
  recorder.begin();
  navigator.wakeLock?.request('screen').then((l) => (wakeLock = l)).catch(() => undefined);
  renderDevices();
  renderRide();
}

function renderRide(): void {
  if (!recorder) return;
  const power = getAverage('power', 3000);
  const hr = getReading('hr');
  const cadence = getReading('cadence');
  const seconds = recorder.movingSeconds;
  const avgPower = recorder.data.samples.length
    ? recorder.data.samples.reduce((a, s) => a + (s.power ?? 0), 0) / recorder.data.samples.length
    : null;

  gauge.update(power, settings);
  $('time').textContent = formatDuration(seconds);
  $('hr').textContent = hr === null ? '--' : String(Math.round(hr));
  const hz = hr === null ? null : hrZone(hr, settings);
  $('hr-zone').textContent = hz ? `· Z${hz.n}` : '';
  $('hr').style.color = hz?.color ?? '';
  $('cadence').textContent = cadence === null ? '--' : String(Math.round(cadence));
  $('avg-power').textContent = avgPower === null ? '--' : String(Math.round(avgPower));
  $('hint').hidden = recorder.state !== 'waiting';

  const paused = recorder.state === 'paused' || recorder.state === 'autopaused';
  $('pause').textContent = paused ? 'Resume' : 'Pause';
  if (paused && $('recap').hidden) renderRecap();
  $('recap').hidden = !paused;

  updateMini({
    power,
    hr,
    time: formatDuration(seconds),
    zone: power === null ? null : powerZone(power, settings),
    paused,
  });
}

function renderRecap(): void {
  if (!recorder) return;
  const s = computeStats(recorder.data.samples, settings);
  const n = (v: number | null, digits = 0) => (v === null ? '--' : v.toFixed(digits));
  $('recap-title').textContent = recorder.state === 'autopaused' ? 'Paused · pedal to continue' : 'Paused';
  const cells: [string, string][] = [
    ['Time', formatDuration(s.seconds)],
    ['Avg power', `${n(s.avgPower)} W`],
    ['Norm. power', `${n(s.np)} W`],
    ['TSS', n(s.tss)],
    ['Avg HR', `${n(s.avgHr)} bpm`],
    ['Max HR', `${n(s.maxHr)} bpm`],
    ['Avg cadence', `${n(s.avgCadence)} rpm`],
    ['Work', `${n(s.kj)} kJ`],
  ];
  $('recap-grid').replaceChildren(...cells.map(([label, value]) => {
    const d = document.createElement('div');
    d.innerHTML = `<span class="label"></span><span class="value"></span>`;
    d.querySelector('.label')!.textContent = label;
    d.querySelector('.value')!.textContent = value;
    return d;
  }));
  const total = s.zoneSeconds.reduce((a, b) => a + b, 0) || 1;
  $('zone-bar').replaceChildren(...s.zoneSeconds.map((sec, i) => {
    const seg = document.createElement('span');
    seg.style.flexGrow = String(sec / total);
    seg.style.background = POWER_ZONES[i].color;
    seg.title = `Z${i + 1}: ${formatDuration(sec)}`;
    return seg;
  }));
}

function togglePause(): void {
  if (!recorder) return;
  if (recorder.state === 'paused' || recorder.state === 'autopaused') recorder.resume();
  else recorder.pause();
}

$('pause').onclick = togglePause;
$('resume').onclick = () => recorder?.resume();
$('finish').onclick = () => {
  if (!recorder) return;
  const data = recorder.end();
  endRide();
  finishRide(data);
};
$('discard').onclick = () => {
  if (!recorder || !confirm('Discard this ride? It will not be saved.')) return;
  recorder.end();
  endRide();
};

document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && recorder && !(e.target instanceof HTMLInputElement)) {
    e.preventDefault();
    togglePause();
  }
});

$('fullscreen').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => undefined);
};

$('mini').onclick = () => openMini().catch((err) => alert(`The mini window needs Chrome 116 or later. (${err.message})`));

function endRide(): void {
  recorder = null;
  closeMini();
  wakeLock?.release().catch(() => undefined);
  wakeLock = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
  $('recap').hidden = true;
  showHome();
}

async function finishRide(data: RideData): Promise<void> {
  if (data.samples.length < 10) {
    clearDraft();
    showBanner('That ride was too short to save.');
    return;
  }
  const { buildFit } = await import('./fit'); // loaded only when needed
  const stats = computeStats(data.samples, settings);
  const start = new Date(data.samples[0].ts);
  const pad = (x: number) => String(x).padStart(2, '0');
  const name = `Trainic ${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())} ${pad(start.getHours())}h${pad(start.getMinutes())}`;
  const fit = buildFit(data, stats, settings);
  const ride = { id: start.toISOString(), name, fit, seconds: stats.seconds, avgPower: stats.avgPower, uploaded: false };
  await saveRide(ride).catch((err) => console.warn('Could not keep the ride in the browser', err));
  clearDraft();
  downloadFit(ride);
  showBanner(`Ride saved: ${formatDuration(stats.seconds)}, ${Math.round(stats.avgPower ?? 0)} W average.`, [
    ['Download again', () => downloadFit(ride)],
  ]);
}

// Keep the numbers moving even between sensor updates.
setInterval(() => recorder && renderRide(), 500);

// ---------- Start ----------

if (simEnabled()) startSim(settings.ftp);
else if (!ble.bluetoothAvailable()) $('bt-warning').hidden = false;
else ble.reconnectRemembered();
showHome();
