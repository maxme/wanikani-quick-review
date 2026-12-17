// Building blocks of a card: the Japanese tile, the meta line and the answer (meanings, readings, audio,
// look-alike kanji). Used by the list, the study mode and the recall quiz.

import { SRS_LABEL, TYPE_LABEL } from './config.js';
import { kakehashiUrl } from './model.js';
import { el, playAudio, state } from './ui.js';

export function buildGlyph(item) {
  if (item.image) {
    return el('img', { src: item.image, alt: TYPE_LABEL[item.type], loading: 'lazy' });
  }
  return el('span', { class: 'glyph', lang: 'ja' }, item.glyph ?? '');
}

export function buildGlyphTile(item) {
  return el('div', { class: 'glyph-tile', title: TYPE_LABEL[item.type] }, buildGlyph(item));
}

function joinSpans(entries, separator) {
  const parts = [];
  entries.forEach((entry, i) => {
    if (i > 0) parts.push(separator);
    parts.push(el('span', { class: entry.primary ? 'primary' : 'secondary' }, entry.text));
  });
  return parts;
}

// Small round audio buttons shown at the end of the reading line.
function buildAudioButtons(item, voiceIndex, handlers) {
  const audio = item.audios[voiceIndex];
  const play = el('button', {
    type: 'button',
    class: 'audio-btn play-btn',
    title: `Play (${audio.voice})`,
    'aria-label': `Play pronunciation (${audio.voice})`,
  }, '▶');
  play.addEventListener('click', (e) => {
    e.stopPropagation();
    handlers.onPlay();
  });
  const buttons = [play];
  if (item.audios.length > 1) {
    const other = el('button', {
      type: 'button',
      class: 'audio-btn',
      title: 'Hear another voice',
      'aria-label': 'Hear another voice',
    }, '⇄');
    other.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onSwitch();
    });
    buttons.push(other);
  }
  return el('span', { class: 'audio' }, ...buttons);
}

export function readingsLine(item) {
  const groups = [];
  item.readings.forEach((group, i) => {
    if (i > 0) groups.push(el('span', { class: 'sep' }, '·'));
    groups.push(
      group.label ? el('span', { class: 'label' }, group.label) : null,
      el('span', { class: 'jp', lang: 'ja' }, ...joinSpans(group.items, '、')),
    );
  });
  return el('div', { class: 'readings' }, ...groups);
}

const primaryText = (list) => (list.find((x) => x.primary) ?? list[0])?.text ?? '';
export const primaryMeaning = (item) => primaryText(item.meanings);
export const primaryReading = (item) => primaryText(item.readings.flatMap((g) => g.items));

// The look-alike kanji WaniKani lists for a kanji, as items (those hidden or unknown are skipped).
export function similarItems(item) {
  return (item.similar ?? []).map((id) => state.byId.get(id)).filter(Boolean);
}

// "Looks like: 末 end · 未 not yet". Each one says its reading in its tooltip.
function similarLine(item) {
  const similar = similarItems(item);
  if (!similar.length) return null;
  const entries = [];
  similar.forEach((other, i) => {
    if (i > 0) entries.push(el('span', { class: 'sep' }, '·'));
    entries.push(el('span', { class: 'similar-item', title: `${other.glyph} ${primaryReading(other)}: ${primaryMeaning(other)}` },
      el('span', { class: 'jp', lang: 'ja' }, other.glyph), ' ', primaryMeaning(other)));
  });
  return el('div', { class: 'similar-line' }, el('span', { class: 'label' }, 'Looks like'), ...entries);
}

// Compact answer: one line for the meanings, one for the readings (with the audio buttons), and for kanji
// that have some, one for the look-alike kanji.
function buildAnswer(item, voiceIndex, handlers) {
  const meaningText = item.meanings.map((m) => m.text).join(', ');
  const nodes = [el('div', { class: 'meanings', title: meaningText }, ...joinSpans(item.meanings, ', '))];
  if (item.readings.length) {
    // Only vocabulary has WaniKani recordings.
    nodes.push(el('div', { class: 'reading-line' },
      readingsLine(item),
      item.audios.length ? buildAudioButtons(item, voiceIndex, handlers) : null));
  }
  nodes.push(similarLine(item));
  return nodes.filter(Boolean);
}

// The answer of an item in a container that redraws itself when the voice is switched.
export function answerContent(item) {
  const content = el('div', { class: 'answer-content' });
  const voice = () => state.voice.get(item.id) ?? 0;
  const render = () => content.replaceChildren(...buildAnswer(item, voice(), {
    onPlay: () => playAudio(item.audios[voice()]),
    onSwitch: () => {
      state.voice.set(item.id, (voice() + 1) % item.audios.length);
      render();
      playAudio(item.audios[voice()]);
    },
  }));
  render();
  return content;
}

// Icon link to the item in the Kakehashi dictionary (menhiru.com), opened in a new tab.
const DICTIONARY_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" '
  + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/>'
  + '<path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/><path d="M9 8h7M9 12h5"/></svg>';

function dictionaryLink(item) {
  const href = kakehashiUrl(item);
  if (!href) return null;
  const label = `Look up ${item.glyph} in the Kakehashi dictionary`;
  const link = el('a', { class: 'dict-link', href, target: '_blank', rel: 'noopener', title: label, 'aria-label': label });
  link.innerHTML = DICTIONARY_ICON;
  // Opening the dictionary must not reveal or hide the card.
  link.addEventListener('click', (e) => e.stopPropagation());
  link.addEventListener('keydown', (e) => e.stopPropagation());
  return link;
}

// Small grey line: level, JLPT, SRS stage, misses, and the dictionary link at the end.
// The type is given by the card colour (and the tile label).
export function buildMeta(item) {
  const wrong = item.history.wrong;
  const parts = [
    el('span', {}, `Lvl ${item.level}`),
    item.jlpt ? el('span', { class: 'jlpt', title: `JLPT N${item.jlpt}` }, `N${item.jlpt}`) : null,
    item.srsStage >= 1 ? el('span', {}, SRS_LABEL[item.srsStage]) : null,
    wrong > 0 ? el('span', { title: `${wrong} miss${wrong > 1 ? 'es' : ''} in total` }, `✗ ${wrong}`) : null,
    wrong > 0 && item.history.percentCorrect !== null
      ? el('span', { title: 'Correct answers overall' }, `${item.history.percentCorrect}%`) : null,
    item.leech ? el('span', { class: 'leech' }, 'Leech') : null,
  ].filter(Boolean);
  return el('div', { class: 'meta-row' }, el('div', { class: 'meta' }, ...parts), dictionaryLink(item));
}

// A read-only, revealed card, as in the lists of missed cards at the end of a study or quiz.
export function buildStaticCard(item) {
  return el('li', {}, el('div', { class: `card revealed static type-${item.type}` },
    buildGlyphTile(item),
    el('div', { class: 'card-body' }, buildMeta(item), el('div', { class: 'answer' }, answerContent(item)))));
}
