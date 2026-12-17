// Entry point: the review list, its filters and orders, loading from WaniKani, and the page events.

import {
  LEVEL_MAX, OLD_STORAGE_STATS, PAGE_SIZE, STORAGE_STATS, STORAGE_STUDY, STORAGE_THEME, STORAGE_TOKEN,
} from './config.js';
import { syncCollection, syncStats, loadJapaneseData } from './api.js';
import { answerContent, buildGlyphTile, buildMeta } from './cards.js';
import {
  FILTER_GROUPS, GROUP_BY_KEY, SORTS, buildItems, buildStatsMap, compactAssignment, compactSubject, emptyFilters,
  exportFileName, exportText, filterItems, restoreFilters, shuffle, sortComparator,
} from './model.js';
import { isQuizOpen, quizKey, startQuiz } from './quiz.js';
import { dbClear, loadPrefs, loadStatsCache, readCollection, storageGet, storageRemove, storageSet } from './storage.js';
import {
  discardPausedStudy, isStudyOpen, leaveStudy, pauseStudy, renderResume, resumePausedStudy, startStudy, studyKey,
  toggleTimed,
} from './study.js';
import { el, els, playItemAudio, savePrefs, setMessage, showMenu, state } from './ui.js';

// ---------- Theme: automatic (system), light or dark ----------
const THEME_LABEL = { auto: 'auto', light: 'light', dark: 'dark' };
const THEME_NEXT = { auto: 'light', light: 'dark', dark: 'auto' };
// Inline SVG icons: text symbols such as ◐ render inconsistently across fonts.
const svg = (body) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">${body}</svg>`;
const THEME_ICON = {
  auto: svg('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>'),
  light: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  dark: svg('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>'),
};

function currentTheme() {
  const saved = storageGet(STORAGE_THEME);
  return saved === 'light' || saved === 'dark' ? saved : 'auto';
}

function applyTheme(theme) {
  if (theme === 'auto') {
    delete document.documentElement.dataset.theme;
    storageRemove(STORAGE_THEME);
  } else {
    document.documentElement.dataset.theme = theme;
    storageSet(STORAGE_THEME, theme);
  }
  els.theme.innerHTML = THEME_ICON[theme];
  els.theme.title = `Theme: ${THEME_LABEL[theme]}`;
  els.theme.setAttribute('aria-label', `Theme: ${THEME_LABEL[theme]}`);
}

// ---------- Preferences ----------
function populateLevels() {
  for (const select of [els.levelMin, els.levelMax]) {
    for (let n = 1; n <= LEVEL_MAX; n++) select.append(el('option', { value: n }, n));
  }
  els.levelMax.value = String(LEVEL_MAX);
}

function populateSorts() {
  for (const [value, { label }] of Object.entries(SORTS)) els.sort.append(el('option', { value }, label));
}

function restorePrefs() {
  const prefs = loadPrefs();
  const clampLevel = (n) => String(Math.min(Math.max(n, 1), LEVEL_MAX));
  if (Number.isInteger(prefs.levelMin)) els.levelMin.value = clampLevel(prefs.levelMin);
  if (Number.isInteger(prefs.levelMax)) els.levelMax.value = clampLevel(prefs.levelMax);
  state.filters = restoreFilters(prefs);
  if (typeof prefs.autoplay === 'boolean') els.autoplay.checked = prefs.autoplay;
  if (typeof prefs.timed === 'boolean') state.timed = prefs.timed;
  setCompact(prefs.compact === true);
  if (SORTS[prefs.sort]) els.sort.value = prefs.sort;
  state.reversed = prefs.reversed === true;
  updateSortLabel();
}

function setCompact(on) {
  document.body.classList.toggle('compact', on);
}

