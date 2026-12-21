// Ride scenarios: Trainic in ?sim (simulated trainer that obeys ERG, and an HR strap),
// ridden on a fake clock. Each test plays one real-life situation and checks what the
// app does: the clock, ERG targets, pauses, laps, saving, the .fit file, resuming.
// Run: npm run scenarios

import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { Decoder, Stream } from '@garmin/fitsdk';
import { LONG, NO_STEPS, SHORT, link } from '../visual/workouts';

const FTP = 200; // Trainic's default FTP
const START = new Date('2026-12-15T07:00:00-05:00');

const zwo = (name: string, body: string) =>
  `<workout_file><name>${name}</name><sportType>bike</sportType><workout>${body}</workout></workout_file>`;

/** 4 min warm-up, then a 30 s sprint at 160% FTP, then 3 min easy. */
const SPRINT = zwo('Sprint test', `
  <SteadyState Duration="240" Power="0.6"/>
  <SteadyState Duration="30" Power="1.6"/>
  <SteadyState Duration="180" Power="0.5"/>`);

/** Seeded random, a page ticker in place of the worker, and a paused fake clock. */
async function open(page: Page, hash = '', opts: { stopSim?: boolean } = {}): Promise<void> {
  await page.context().addInitScript((stopSim) => {
    let seed = 1234567;
    Math.random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    class PageTicker {
      onmessage: ((e: { data: number }) => void) | null = null;
      private id = setInterval(() => this.onmessage?.({ data: 0 }), 200);
      terminate() { clearInterval(this.id); }
      postMessage() { /* not used */ }
    }
    (window as unknown as { Worker: unknown }).Worker = PageTicker;
    // Stand still on the home screen, so pedal-to-start doesn't fire before a test wants it.
    if (stopSim) (window as { simCoast?: boolean }).simCoast = true;
  }, opts.stopSim ?? true);
  await page.clock.install({ time: new Date(START.getTime() - 1000) });
  await page.clock.pauseAt(START);
  await page.goto(`/?sim${hash}`);
  await page.locator('#home .chip').first().waitFor();
  await tick(page);
}

const tick = (page: Page, s = 1) => page.clock.runFor(s * 1000);
async function ride(page: Page, seconds: number): Promise<void> {
  for (let left = seconds; left > 0; left -= 30) await page.clock.runFor(Math.min(30, left) * 1000);
}
const setSim = (page: Page, v: { simCoast?: boolean; simCadence?: number }) =>
  page.evaluate((v) => Object.assign(window, v), v);
const time = (page: Page) => page.locator('#time').textContent();
const toSeconds = (t: string | null) => (t ?? '').split(':').map(Number).reduce((a, x) => a * 60 + x, 0);
async function seconds(page: Page): Promise<number> { return toSeconds(await time(page)); }
/** Samples recorded so far (the draft is saved every 10 s of riding). */
async function draftPower(page: Page): Promise<(number | null)[]> {
  return page.evaluate(() => (JSON.parse(localStorage.getItem('trainic.draft') ?? '{"samples":[]}').samples as { power: number | null }[]).map((s) => s.power));
}
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
/** Median power over [from, to) seconds, skipping the first 10 s of the block (ERG settling). */
const blockPower = (p: (number | null)[], from: number, to: number) => median(p.slice(from + 10, to).filter((x): x is number => x !== null && x > 0));

/** Start from a tile and let the rider pedal. */
async function startFrom(page: Page, tile: string, erg = true): Promise<void> {
  await page.locator(tile).click();
  await expect(page.locator('#ride')).toBeVisible();
  if (erg) await page.locator('#erg-toggle').click();
  await setSim(page, { simCoast: false });
}

async function quitAndSave(page: Page): Promise<{ banner: string; fit: Buffer }> {
  await page.locator('#menu').click();
  await page.locator('#finish').click();
  await page.locator('#rpe-row [data-rpe="6"]').click();
  const download = page.waitForEvent('download');
  await page.locator('#save-ride').click();
  const d = await download;
  await expect(page.locator('#home')).toBeVisible();
  await expect(page.locator('#banner')).toContainText('Ride saved');
  return { banner: (await page.locator('#banner').textContent()) ?? '', fit: await readFile((await d.path())!) };
}

