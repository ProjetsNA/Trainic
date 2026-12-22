# Ride scenarios

`npm run scenarios` rides Trainic in `?sim` on a fake clock (a 3 h ride takes about 40 s) and checks what the app *does*, not how it looks (that is `tests/visual`). The simulated trainer follows ERG targets, so a block's recorded power shows whether the right target reached the trainer.

| Scenario | Checks |
|---|---|
| Workout in ERG (38 min) | each rep/rest on target, clock = pedalling time, "done · free ride" after the plan, Save, .fit (checksum, records, timer time, avg power, distance), History |
| Free ride | ERG off by default, cruise control holds the 3 s power and moves ±5 W, Lap |
| Pauses | auto pause after 10 s still (not before), Space holds while pedalling, menu never pauses |
| Intensity and blocks | ±1% reshapes the target, Next, Back restarts the previous block |
| ERG easing | under 55 rpm for 3 s → "ERG easing", back above 70 rpm → ERG on |
| Sprint | red flash 3 s before, ERG off during the 30 s at 160%, back on after |
| Quit | a few seconds isn't saved, under 5 min discards at once, over 5 min asks twice |
| Reload mid-ride | "Leave site?" warning, Continue from History at the same time and block, intensity kept |
| No auto start | 30 s of pedalling on home starts nothing; one click on the tile starts the ride |
| Session without steps | name and time left, laps |
| Long workout (1h50, 12 lines) | blocks on target, plan list ≤ 10 rows with the current one in view |
| 3 h free ride | keeps recording, distance sane, .fit has every second |
| Pauses and laps in the .fit | timer stop/start events, timer time < elapsed, one lap per Lap press |
| Calibration (sim) | logged in History's Calibrations tab |

What it can't check: the real Direto over Bluetooth (control, refusals, disconnects), the Mini window, the phone link, the Nolio extension.

Runs on every PR (`.github/workflows/scenarios.yml`, check "Ride scenarios"). In a cloud container with Chromium preinstalled: `PW_CHROMIUM=/opt/pw-browsers/chromium npm run scenarios -- --trace off`.
