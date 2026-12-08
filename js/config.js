// Constants shared by every module.

export const API_BASE = 'https://api.wanikani.com/v2';
export const REVISION = '20170710';
export const LEVEL_MAX = 60;
export const PAGE_SIZE = 1000;
export const HOUR = 60 * 60 * 1000;
// Timed study: time allowed for each card before it counts as wrong.
export const TIMED_LIMIT_MS = 10 * 1000;

// Leech score, as in the community "Leech Training" script: for the meaning and the reading separately,
// incorrect answers / (current streak of correct answers) ^ 1.5; an item's score is the higher of the two.
// It is high for items missed often AND missed recently (the streak restarts at 1 after a miss), unlike the
// overall % correct, which barely moves once an item has many correct answers.
// Leech: at least LEECH_MIN_MISTAKES misses in total, a score of at least LEECH_SCORE, and not burned.
// With 10 and 4: 71 leeches on a real level-60 account (on one part: missed at the last review with 4+ misses
// there, or 12+ misses with a streak of 2, 21+ with a streak of 3…).
export const LEECH_MIN_MISTAKES = 10;
export const LEECH_SCORE = 4;

// Storage keys are unchanged so existing tokens and preferences keep working.
export const STORAGE_TOKEN = 'wk-quick-review.token';
export const STORAGE_PREFS = 'wk-quick-review.prefs';
export const STORAGE_THEME = 'wk-quick-review.theme';
// v3: the cache entries now hold the leech score; older caches are dropped and fully re-synced.
export const STORAGE_STATS = 'wk-quick-review.stats.v3';
export const OLD_STORAGE_STATS = ['wk-quick-review.stats', 'wk-quick-review.stats.v2'];
// A study paused in this browser (one at a time). Holds item ids and timings only.
export const STORAGE_STUDY = 'wk-quick-review.study';

export const JAPANESE_DATA_URL = 'data/japanese.json';

export const TYPE_LABEL = { radical: 'Radical', kanji: 'Kanji', vocabulary: 'Vocabulary' };
export const TYPE_ORDER = { radical: 0, kanji: 1, vocabulary: 2 };
// The plain "reading" group of vocabulary gets no row label: the card already says "Reading".
export const READING_LABEL = { onyomi: 'On’yomi', kunyomi: 'Kun’yomi', nanori: 'Nanori', reading: '' };
export const READING_ORDER = ['onyomi', 'kunyomi', 'nanori', 'reading'];
export const SRS_LABEL = {
  1: 'Apprentice', 2: 'Apprentice', 3: 'Apprentice', 4: 'Apprentice', 5: 'Guru', 6: 'Guru', 7: 'Master', 8: 'Enlightened', 9: 'Burned',
};

// Grade scale: 1-6 elementary school, 8 secondary school, 9-10 jinmeiyo (names), NOT_JOYO otherwise.
export const NOT_JOYO = 11;
// JMdict frequency bands hold 500 words each.
export const FREQUENCY_BAND = 500;
export const STAGE_GROUP = ['not-started', 'apprentice', 'apprentice', 'apprentice', 'apprentice', 'guru', 'guru', 'master', 'enlightened', 'burned'];
export const POS_GROUPS = {
  noun: ['noun', 'proper noun', 'pronoun', 'independent noun', 'verbal noun'],
  verb: ['godan verb', 'ichidan verb', 'する verb', 'transitive verb', 'intransitive verb'],
  godan: ['godan verb'],
  ichidan: ['ichidan verb'],
  suru: ['する verb'],
  transitive: ['transitive verb'],
  intransitive: ['intransitive verb'],
  'i-adj': ['い adjective'],
  'na-adj': ['な adjective'],
  'no-adj': ['の adjective'],
  adverb: ['adverb'],
  expression: ['expression'],
  counter: ['counter', 'numeral'],
  affix: ['prefix', 'suffix'],
};
// Frequency chips are disjoint bands, so selecting several adds them up (Top 500 + 501–1,000 = top 1,000).
export const FREQUENCY_RANGE = { 500: [0, 500], 1000: [500, 1000], 2500: [1000, 2500], 5000: [2500, 5000], 10000: [5000, 10000] };
