import type { BlockProgress } from './remote';

/** Draws the block progress (ride screen and phone share it). */
export function renderProgress(root: HTMLElement, p: BlockProgress | null): void {
  root.hidden = !p;
  if (!p) return;
  root.querySelector('#bp-rep, [data-bp-rep]')!.innerHTML = p.rep;
  root.querySelector('#bp-target, [data-bp-target]')!.innerHTML = p.target;
  root.querySelector('#bp-left, [data-bp-left]')!.textContent = p.left;
  const avg = root.querySelector<HTMLElement>('#bp-avg, [data-bp-avg]');
  if (avg) avg.innerHTML = p.avg ? `avg <b>${p.avg} W</b>` : '';
  const note = root.querySelector<HTMLElement>('#bp-note, [data-bp-note]')!;
  note.textContent = p.note;
  note.hidden = !p.note;
  const segs = root.querySelector('#bp-segs, [data-bp-segs]')!;
  if (segs.children.length !== p.segs.length) {
    segs.replaceChildren(...p.segs.map(() => {
      const seg = document.createElement('span');
      const avg = document.createElement('b');
      avg.className = 'seg-avg';
      seg.append(document.createElement('u'), document.createElement('i'), avg);
      return seg;
    }));
  }
  p.segs.forEach((s, i) => {
    const seg = segs.children[i] as HTMLElement;
    seg.style.flexGrow = String(s.flex);
    const [tint, fill] = Array.from(seg.children) as HTMLElement[];
    tint.style.background = s.color;
    fill.style.background = s.color;
    fill.style.width = `${(s.fill * 100).toFixed(2)}%`;
    seg.classList.toggle('done', s.fill >= 1);
    seg.classList.toggle('now', s.fill > 0 && s.fill < 1);
    // Average power of each interval of the set, centred in its segment.
    (seg.children[2] as HTMLElement).textContent = p.avgs?.[i] ?? '';
  });
}