function decodeFit(buf: Buffer) {
  const decoder = new Decoder(Stream.fromBuffer(buf));
  expect(decoder.isFIT(), 'a FIT file').toBe(true);
  expect(decoder.checkIntegrity(), 'FIT checksum').toBe(true);
  const { messages, errors } = decoder.read();
  expect(errors, 'FIT decode errors').toEqual([]);
  return messages as Record<string, Record<string, unknown>[]>;
}

test('workout in ERG: targets, clock, end of plan, save, .fit and History', async ({ page }) => {
  await open(page, link(SHORT));
  await expect(page.locator('#today-sub')).toContainText('VO2 3x5');
  await startFrom(page, '#today');
  await ride(page, 38 * 60 + 60); // the 38 min plan and one minute past it
  // One clock: 39 min of pedalling is 39 min on the clock (the sim's 6 s coasts don't auto pause).
  expect(await seconds(page)).toBeGreaterThanOrEqual(38 * 60 + 55);
  expect(await seconds(page)).toBeLessThanOrEqual(39 * 60);
  await expect(page.locator('#workout-line')).toHaveText('VO2 3x5 · done · free ride');

  const p = await draftPower(page);
  // Warm-up ramps 100 → 150 W; reps at 105% (210 W), rests 55% (110 W); cool-down 120 → 90 W.
  expect(blockPower(p, 0, 120)).toBeLessThan(blockPower(p, 360, 480));
  for (let rep = 0; rep < 3; rep++) {
    const on = 480 + rep * 480;
    expect(Math.abs(blockPower(p, on, on + 300) - 210), `rep ${rep + 1} at 210 W`).toBeLessThanOrEqual(8);
    expect(Math.abs(blockPower(p, on + 300, on + 480) - 110), `rest ${rep + 1} at 110 W`).toBeLessThanOrEqual(8);
  }
  // After the plan ERG lets go: the rider rides at their own power, not 90 W.
  expect(Math.abs(blockPower(p, 2290, 2330) - 90)).toBeGreaterThan(15);

  const { banner, fit } = await quitAndSave(page);
  expect(banner).toMatch(/Ride saved: (38:5\d|39:0\d)/);
  const m = decodeFit(fit);
  const records = m.recordMesgs ?? [];
  expect(records.length).toBeGreaterThanOrEqual(38 * 60 + 55);
  const session = m.sessionMesgs[0];
  expect(Math.round(Number(session.totalTimerTime))).toBeGreaterThanOrEqual(38 * 60 + 55);
  expect(session.sport).toBe('cycling');
  const avg = Number(session.avgPower);
  expect(banner).toContain(`${avg} W average`);
  // Distance from power (virtual speed): about 150 W average is 30-33 km/h → ~20 km in 39 min.
  const km = Number(session.totalDistance) / 1000;
  expect(km).toBeGreaterThan(17);
  expect(km).toBeLessThan(24);
  expect(records.every((r) => typeof r.power === 'number' && typeof r.heartRate === 'number')).toBe(true);

  await page.locator('#open-history').click();
  await expect(page.locator('#history-list li').first()).toContainText('VO2 3x5');
  await page.locator('#history-list li .what').first().click();
  await expect(page.locator('#rd-plot svg')).toBeVisible();
});

test('free ride: no ERG by default, cruise control holds and moves by 5 W, laps', async ({ page }) => {
  await open(page);
  await startFrom(page, '#free-ride', false);
  await expect(page.locator('#erg-toggle')).toHaveText('ERG off');
  await expect(page.locator('#back')).toBeHidden();
  await expect(page.locator('#lap')).toBeVisible();
  await ride(page, 120);
  await page.locator('#erg-toggle').click();
  await expect(page.locator('#erg-toggle')).toHaveText('ERG on');
  const held = Number((await page.locator('#intensity').textContent())!.replace(' W', ''));
  expect(held % 5).toBe(0);
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
  await expect(page.locator('#intensity')).toHaveText(`${held + 20} W`);
  await ride(page, 60);
  const p = await draftPower(page);
  expect(Math.abs(blockPower(p, p.length - 40, p.length) - (held + 20))).toBeLessThanOrEqual(8);
  await page.keyboard.press('KeyL');
  await ride(page, 60);
  await expect(page.locator('#block-list li')).toHaveCount(2);
  const { banner } = await quitAndSave(page);
  expect(banner).toContain('Ride saved');
  await page.locator('#open-history').click();
  await expect(page.locator('#history-list li').first()).toContainText('Free ride');
});

