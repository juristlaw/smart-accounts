// js/nav.js — حالة التطبيق والتنقل (بدون اعتماديات لتجنب الاستيراد الدائري)

export const appState = {
  unlocked: false,
  username: '',
  settings: { businessName: 'الحسابات الذكية', lockOnOpen: true },
};

let _rerender = null;
export function bindRerender(fn) { _rerender = fn; }

export function go(path) {
  const target = '#' + path;
  if (location.hash === target) { if (_rerender) _rerender(); return; }
  location.hash = path;
}

export function refresh() { if (_rerender) _rerender(); }

export function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const qi = raw.indexOf('?');
  const path = qi >= 0 ? raw.slice(0, qi) : raw;
  const qs = qi >= 0 ? raw.slice(qi + 1) : '';
  const parts = path.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch (_) { return p; } });
  return { path: path || '/', parts, query: new URLSearchParams(qs) };
}
