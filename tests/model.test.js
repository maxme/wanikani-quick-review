// Tests of the pure logic in js/model.js. Run with: npm test (or node --test).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { HOUR } from '../js/config.js';
import {
  FILTER_GROUPS, GROUP_BY_KEY, NO_HISTORY, SORTS, buildItems, buildStatsMap, compactStat, compactSubject,
  emptyFilters, exportFileName, exportText, filterItems, kakehashiUrl, formatAverage, formatDuration, isLeech, japaneseInfo, matchesGroup, matchesMistake,
  migrateFilters, normalizeAudios, normalizeReadings, pickChoices, projectionText, restoreFilters, shuffle,
  sortComparator,
} from '../js/model.js';

// ---------- Helpers ----------
let nextId = 1;
function item(overrides = {}) {
  const { history, ...rest } = overrides;
  return {
    id: nextId++,
    type: 'kanji',
    level: 1,
    position: 0,
    glyph: '一',
    image: null,
    meanings: [{ text: 'One', primary: true }],
    readings: [{ label: 'On’yomi', items: [{ text: 'いち', primary: true }] }],
    audios: [],
    partsOfSpeech: [],
    similar: [],
    jlpt: null,
    frequency: null,
    grade: null,
    srsStage: 0,
    availableAt: null,
    history: { ...NO_HISTORY, ...history },
    leech: false,
    ...rest,
  };
}

function stat({ mi = 0, mc = 0, ms = 0, ri = 0, rc = 0, rs = 0, pct = 100, at = '2026-11-10T10:00:00Z' } = {}) {
  return {
    data_updated_at: at,
    data: {
      meaning_incorrect: mi, meaning_correct: mc, meaning_current_streak: ms,
      reading_incorrect: ri, reading_correct: rc, reading_current_streak: rs,
      percentage_correct: pct,
    },
  };
}

const filtersWith = (selection) => {
  const f = emptyFilters();
  for (const [key, values] of Object.entries(selection)) values.forEach((v) => f[key].add(v));
  return f;
};

// A deterministic random(): always the same sequence.
function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

// ---------- Subjects ----------
describe('compactSubject', () => {
  it('keeps what the cards need, readings grouped on’yomi first', () => {
    const s = compactSubject({
      id: 440,
      object: 'kanji',
      data: {
        level: 1, lesson_position: 3, characters: '一', hidden_at: null,
        meanings: [{ meaning: 'Uno', primary: false }, { meaning: 'One', primary: true }],
        readings: [
          { reading: 'ひと', type: 'kunyomi', primary: false },
          { reading: 'いち', type: 'onyomi', primary: true },
        ],
        visually_similar_subject_ids: [12, 34],
      },
    });
    assert.equal(s.type, 'kanji');
    assert.equal(s.position, 3);
    assert.deepEqual(s.meanings.map((m) => m.text), ['One', 'Uno']);
    assert.deepEqual(s.readings.map((g) => g.label), ['On’yomi', 'Kun’yomi']);
    assert.deepEqual(s.similar, [12, 34]);
    assert.equal(s.hidden, false);
  });

  it('shows kana-only vocabulary as vocabulary, its characters being the reading', () => {
    const s = compactSubject({ id: 9, object: 'kana_vocabulary', data: { level: 2, characters: 'ああ', meanings: [] } });
    assert.equal(s.type, 'vocabulary');
    assert.deepEqual(s.readings, [{ label: '', items: [{ text: 'ああ', primary: true }] }]);
    assert.deepEqual(s.similar, []);
  });

  it('uses the image of a radical without characters', () => {
    const s = compactSubject({
      id: 1, object: 'radical',
      data: { level: 1, characters: null, meanings: [], character_images: [
        { url: 'a.png', content_type: 'image/png' }, { url: 'a.svg', content_type: 'image/svg+xml' },
      ] },
    });
    assert.equal(s.image, 'a.svg');
    assert.deepEqual(s.readings, []);
  });
});

describe('normalizeReadings and normalizeAudios', () => {
  it('puts the primary reading first in its group', () => {
    const groups = normalizeReadings([{ reading: 'b', type: 'onyomi' }, { reading: 'a', type: 'onyomi', primary: true }]);
    assert.deepEqual(groups[0].items.map((r) => r.text), ['a', 'b']);
  });

  it('keeps one clip per voice actor, MP3 first', () => {
    const audios = normalizeAudios([
      { url: 'k.ogg', content_type: 'audio/ogg', metadata: { voice_actor_id: 1, voice_actor_name: 'Kyoko' } },
      { url: 'k.mp3', content_type: 'audio/mpeg', metadata: { voice_actor_id: 1, voice_actor_name: 'Kyoko' } },
      { url: 'k2.mp3', content_type: 'audio/mpeg', metadata: { voice_actor_id: 2, voice_actor_name: 'Kenichi' } },
    ]);
    assert.deepEqual(audios.map((a) => a.url), ['k.mp3', 'k2.mp3']);
  });
});

