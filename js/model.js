// Pure logic: no DOM, no network, no storage. Everything here is covered by tests/model.test.js.

import {
  FREQUENCY_BAND, FREQUENCY_RANGE, HOUR, LEECH_MIN_MISTAKES, LEECH_SCORE, NOT_JOYO, POS_GROUPS,
  READING_LABEL, READING_ORDER, STAGE_GROUP, TYPE_ORDER,
} from './config.js';

// ---------- Subjects ----------
export function pickImage(images = []) {
  const svg = images.find((i) => i.content_type === 'image/svg+xml');
  const png = images.find((i) => i.content_type === 'image/png');
  return (svg || png || {}).url ?? null;
}

export function normalizeMeanings(list = []) {
  return [...list]
    .sort((a, b) => Number(!!b.primary) - Number(!!a.primary))
    .map((m) => ({ text: m.meaning, primary: !!m.primary }));
}

export function normalizeReadings(list = []) {
  const groups = new Map();
  for (const r of list) {
    const key = r.type ?? 'reading';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ text: r.reading, primary: !!r.primary });
  }
  const rank = (k) => (READING_ORDER.includes(k) ? READING_ORDER.indexOf(k) : 99);
  return [...groups.keys()].sort((a, b) => rank(a) - rank(b)).map((k) => ({
    label: READING_LABEL[k] ?? k,
    items: [...groups.get(k)].sort((a, b) => Number(b.primary) - Number(a.primary)),
  }));
}

// One audio clip per voice actor; MP3 is preferred when both formats are offered.
export function normalizeAudios(list = []) {
  const byVoice = new Map();
  for (const a of list) {
    if (!a.url || !String(a.content_type || '').startsWith('audio/')) continue;
    const voice = a.metadata?.voice_actor_name || 'Voice';
    const key = a.metadata?.voice_actor_id ?? voice;
    const current = byVoice.get(key);
    if (!current || (a.content_type === 'audio/mpeg' && current.type !== 'audio/mpeg')) {
      byVoice.set(key, { url: a.url, type: a.content_type, voice });
    }
  }
  return [...byVoice.values()];
}

// Compact copy of a subject, as kept in the local cache: only what the cards and filters use.
export function compactSubject(raw) {
  const d = raw.data;
  // Kana-only vocabulary is a separate subject type in the API; it is shown as vocabulary.
  const kana = raw.object === 'kana_vocabulary';
  const type = kana ? 'vocabulary' : raw.object;
  return {
    id: raw.id,
    type,
    level: d.level,
    position: d.lesson_position ?? 0,
    hidden: !!d.hidden_at,
    glyph: d.characters ?? null,
    image: d.characters ? null : pickImage(d.character_images),
    meanings: normalizeMeanings(d.meanings),
    // Kana vocabulary has no readings: its characters are the reading.
    readings: type === 'radical' ? []
      : kana ? [{ label: '', items: [{ text: d.characters, primary: true }] }]
        : normalizeReadings(d.readings),
    audios: type === 'vocabulary' ? normalizeAudios(d.pronunciation_audios) : [],
    partsOfSpeech: d.parts_of_speech ?? [],
    // Kanji that WaniKani lists as looking alike (kanji only).
    similar: d.visually_similar_subject_ids ?? [],
  };
}

// Assignment cache entry: [srs_stage, available_at]
export const compactAssignment = (raw) => [raw.data.srs_stage, raw.data.available_at];

// ---------- Review history ----------
// GET /reviews is deprecated and returns nothing, so review_statistics is the source of history.
// Recent misses are deduced from it:
// - A review records one final correct answer per part, so a part answered wrong during the review
//   ends with current_streak = 1 (see "Create a Review" in the API docs). current_streak = 1 on a part
//   that has wrong answers therefore means the last review of the subject had a miss on that part.
// - data_updated_at is the time of that last review (it matches assignment.available_at minus the
//   SRS interval). So "missed in the last N hours" = last review had a miss and happened within N hours.
// Limit: a miss followed by a correct review inside the window is no longer visible.
// Cache entry per subject: [wrong, answered, percentCorrect, lastReviewAt(ms), lastReviewMissed(0|1), leechScore]
export const NO_HISTORY = { wrong: 0, answered: 0, percentCorrect: null, lastReviewAt: 0, lastReviewMissed: false, leechScore: 0 };