test('auto pause after 10 s still, forced pause with Space, menu never pauses', async ({ page }) => {
  await open(page);
  await startFrom(page, '#free-ride', false);
  await ride(page, 60);
  await setSim(page, { simCoast: true });
  await ride(page, 5);
  await expect(page.locator('#pause-sign')).toBeHidden(); // under 10 s: still running
  await ride(page, 10);
  await expect(page.locator('#pause-sign')).toBeVisible();
  const frozen = await seconds(page);
  await ride(page, 60);
  expect(await seconds(page)).toBe(frozen);
  await setSim(page, { simCoast: false });
  await ride(page, 3);
  await expect(page.locator('#pause-sign')).toBeHidden();
  expect(await seconds(page)).toBeGreaterThan(frozen);

  // Space: holds even while pedalling.
  await page.keyboard.press('Space');
  await tick(page);
  const held = await seconds(page);
  await ride(page, 30);
  expect(await seconds(page)).toBe(held);
  await expect(page.locator('#pause-sign')).toBeVisible();
  await page.keyboard.press('Space');
  await ride(page, 10);
  expect(await seconds(page)).toBeGreaterThan(held + 5);

  // Menu open: the clock carries on.
  await page.keyboard.press('Escape');
  await expect(page.locator('#recap')).toBeVisible();
  const before = await seconds(page);
  await ride(page, 20);
  expect(await seconds(page)).toBeGreaterThanOrEqual(before + 19);
  await expect(page.locator('#pause-sign')).toBeHidden();
});

test('intensity +/- reshapes the target; Next and Back move through the plan', async ({ page }) => {
  await open(page, link(SHORT));
  await startFrom(page, '#today');
  await ride(page, 8 * 60 + 30); // in rep 1 (210 W)
  await expect(page.locator('#workout-line')).toContainText('target 210 W');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp');
  await tick(page);
  // +5% on a 105% rep: 1.05 × 1.05 × 200 W ≈ 220 W.
  await expect(page.locator('#intensity')).toHaveText('105%');
  await expect(page.locator('#workout-line')).toContainText(/target 22[01] W/);
  await ride(page, 60);
  const p = await draftPower(page);
  expect(Math.abs(blockPower(p, p.length - 40, p.length) - 220)).toBeLessThanOrEqual(8);

  const current = () => page.locator('#block-list li.current .block-text').textContent();
  const inRep = await current();
  await page.keyboard.press('ArrowRight'); // Next: to the rest
  await tick(page);
  await expect(page.locator('#workout-line')).toContainText(/target 1[12]\d W/);
  await page.keyboard.press('ArrowLeft'); // Back under 5 s in: previous block
  await tick(page);
  await expect(page.locator('#workout-line')).toContainText(/target 2[12]\d W/);
  expect(await current()).toBe(inRep);
  // Back to the previous block restarts it in full: rep 1 again, the whole set (24:00) ahead.
  await expect(page.locator('#block-list li.current')).toContainText(/1\/3 · 2[34]:\d\d left/);
});

test('ERG eases off when cadence drops under 55 rpm, and comes back above 70', async ({ page }) => {
  await open(page, link(SHORT));
  await startFrom(page, '#today');
  await ride(page, 9 * 60);
  await expect(page.locator('#erg-toggle')).toHaveText('ERG on');
  await setSim(page, { simCadence: 45 });
  await ride(page, 5);
  await expect(page.locator('#erg-toggle')).toHaveText('ERG easing');
  await expect(page.locator('#erg-toggle')).toHaveClass(/easing/);
  await setSim(page, { simCadence: 90 });
  await ride(page, 8);
  await expect(page.locator('#erg-toggle')).toHaveText('ERG on');
});

test('sprint (30 s at 160%) leaves ERG with a red flash, ERG comes back after', async ({ page }) => {
  await open(page, link(SPRINT));
  await startFrom(page, '#today');
  await ride(page, 238);
  await expect(page.locator('#erg-toggle')).toHaveClass(/flash/); // 2 s before
  await ride(page, 7);
  await expect(page.locator('#erg-toggle')).toHaveText('ERG off'); // in the sprint
  await expect(page.locator('#erg-toggle')).not.toHaveClass(/flash/);
  await ride(page, 30);
  await expect(page.locator('#erg-toggle')).toHaveText('ERG on'); // easy block
  await ride(page, 60);
  const p = await draftPower(page);
  expect(Math.abs(blockPower(p, 300, 330) - 100)).toBeLessThanOrEqual(8);
});

