/** Lightweight DOM helpers: single $ entry, icon hydration, toast, reduced-motion check. */

import * as I from './icons';

export const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

export const ICON_REGISTRY: Record<string, (cls?: string) => string> = { ...I };

/** Inject SVG icons into every [data-icon] element under root. Idempotent. */
export function hydrateIcons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
    const fn = ICON_REGISTRY[el.dataset.icon ?? ''];
    if (fn && !el.firstElementChild) el.innerHTML = fn();
  });
}

let toastTimer = 0;
export function toast(msg: string): void {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('on'), 2200);
}

export const prefersReducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
