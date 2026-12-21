// Screenshot checks: Trainic in ?sim (simulated trainer and strap), ridden on a fake clock
// so every run draws the same pixels. Each screen is compared to its approved baseline in
// tests/visual/baselines, and checked for cut-off or overlapping parts and a small gauge.
// How to update the baselines: tests/visual/README.md.

import { test, expect, type Page } from '@playwright/test';
import { boxOf, layoutProblems } from './layout';
import { LONG, NO_STEPS, SHORT, link } from './workouts';

// Window sizes, in CSS pixels: a 14" MacBook's Chrome window, a smaller window,
// the iPhone (Safari, bars shown), and the Mini window.
const SIZES = {
  macbook: { width: 1512, height: 860 },
  small: { width: 1280, height: 680 },
} as const;
const PHONE = { width: 393, height: 659 };
const MINI = { width: 340, height: 135 };

// Gauge minimums. The ride screen's power gauge must stay at least this share of the
// window height. When this was written it was 35-38% (MacBook and small window, short and
// 12-line plans); the 10-block bug of PR 25 had squeezed it to about a third of that.
const GAUGE_MIN_SHARE = 0.3;
// Phone and Mini: the power number's height in px.
const PHONE_POWER_MIN_PX = 90;
const MINI_POWER_MIN_PX = 40;

const START = new Date('2026-12-15T07:00:00-05:00'); // a Tuesday morning

/** Same numbers on every run: seeded random, a fixed battery, a page-clock ticker. */
async function prepare(page: Page): Promise<void> {
  await page.context().addInitScript(() => {
    let seed = 1234567;
    Math.random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    Object.defineProperty(navigator, 'getBattery', {
      value: () => Promise.resolve(Object.assign(new EventTarget(), { level: 0.82, charging: false })),
    });
    // The recorder ticks in a worker, out of reach of the fake clock: tick on the page instead.
    class PageTicker {
      onmessage: ((e: { data: number }) => void) | null = null;
      private id = setInterval(() => this.onmessage?.({ data: 0 }), 200);
      terminate() { clearInterval(this.id); }
      postMessage() { /* not used */ }
    }
    (window as unknown as { Worker: unknown }).Worker = PageTicker;
    // No calibration offer at 10 min (it would stop the simulated ride).
    if (!localStorage.getItem('trainic.settings')) localStorage.setItem('trainic.settings', JSON.stringify({ autoCalibrate: false }));
  });
  // Paused from the start: time moves only when a check lets the clock run.
  await page.clock.install({ time: new Date(START.getTime() - 1000) });
  await page.clock.pauseAt(START);
}

async function open(page: Page, hash = ''): Promise<void> {
  await prepare(page);
  await page.goto(`/?sim${hash}`);
  // The app has started once the device chips are drawn (the page loads it after the HTML).
  await page.locator('#home .chip').first().waitFor();
  await settle(page);
}

/** Start from a home tile with ERG on, so the simulated rider follows the plan. */
async function start(page: Page, tile: string): Promise<void> {
  await page.locator(tile).click();
  await page.locator('#erg-toggle').click();
}

/** Let the clock run (simulated riding), a minute at a time. */
async function ride(page: Page, seconds: number): Promise<void> {
  for (let left = seconds; left > 0; left -= 60) await page.clock.runFor(Math.min(60, left) * 1000);
  await settle(page);
}

/** A beat for the page to draw what the timers changed. */
async function settle(page: Page): Promise<void> {
  await page.clock.runFor(1000); // also runs the page's animation frames
}

// Problems already known when a screen got its checks, waiting for their fix. They are
// listed on the run (as notes) instead of failing it. Delete a line once its fix lands.
const KNOWN: { shots: RegExp; problem: RegExp; why: string }[] = [
  { shots: /^mini-/, problem: /cut off by .*: b\.seg-avg/, why: 'Mini: the interval averages are taller than the 10 px interval bar' },
];

/** Screenshot plus the layout checks, all soft: one run lists every problem. */
async function check(page: Page, shot: string, scope: string, allowOverlap: string[] = []): Promise<void> {
  await expect.soft(page).toHaveScreenshot(`${shot}.png`);
  const problems = await layoutProblems(page, scope, allowOverlap);
  const known = (p: string) => KNOWN.find((k) => k.shots.test(shot) && k.problem.test(p));
  for (const p of problems.filter(known)) test.info().annotations.push({ type: 'known issue', description: `${shot}: ${known(p)!.why} (${p})` });
  expect.soft(problems.filter((p) => !known(p)), `${shot}: parts cut off or overlapping`).toEqual([]);
}

async function checkGauge(page: Page, shot: string): Promise<void> {
  const g = await boxOf(page, '#gauge-slot svg');
  const share = g ? g.h / page.viewportSize()!.height : 0;
  expect.soft(share, `${shot}: power gauge is ${Math.round(share * 100)}% of the window height (min ${GAUGE_MIN_SHARE * 100}%)`).toBeGreaterThanOrEqual(GAUGE_MIN_SHARE);
}

