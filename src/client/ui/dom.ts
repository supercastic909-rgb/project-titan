// Small helpers for building the interface without a framework.
export type Kid = Node | string | number | null | undefined | false | Kid[];
export type Props = Record<string, unknown>;
export function h(spec: string, props?: Props | null, ...kids: Kid[]): HTMLElement {
  const [tag, ...cls] = spec.split('.'),
    e = document.createElement(tag || 'div');
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style' && typeof v === 'object')
      for (const [p, q] of Object.entries(v as Record<string, string>)) e.style.setProperty(p, q);
    else if (k === 'class') e.className += ' ' + String(v);
    else if (k in e && !k.includes('-') && k !== 'list' && k !== 'form') (e as unknown as Props)[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  add(e, kids);
  return e;
}
export function add(e: Node, kids: Kid[]) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) add(e, k);
    else e.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
/** Writes only when the text really changed: the HUD calls this every frame. */
export function text(e: HTMLElement, s: string | number) {
  const v = String(s);
  if ((e as HTMLElement & { _t?: string })._t !== v) {
    (e as HTMLElement & { _t?: string })._t = v;
    e.textContent = v;
  }
}
export function flag(e: Element, cls: string, on: boolean) {
  if (e.classList.contains(cls) !== on) e.classList.toggle(cls, on);
}
export function css(e: HTMLElement, p: string, v: string) {
  const m = ((e as HTMLElement & { _c?: Record<string, string> })._c ??= {});
  if (m[p] !== v) {
    m[p] = v;
    e.style.setProperty(p, v);
  }
}
export function fill(e: Element, ...kids: Kid[]) {
  e.replaceChildren();
  add(e, kids);
}
const PATHS: Record<string, string> = {
  head: '<circle cx="12" cy="12" r="7.2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 1.5v6M12 16.5v6M1.5 12h6M16.5 12h6" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/>',
  wall: '<path d="M9 3h6v18H9z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M1 12h5M17 12h6M20 8.6 23.4 12 20 15.4" fill="none" stroke="currentColor" stroke-width="2"/>',
  plate: '<path d="M5 4h4l1.6 2h2.8L15 4h4l1 7-3 9H7L4 11z" fill="currentColor"/>',
  health: '<path d="M9.4 3h5.2v6.4H21v5.2h-6.4V21H9.4v-6.4H3V9.4h6.4z" fill="currentColor"/>',
  igniter: '<path d="M9 5h6v3h1v9H8V8h1zM5 19h14v2H5zM11 2h2v3h-2z" fill="currentColor"/>',
  gate: '<path d="M3 21V4h18v17h-3V7H6v14zM8 9h8v2H8zm0 4h8v2H8zm0 4h8v2H8z" fill="currentColor"/>',
  person:
    '<circle cx="12" cy="7.5" r="4.3" fill="currentColor"/><path d="M4 21c0-5 3.4-7.6 8-7.6s8 2.6 8 7.6z" fill="currentColor"/>',
  x: '<path d="M5 5l14 14M19 5 5 19" stroke="currentColor" stroke-width="2.6"/>',
  check: '<path d="M4 12.5l5 5L20 6.5" fill="none" stroke="currentColor" stroke-width="2.8"/>',
  right: '<path d="M8 4l8 8-8 8" fill="none" stroke="currentColor" stroke-width="2.4"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2.2"/>',
};
export function icon(n: string, cls = ''): HTMLElement {
  const s = h('span.ico' + (cls ? '.' + cls : ''), { 'aria-hidden': 'true' });
  s.innerHTML = `<svg viewBox="0 0 24 24">${PATHS[n] ?? ''}</svg>`;
  return s;
}
/** A picture of the real model, tinted with the text colour. */
export const art = (key: string, cls = '') =>
  h('span.art' + (cls ? '.' + cls : ''), {
    'aria-hidden': 'true',
    style: { '--art': `url("${new URL(`assets/ui/i_${key}.webp`, document.baseURI).href}")` },
  });
export const face = (agent: number, cls = '') =>
  h('img.face' + (cls ? '.' + cls : ''), {
    src: `assets/ui/p_${['okoro', 'vesna', 'halden'][agent] ?? 'okoro'}.webp`,
    alt: '',
    draggable: false,
  });
const kept: HTMLImageElement[] = [];
/** Fetches the small pictures while the game loads, so a match never starts with holes in the HUD. A missing one is not worth stopping for. */
export const preloadArt = () =>
  Promise.all(
    [
      ...'rivet anvil sinter slag temper ingot awl tine flare dart mimic shroud bulkhead igniter'.split(' ').map((k) => `i_${k}`),
      'p_okoro',
      'p_vesna',
      'p_halden',
    ].map((f) => {
      const i = new Image();
      i.crossOrigin = 'anonymous';
      i.src = `assets/ui/${f}.webp`;
      kept.push(i);
      return i.decode().catch(() => {});
    }),
  );
export const clock = (s: number) => {
  const t = Math.max(0, Math.ceil(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};
export const money = (n: number) => n.toLocaleString('en-US');
export const list = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