export const partLeechScore = (incorrect, streak) => (incorrect || 0) / Math.max(streak || 0, 1) ** 1.5;

export function compactStat(raw) {
  const d = raw.data;
  const lastReviewMissed = (d.meaning_current_streak === 1 && d.meaning_incorrect > 0)
    || (d.reading_current_streak === 1 && d.reading_incorrect > 0);
  return [
    d.meaning_incorrect + d.reading_incorrect,
    d.meaning_correct + d.meaning_incorrect + d.reading_correct + d.reading_incorrect,
    d.percentage_correct ?? null,
    Date.parse(raw.data_updated_at) || 0,
    lastReviewMissed ? 1 : 0,
    Math.round(100 * Math.max(
      partLeechScore(d.meaning_incorrect, d.meaning_current_streak),
      partLeechScore(d.reading_incorrect, d.reading_current_streak),
    )) / 100,
  ];
}

export function buildStatsMap(cache) {
  const map = new Map();
  for (const [id, [wrong, answered, percentCorrect, lastReviewAt, lastReviewMissed, leechScore]] of Object.entries(cache.s)) {
    map.set(Number(id), {
      wrong, answered, percentCorrect, lastReviewAt, lastReviewMissed: lastReviewMissed === 1, leechScore,
    });
  }
  return map;
}

// Burned items never come back in reviews: they are not leeches any more.
export function isLeech(h, srsStage) {
  return h.wrong >= LEECH_MIN_MISTAKES && h.leechScore >= LEECH_SCORE && srsStage !== 9;
}

// ---------- Japanese data (JLPT, frequency, school grade) ----------
const HAN = /\p{Script=Han}/u;
export const stripTilde = (text) => text.replace(/^[〜～]+|[〜～]+$/g, '');

// Grade on a single scale where higher is harder; jinmeiyo (9, 10) is grouped as 9.
export function kanjiGrade(jp, char) {
  const grade = jp.kanji[char]?.[1] ?? 0;
  if (grade === 0) return NOT_JOYO;
  return grade >= 9 ? 9 : grade;
}

// JLPT level, frequency rank and grade of a subject. null = unknown or not applicable.
export function japaneseInfo(jp, type, characters) {
  const none = { jlpt: null, frequency: null, grade: null };
  if (!jp || !characters || type === 'radical') return none;
  if (type === 'kanji') {
    const [jlpt = 0, , frequency = 0] = jp.kanji[characters] ?? [];
    return { jlpt: jlpt || null, frequency: frequency || null, grade: kanjiGrade(jp, characters) };
  }
  const [jlpt = 0, band = 0] = jp.words[stripTilde(characters)] ?? [];
  // A word's grade is the grade of its hardest kanji; kana-only words have none.
  const kanji = [...characters].filter((c) => HAN.test(c));
  const grade = kanji.length ? Math.max(...kanji.map((c) => kanjiGrade(jp, c))) : null;
  return { jlpt: jlpt || null, frequency: band ? band * FREQUENCY_BAND : null, grade };
}

// ---------- Items ----------
export function toItem(subject, assignment, history, jp) {
  const { hidden, ...fields } = subject;
  const h = history ?? NO_HISTORY;
  return {
    ...fields,
    ...japaneseInfo(jp, subject.type, subject.glyph),
    srsStage: assignment?.[0] ?? 0,
    availableAt: assignment?.[1] ?? null,
    history: h,
    leech: isLeech(h, assignment?.[0] ?? 0),
  };
}