test('quit: short ride discards at once, long ride asks twice; a few seconds is not saved', async ({ page }) => {
  await open(page);
  await startFrom(page, '#free-ride', false);
  await ride(page, 3);
  await page.locator('#menu').click();
  await page.locator('#finish').click();
  await page.locator('#save-ride').click();
  await expect(page.locator('#banner')).toContainText('too short to save');

  await startFrom(page, '#free-ride', false);
  await ride(page, 120);
  await page.locator('#menu').click();
  await page.locator('#finish').click();
  await page.locator('#discard').click();
  await expect(page.locator('#home')).toBeVisible(); // under 5 min: gone at once

  await startFrom(page, '#free-ride', false);
  await ride(page, 6 * 60);
  await page.locator('#menu').click();
  await page.locator('#finish').click();
  await page.locator('#discard').click();
  await expect(page.locator('#discard')).toContainText('Click again');
  await expect(page.locator('#ride')).toBeVisible();
  await page.locator('#discard').click();
  await expect(page.locator('#home')).toBeVisible();
  await page.locator('#open-history').click();
  await expect(page.locator('#history-list li')).toHaveCount(0);
});

test('leaving mid-ride warns; after a reload the ride can be continued where it was', async ({ page }) => {
  await open(page, link(SHORT));
  await startFrom(page, '#today');
  await ride(page, 10 * 60 + 5);
  const warns = () => page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  expect(await warns()).toBe(true);

  await page.reload(); // the clock stays installed across the reload
  await page.locator('#home .chip').first().waitFor();
  await tick(page);
  await expect(page.locator('#home')).toBeVisible();
  expect(await warns()).toBe(false);
  await setSim(page, { simCoast: false });
  await page.locator('#open-history').click();
  await expect(page.locator('#unfinished')).toBeVisible();
  await page.locator('#unfinished button', { hasText: 'Continue' }).click();
  await expect(page.locator('#ride')).toBeVisible();
  // Picks up at 10:00 (the last 10 s mark saved), same workout, same block.
  expect(await seconds(page)).toBe(600);
  await expect(page.locator('#workout-line')).toContainText('VO2 3x5');
  await page.locator('#erg-toggle').click();
  await ride(page, 30);
  await expect(page.locator('#workout-line')).toContainText('target 210 W');
  expect(await seconds(page)).toBeGreaterThanOrEqual(625);
});

test('pedal to start: 3 s of pedalling on home starts the workout of the day; no restart after saving', async ({ page }) => {
  await open(page, link(SHORT));
  await expect(page.locator('#ready-start')).toHaveText('Pedal to start · VO2 3x5');
  await setSim(page, { simCoast: false });
  await ride(page, 2);
  await expect(page.locator('#home')).toBeVisible(); // not before 3 s
  await ride(page, 3);
  await expect(page.locator('#ride')).toBeVisible();
  await expect(page.locator('#workout-line')).toContainText('VO2 3x5');
  await ride(page, 6 * 60);
  await quitAndSave(page);
  // Still pedalling after Save: stays on home until a still moment.
  await ride(page, 10);
  await expect(page.locator('#home')).toBeVisible();
  await expect(page.locator('#ready-start')).toContainText('Stop pedalling');
  await setSim(page, { simCoast: true });
  await ride(page, 13); // 10 s still, plus the sim's 1 s reading and the 250 ms home tick
  await expect(page.locator('#ready-start')).toContainText('Pedal to start');
});

test('session without steps rides as a free ride under its name, with laps', async ({ page }) => {
  await open(page, link(NO_STEPS));
  await startFrom(page, '#today', false);
  await ride(page, 60);
  await expect(page.locator('#workout-line')).toHaveText(/Endurance 1h · 59:0[01] left/);
  await expect(page.locator('#lap')).toBeVisible();
  await page.keyboard.press('KeyL');
  await ride(page, 60);
  await expect(page.locator('#block-list li')).toHaveCount(2);
  const { banner } = await quitAndSave(page);
  expect(banner).toContain('Ride saved');
  await page.locator('#open-history').click();
  await expect(page.locator('#history-list li').first()).toContainText('Endurance 1h');
});

