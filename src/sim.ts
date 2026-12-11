// Fake sensors for trying the app without a trainer. Open the app with ?sim in the URL.

import { setReading } from './live';

export const simEnabled = (): boolean => new URLSearchParams(location.search).has('sim');

export function startSim(ftp: number): void {
  let power = ftp * 0.65;
  let hr = 110;
  let t = 0;
  setInterval(() => {
    t++;
    // Pedal for 5 minutes, then coast 6 s, to show the auto pause.
    const coasting = t % 300 > 294;
    const target = ftp * (0.6 + 0.25 * Math.sin(t / 90)) + (Math.random() - 0.5) * 30;
    power = coasting ? 0 : power + (target - power) * 0.3;
    hr += ((coasting ? 100 : 95 + power * 0.28) - hr) * 0.03;
    setReading('power', Math.round(power));
    setReading('cadence', coasting ? 0 : Math.round(88 + (Math.random() - 0.5) * 6));
    setReading('speed', coasting ? 0 : Math.round(Math.cbrt(power) * 5.5 * 10) / 10);
    setReading('hr', Math.round(hr));
  }, 1000);
}