export function compareItems(a, b) {
  return a.level - b.level
    || TYPE_ORDER[a.type] - TYPE_ORDER[b.type]
    || a.position - b.position;
}

// Every visible subject of every level, in WaniKani order; filters are applied by filterItems.
export function buildItems(subjects, assignments, stats, jp) {
  return Object.values(subjects)
    .filter((s) => !s.hidden)
    .map((s) => toItem(s, assignments[s.id], stats.get(s.id) ?? null, jp))
    .sort(compareItems);
}

// ---------- Filters ----------
export function matchesMistake(item, value, now) {
  const h = item.history;
  // The last review had a miss and happened within the window.
  const missedWithin = (hours) => h.lastReviewMissed && h.lastReviewAt >= now - hours * HOUR;
  switch (value) {
    case 'missed-24h': return missedWithin(24);
    case 'missed-48h': return missedWithin(48);
    case 'missed-7d': return missedWithin(24 * 7);
    case 'leech': return item.leech;
    case 'never': return h.answered > 0 && h.wrong === 0;
    default: return false;
  }
}

// Every filter is a group of chips. Chips of one group add up (OR); groups combine (AND).
// No chip selected in a group = no constraint. "japanese" groups leave radicals out once a chip is selected.
export const FILTER_GROUPS = [
  {
    key: 'types', label: 'Type', summary: (labels) => labels.join(', '),
    options: [['radical', 'Radicals'], ['kanji', 'Kanji'], ['vocabulary', 'Vocabulary']],
    // Shorter labels for the quick filters above the list.
    quickLabels: { vocabulary: 'Vocab' },
    test: (item, v) => item.type === v,
  },
  {
    key: 'progress', label: 'SRS stage',
    options: [['not-started', 'Not started'], ['apprentice', 'Apprentice'], ['guru', 'Guru'], ['master', 'Master'],
      ['enlightened', 'Enlightened'], ['burned', 'Burned']],
    test: (item, v) => STAGE_GROUP[item.srsStage] === v,
  },
  {
    key: 'due', label: 'Reviews',
    options: [['now', 'Available now']],
    test: (item, v, now) => item.srsStage >= 1 && item.srsStage < 9
      && item.availableAt != null && Date.parse(item.availableAt) <= now,
  },
  {
    key: 'mistakes', label: 'Mistakes', quick: true,
    hint: 'A miss is counted when the last review of an item had a wrong answer and happened within the period. '
      + 'Leech: 10+ misses, missed often and recently (leech score of 4 or more: misses on the meaning or reading '
      + 'divided by its current correct streak ^ 1.5), not burned.',
    options: [['missed-24h', 'Missed 24 h'], ['missed-48h', 'Missed 48 h'], ['missed-7d', 'Missed 7 days'],
      ['leech', 'Leeches'], ['never', 'Never missed']],
    test: (item, v, now) => matchesMistake(item, v, now),
  },
  {
    key: 'jlpt', label: 'JLPT', japanese: true, quick: true, summary: (labels) => `JLPT ${labels.join(' + ')}`,
    hint: 'Jonathan Waller’s lists (unofficial: the JLPT has published no list since 2010).',
    options: [['5', 'N5'], ['4', 'N4'], ['3', 'N3'], ['2', 'N2'], ['1', 'N1'], ['none', 'Not in JLPT']],
    test: (item, v) => (v === 'none' ? item.jlpt === null : item.jlpt === Number(v)),
  },
  {
    key: 'frequency', label: 'Frequency', japanese: true,
    hint: 'Newspaper rank for kanji (KANJIDIC), JMdict frequency band for words.',
    options: [['500', 'Top 500'], ['1000', '501–1,000'], ['2500', '1,001–2,500'], ['5000', '2,501–5,000'],
      ['10000', '5,001–10,000'], ['rare', 'Rarer']],
    test: (item, v) => {
      if (v === 'rare') return item.frequency === null || item.frequency > 10000;
      const [low, high] = FREQUENCY_RANGE[v];
      return item.frequency !== null && item.frequency > low && item.frequency <= high;
    },
  },
  {
    key: 'grade', label: 'School grade', japanese: true,
    hint: 'School year a kanji is taught in; for a word, its hardest kanji.',
    options: [['1', 'Grade 1'], ['2', 'Grade 2'], ['3', 'Grade 3'], ['4', 'Grade 4'], ['5', 'Grade 5'], ['6', 'Grade 6'],
      ['8', 'Secondary'], ['9', 'Jinmeiyō (names)'], ['none', 'Not jōyō']],
    test: (item, v) => item.grade === (v === 'none' ? NOT_JOYO : Number(v)),
  },
  {
    key: 'pos', label: 'Word type', japanese: true,
    options: [['noun', 'Nouns'], ['verb', 'Verbs'], ['godan', 'Godan'], ['ichidan', 'Ichidan'], ['suru', 'する verbs'],
      ['transitive', 'Transitive'], ['intransitive', 'Intransitive'], ['i-adj', 'い adjectives'],
      ['na-adj', 'な adjectives'], ['no-adj', 'の adjectives'], ['adverb', 'Adverbs'], ['expression', 'Expressions'],
      ['counter', 'Counters, numerals'], ['affix', 'Prefixes, suffixes']],
    test: (item, v) => item.partsOfSpeech.some((p) => POS_GROUPS[v].includes(p)),
  },
];
export const GROUP_BY_KEY = Object.fromEntries(FILTER_GROUPS.map((g) => [g.key, g]));
export const emptyFilters = () => Object.fromEntries(FILTER_GROUPS.map((g) => [g.key, new Set()]));

