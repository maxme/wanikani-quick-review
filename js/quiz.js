// Recall quiz: the other way round from the study mode. It shows the meaning and four Japanese choices;
// you pick the right one (1-4). The look-alike kanji are used as wrong choices, so it trains exactly the
// confusions. After each answer, every choice shows its meaning and reading, and the right one plays its audio.
// Unlike the study mode, the score is not self-graded: the choice is right or wrong.

import { TYPE_LABEL } from './config.js';
import { buildGlyph, buildStaticCard, primaryMeaning, primaryReading } from './cards.js';
import { pickChoices } from './model.js';
import { el, els as shared, playItemAudio, state } from './ui.js';
import { studyButton } from './study.js';

const $ = (sel) => document.querySelector(sel);
const els = {
  view: $('#quiz-view'),
  progress: $('#quiz-progress'),
  bar: $('#quiz-bar'),
  stage: $('#quiz-stage'),
  buttons: $('#quiz-buttons'),
  close: $('#quiz-close'),
};

// missed: [{ item, chose }] where chose is the wrong item picked, or null for "Don't know".
const quiz = { items: [], all: [], index: 0, choices: [], picked: null, missed: [], right: 0, answered: 0, stopped: false };
const quizDone = () => quiz.stopped || quiz.index >= quiz.items.length;

export const isQuizOpen = () => !els.view.hidden;

export function startQuiz(items) {
  if (!items.length) return;
  Object.assign(quiz, { items: [...items], all: [...items], index: 0, picked: null, missed: [], right: 0, answered: 0, stopped: false });
  prepareCard();
  els.view.hidden = false;
  document.body.classList.add('studying');
  render();
  els.view.focus();
}

function prepareCard() {
  quiz.picked = null;
  const item = quiz.items[quiz.index];
  quiz.choices = item ? pickChoices(item, state.items, state.byId) : [];
}

// ✕ or Esc: the results so far when some cards were answered; on the results (or before any answer), close.
function leaveQuiz() {
  if (!quizDone() && quiz.answered > 0) {
    quiz.stopped = true;
    render();
    els.view.focus();
  } else {
    closeQuiz();
  }
}

function closeQuiz() {
  els.view.hidden = true;
  document.body.classList.remove('studying');
  shared.study.focus();
}

function pick(index) {
  if (quiz.picked !== null || quizDone()) return;
  const item = quiz.items[quiz.index];
  // index -1: "Don't know".
  quiz.picked = index;
  const chose = index >= 0 ? quiz.choices[index] : null;
  quiz.answered += 1;
  if (chose === item) quiz.right += 1;
  else quiz.missed.push({ item, chose });
  if (shared.autoplay.checked) playItemAudio(item);
  render();
  els.view.focus();
}

function next() {
  if (quiz.picked === null) return;
  quiz.index += 1;
  prepareCard();
  render();
  els.view.focus();
}

function renderChoice(choice, i, item) {
  const answered = quiz.picked !== null;
  const isRight = choice === item;
  const cls = ['quiz-choice', `type-${choice.type}`];
  if (answered && isRight) cls.push('right');
  if (answered && quiz.picked === i && !isRight) cls.push('wrong');
  const button = el('button', {
    type: 'button',
    class: cls.join(' '),
    'aria-label': answered ? `${choice.glyph ?? ''} ${primaryMeaning(choice)}` : `Choice ${i + 1}`,
  },
    el('kbd', {}, i + 1),
    el('span', { class: 'quiz-glyph' }, buildGlyph(choice)),
    // Once answered, each choice says what it is: the confusions become visible.
    answered ? el('span', { class: 'quiz-choice-answer' },
      el('span', { class: 'quiz-choice-meaning' }, primaryMeaning(choice)),
      choice.readings.length ? el('span', { class: 'quiz-choice-reading', lang: 'ja' }, primaryReading(choice)) : null) : null);
  if (!answered) button.addEventListener('click', () => pick(i));
  return button;
}

function renderSummary() {
  const total = quiz.answered;
  els.progress.textContent = quiz.stopped ? `Stopped after ${total} of ${quiz.items.length}` : `Done: ${total} cards`;
  els.bar.style.width = '100%';
  const missedRows = quiz.missed.map(({ item, chose }) => {
    const row = buildStaticCard(item);
    row.append(el('p', { class: 'quiz-chose' }, ...(chose
      ? ['You chose ', el('span', { lang: 'ja' }, chose.glyph ?? ''), ` (${primaryMeaning(chose)})`]
      : ['You did not know'])));
    return row;
  });
  els.stage.replaceChildren(el('div', { class: 'study-summary' },
    el('div', { class: 'study-score' }, `${quiz.right} / ${total}`),
    el('p', {}, quiz.missed.length ? `${quiz.missed.length} missed:` : total ? 'All right.' : 'No card answered.'),
    quiz.missed.length ? el('ol', { class: 'list study-missed' }, ...missedRows) : null));
  const missed = quiz.missed.map((m) => m.item);
  els.buttons.replaceChildren(...[
    missed.length ? studyButton(`Retry ${missed.length} missed`, 'Space', () => startQuiz(missed), 'primary') : null,
    studyButton('Start again', 'R', () => startQuiz(quiz.all)),
    studyButton('Close', 'Esc', closeQuiz),
  ].filter(Boolean));
}

function render() {
  if (quizDone()) {
    renderSummary();
    return;
  }
  const item = quiz.items[quiz.index];
  els.progress.textContent = `${quiz.index + 1} / ${quiz.items.length}`;
  els.bar.style.width = `${(100 * quiz.answered) / quiz.items.length}%`;
  const others = item.meanings.filter((m) => !m.primary).map((m) => m.text);
  const prompt = el('div', { class: `quiz-prompt type-${item.type}` },
    el('div', { class: 'quiz-kind' }, `${TYPE_LABEL[item.type]} · Lvl ${item.level}`),
    el('div', { class: 'quiz-meaning' }, primaryMeaning(item)),
    others.length ? el('div', { class: 'quiz-others' }, others.join(', ')) : null);
  const choices = el('div', { class: 'quiz-choices' }, ...quiz.choices.map((c, i) => renderChoice(c, i, item)));
  els.stage.replaceChildren(el('div', { class: 'quiz-card' }, prompt, choices));
  els.buttons.replaceChildren(quiz.picked === null
    ? studyButton('Don’t know', '0', () => pick(-1))
    : studyButton('Next', 'Space', next, 'primary'));
}

export function quizKey(e) {
  let handled = true;
  const done = quizDone();
  if (e.key === 'Escape') leaveQuiz();
  else if (e.target.closest?.('#quiz-view button') && (e.key === ' ' || e.key === 'Enter')) handled = false;
  else if (done && (e.key === ' ' || e.key === 'Enter') && quiz.missed.length) startQuiz(quiz.missed.map((m) => m.item));
  else if (done && (e.key === 'r' || e.key === 'R')) startQuiz(quiz.all);
  else if (!done && quiz.picked === null && /^[1-9]$/.test(e.key) && Number(e.key) <= quiz.choices.length) pick(Number(e.key) - 1);
  else if (!done && quiz.picked === null && e.key === '0') pick(-1);
  else if (!done && quiz.picked !== null && [' ', 'Enter', 'ArrowRight'].includes(e.key)) next();
  else handled = false;
  if (handled) e.preventDefault();
}

els.close.addEventListener('click', leaveQuiz);