// ---------- Export ----------
// Downloads the current view (filters and order applied, every page) as a text file: "Japanese: meanings".
function exportView() {
  const { text, count, skipped } = exportText(state.view);
  if (!count) {
    setMessage('Nothing to export: no item in the list has Japanese text.', true);
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = el('a', { href: url, download: exportFileName() });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  const note = skipped ? ` (${skipped} radical${skipped > 1 ? 's' : ''} without characters left out)` : '';
  setMessage(`Exported ${count.toLocaleString('en-US')} item${count > 1 ? 's' : ''}${note}.`);
}

// ---------- Order ----------
function updateSortLabel() {
  const sort = SORTS[els.sort.value];
  const reversed = state.reversed;
  const label = !sort.keys ? sort.label : reversed ? sort.reversedLabel : sort.label;
  els.sortLabel.textContent = label.replace(/ \(.*\)$/, '');
  const wrapper = els.sort.parentElement;
  wrapper.title = `Order: ${label}`;
  wrapper.classList.toggle('active', els.sort.value !== 'level' || reversed);
  els.reverse.setAttribute('aria-pressed', String(reversed));
  els.reverse.textContent = reversed ? '↑' : '↓';
  els.reverse.title = reversed ? `Reversed: ${label}` : 'Reverse order';
  els.reverse.setAttribute('aria-label', els.reverse.title);
}

// Sorts the filtered list in place by the chosen order.
function sortView() {
  const order = els.sort.value;
  if (order === 'random') shuffle(state.view);
  else state.view.sort(sortComparator(order, state.reversed));
}

// ---------- List ----------
function buildCard(item) {
  // The answer is always laid out, so the card keeps the same height whether it is revealed or not.
  // While hidden, CSS makes it invisible (its buttons cannot be focused) and shows a faint hint instead.
  const answer = el('div', { class: 'answer' }, answerContent(item));
  const card = el('div', {
    class: `card type-${item.type}`,
    role: 'button',
    tabindex: '0',
    'aria-expanded': 'false',
  },
    buildGlyphTile(item),
    el('div', { class: 'card-body' }, buildMeta(item), answer));

  // play: true only for a user click on the card, so re-rendering never starts audio on its own.
  const setRevealed = (on, { play = false } = {}) => {
    if (on) state.revealed.add(item.id);
    else state.revealed.delete(item.id);
    card.classList.toggle('revealed', on);
    card.setAttribute('aria-expanded', String(on));
    if (on && play && els.autoplay.checked) playItemAudio(item);
  };
  const toggle = () => {
    setRevealed(!state.revealed.has(item.id), { play: true });
    updateRevealedCount();
  };

  card.addEventListener('click', toggle);
  card.addEventListener('keydown', (e) => {
    // Ignore keys pressed on the audio buttons inside the card.
    if (e.target !== card) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggle();
    }
  });

  setRevealed(state.revealed.has(item.id));
  return el('li', {}, card);
}

// Renders only the current page (PAGE_SIZE items) of the filtered view.
function renderList() {
  const total = state.view.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  state.page = Math.min(Math.max(state.page, 0), pages - 1);
  const start = state.page * PAGE_SIZE;
  const slice = state.view.slice(start, start + PAGE_SIZE);

  els.list.replaceChildren(...slice.map(buildCard));
  updateRevealedCount();
  const n = (x) => x.toLocaleString('en-US');
  // With several pages, wide screens show the range; phones show only the total (the pager shows the page).
  if (!total) els.count.textContent = 'No items match these filters';
  else if (pages > 1) {
    els.count.replaceChildren(
      el('span', { class: 'count-range' }, `${n(start + 1)}–${n(start + slice.length)} of `),
      n(total),
      el('span', { class: 'count-unit' }, ' items'));
  } else els.count.textContent = `${n(total)} item${total > 1 ? 's' : ''}`;
  els.study.disabled = total === 0;
  els.pager.hidden = pages <= 1;
  els.pageLabel.textContent = `Page ${state.page + 1} of ${pages}`;
  els.prevPage.disabled = state.page === 0;
  els.nextPage.disabled = state.page >= pages - 1;
  els.results.hidden = false;
}

// Thin progress bar under the toolbar; the eye button shows or hides all depending on it.
function updateRevealedCount() {
  const total = state.view.length;
  const revealed = state.view.reduce((n, item) => n + (state.revealed.has(item.id) ? 1 : 0), 0);
  els.revealedBar.style.width = total ? `${(100 * revealed) / total}%` : '0';
  const bar = els.revealedBar.parentElement;
  bar.setAttribute('aria-valuemax', String(total));
  bar.setAttribute('aria-valuenow', String(revealed));
  bar.title = `${revealed} / ${total} revealed`;
  const allShown = total > 0 && revealed === total;
  els.toggleAll.textContent = allShown ? '○' : '◉';
  els.toggleAll.title = allShown ? 'Hide all answers' : 'Show all answers';
  els.toggleAll.setAttribute('aria-label', els.toggleAll.title);
}

function setAllRevealed(on) {
  for (const item of state.view) {
    if (on) state.revealed.add(item.id);
    else state.revealed.delete(item.id);
  }
  renderList();
}