// ---------- Review history ----------
describe('compactStat: recent misses and leech score', () => {
  it('a part with misses and a current streak of 1 means the last review had a miss', () => {
    const [wrong, answered, , at, missed] = compactStat(stat({ mi: 2, mc: 5, ms: 1, rc: 6, rs: 6 }));
    assert.equal(wrong, 2);
    assert.equal(answered, 13);
    assert.equal(missed, 1);
    assert.equal(at, Date.parse('2026-11-10T10:00:00Z'));
  });

  it('a streak above 1 means the last review was right', () => {
    assert.equal(compactStat(stat({ mi: 2, mc: 5, ms: 3, rc: 6, rs: 6 }))[4], 0);
  });

  it('a streak of 1 without any miss is a first correct answer, not a miss', () => {
    assert.equal(compactStat(stat({ mc: 1, ms: 1, rc: 1, rs: 1 }))[4], 0);
  });

  it('leech score = misses / streak ^ 1.5, the higher of meaning and reading', () => {
    // reading: 16 / 4^1.5 = 2; meaning: 3 / 1 = 3
    assert.equal(compactStat(stat({ mi: 3, ms: 1, ri: 16, rs: 4 }))[5], 3);
    // a streak of 0 counts as 1
    assert.equal(compactStat(stat({ ri: 5, rs: 0 }))[5], 5);
  });

  it('buildStatsMap turns cache entries into histories', () => {
    const map = buildStatsMap({ s: { 42: [3, 10, 70, 1000, 1, 4.5] } });
    assert.deepEqual(map.get(42), {
      wrong: 3, answered: 10, percentCorrect: 70, lastReviewAt: 1000, lastReviewMissed: true, leechScore: 4.5,
    });
  });
});

describe('isLeech', () => {
  const h = (wrong, leechScore) => ({ ...NO_HISTORY, wrong, leechScore });
  it('needs at least 10 misses and a score of at least 4', () => {
    assert.equal(isLeech(h(10, 4), 5), true);
    assert.equal(isLeech(h(9, 20), 5), false);
    assert.equal(isLeech(h(30, 3.9), 5), false);
  });
  it('never counts burned items', () => {
    assert.equal(isLeech(h(30, 30), 9), false);
  });
});

// ---------- Japanese data ----------
describe('japaneseInfo', () => {
  const jp = {
    kanji: { 日: [5, 1, 1], 曜: [4, 2, 940], 嘩: [0, 0, 0] },
    words: { 日曜日: [5, 6], 円: [5, 0] },
  };
  it('reads JLPT, grade and frequency rank of a kanji', () => {
    assert.deepEqual(japaneseInfo(jp, 'kanji', '日'), { jlpt: 5, frequency: 1, grade: 1 });
  });
  it('gives a word the grade of its hardest kanji, and a frequency from its band', () => {
    assert.deepEqual(japaneseInfo(jp, 'vocabulary', '日曜日'), { jlpt: 5, frequency: 3000, grade: 2 });
  });
  it('ignores the tilde of affixes', () => {
    assert.equal(japaneseInfo(jp, 'vocabulary', '〜円').jlpt, 5);
  });
  it('treats unknown kanji as not jōyō, and kana-only words as having no grade', () => {
    assert.equal(japaneseInfo(jp, 'kanji', '嘩').grade, 11);
    assert.equal(japaneseInfo(jp, 'vocabulary', 'ああ').grade, null);
  });
  it('gives nothing to radicals, or without data', () => {
    assert.deepEqual(japaneseInfo(jp, 'radical', '一'), { jlpt: null, frequency: null, grade: null });
    assert.deepEqual(japaneseInfo(null, 'kanji', '日'), { jlpt: null, frequency: null, grade: null });
  });
});