// An item passes a group when no chip is selected, or when it matches at least one selected chip.
export function matchesGroup(item, group, selected, now) {
  if (selected.size === 0) return true;
  if (group.japanese && item.type === 'radical') return false;
  for (const value of selected) {
    if (group.test(item, value, now)) return true;
  }
  return false;
}

// Applies every filter, and computes for each chip how many items it matches within the other groups,
// so the chips of one group add up as their counts suggest.
// Returns { view: matching items (input order kept), counts: Map group key -> Map chip value -> count }.
export function filterItems(items, filters, { levelMin = 1, levelMax = Infinity, now = Date.now() } = {}) {
  const active = FILTER_GROUPS.filter((g) => filters[g.key].size > 0);
  const inLevels = items.filter((item) => item.level >= levelMin && item.level <= levelMax);
  // For each item, the active groups it fails.
  const failed = inLevels.map((item) => active.filter((g) => !matchesGroup(item, g, filters[g.key], now)));
  const view = inLevels.filter((_, i) => failed[i].length === 0);
  const counts = new Map();
  for (const group of FILTER_GROUPS) {
    // Items that pass every group except possibly this one.
    const candidates = inLevels.filter((_, i) => failed[i].length === 0 || (failed[i].length === 1 && failed[i][0] === group));
    const groupCounts = new Map();
    for (const [value] of group.options) {
      const one = new Set([value]);
      groupCounts.set(value, candidates.reduce((n, item) => n + (matchesGroup(item, group, one, now) ? 1 : 0), 0));
    }
    counts.set(group.key, groupCounts);
  }
  return { view, counts };
}

