// Study mode: one card at a time over a copy of the current list, in its current order. The answers
// ("knew it" / "didn't know") only live for the session: at the end, the missed cards can be studied again.

import { STORAGE_STUDY, TIMED_LIMIT_MS } from './config.js';
import { answerContent, buildGlyphTile, buildMeta, buildStaticCard } from './cards.js';
import { formatAverage, formatDuration, projectionText } from './model.js';
import { storageGet, storageRemove, storageSet } from './storage.js';
import { el, els, playItemAudio, savePrefs, setMessage, state } from './ui.js';

// stopped: the session was left before the end; its results are shown for the cards answered so far.
// answered: cards answered so far, over all the sittings of a paused study (knew + missed.length).
// size: cards in the study (answered + still to come). all: the full list, to start again (null after a resume).
// activeMs: time of the answered cards. cardMs / cardStart: the clock of the card on screen.
// state.timed: each card has TIMED_LIMIT_MS on the card clock; past that, it counts as missed and the study moves on.
// timedOut: how many of the missed cards ran out of time.
const study = {
  items: [], index: 0, revealed: false, missed: [], knew: 0, answered: 0, stopped: false, size: 0, all: null,
  activeMs: 0, cardMs: 0, cardStart: null, timedOut: 0,
};
const studyDone = () => study.stopped || study.index >= study.items.length;
const cardElapsed = () => study.cardMs + (study.cardStart === null ? 0 : performance.now() - study.cardStart);

export const isStudyOpen = () => !els.studyView.hidden;

// Ticks while a timed card is on screen: shows the countdown, and moves on when the time is up.
setInterval(() => {
  if (!state.timed || studyDone() || study.cardStart === null) {
    els.studyTimer.textContent = '';
    return;
  }
  const left = TIMED_LIMIT_MS - cardElapsed();
  if (left <= 0) {
    study.timedOut += 1;
    answerStudy(false);
    return;
  }
  els.studyTimer.textContent = `${Math.ceil(left / 1000)} s`;
  els.studyTimer.classList.toggle('urgent', left <= 3000);
}, 100);

// The clock runs only while a card is on screen and the tab is visible.
function clockStart() {
  if (study.cardStart === null && !studyDone() && isStudyOpen() && !document.hidden) study.cardStart = performance.now();
}
function clockStop() {
  if (study.cardStart !== null) {
    study.cardMs += performance.now() - study.cardStart;
    study.cardStart = null;
  }
}
// A card left without an answer (pause, stop, close) is not counted: it comes back later.
function clockDiscard() {
  clockStop();
  study.cardMs = 0;
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clockStop();
  else clockStart();
});

export function startStudy(items) {
  if (!items.length) return;
  // The timed choice is kept from the last study: it is set from the study view.
  Object.assign(study, {
    items: [...items], all: [...items], index: 0, revealed: false, missed: [], knew: 0, answered: 0, stopped: false,
    size: items.length, activeMs: 0, cardMs: 0, cardStart: null, timedOut: 0,
  });
  showStudyView();
}

function showStudyView() {
  els.studyView.hidden = false;
  document.body.classList.add('studying');
  renderStudy();
  clockStart();
  // Keys go to the study view, not to the list behind it.
  els.studyView.focus();
}

// ✕ or Esc during a session: show the results so far if any card was answered; on the results, close.
export function leaveStudy() {
  if (!studyDone() && study.index > 0) {
    clockDiscard();
    study.stopped = true;
    renderStudy();
    els.studyView.focus();
  } else {
    closeStudy();
  }
}

function closeStudy() {
  clockDiscard();
  els.studyView.hidden = true;
  document.body.classList.remove('studying');
  els.study.focus();
}

// ---------- Paused study: saved in this browser, one at a time ----------
// Only ids and counters are stored: the cards come from the list as it is when the study is resumed.
function readPausedStudy() {
  try {
    const saved = JSON.parse(storageGet(STORAGE_STUDY) || 'null');
    return saved?.version === 1 && Array.isArray(saved.remaining) ? saved : null;
  } catch { return null; }
}

export function pauseStudy() {
  if (study.index >= study.items.length) return;
  clockDiscard();
  storageSet(STORAGE_STUDY, JSON.stringify({
    version: 1,
    savedAt: Date.now(),
    size: study.size,
    answered: study.answered,
    knew: study.knew,
    activeMs: study.activeMs,
    missed: study.missed.map((item) => item.id),
    remaining: study.items.slice(study.index).map((item) => item.id),
    timedOut: study.timedOut,
  }));
  closeStudy();
  renderResume();
  if (!readPausedStudy()) setMessage('The study could not be saved: browser storage is unavailable.', true);
}

export function resumePausedStudy() {
  const saved = readPausedStudy();
  if (!saved) return;
  const remaining = saved.remaining.map((id) => state.byId.get(id)).filter(Boolean);
  const missed = saved.missed.map((id) => state.byId.get(id)).filter(Boolean);
  storageRemove(STORAGE_STUDY);
  renderResume();
  if (!remaining.length) {
    setMessage('The paused study has no cards left.');
    return;
  }
  Object.assign(study, {
    items: remaining, all: null, index: 0, revealed: false, missed, knew: saved.knew, answered: saved.answered,
    stopped: false, size: saved.answered + remaining.length, activeMs: saved.activeMs, cardMs: 0, cardStart: null,
    timedOut: saved.timedOut ?? 0,
  });
  showStudyView();
}

export function discardPausedStudy() {
  storageRemove(STORAGE_STUDY);
  renderResume();
}