describe('buildItems', () => {
  it('drops hidden subjects, joins assignments and history, and sorts in WaniKani order', () => {
    const subjects = {
      1: { id: 1, type: 'vocabulary', level: 1, position: 0, hidden: false, glyph: '一つ', meanings: [], readings: [], audios: [], partsOfSpeech: [], similar: [] },
      2: { id: 2, type: 'kanji', level: 1, position: 5, hidden: false, glyph: '一', meanings: [], readings: [], audios: [], partsOfSpeech: [], similar: [] },
      3: { id: 3, type: 'kanji', level: 1, position: 6, hidden: true, glyph: '二', meanings: [], readings: [], audios: [], partsOfSpeech: [], similar: [] },
    };
    const stats = new Map([[2, { ...NO_HISTORY, wrong: 12, leechScore: 5 }]]);
    const items = buildItems(subjects, { 2: [4, '2026-11-10T10:00:00Z'] }, stats, null);
    assert.deepEqual(items.map((i) => i.id), [2, 1]);
    assert.equal(items[0].srsStage, 4);
    assert.equal(items[0].leech, true);
    assert.equal(items[1].srsStage, 0);
    assert.equal('hidden' in items[0], false);
  });
});

// ---------- Filters ----------
describe('matchesMistake', () => {
  const now = Date.parse('2026-11-10T12:00:00Z');
  const missedAgo = (hours) => item({ history: { lastReviewMissed: true, lastReviewAt: now - hours * HOUR, answered: 5, wrong: 1 } });
  it('missed within 24 h / 48 h / 7 days of now', () => {
    assert.equal(matchesMistake(missedAgo(23), 'missed-24h', now), true);
    assert.equal(matchesMistake(missedAgo(25), 'missed-24h', now), false);
    assert.equal(matchesMistake(missedAgo(25), 'missed-48h', now), true);
    assert.equal(matchesMistake(missedAgo(24 * 6), 'missed-7d', now), true);
    assert.equal(matchesMistake(missedAgo(24 * 8), 'missed-7d', now), false);
  });
  it('a last review without a miss is not a recent miss', () => {
    const it2 = item({ history: { lastReviewMissed: false, lastReviewAt: now, answered: 5, wrong: 1 } });
    assert.equal(matchesMistake(it2, 'missed-24h', now), false);
  });
  it('never missed: answered at least once and never wrong', () => {
    assert.equal(matchesMistake(item({ history: { answered: 3, wrong: 0 } }), 'never', now), true);
    assert.equal(matchesMistake(item({ history: { answered: 0, wrong: 0 } }), 'never', now), false);
  });
});

describe('matchesGroup', () => {
  it('no chip selected means no constraint', () => {
    assert.equal(matchesGroup(item(), GROUP_BY_KEY.jlpt, new Set(), 0), true);
  });
  it('chips of a group add up', () => {
    const jlpt = new Set(['5', '4']);
    assert.equal(matchesGroup(item({ jlpt: 4 }), GROUP_BY_KEY.jlpt, jlpt, 0), true);
    assert.equal(matchesGroup(item({ jlpt: 3 }), GROUP_BY_KEY.jlpt, jlpt, 0), false);
  });
  it('Japanese groups leave radicals out, even with "Not in JLPT"', () => {
    assert.equal(matchesGroup(item({ type: 'radical' }), GROUP_BY_KEY.jlpt, new Set(['none']), 0), false);
    assert.equal(matchesGroup(item({ type: 'kanji' }), GROUP_BY_KEY.jlpt, new Set(['none']), 0), true);
  });
  it('frequency chips are disjoint bands', () => {
    const f = GROUP_BY_KEY.frequency;
    assert.equal(matchesGroup(item({ frequency: 500 }), f, new Set(['500']), 0), true);
    assert.equal(matchesGroup(item({ frequency: 501 }), f, new Set(['500']), 0), false);
    assert.equal(matchesGroup(item({ frequency: 501 }), f, new Set(['500', '1000']), 0), true);
    assert.equal(matchesGroup(item({ frequency: null }), f, new Set(['rare']), 0), true);
  });
});

