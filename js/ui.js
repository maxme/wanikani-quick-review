// Shared UI state and small DOM helpers used by every screen.

import { STORAGE_PREFS } from './config.js';
import { emptyFilters } from './model.js';
import { storageSet } from './storage.js';

export const $ = (sel) => document.querySelector(sel);

export const els = {
  login: $('#login'),
  loginForm: $('#login-form'),
  token: $('#token'),
  logout: $('#logout'),
  filters: $('#filters'),
  filtersForm: $('#filters-form'),
  levelMin: $('#level-min'),
  levelMax: $('#level-max'),
  filterGroups: $('#filter-groups'),
  quickRow: $('.quick-row'),
  quickTypes: $('#quick-types'),
  quickMistakes: $('#quick-mistakes'),
  quickJlpt: $('#quick-jlpt'),
  clearFilters: $('#clear-filters'),
  sort: $('#sort'),
  reverse: $('#reverse'),
  sortLabel: $('#sort-label'),
  autoplay: $('#autoplay'),
  results: $('#results'),
  count: $('#count'),
  list: $('#list'),
  pager: $('#pager'),
  prevPage: $('#prev-page'),
  nextPage: $('#next-page'),
  pageLabel: $('#page-label'),
  shuffle: $('#shuffle'),
  toggleAll: $('#toggle-all'),
  more: $('#more'),
  revealedBar: $('#revealed-bar'),
  study: $('#study'),
  studyView: $('#study-view'),
  studyProgress: $('#study-progress'),
  studyBar: $('#study-bar'),
  studyStage: $('#study-stage'),
  studyButtons: $('#study-buttons'),
  studyClose: $('#study-close'),
  studyPause: $('#study-pause'),
  studyTimer: $('#study-timer'),
  studyTimed: $('#study-timed'),
  resume: $('#study-resume'),
  resumeText: $('#resume-text'),
  resumeContinue: $('#resume-continue'),
  resumeDiscard: $('#resume-discard'),
  message: $('#message'),
  theme: $('#theme'),
  filtersPanel: $('#filters-panel'),
  filtersSummary: $('#filters-summary'),
};

// raw: cached subjects and assignments, and the Japanese data (null until loaded)
// stats: Map subject id -> review history built from the local statistics cache
// items: every item, in WaniKani order; byId: the same, by subject id; view: the filtered and sorted list
// voice: chosen pronunciation voice per vocabulary id
// filters: Set of selected chip values per filter group
// timed: timed study (10 s per card), chosen in the study view
export const state = {
  reversed: false,
  timed: false,
  filters: emptyFilters(),
  raw: null,
  stats: new Map(),
  items: [],
  byId: new Map(),
  view: [],
  page: 0,
  revealed: new Set(),
  voice: new Map(),
};

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child == null) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function setMessage(text, isError = false) {
  els.message.textContent = text;
  els.message.classList.toggle('error', isError);
}

export function savePrefs() {
  storageSet(STORAGE_PREFS, JSON.stringify({
    version: 2,
    levelMin: Number(els.levelMin.value),
    levelMax: Number(els.levelMax.value),
    filters: Object.fromEntries(Object.entries(state.filters).map(([key, set]) => [key, [...set]])),
    autoplay: els.autoplay.checked,
    timed: state.timed,
    compact: document.body.classList.contains('compact'),
    sort: els.sort.value,
    reversed: state.reversed,
  }));
}

// ---------- Audio ----------
// One shared player: starting a new clip stops the previous one.
let player = null;

// Plays one pronunciation (a WaniKani recording). Kanji have none, so they have no audio button.
export function playAudio(audio) {
  if (!audio) return;
  try {
    if (!player) player = new Audio();
    player.pause();
    player.src = audio.url;
    const playing = player.play();
    if (playing) playing.catch(() => setMessage('The audio could not be played.', true));
  } catch {
    setMessage('The audio could not be played.', true);
  }
}

// Plays the item's audio in its chosen voice, if it has one.
export function playItemAudio(item) {
  if (item.audios.length) playAudio(item.audios[state.voice.get(item.id) ?? 0]);
}

// ---------- Pop-up menu ----------
// A small menu under a button. entries: [{ label, hint, action }]. Closes on a choice, Esc or a click outside.
let openMenu = null;

export function closeMenu() {
  if (!openMenu) return;
  openMenu.remove();
  openMenu = null;
  document.removeEventListener('pointerdown', onOutside, true);
}

function onOutside(e) {
  if (openMenu && !openMenu.contains(e.target)) closeMenu();
}

export function showMenu(anchor, entries) {
  if (openMenu) {
    closeMenu();
    return;
  }
  const menu = el('div', { class: 'menu', role: 'menu' }, ...entries.map(({ label, hint, action }) => {
    const item = el('button', { type: 'button', class: 'menu-item', role: 'menuitem' },
      el('span', { class: 'menu-label' }, label), hint ? el('span', { class: 'menu-hint' }, hint) : null);
    item.addEventListener('click', () => {
      closeMenu();
      action();
    });
    return item;
  }));
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeMenu();
      anchor.focus();
    }
  });
  document.body.append(menu);
  // Under the button, kept inside the screen.
  const r = anchor.getBoundingClientRect();
  const width = menu.offsetWidth;
  menu.style.top = `${r.bottom + 6}px`;
  menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`;
  openMenu = menu;
  document.addEventListener('pointerdown', onOutside, true);
  menu.querySelector('button').focus();
}