// Shows the paused study above the list, with what is left and the projected time at its pace.
export function renderResume() {
  const saved = readPausedStudy();
  els.resume.hidden = !saved;
  if (!saved) return;
  const left = saved.remaining.length;
  const pace = saved.answered ? projectionText(saved.activeMs, saved.answered, left) : '';
  els.resumeText.textContent = `Study paused: ${saved.answered} of ${saved.size} cards done, ${left} left${pace ? ` (${pace})` : ''}.`;
}

// The timed choice lives in the study view and is remembered in the preferences. Turning it on starts
// the countdown of the card on screen from 10 s.
export function toggleTimed() {
  state.timed = !state.timed;
  if (state.timed && study.cardStart !== null) {
    study.cardMs = 0;
    study.cardStart = performance.now();
  }
  savePrefs();
  renderStudy();
  // Keeps Space on the card, not on this button.
  els.studyView.focus();
}

export function statBlock(value, label) {
  return el('div', { class: 'stat' }, el('span', { class: 'stat-value' }, value), el('span', { class: 'stat-label' }, label));
}

export function studyButton(label, key, onClick, cls = '') {
  const button = el('button', { type: 'button', class: cls }, label, el('kbd', {}, key));
  button.addEventListener('click', onClick);
  return button;
}

function renderStudy() {
  els.studyBar.style.width = `${(100 * study.answered) / study.size}%`;
  els.studyPause.hidden = studyDone();
  els.studyTimer.hidden = studyDone() || !state.timed;
  els.studyTimed.hidden = studyDone();
  els.studyTimed.setAttribute('aria-pressed', String(state.timed));
  if (studyDone()) {
    const left = study.size - study.answered;
    const average = study.answered ? study.activeMs / study.answered : 0;
    els.studyProgress.textContent = study.stopped
      ? `Stopped after ${study.answered} of ${study.size} cards`
      : `Done: ${study.size} card${study.size > 1 ? 's' : ''}`;
    els.studyStage.replaceChildren(el('div', { class: 'study-summary' },
      el('div', { class: 'study-score' }, `${study.knew} / ${study.answered}`),
      el('p', {}, study.missed.length
        ? `${study.missed.length} missed${study.timedOut ? ` (${study.timedOut} out of time)` : ''}:`
        : 'You knew them all.'),
      el('div', { class: 'study-stats' },
        statBlock(formatDuration(study.activeMs), 'Total time'),
        statBlock(study.answered ? formatAverage(average) : '–', 'Average per card'),
        study.stopped && left > 0 && study.answered
          ? statBlock(`≈ ${formatDuration(average * left)}`, `Projected for the ${left} cards left`)
          : null),
      study.missed.length ? el('ol', { class: 'list study-missed' }, ...study.missed.map(buildStaticCard)) : null));
    const missed = [...study.missed];
    els.studyButtons.replaceChildren(...[
      missed.length ? studyButton(`Retry ${missed.length} missed`, 'Space', () => startStudy(missed), 'primary') : null,
      study.stopped && left > 0 ? studyButton('Continue later', 'P', pauseStudy) : null,
      study.all ? studyButton('Start again', 'R', () => startStudy(study.all)) : null,
      studyButton('Close', 'Esc', closeStudy),
    ].filter(Boolean));
    return;
  }
  const item = study.items[study.index];
  els.studyProgress.textContent = `${study.answered + 1} / ${study.size}`;
  if (state.timed) els.studyTimer.textContent = `${TIMED_LIMIT_MS / 1000} s`;
  const card = el('div', { class: `study-card type-${item.type}${study.revealed ? ' revealed' : ''}` },
    buildGlyphTile(item),
    el('div', { class: 'study-answer' }, buildMeta(item), answerContent(item)));
  card.addEventListener('click', (e) => {
    if (!study.revealed && !e.target.closest('button')) revealStudy();
  });
  els.studyStage.replaceChildren(card);
  els.studyButtons.replaceChildren(...(study.revealed
    ? [studyButton('Didn’t know', '1', () => answerStudy(false), 'miss'),
      studyButton('Knew it', '2', () => answerStudy(true), 'knew')]
    : [studyButton('Show answer', 'Space', revealStudy, 'primary')]));
}

function revealStudy() {
  study.revealed = true;
  renderStudy();
  els.studyView.focus();
  if (els.autoplay.checked) playItemAudio(study.items[study.index]);
}

function answerStudy(knew) {
  const item = study.items[study.index];
  clockStop();
  study.activeMs += study.cardMs;
  study.cardMs = 0;
  study.answered += 1;
  if (knew) study.knew += 1;
  else study.missed.push(item);
  study.index += 1;
  study.revealed = false;
  renderStudy();
  clockStart();
  els.studyView.focus();
}

export function studyKey(e) {
  const done = studyDone();
  let handled = true;
  if (e.key === 'Escape') leaveStudy();
  // Space/Enter on a focused study button presses that button.
  else if (e.target.closest?.('#study-view button') && (e.key === ' ' || e.key === 'Enter')) handled = false;
  else if ((e.key === 'p' || e.key === 'P') && study.index < study.items.length) pauseStudy();
  else if ((e.key === 't' || e.key === 'T') && !done) toggleTimed();
  else if (done && (e.key === ' ' || e.key === 'Enter') && study.missed.length) startStudy([...study.missed]);
  else if (done && (e.key === 'r' || e.key === 'R') && study.all) startStudy(study.all);
  // Before the answer is shown, the answer keys (←/→, 1/2) also just show it; pressed again, they answer.
  else if (!done && !study.revealed && [' ', 'Enter', 'ArrowLeft', 'ArrowRight', '1', '2'].includes(e.key)) revealStudy();
  else if (!done && study.revealed && (e.key === '1' || e.key === 'ArrowLeft')) answerStudy(false);
  else if (!done && study.revealed && (e.key === '2' || e.key === 'ArrowRight')) answerStudy(true);
  else handled = false;
  if (handled) e.preventDefault();
}