// Preferences of earlier versions held one value per select; they map to chips here.
export function migrateFilters(prefs) {
  const f = {};
  if (Array.isArray(prefs.types) && prefs.types.length < 3) f.types = prefs.types;
  const progress = prefs.progress ?? prefs.status;
  if (progress === 'not-started') f.progress = ['not-started'];
  if (progress === 'started') f.progress = ['apprentice', 'guru', 'master', 'enlightened', 'burned'];
  if (progress === 'burned') f.progress = ['burned'];
  if (progress === 'review') f.due = ['now'];
  if (prefs.mistakes && prefs.mistakes !== 'any') f.mistakes = [prefs.mistakes];
  const upTo = { upto4: ['5', '4'], upto3: ['5', '4', '3'], upto2: ['5', '4', '3', '2'] };
  if (prefs.jlpt && prefs.jlpt !== 'any') f.jlpt = upTo[prefs.jlpt] ?? [prefs.jlpt];
  const bands = ['500', '1000', '2500', '5000', '10000'];
  if (prefs.frequency === 'rare') f.frequency = ['rare'];
  else if (bands.includes(prefs.frequency)) f.frequency = bands.slice(0, bands.indexOf(prefs.frequency) + 1);
  if (prefs.grade && prefs.grade !== 'any') f.grade = [prefs.grade];
  if (prefs.pos && prefs.pos !== 'any') f.pos = [prefs.pos];
  return f;
}

// Selected chips saved in the preferences, keeping only values that still exist.
export function restoreFilters(prefs) {
  const saved = prefs.version === 2 ? prefs.filters ?? {} : migrateFilters(prefs);
  const filters = emptyFilters();
  for (const group of FILTER_GROUPS) {
    const valid = new Set(group.options.map(([value]) => value));
    for (const value of Array.isArray(saved[group.key]) ? saved[group.key] : []) {
      if (valid.has(value)) filters[group.key].add(value);
    }
  }
  return filters;
}

// ---------- Sort orders ----------
// Each order is a list of [key, direction] (1 ascending, -1 descending), then the WaniKani order (level, type,
// lesson position) for ties. Reversing flips every direction, ties included, so the list is an exact mirror,
// except that items without a value (null: never reviewed, no frequency, not in the JLPT lists…) stay last.
export function compareKey(x, y, dir) {
  if (x === y) return 0;
  if (x == null) return 1;
  if (y == null) return -1;
  return (x - y) * dir;
}
const lastMissAt = (item) => (item.history.lastReviewMissed ? item.history.lastReviewAt : null);
export const SORTS = {
  level: {
    label: 'Level', reversedLabel: 'Level (highest first)',
    keys: [[(i) => i.level, 1], [(i) => TYPE_ORDER[i.type], 1], [(i) => i.position, 1]],
  },
  misses: { label: 'Most misses', reversedLabel: 'Fewest misses', keys: [[(i) => i.history.wrong, -1]] },
  difficulty: {
    label: 'Hardest (leech score)', reversedLabel: 'Easiest (leech score)',
    keys: [[(i) => (i.history.answered ? i.history.leechScore : null), -1], [(i) => i.history.wrong, -1]],
  },
  recent: { label: 'Recently missed', reversedLabel: 'Missed longest ago', keys: [[lastMissAt, -1]] },
  jlpt: { label: 'JLPT (N5 → N1)', reversedLabel: 'JLPT (N1 → N5)', keys: [[(i) => i.jlpt, -1]] },
  frequency: { label: 'Most frequent', reversedLabel: 'Least frequent', keys: [[(i) => i.frequency, 1]] },
  srs: {
    label: 'SRS stage (Apprentice first)', reversedLabel: 'SRS stage (Burned first)',
    keys: [[(i) => i.srsStage || null, 1]],
  },
  due: {
    label: 'Next review', reversedLabel: 'Latest review',
    keys: [[(i) => (i.availableAt ? Date.parse(i.availableAt) : null), 1]],
  },
  random: { label: 'Random', keys: null },
};

export function sortComparator(order, reversed) {
  const keys = [...SORTS[order].keys, ...SORTS.level.keys].map(([key, dir]) => [key, reversed ? -dir : dir]);
  return (a, b) => {
    for (const [key, dir] of keys) {
      const c = compareKey(key(a), key(b), dir);
      if (c) return c;
    }
    return 0;
  };
}

