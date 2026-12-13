// Generic UI helpers: DOM shortcuts, toasts, confirm dialog, loader, view switching, theme.
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Escape user text before putting it into innerHTML (prevents XSS). */
export function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const AVATARS = ['🦊', '🐼', '🐯', '🦁', '🐸', '🐙', '🦄', '🐵', '🐰', '🐨', '🦉', '🐲', '🤖', '👻', '👽', '🦖', '🐧', '🐢', '🦋', '🐝', '🎃', '🧙', '🥷', '🧛'];

/** HTML for a round emoji avatar with a colour that depends on the emoji. */
export function avatarHTML(av, cls = '') {
  const i = Math.max(0, AVATARS.indexOf(av));
  return `<span class="avatar ${cls}" style="--h:${(i * 37) % 360}">${escapeHTML(av || '🙂')}</span>`;
}

/** Fills a container with avatar buttons. Returns a getter for the selected avatar. */
export function buildAvatarPicker(container, initial, onChange) {
  let selected = initial || AVATARS[Math.floor(Math.random() * AVATARS.length)];
  const render = () => {
    container.innerHTML = AVATARS.map(
      (a) => `<button type="button" class="${a === selected ? 'selected' : ''}" data-av="${a}" title="Choose ${a}" aria-label="Avatar ${a}">${avatarHTML(a)}</button>`
    ).join('');
  };
  container.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-av]');
    if (!btn) return;
    selected = btn.dataset.av;
    render();
    if (onChange) onChange(selected);
  });
  render();
  return { get: () => selected, set: (a) => { selected = a; render(); } };
}

/* ---------------------------------- toasts ---------------------------------- */
export function toast(message, type = 'info', ms = 3200) {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('#toasts').appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 300);
  }, ms);
}

/* ------------------------------ confirm dialog ------------------------------ */
export function confirmDialog(title, text, okLabel = 'Confirm') {
  return new Promise((resolve) => {
    const modal = $('#modal');
    $('#modalTitle').textContent = title;
    $('#modalText').textContent = text;
    $('#modalOk').textContent = okLabel;
    modal.classList.remove('hidden');
    $('#modalOk').focus();
    const done = (value) => {
      modal.classList.add('hidden');
      $('#modalOk').onclick = $('#modalCancel').onclick = null;
      document.removeEventListener('keydown', onKey);
      resolve(value);
    };
    const onKey = (e) => e.key === 'Escape' && done(false);
    document.addEventListener('keydown', onKey);
    $('#modalOk').onclick = () => done(true);
    $('#modalCancel').onclick = () => done(false);
  });
}

/* ---------------------------------- loader ---------------------------------- */
export function showLoader(text = 'Loading…') {
  $('#loaderText').textContent = text;
  $('#loader').classList.remove('hidden');
}
export const hideLoader = () => $('#loader').classList.add('hidden');

/* ------------------------------ view switching ------------------------------ */
let currentView = 'landing';
export const getView = () => currentView;

export function showView(name) {
  const next = $('#view-' + name);
  if (!next) return;
  $$('.view').forEach((v) => v.classList.remove('active'));
  next.classList.add('active'); // CSS animation gives the smooth page transition
  currentView = name;
  document.body.dataset.view = name;
  $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === name));
  $('#navLinks').classList.remove('open');
  window.scrollTo(0, 0);
}

/* ----------------------------------- theme ----------------------------------- */
export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('sb_theme', theme);
  const btn = $('#btnTheme');
  btn.textContent = theme === 'dark' ? '🌙' : '☀️';
  btn.title = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
}
