/**
 * Keeps the screen on for as long as the page is open.
 *
 * Uses the Screen Wake Lock API (Chrome, Safari 16.4+). The browser drops the lock
 * whenever the page is hidden, and may drop it on its own (low battery, power saving),
 * so we take it again whenever it is released, when the page comes back, on every tap,
 * and from a 15 s check. Where the API is missing or refuses, a tiny muted video loops
 * out of sight: a playing video also keeps phones (iOS included) from dimming.
 *
 * Returns a function that tells whether something is holding the screen on now.
 */
export function keepScreenAwake(onChange?: (awake: boolean) => void): () => boolean {
  let lock: WakeLockSentinel | null = null;
  let asking = false;
  let video: HTMLVideoElement | null = null;
  let last: boolean | null = null;

  const visible = () => document.visibilityState === 'visible';
  const videoOn = () => !!video && !video.paused;
  const awake = () => (!!lock && !lock.released) || videoOn();
  const report = () => {
    const now = awake();
    if (now !== last) onChange?.(now);
    last = now;
  };

  const startVideo = () => {
    if (!video) {
      video = document.createElement('video');
      video.src = `${import.meta.env.BASE_URL}awake.mp4`;
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.setAttribute('playsinline', '');
      video.setAttribute('muted', '');
      video.setAttribute('aria-hidden', 'true');
      video.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0.01;pointer-events:none;';
      video.addEventListener('playing', report);
      video.addEventListener('pause', report);
      document.body.append(video);
    }
    video.play().then(report, report);
  };

  const take = () => {
    if (!visible() || asking) return;
    if (lock && !lock.released) return;
    if (!('wakeLock' in navigator)) {
      startVideo();
      return;
    }
    asking = true;
    navigator.wakeLock
      .request('screen')
      .then((l) => {
        lock = l;
        // The lock works: the video is no longer needed.
        video?.pause();
        l.addEventListener('release', () => {
          report();
          // Taken away while still on screen (power saving, OS): ask again.
          if (visible()) setTimeout(take, 1000);
        });
      })
      .catch(() => startVideo())
      .finally(() => {
        asking = false;
        report();
      });
  };

  take();
  // A tap counts as a user gesture, which some browsers need before they agree.
  document.addEventListener('pointerdown', take, { capture: true });
  document.addEventListener('visibilitychange', () => {
    if (visible()) {
      take();
      if (video && (!lock || lock.released)) startVideo();
    }
    report();
  });
  setInterval(() => {
    if (!visible()) return;
    if (!awake()) take();
    // Safari can pause a background video without telling: nudge it back.
    if (video && video.paused && (!lock || lock.released)) startVideo();
    report();
  }, 15_000);

  return awake;
}