// Fisher–Yates, in place. random() is injectable for tests.
export function shuffle(arr, random = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ---------- Time formatting and projection ----------
export function formatDuration(ms) {
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total} s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes} min ${String(total % 60).padStart(2, '0')} s`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

// Average per card: one decimal under 10 seconds, where a whole second would hide the difference.
export function formatAverage(ms) {
  return ms < 10000 ? `${(ms / 1000).toFixed(1)} s` : formatDuration(ms);
}

// The projection applies the average time per answered card to the cards left.
export function projectionText(activeMs, answered, left) {
  if (!answered || !left) return '';
  return `about ${formatDuration((activeMs / answered) * left)} at this pace`;
}

// ---------- Recall quiz: choices ----------
// The target and count - 1 wrong choices of the same type, shuffled. Wrong choices are, in this order:
// 1. the kanji WaniKani lists as looking alike (the ones that get confused),
// 2. for a word, up to 2 words sharing one of its kanji,
// 3. other items of the same type, from the closest levels.
// A choice with a meaning of the target is never used, so only one choice is right.
export function pickChoices(target, pool, byId, { count = 4, random = Math.random } = {}) {
  const meanings = new Set(target.meanings.map((m) => m.text.toLowerCase()));
  const picked = [];
  const usable = (c) => c && c.id !== target.id && c.type === target.type && (c.glyph || c.image)
    && !(c.glyph && c.glyph === target.glyph) && !picked.includes(c)
    && !c.meanings.some((m) => meanings.has(m.text.toLowerCase()));
  const add = (c, limit = count - 1) => {
    if (picked.length < limit && usable(c)) picked.push(c);
  };

  for (const id of target.similar ?? []) add(byId.get(id));
  if (target.type === 'vocabulary' && target.glyph) {
    const kanji = new Set([...target.glyph].filter((ch) => HAN.test(ch)));
    const sharing = pool.filter((c) => c.type === 'vocabulary' && c.glyph && [...c.glyph].some((ch) => kanji.has(ch)));
    const limit = Math.min(picked.length + 2, count - 1);
    for (const c of shuffle(sharing, random)) add(c, limit);
  }
  if (picked.length < count - 1) {
    // Shuffled first, so that items at the same level distance come in a random order (the sort is stable).
    const sameType = shuffle(pool.filter((c) => c.type === target.type), random)
      .sort((a, b) => Math.abs(a.level - target.level) - Math.abs(b.level - target.level));
    for (const c of sameType) {
      if (picked.length >= count - 1) break;
      add(c);
    }
  }
  return shuffle([target, ...picked], random);
}

// ---------- Text export ----------
// One line per item, in the order given: "Japanese: meanings" (primary meaning first, then the others).
// Radicals that only have an image have no text to write: they are left out and counted in skipped.
export function exportText(items) {
  const lines = [];
  let skipped = 0;
  for (const item of items) {
    if (!item.glyph) {
      skipped += 1;
      continue;
    }
    lines.push(`${item.glyph}: ${item.meanings.map((m) => m.text).join(', ')}`);
  }
  return { text: lines.length ? `${lines.join('\n')}\n` : '', count: lines.length, skipped };
}

// A file name for the export: "wanikani-<date>.txt", with the local date.
export function exportFileName(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `wanikani-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.txt`;
}

// ---------- Kakehashi dictionary (menhiru.com) ----------
// A kanji (and a radical that has a character) opens its kanji page (meanings, readings, stroke order);
// a word opens the dictionary search for it, which shows its entry. Radicals that only have an image: none.
const KAKEHASHI = 'https://menhiru.com/japanese/kakehashi/search';
export function kakehashiUrl(item) {
  if (!item.glyph) return null;
  if (item.type === 'vocabulary') return `${KAKEHASHI}?${new URLSearchParams({ q: stripTilde(item.glyph) })}`;
  return `${KAKEHASHI}?${new URLSearchParams({ k: item.glyph })}`;
}