// The shuffle button switches to the random order and draws a new one each time.
function shuffleView() {
  els.sort.value = 'random';
  state.reversed = false;
  updateSortLabel();
  savePrefs();
  sortView();
  state.page = 0;
  renderList();
}

// ---------- Filters ----------
const hasActiveFilters = () => FILTER_GROUPS.some((g) => state.filters[g.key].size > 0);

// One-line summary of the filters, shown when the filter panel is collapsed.
function updateFiltersSummary() {
  const levels = els.levelMin.value === els.levelMax.value
    ? `Level ${els.levelMin.value}`
    : `Levels ${els.levelMin.value}–${els.levelMax.value}`;
  const parts = [levels];
  for (const group of FILTER_GROUPS) {
    const selected = state.filters[group.key];
    if (!selected.size) continue;
    // Labels in the order of the chips, not of the clicks.
    const labels = group.options.filter(([value]) => selected.has(value)).map(([, label]) => label);
    parts.push(group.summary ? group.summary(labels) : labels.join(' + '));
  }
  if (parts.length === 1) parts.push('No filter');
  els.filtersSummary.textContent = parts.join(' · ');
  els.clearFilters.hidden = !hasActiveFilters();
}

function toggleChip(group, value) {
  const selected = state.filters[group.key];
  if (selected.has(value)) selected.delete(value);
  else selected.add(value);
  savePrefs();
  applyFilters();
}

// Chips of one group. counts: Map value -> number of items this chip matches within the other groups,
// or undefined before the data is loaded.
function buildChips(group, counts, { quick = false } = {}) {
  const selected = state.filters[group.key];
  return group.options.map(([value, fullLabel]) => {
    const label = (quick && group.quickLabels?.[value]) || fullLabel;
    const on = selected.has(value);
    const count = counts?.get(value);
    const button = el('button', {
      type: 'button',
      class: `quick${on ? ' active' : ''}${count === 0 && !on ? ' empty' : ''}`,
      'aria-pressed': String(on),
    }, label, count === undefined ? null : el('span', { class: 'quick-count' }, count));
    button.addEventListener('click', () => toggleChip(group, value));
    return button;
  });
}

// The filter panel: one row of chips per group, built once; the chips are refreshed by renderChips.
const groupRows = new Map();
function buildFilterGroups() {
  for (const group of FILTER_GROUPS) {
    const chips = el('div', { class: 'chips', role: 'group', 'aria-label': group.label });
    els.filterGroups.append(el('fieldset', { class: 'filter-group' },
      el('legend', {}, group.label),
      chips,
      group.hint ? el('small', { class: 'hint' }, group.hint) : null));
    groupRows.set(group.key, chips);
  }
}

function renderChips(counts) {
  for (const group of FILTER_GROUPS) {
    groupRows.get(group.key).replaceChildren(...buildChips(group, counts?.get(group.key)));
  }
  // Quick filters above the list: the same chips as the panel, for the groups used most.
  const quick = [[els.quickTypes, 'types'], [els.quickMistakes, 'mistakes'], [els.quickJlpt, 'jlpt']];
  for (const [row, key] of quick) row.replaceChildren(...buildChips(GROUP_BY_KEY[key], counts?.get(key), { quick: true }));
  // After layout: the list (and this row) may only just have been shown.
  requestAnimationFrame(updateQuickRowFade);
}

// When the quick filters scroll sideways (phones), a fade at an edge shows that more chips are there.
function updateQuickRowFade() {
  const row = els.quickRow;
  const more = row.scrollWidth - row.clientWidth;
  row.classList.toggle('fade-end', more > 1 && row.scrollLeft < more - 1);
  row.classList.toggle('fade-start', row.scrollLeft > 1);
}

function applyFilters({ keepPage = false } = {}) {
  const { view, counts } = filterItems(state.items, state.filters, {
    levelMin: Number(els.levelMin.value),
    levelMax: Number(els.levelMax.value),
  });
  state.view = view;
  sortView();
  if (!keepPage) state.page = 0;
  renderChips(counts);
  updateFiltersSummary();
  renderList();
}

// ---------- Loading ----------
function setBusy(busy) {
  els.filtersForm.querySelector('button[type="submit"]').disabled = busy;
}

function setItems() {
  const { subjects, assignments, japanese } = state.raw;
  state.items = buildItems(subjects, assignments, state.stats, japanese);
  state.byId = new Map(state.items.map((item) => [item.id, item]));
}

