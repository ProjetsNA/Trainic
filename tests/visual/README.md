# Screenshot checks

Every pull request runs **Screenshots** (`.github/workflows/screenshots.yml`). It opens Trainic with the simulated trainer (`?sim`), rides on a fake clock so each run draws the same pixels, and takes these screenshots:

| Case | Screens |
|---|---|
| Short workout (3 lines) | home, ride at rep 2/3, menu, paused, Quit (debrief), History, past ride, Settings |
| Long workout (12 lines) | ride |
| Free ride with a lap | home with nothing loaded, ride |
| Session without steps | ride |

Each at two window sizes: `macbook` (1512×860, a 14" MacBook's Chrome window) and `small` (1280×680). The phone (393×659) and the Mini window (340×135) are drawn from the ride screen's state for the four rides and the pause.

Each screenshot is compared with its baseline in `tests/visual/baselines/`. The check also fails when:

- the power gauge is under 30% of the window height (it is 35-38% today; the 10-block bug of PR 25 made it 13%), or the phone/Mini power number gets too small;
- a text, button, gauge or chart is cut off by the window or by its box (text shortened with "…" on purpose is fine);
- two of them overlap (the pause sign, the chart's hover readout and the power curve's labels sit on top by design).

## When the check fails on a PR

The PR gets one comment (updated on each push) with, for each changed screen, the baseline (before) and this PR (after), and the differences in red. Layout problems are listed under it.

- **The change is wanted:** add the `update-screenshots` label to the PR. The check runs again, saves the new screenshots as baselines in a commit on the PR branch, takes the label off, and goes green. The PR's Files changed tab then shows each baseline before and after (2-up, swipe, onion skin).
  From a Claude session: `gh api -X POST repos/ProjetsNA/Trainic/issues/<PR>/labels -f "labels[]=update-screenshots"`, then pull the branch before pushing again (the check added a commit).
- **The change is not wanted:** fix the code and push. The comment updates.
- **A layout problem:** fix the code. New baselines don't clear it.

Baselines always come from the check's own container (Playwright's Linux image), never from a laptop: fonts differ between machines, so a baseline made elsewhere would differ everywhere.

## Several PRs changing screens at once

Each PR compares against the baselines on its own branch. When two PRs both update baselines, the second one to merge may conflict on the same `.png` files: merge `main` into it (taking either side of the `.png` conflicts), push, and add the label again. The check redraws them from the merged code.

## Run it on your machine

```sh
npm install
npx playwright install chromium   # once
npm run shots                     # compare (font differences with CI are expected)
npm run shots:update              # write baselines locally, to look at; don't commit them
```

Pictures of a failed run are in `test-results/`. The CI run also keeps the full Playwright report as an artifact (`screenshot-report`).

## Adding or changing a case

- Cases are in `screens.spec.ts`; the workouts they ride in `workouts.ts` (.zwo, as Nolio exports them).
- `screen.html` draws the phone and the Mini window from a state the ride screen shares in `?sim` (`window.trainicScreen`).
- A problem that is already known and has its own fix coming can go in `KNOWN` (`screens.spec.ts`): it is listed on the run instead of failing it. Take it out once fixed.
- After adding a case, push and add the label: its first baseline is made by the check.