describe('filterItems', () => {
  const items = [
    item({ jlpt: 5, level: 1, history: { lastReviewMissed: true, lastReviewAt: 1000, answered: 3, wrong: 1 } }),
    item({ jlpt: 5, level: 2 }),
    item({ jlpt: 4, level: 3, history: { lastReviewMissed: true, lastReviewAt: 1000, answered: 3, wrong: 1 } }),
    item({ jlpt: 3, level: 40 }),
  ];
  const now = 1000 + HOUR;

  it('combines groups (AND) and keeps the input order', () => {
    const { view } = filterItems(items, filtersWith({ jlpt: ['5', '4'], mistakes: ['missed-24h'] }), { now });
    assert.deepEqual(view, [items[0], items[2]]);
  });

  it('applies the level range', () => {
    const { view } = filterItems(items, emptyFilters(), { levelMin: 2, levelMax: 10, now });
    assert.deepEqual(view, [items[1], items[2]]);
  });

  it('counts each chip within the other groups only', () => {
    const { counts } = filterItems(items, filtersWith({ jlpt: ['5'], mistakes: ['missed-24h'] }), { now });
    // JLPT chips: items missed in 24 h, whatever their JLPT level.
    assert.equal(counts.get('jlpt').get('5'), 1);
    assert.equal(counts.get('jlpt').get('4'), 1);
    assert.equal(counts.get('jlpt').get('3'), 0);
    // Mistake chips: N5 items, whatever their mistakes.
    assert.equal(counts.get('mistakes').get('missed-24h'), 1);
    assert.equal(counts.get('types').get('kanji'), 1);
  });

  it('has a count for every chip of every group', () => {
    const { counts } = filterItems(items, emptyFilters(), { now });
    for (const group of FILTER_GROUPS) {
      assert.equal(counts.get(group.key).size, group.options.length, group.key);
    }
  });
});

describe('restoreFilters and migrateFilters', () => {
  it('keeps saved chips that still exist', () => {
    const f = restoreFilters({ version: 2, filters: { jlpt: ['5', 'N9'], mistakes: ['leech'] } });
    assert.deepEqual([...f.jlpt], ['5']);
    assert.deepEqual([...f.mistakes], ['leech']);
    assert.equal(f.types.size, 0);
  });
  it('converts the one-value-per-select preferences of earlier versions', () => {
    assert.deepEqual(migrateFilters({ jlpt: 'upto3', frequency: '1000', progress: 'review', mistakes: 'any' }), {
      jlpt: ['5', '4', '3'], frequency: ['500', '1000'], due: ['now'],
    });
    assert.deepEqual(migrateFilters({ types: ['radical', 'kanji', 'vocabulary'] }), {});
  });
});

// ---------- Sort orders ----------
describe('sortComparator', () => {
  const a = item({ level: 1, history: { wrong: 5, answered: 10 } });
  const b = item({ level: 2, history: { wrong: 9, answered: 10 } });
  const c = item({ level: 3, history: { wrong: 5, answered: 10 } });
  const sorted = (order, reversed) => [c, a, b].sort(sortComparator(order, reversed));

  it('sorts by the key, then in WaniKani order for ties', () => {
    assert.deepEqual(sorted('misses', false), [b, a, c]);
  });
  it('reversing gives the exact mirror, ties included', () => {
    assert.deepEqual(sorted('misses', true), [c, a, b]);
    assert.deepEqual(sorted('level', true), [c, b, a]);
  });
  it('items without a value stay last in both directions', () => {
    const n5 = item({ jlpt: 5 });
    const n1 = item({ jlpt: 1 });
    const none = item({ jlpt: null });
    assert.deepEqual([none, n1, n5].sort(sortComparator('jlpt', false)), [n5, n1, none]);
    assert.deepEqual([none, n5, n1].sort(sortComparator('jlpt', true)), [n1, n5, none]);
  });
  it('every order but random has keys', () => {
    for (const [name, sort] of Object.entries(SORTS)) assert.equal(!sort.keys, name === 'random', name);
  });
});

describe('shuffle', () => {
  it('keeps every element', () => {
    const arr = shuffle([1, 2, 3, 4, 5], seeded(7));
    assert.deepEqual([...arr].sort(), [1, 2, 3, 4, 5]);
  });
});