const onRateLimit = (seconds) => setMessage(`WaniKani rate limit reached, retrying in ${seconds}s…`);

async function load() {
  const token = storageGet(STORAGE_TOKEN);
  if (!token) {
    showLogin();
    return;
  }

  setBusy(true);
  // 1. Show the list at once from what is already known (memory or local cache).
  let shown = false;
  let cachedSubjects = null;
  let cachedAssignments = null;
  if (!state.raw) {
    [cachedSubjects, cachedAssignments] = await Promise.all([readCollection('subjects'), readCollection('assignments')]);
    if (cachedSubjects && cachedAssignments) {
      state.raw = { subjects: cachedSubjects.records, assignments: cachedAssignments.records, japanese: await loadJapaneseData() };
      state.stats = buildStatsMap(loadStatsCache());
    }
  }
  if (state.raw) {
    setItems();
    applyFilters();
    els.filtersPanel.open = false;
    shown = true;
    setMessage('Checking WaniKani for updates…');
  } else {
    setMessage('Loading from WaniKani (first time: this can take a minute)…');
  }

  // 2. Fetch only what changed since the last sync, and redraw if anything did.
  try {
    const [subjects, assignments, stats, japanese] = await Promise.all([
      syncCollection('subjects', 'subjects', token, compactSubject, (raw) => raw.id, cachedSubjects, onRateLimit),
      syncCollection('assignments', 'assignments', token, compactAssignment, (raw) => raw.data.subject_id, cachedAssignments, onRateLimit),
      syncStats(token, onRateLimit),
      loadJapaneseData(),
    ]);
    state.raw = { subjects: subjects.records, assignments: assignments.records, japanese };
    state.stats = buildStatsMap(stats.cache);
    if (!shown || subjects.changed || assignments.changed || stats.changed) {
      setItems();
      // Keep the current page when the list was already on screen.
      applyFilters({ keepPage: shown });
      els.filtersPanel.open = false;
    }
    setMessage(japanese ? '' : 'The JLPT, frequency and grade data could not be loaded: those filters match nothing.', !japanese);
  } catch (err) {
    const text = err.message || 'Unknown error.';
    if (shown && !navigator.onLine) setMessage('Offline: showing the data saved in this browser.');
    else setMessage(shown ? `Could not update from WaniKani (${text}) Showing saved data.` : text, true);
  } finally {
    setBusy(false);
  }
}

// ---------- Screens ----------
function showLogin() {
  els.login.hidden = false;
  els.filters.hidden = true;
  els.results.hidden = true;
  els.logout.hidden = true;
  els.token.focus();
}

function showApp() {
  els.login.hidden = true;
  els.filters.hidden = false;
  els.logout.hidden = false;
}

// ---------- Events ----------
els.loginForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const token = els.token.value.trim();
  if (!token) return;
  storageSet(STORAGE_TOKEN, token);
  els.token.value = '';
  showApp();
  load();
});

els.logout.addEventListener('click', () => {
  // The token, the statistics and the cache belong to the account: remove them all.
  storageRemove(STORAGE_TOKEN);
  storageRemove(STORAGE_STATS);
  OLD_STORAGE_STATS.forEach(storageRemove);
  storageRemove(STORAGE_STUDY);
  renderResume();
  dbClear();
  Object.assign(state, { raw: null, stats: new Map(), items: [], byId: new Map(), view: [], page: 0 });
  state.revealed.clear();
  els.list.replaceChildren();
  setMessage('');
  showLogin();
});

// The button only refreshes from WaniKani: every filter applies as soon as it changes.
els.filtersForm.addEventListener('submit', (e) => {
  e.preventDefault();
  load();
});

const onFiltersChanged = () => {
  savePrefs();
  if (state.raw) applyFilters();
  else {
    renderChips(null);
    updateFiltersSummary();
  }
};

els.levelMin.addEventListener('change', () => {
  if (Number(els.levelMin.value) > Number(els.levelMax.value)) els.levelMax.value = els.levelMin.value;
  onFiltersChanged();
});

els.levelMax.addEventListener('change', () => {
  if (Number(els.levelMax.value) < Number(els.levelMin.value)) els.levelMin.value = els.levelMax.value;
  onFiltersChanged();
});

els.clearFilters.addEventListener('click', () => {
  state.filters = emptyFilters();
  onFiltersChanged();
});

els.autoplay.addEventListener('change', savePrefs);