test('long workout (1h50, 12 lines): every block on target, plan list follows along', async ({ page }) => {
  await open(page, link(LONG));
  await startFrom(page, '#today');
  await ride(page, 110 * 60);
  const p = await draftPower(page);
  // A few blocks: 60 s at 100% (600-660), 3 x 8 min at 90% (1140…), 15 min at 75% with cadence 95.
  expect(Math.abs(blockPower(p, 600, 660) - 200)).toBeLessThanOrEqual(8);
  expect(Math.abs(blockPower(p, 1140, 1620) - 180)).toBeLessThanOrEqual(8);
  const onAt = 1140 + 3 * 720 + 600 + 4 * 240; // the 15 min block
  expect(Math.abs(blockPower(p, onAt, onAt + 900) - 150)).toBeLessThanOrEqual(8);
  const visible = await page.locator('#block-list li:visible').count();
  expect(visible).toBeLessThanOrEqual(10);
  await expect(page.locator('#block-list li.current')).toBeVisible();
  const { banner } = await quitAndSave(page);
  expect(banner).toContain('Ride saved');
});

test('3 h free ride: keeps recording, chart and numbers stay sane', async ({ page }) => {
  await open(page);
  await startFrom(page, '#free-ride', false);
  await ride(page, 3 * 3600 + 60);
  expect(await seconds(page)).toBeGreaterThanOrEqual(3 * 3600 + 55);
  const sub = (await page.locator('#time-sub').textContent()) ?? '';
  const km = Number(sub.split(' km')[0]);
  expect(km).toBeGreaterThan(70); // ~120 W average sim rider, power-based speed ~27 km/h
  expect(km).toBeLessThan(110);
  await expect(page.locator('#live-plot svg')).toBeVisible();
  const { fit } = await quitAndSave(page);
  const m = decodeFit(fit);
  expect((m.recordMesgs ?? []).length).toBeGreaterThanOrEqual(3 * 3600 + 55);
});

test('calibration from History (sim) is logged in the Calibrations tab', async ({ page }) => {
  await open(page);
  await page.locator('#open-history').click();
  await page.locator('#tab-cals').click();
  await page.locator('#calibrate-now').click();
  await setSim(page, { simCoast: false });
  await ride(page, 60);
  await expect(page.locator('#cal-list li')).toHaveCount(1);
});

test('pauses and laps land in the .fit: timer stop/start events, timer time < elapsed, one lap per Lap press', async ({ page }) => {
  await open(page);
  await startFrom(page, '#free-ride', false);
  await ride(page, 4 * 60);
  await page.keyboard.press('KeyL');
  await ride(page, 60);
  await page.keyboard.press('Space');
  await ride(page, 120); // 2 min forced pause
  await page.keyboard.press('Space');
  await ride(page, 60);
  await setSim(page, { simCoast: true });
  await ride(page, 60); // auto pause
  await setSim(page, { simCoast: false });
  await ride(page, 60);
  const { fit } = await quitAndSave(page);
  const m = decodeFit(fit);
  const s = m.sessionMesgs[0];
  const timer = Number(s.totalTimerTime);
  const elapsed = Number(s.totalElapsedTime);
  expect(elapsed - timer).toBeGreaterThan(150); // the 2 min pause and ~50 s of auto pause
  const timerEvents = (m.eventMesgs ?? []).filter((e) => e.event === 'timer');
  expect(timerEvents.filter((e) => e.eventType === 'stopAll').length).toBeGreaterThanOrEqual(2);
  expect(m.lapMesgs.length).toBe(2);
  expect(m.lapMesgs[0].lapTrigger).toBe('manual');
});

test('a reloaded workout keeps its intensity', async ({ page }) => {
  await open(page, link(SHORT));
  await startFrom(page, '#today');
  await ride(page, 9 * 60);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown'); // 97%
  await ride(page, 30);
  await expect(page.locator('#workout-line')).toContainText(/target 20[34] W/);
  await page.reload();
  await page.locator('#home .chip').first().waitFor();
  await setSim(page, { simCoast: false });
  await page.locator('#open-history').click();
  await page.locator('#unfinished button', { hasText: 'Continue' }).click();
  await page.locator('#erg-toggle').click();
  await ride(page, 20);
  await expect(page.locator('#intensity')).toHaveText('97%');
  await expect(page.locator('#workout-line')).toContainText(/target 20[34] W/);
});
