// Layout checks run inside the page: what is cut off, what overlaps, and how big the gauge is.
// They catch what a screenshot diff only shows: a value hidden under another, a label
// cut by the window edge, a gauge squeezed small by a long plan.

import type { Page } from '@playwright/test';

export interface Box { x: number; y: number; w: number; h: number }

/**
 * Problems in the part of the page under `scope` (the visible screen or the open dialog).
 * - cut off: a text, button, gauge or chart that sticks out of the window, or out of a box
 *   that hides what overflows (text that no longer fits, a value under the edge).
 * - overlap: two texts, buttons or charts drawn on top of each other.
 * Parts that scroll on purpose (the History list, a long dialog) are fine.
 * `allowOverlap` lists selectors whose elements may sit over others by design.
 */
export async function layoutProblems(page: Page, scope: string, allowOverlap: string[] = []): Promise<string[]> {
  return page.evaluate(({ scope, allowOverlap }) => {
    const root = document.querySelector<HTMLElement>(scope);
    if (!root) return [`${scope} not found`];
    const problems: string[] = [];
    const vw = innerWidth;
    const vh = innerHeight;
    const name = (el: Element): string => {
      const id = el.id ? `#${el.id}` : '';
      const cls = typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : '';
      const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 30);
      return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ''}`;
    };
    const shown = (el: Element): boolean => {
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    // The things a person reads or clicks: texts, buttons, fields, gauges, charts, pictures.
    // An <svg> (gauge, chart, plan profile) counts as one thing.
    const items: Element[] = [];
    const walk = (el: Element) => {
      if (!shown(el)) return;
      const tag = el.tagName.toLowerCase();
      if (['svg', 'canvas', 'img', 'button', 'input', 'textarea', 'select', 'kbd', 'output'].includes(tag)) {
        items.push(el);
        return;
      }
      const ownText = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim());
      if (ownText) items.push(el);
      for (const c of el.children) walk(c);
    };
    walk(root);

    // Cut off by the window, or by a box that hides what overflows it.
    // A box whose content is bigger than itself scrolls (by hand, or by Trainic like the
    // plan list that follows the ride): what it scrolled out of sight is fine, what sits
    // half in and half out of a box that can't be scrolled by hand is cut.
    type Clip = { box: DOMRect; by: Element; scrolls: boolean; byHand: boolean };
    const clipsOf = (el: Element): Clip[] => {
      const out: Clip[] = [];
      for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
        const cs = getComputedStyle(a);
        const o = [cs.overflowX, cs.overflowY];
        if (o.every((v) => v === 'visible')) continue;
        const scrolls = a.scrollHeight > a.clientHeight + 1 || a.scrollWidth > a.clientWidth + 1;
        out.push({ box: a.getBoundingClientRect(), by: a, scrolls, byHand: o.some((v) => v === 'auto' || v === 'scroll') });
      }
      return out;
    };
    const inside = (r: DOMRect, b: { left: number; top: number; right: number; bottom: number }) =>
      r.left >= b.left - 1 && r.top >= b.top - 1 && r.right <= b.right + 1 && r.bottom <= b.bottom + 1;
    const outside = (r: DOMRect, b: DOMRect) => r.right <= b.left || r.left >= b.right || r.bottom <= b.top || r.top >= b.bottom;
    const seen: { el: Element; r: DOMRect }[] = [];
    // A text's own extent: a full-width line with a short text only takes the text's room,
    // a text cut with "…" only its box. Line boxes are taller than the letters (about 0.2 em
    // above capitals and below the baseline), so big numbers sitting close over their unit
    // don't count as overlapping.
    const boxed = ['svg', 'canvas', 'img', 'button', 'input', 'textarea', 'select', 'kbd', 'output'];
    const rectOf = (el: Element): DOMRect => {
      const box = el.getBoundingClientRect();
      if (boxed.includes(el.tagName.toLowerCase())) return box;
      const range = document.createRange();
      range.selectNodeContents(el);
      const t = range.getBoundingClientRect();
      if (!t.width || !t.height) return box;
      const cs = getComputedStyle(el);
      const left = cs.overflowX !== 'visible' ? Math.max(t.left, box.left) : t.left;
      const right = cs.overflowX !== 'visible' ? Math.min(t.right, box.right) : t.right;
      const em = parseFloat(cs.fontSize) * 0.2;
      const lines = Math.max(1, Math.round(t.height / (parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2)));
      const trim = lines === 1 ? Math.min(em, t.height / 4) : 0;
      return new DOMRect(left, t.top + trim, right - left, t.height - 2 * trim);
    };
    for (const el of items) {
      const r = rectOf(el);
      const clips = clipsOf(el);
      if (clips.some((c) => c.scrolls && outside(r, c.box))) continue; // scrolled out of sight
      const cut = clips.find((c) => !inside(r, c.box) && !c.byHand && getComputedStyle(c.by).textOverflow !== 'ellipsis');
      const scrollable = clips.some((c) => c.byHand && c.scrolls);
      if (cut) problems.push(`cut off by ${name(cut.by)}: ${name(el)}`);
      else if (!scrollable && !inside(r, { left: 0, top: 0, right: vw, bottom: vh })) {
        problems.push(`cut off by the window: ${name(el)} at ${Math.round(r.left)},${Math.round(r.top)} → ${Math.round(r.right)},${Math.round(r.bottom)} (window ${vw}x${vh})`);
      } else {
        // Its own text no longer fits and is cut. Shortened to "…" on purpose is fine.
        const cs = getComputedStyle(el);
        const hides = cs.overflowX !== 'visible' && cs.textOverflow !== 'ellipsis';
        if (el.tagName.toLowerCase() !== 'svg' && hides && el.scrollWidth > el.clientWidth + 1) problems.push(`text cut: ${name(el)}`);
      }
      seen.push({ el, r });
    }

    // Overlaps between two things, neither inside the other. 3 px of contact is tolerated.
    const free = (el: Element) => allowOverlap.some((s) => el.closest(s));
    const boxes = seen.filter(({ el }) => !free(el));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (w > 3 && h > 3) problems.push(`overlap: ${name(a.el)} and ${name(b.el)} (${Math.round(w)}x${Math.round(h)} px)`);
      }
    }
    return problems;
  }, { scope, allowOverlap });
}

/** The size of the first visible match, in CSS pixels. */
export async function boxOf(page: Page, selector: string): Promise<Box | null> {
  return page.evaluate((selector) => {
    const el = [...document.querySelectorAll(selector)].find((e) => e.checkVisibility());
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }, selector);
}