// ---------- Recall quiz ----------
describe('pickChoices', () => {
  const kanji = (glyph, meaning, level, extra = {}) => item({ glyph, meanings: [{ text: meaning, primary: true }], level, ...extra });

  it('returns the target among 4 choices of its type, with its look-alikes first', () => {
    const mi = kanji('未', 'Not Yet', 10);
    const sue = kanji('末', 'End', 12);
    const hon = kanji('本', 'Book', 2);
    const target = kanji('木', 'Tree', 1, { similar: [mi.id, sue.id] });
    const others = Array.from({ length: 20 }, (_, i) => kanji(`k${i}`, `Meaning ${i}`, 30));
    const vocab = item({ type: 'vocabulary', glyph: '木曜日', meanings: [{ text: 'Thursday', primary: true }] });
    const pool = [target, mi, sue, hon, vocab, ...others];
    const byId = new Map(pool.map((x) => [x.id, x]));
    const choices = pickChoices(target, pool, byId, { random: seeded(3) });
    assert.equal(choices.length, 4);
    assert.ok(choices.includes(target));
    assert.ok(choices.includes(mi) && choices.includes(sue));
    // Then the closest level.
    assert.ok(choices.includes(hon));
    assert.ok(choices.every((c) => c.type === 'kanji'));
  });

  it('never offers a choice that shares a meaning with the target', () => {
    const target = kanji('一', 'One', 1);
    const alsoOne = kanji('壱', 'One', 1);
    const pool = [target, alsoOne, kanji('二', 'Two', 1), kanji('三', 'Three', 1), kanji('四', 'Four', 1)];
    const choices = pickChoices(target, pool, new Map(pool.map((x) => [x.id, x])), { random: seeded(5) });
    assert.ok(!choices.includes(alsoOne));
    assert.equal(choices.length, 4);
  });

  it('uses words sharing a kanji as wrong choices for a word', () => {
    const word = (glyph, meaning, level) => item({ type: 'vocabulary', glyph, meanings: [{ text: meaning, primary: true }], level });
    const target = word('大人', 'Adult', 3);
    const sharing = word('大きい', 'Big', 30);
    const pool = [target, sharing, ...Array.from({ length: 10 }, (_, i) => word(`w${i}`, `W${i}`, 3))];
    const choices = pickChoices(target, pool, new Map(pool.map((x) => [x.id, x])), { random: seeded(9) });
    assert.ok(choices.includes(sharing));
  });

  it('returns fewer choices when the pool is small', () => {
    const target = kanji('一', 'One', 1);
    const pool = [target, kanji('二', 'Two', 1)];
    assert.equal(pickChoices(target, pool, new Map(pool.map((x) => [x.id, x]))).length, 2);
  });
});

// ---------- Time ----------
describe('time formatting', () => {
  it('formatDuration', () => {
    assert.equal(formatDuration(42_000), '42 s');
    assert.equal(formatDuration(125_000), '2 min 05 s');
    assert.equal(formatDuration(3_900_000), '1 h 05 min');
  });
  it('formatAverage keeps a decimal under 10 s', () => {
    assert.equal(formatAverage(3_450), '3.5 s');
    assert.equal(formatAverage(12_000), '12 s');
  });
  it('projectionText applies the average to the cards left', () => {
    assert.equal(projectionText(60_000, 10, 20), 'about 2 min 00 s at this pace');
    assert.equal(projectionText(0, 0, 20), '');
  });
});

// ---------- Text export ----------
describe('exportText', () => {
  it('writes one "Japanese: meanings" line per item, in the given order, primary meaning first', () => {
    const items = [
      item({ type: 'vocabulary', glyph: '要点', meanings: [{ text: 'Main Point', primary: true }, { text: 'Gist', primary: false }] }),
      item({ glyph: '一', meanings: [{ text: 'One', primary: true }] }),
    ];
    assert.deepEqual(exportText(items), { text: '要点: Main Point, Gist\n一: One\n', count: 2, skipped: 0 });
  });
  it('leaves out radicals that only have an image', () => {
    const items = [item({ type: 'radical', glyph: null, image: 'r.svg' }), item({ type: 'radical', glyph: '口', meanings: [{ text: 'Mouth', primary: true }] })];
    assert.deepEqual(exportText(items), { text: '口: Mouth\n', count: 1, skipped: 1 });
  });
  it('gives an empty text for an empty list', () => {
    assert.deepEqual(exportText([]), { text: '', count: 0, skipped: 0 });
  });
  it('names the file with the local date', () => {
    assert.equal(exportFileName(new Date(2026, 11, 7)), 'wanikani-2026-12-07.txt');
  });
});

// ---------- Kakehashi links ----------
describe('kakehashiUrl', () => {
  const base = 'https://menhiru.com/japanese/kakehashi/search';
  it('opens the kanji page of a kanji, and of a radical that has a character', () => {
    assert.equal(kakehashiUrl(item({ glyph: '絡' })), `${base}?k=%E7%B5%A1`);
    assert.equal(kakehashiUrl(item({ type: 'radical', glyph: '口' })), `${base}?k=%E5%8F%A3`);
  });
  it('searches a word, without the tilde of affixes', () => {
    assert.equal(kakehashiUrl(item({ type: 'vocabulary', glyph: '補う' })), `${base}?q=%E8%A3%9C%E3%81%86`);
    assert.equal(kakehashiUrl(item({ type: 'vocabulary', glyph: '〜円' })), `${base}?q=%E5%86%86`);
  });
  it('has no link for a radical that only has an image', () => {
    assert.equal(kakehashiUrl(item({ type: 'radical', glyph: null, image: 'r.svg' })), null);
  });
});