// The quick filters scroll sideways when they do not fit: a mouse wheel scrolls them too.
els.quickRow.addEventListener('scroll', updateQuickRowFade, { passive: true });
window.addEventListener('resize', updateQuickRowFade);
els.quickRow.addEventListener('wheel', (e) => {
  const row = els.quickRow;
  if (row.scrollWidth <= row.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  e.preventDefault();
  row.scrollLeft += e.deltaY;
}, { passive: false });
els.studyTimed.addEventListener('click', toggleTimed);

const goToPage = (delta) => {
  state.page += delta;
  renderList();
  window.scrollTo({ top: 0, behavior: 'smooth' });
};
els.prevPage.addEventListener('click', () => goToPage(-1));
els.nextPage.addEventListener('click', () => goToPage(1));

els.theme.addEventListener('click', () => applyTheme(THEME_NEXT[currentTheme()]));

els.shuffle.addEventListener('click', shuffleView);
els.reverse.addEventListener('click', () => {
  state.reversed = !state.reversed;
  updateSortLabel();
  savePrefs();
  if (!state.raw) return;
  if (els.sort.value === 'random') {
    // A random order is not drawn again: the current one is turned around.
    state.view.reverse();
    state.page = 0;
    renderList();
  } else {
    applyFilters();
  }
  window.scrollTo({ top: 0 });
});

els.sort.addEventListener('change', () => {
  // A new order starts in its natural direction.
  state.reversed = false;
  updateSortLabel();
  savePrefs();
  if (!state.raw) return;
  applyFilters();
  window.scrollTo({ top: 0 });
});
els.toggleAll.addEventListener('click', () => {
  setAllRevealed(!(state.view.length && state.view.every((item) => state.revealed.has(item.id))));
});
// More: compact view and export, in a menu to keep the toolbar on one line on phones.
els.more.addEventListener('click', () => {
  const compact = document.body.classList.contains('compact');
  showMenu(els.more, [
    {
      label: compact ? 'Comfortable view' : 'Compact view',
      hint: compact ? 'Back to the full cards' : 'One short row per card',
      action: () => {
        setCompact(!compact);
        savePrefs();
      },
    },
    {
      label: 'Export list as text',
      hint: `${state.view.length.toLocaleString('en-US')} items, in this order: “Japanese: meaning”`,
      action: exportView,
    },
  ]);
});
// Two ways to go through the list: Japanese → meaning (study) or meaning → Japanese (recall quiz).
els.study.addEventListener('click', () => showMenu(els.study, [
  { label: 'Study', hint: 'Japanese → meaning, you grade yourself', action: () => startStudy(state.view) },
  { label: 'Recall quiz', hint: 'Meaning → Japanese, pick among 4 look-alikes', action: () => startQuiz(state.view) },
]));
els.studyClose.addEventListener('click', leaveStudy);
els.studyPause.addEventListener('click', pauseStudy);
els.resumeContinue.addEventListener('click', resumePausedStudy);
els.resumeDiscard.addEventListener('click', discardPausedStudy);

// ---------- Keyboard ----------
// Up/Down (or k/j) move between cards; Space/Enter on a card reveals it (handled on the card).
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (isStudyOpen()) {
    studyKey(e);
    return;
  }
  if (isQuizOpen()) {
    quizKey(e);
    return;
  }
  if (e.target.closest?.('input, select, textarea, summary')) return;
  const down = e.key === 'ArrowDown' || e.key === 'j';
  const up = e.key === 'ArrowUp' || e.key === 'k';
  if (!down && !up) return;
  const cards = [...els.list.querySelectorAll('.card')];
  if (!cards.length) return;
  const index = cards.indexOf(document.activeElement?.closest?.('.card'));
  const next = index === -1 ? (down ? 0 : cards.length - 1) : index + (down ? 1 : -1);
  if (next < 0 || next >= cards.length) return;
  e.preventDefault();
  cards[next].focus({ preventScroll: true });
  cards[next].scrollIntoView({ block: 'nearest' });
});

// ---------- Startup ----------
function init() {
  OLD_STORAGE_STATS.forEach(storageRemove);
  applyTheme(currentTheme());
  populateLevels();
  populateSorts();
  buildFilterGroups();
  restorePrefs();
  renderChips(null);
  updateFiltersSummary();
  renderResume();
  if (storageGet(STORAGE_TOKEN)) {
    showApp();
    load();
  } else {
    showLogin();
  }
  // Offline support and installation (PWA). Not on file:// or http:// other than localhost, where browsers refuse it.
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* the app works without it */ });
  }
}

init();
