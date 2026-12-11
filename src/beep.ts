// Two short beeps around a block change: a small one 3 s before, one on the change.
// The audio context starts from the click that starts the ride (browsers need a click).

let ctx: AudioContext | null = null;

export function primeAudio(): void {
  try {
    ctx ??= new AudioContext();
    ctx.resume().catch(() => undefined);
  } catch {
    ctx = null;
  }
}

export function beep(kind: 'soon' | 'now'): void {
  if (!ctx) return;
  const t = ctx.currentTime;
  const len = kind === 'soon' ? 0.08 : 0.22;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = kind === 'soon' ? 880 : 1320;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(kind === 'soon' ? 0.15 : 0.3, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + len + 0.02);
}