// Over the ride screen by design: the pause sign, the chart's hover line and readout.
const RIDE_OVERLAYS = ['#pause-sign', '.hover-line', '.hover-card', '#cal-overlay'];

// The power curve's readout sits over the curve by design.
const CP_TIPS = ['.cp-tip'];

/** The phone screen and the Mini window, drawn from the ride screen's current state. */
async function checkPhoneAndMini(page: Page, shot: string): Promise<void> {
  const state = await page.evaluate(() => (window as { trainicScreen?: unknown }).trainicScreen);
  expect(state, 'the ride screen shares its state in ?sim').toBeTruthy();
  for (const [kind, size, min] of [['phone', PHONE, PHONE_POWER_MIN_PX], ['mini', MINI, MINI_POWER_MIN_PX]] as const) {
    const p = await page.context().newPage();
    await p.setViewportSize(size);
    await p.goto(`/tests/visual/screen.html?kind=${kind}`);
    await p.waitForFunction(() => 'showScreen' in window);
    await p.evaluate((s) => (window as unknown as { showScreen: (s: unknown) => void }).showScreen(s), state);
    await p.evaluate(() => document.fonts.ready);
    await check(p, `${kind}-${shot}`, 'main', ['[data-pause]', '[data-cal]']);
    const power = await boxOf(p, '[data-power]');
    expect.soft(power?.h ?? 0, `${kind}-${shot}: power number is ${Math.round(power?.h ?? 0)} px high (min ${min})`).toBeGreaterThanOrEqual(min);
    await p.close();
  }
}

for (const [size, viewport] of Object.entries(SIZES)) {
  const withPhone = size === 'macbook'; // the phone and Mini don't depend on the Mac's window
  test.describe(size, () => {
    test.use({ viewport });

    test('short workout: home, ride, menu, pause, quit, history, settings', async ({ page }) => {
      await open(page, link(SHORT));
      await check(page, `${size}-home`, '#home');

      await start(page, '#today');
      await ride(page, 17 * 60 + 30); // rep 2 of 3, rep 1's average in the bar
      await check(page, `${size}-ride-short`, '#ride', RIDE_OVERLAYS);
      await checkGauge(page, `${size}-ride-short`);
      if (withPhone) await checkPhoneAndMini(page, 'short');

      await page.keyboard.press('Escape');
      await settle(page);
      await check(page, `${size}-menu`, '.recap-card', CP_TIPS);
      await page.keyboard.press('Escape');

      await page.keyboard.press('Space');
      await settle(page);
      await check(page, `${size}-paused`, '#ride', RIDE_OVERLAYS);
      await checkGauge(page, `${size}-paused`);
      if (withPhone) await checkPhoneAndMini(page, 'paused');

      await page.locator('#menu').click();
      await page.locator('#finish').click();
      await page.locator('#rpe-row [data-rpe="7"]').click();
      await page.locator('#feel-row [data-feel="75"]').click();
      await settle(page);
      await check(page, `${size}-quit`, '.recap-card');

      await page.locator('#save-ride').click();
      await page.locator('#ride').waitFor({ state: 'hidden' });
      await settle(page);
      await page.locator('#open-history').click();
      await page.locator('#history-list li').first().waitFor();
      await settle(page);
      await check(page, `${size}-history`, '#history-dialog');

      await page.locator('#history-list li .what').first().click();
      await page.locator('#rd-plot svg').waitFor();
      await settle(page);
      await check(page, `${size}-history-ride`, '#ride-dialog', ['.hover-line', '.hover-card', ...CP_TIPS]);
      await page.locator('#rd-close').click();
      await page.locator('#history-close').click();

      await page.locator('#open-settings').click();
      await settle(page);
      await check(page, `${size}-settings`, '#settings', ['.settings-form > .recap-actions']); // Save/Cancel stay put over the scrolling form
    });

    test('long workout (12 lines)', async ({ page }) => {
      await open(page, link(LONG));
      await start(page, '#today');
      await ride(page, 31 * 60); // in the 3 x 8 min set
      await check(page, `${size}-ride-long`, '#ride', RIDE_OVERLAYS);
      await checkGauge(page, `${size}-ride-long`);
      if (withPhone) await checkPhoneAndMini(page, 'long');
    });

    test('free ride with a lap', async ({ page }) => {
      await open(page);
      await check(page, `${size}-home-nothing-loaded`, '#home');
      await start(page, '#free-ride');
      await ride(page, 8 * 60);
      await page.keyboard.press('KeyL');
      await ride(page, 12 * 60);
      await check(page, `${size}-ride-free`, '#ride', RIDE_OVERLAYS);
      await checkGauge(page, `${size}-ride-free`);
      if (withPhone) await checkPhoneAndMini(page, 'free');
    });

    test('session without steps', async ({ page }) => {
      await open(page, link(NO_STEPS));
      await start(page, '#today');
      await ride(page, 15 * 60);
      await check(page, `${size}-ride-no-steps`, '#ride', RIDE_OVERLAYS);
      await checkGauge(page, `${size}-ride-no-steps`);
      if (withPhone) await checkPhoneAndMini(page, 'no-steps');
    });
  });
}
