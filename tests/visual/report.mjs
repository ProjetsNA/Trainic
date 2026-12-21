// Turns a screenshot run (test-results/results.json) into the PR comment:
// before / after / difference for each changed screen, and the layout problems found.
// Used by .github/workflows/screenshots.yml:
//   node tests/visual/report.mjs <images out dir>   → writes shots-comment.md, prints the image count
// The comment refers to its images as {{BASE}}/<file>; the workflow fills in where they were pushed.

import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2] ?? 'shots-images';
fs.mkdirSync(out, { recursive: true });
const results = JSON.parse(fs.readFileSync('test-results/results.json', 'utf8'));
const plain = (s) => s.replace(/\u001b\[[0-9;]*m/g, '');

const changed = new Map(); // screen → { expected, actual, diff }
const problems = [];
const notes = [];
const newShots = new Set();
const walk = (suite) => {
  for (const spec of suite.specs ?? []) {
    for (const t of spec.tests ?? []) {
      for (const a of t.annotations ?? []) if (a.type === 'known issue') notes.push(a.description);
      for (const r of t.results ?? []) {
        for (const a of r.attachments ?? []) {
          const m = a.path && /^(.*)-(expected|actual|diff)\.png$/.exec(a.name);
          if (!m) continue;
          const shot = changed.get(m[1]) ?? {};
          const file = `${m[1]}-${m[2]}.png`;
          fs.copyFileSync(a.path, path.join(out, file));
          shot[m[2]] = file;
          changed.set(m[1], shot);
        }
        for (const e of r.errors ?? []) {
          const msg = plain(e.message ?? '');
          // No baseline yet: Playwright writes this run's picture as one, so there is no "before".
          const fresh = /A snapshot doesn't exist at .*[\\/]([^\\/]+)\.png/.exec(msg);
          if (fresh) newShots.add(fresh[1]);
          if (fresh || /toHaveScreenshot/.test(msg)) continue; // shown as pictures
          // Keep the readable part: our own message, plus the list of problems if there is one.
          const lines = msg.split('\n').filter((l) => /^\s*\+\s+"/.test(l)).map((l) => l.replace(/^\s*\+\s+"|",?$/g, '').replace(/\\"/g, '"'));
          const head = msg.split('\n')[0].replace(/^Error: /, '');
          problems.push(lines.length ? `${head}\n${lines.map((l) => `  - ${l}`).join('\n')}` : `${head} (${spec.title})`);
        }
      }
    }
  }
  for (const s of suite.suites ?? []) walk(s);
};
for (const s of results.suites ?? []) walk(s);

const img = (f, alt) => (f ? `<img src="{{BASE}}/${f}" alt="${alt}" width="420">` : '—');
let md = '<!-- trainic-screenshots -->\n## Screenshot check\n\n';
for (const name of newShots) {
  const s = changed.get(name) ?? {};
  delete s.expected;
  delete s.diff;
  changed.set(name, s);
}
const shots = [...changed.entries()].sort(([a], [b]) => a.localeCompare(b));
if (shots.length) {
  const fresh = shots.filter(([n]) => newShots.has(n)).length;
  const what = [shots.length - fresh && `${shots.length - fresh} changed`, fresh && `${fresh} new (no baseline yet)`].filter(Boolean).join(', ');
  md += `**Screens: ${what}.** If the change is wanted, add the \`update-screenshots\` label to this PR: the check saves these as the new baselines (in a commit on this branch) and goes green.\n\n`;
  md += '| Screen | Before (baseline) | After (this PR) |\n|---|---|---|\n';
  for (const [name, s] of shots) {
    md += `| \`${name}\`${s.expected ? '' : '<br>new screen, no baseline yet'} | ${img(s.expected, 'before')} | ${img(s.actual, 'after')} |\n`;
  }
  const withDiff = shots.filter(([, s]) => s.diff);
  if (withDiff.length) {
    md += '\n<details><summary>Differences, in red</summary>\n\n';
    for (const [name, s] of withDiff) md += `\`${name}\`<br>${img(s.diff, 'difference')}\n\n`;
    md += '</details>\n';
  }
}
if (problems.length) {
  md += `\n**Layout problems** (these need a fix in the code; new baselines don't clear them):\n\n\`\`\`\n${problems.join('\n')}\n\`\`\`\n`;
}
if (notes.length) {
  md += `\n<details><summary>Known issues, not failing the check (${notes.length})</summary>\n\n${notes.map((n) => `- ${n}`).join('\n')}\n\n</details>\n`;
}
if (!shots.length && !problems.length) md += 'All screens match their baselines ✓\n';
md += `\nHow to read and update this check: [tests/visual/README.md](https://github.com/${process.env.GITHUB_REPOSITORY ?? 'ProjetsNA/Trainic'}/blob/main/tests/visual/README.md)\n`;
fs.writeFileSync('shots-comment.md', md);
console.log(shots.reduce((n, [, s]) => n + Object.keys(s).length, 0));
