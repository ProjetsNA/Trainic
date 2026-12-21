# Trainic

Indoor cycling web app for Chrome on desktop. Controls smart trainers over Web Bluetooth (FTMS).

## Develop

```sh
npm install
npm run dev
```

Web Bluetooth needs a secure context: `localhost` works for development, and deploys are served over HTTPS.

## Try it without a trainer

Add `?sim` to the URL (for example `http://localhost:5173/?sim`) to ride with simulated power, cadence and heart rate. Add `&workout` too (`?sim&workout`) to preview the workout view with a sample session.

To ride a workout, export it from Nolio (open the workout, "..." > Exporter > .zwo) and pick or drop the file on the Workout button. Trainic reads .zwo, .mrc and .erg files.

A link can also carry the workout: `#w=<the file, base64url>`. Opening it shows "Today's workout" ready to start (Claude builds these links from Nolio).

## Screenshot checks

Every pull request takes screenshots of Trainic in `?sim` (home, ride, menu, pause, Quit, History, Settings; MacBook, small window, phone, Mini) and compares them with the approved ones in `tests/visual/baselines`. It also fails if the gauge gets small or anything is cut off or overlaps. Changed screens show up on the PR, before and after. To approve them, add the `update-screenshots` label to the PR. Details: [tests/visual/README.md](tests/visual/README.md).

## How it works

- `src/ble.ts`: trainer (FTMS, or Cycling Power as a fallback) and heart rate strap over Web Bluetooth, with auto-reconnect.
- `src/recorder.ts`: one sample per second; starts when you pedal, pauses on its own after 3 s without pedaling.
- `src/fit.ts`: FIT activity file, built with Garmin's FIT SDK.
- `src/mini.ts`: the floating mini window (Chrome Document Picture-in-Picture).

## Deploy

Hosted on Vercel. Every push to `main` deploys to production, and every pull request gets its own preview URL.
