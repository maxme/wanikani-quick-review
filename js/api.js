// WaniKani API: paginated reads with rate-limit retries, and incremental syncs (updated_after).

import { API_BASE, JAPANESE_DATA_URL, REVISION } from './config.js';
import { compactStat } from './model.js';
import { CACHE_VERSION, dbSet, loadStatsCache, readCollection, saveStatsCache } from './storage.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// onWait(seconds) is called when WaniKani asks to wait (HTTP 429), before retrying.
async function fetchPage(url, token, onWait, attempt = 0) {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Wanikani-Revision': REVISION,
    },
  });
  // Rate limited: wait for the reset announced by WaniKani, then retry a few times.
  if (res.status === 429 && attempt < 3) {
    const wait = Math.min(Number(res.headers.get('RateLimit-Reset')) || 60, 65);
    onWait?.(wait);
    await sleep(wait * 1000);
    return fetchPage(url, token, onWait, attempt + 1);
  }
  return res;
}

// Follows pagination (next_url) and returns every "data" entry of the collection.
export async function fetchAll(url, token, onWait) {
  const items = [];
  let next = url;
  while (next) {
    const res = await fetchPage(next, token, onWait);
    if (res.status === 401 || res.status === 403) {
      throw new Error('WaniKani rejected the token (401/403). Check that it is valid and has read permission.');
    }
    if (res.status === 429) {
      throw new Error('WaniKani rate limit reached. Try again in a minute.');
    }
    if (!res.ok) {
      throw new Error(`WaniKani error (HTTP ${res.status}).`);
    }
    const json = await res.json();
    items.push(...json.data);
    next = json.pages?.next_url ?? null;
  }
  return items;
}

// Overlap of a few minutes, so no change made during a sync is lost.
const nextSyncDate = () => new Date(Date.now() - 5 * 60 * 1000).toISOString();

// Brings a cached IndexedDB collection up to date and returns { records, changed }.
export async function syncCollection(key, path, token, compact, idOf, cached, onWait) {
  const cache = cached ?? (await readCollection(key)) ?? { version: CACHE_VERSION, syncedAt: null, records: {} };
  const nextSync = nextSyncDate();
  const url = `${API_BASE}/${path}`;
  const query = cache.syncedAt ? `${url.includes('?') ? '&' : '?'}${new URLSearchParams({ updated_after: cache.syncedAt })}` : '';
  const changed = await fetchAll(url + query, token, onWait);
  for (const raw of changed) cache.records[idOf(raw)] = compact(raw);
  // Written only when something changed: the next sync then simply starts from the older date.
  if (changed.length || !cache.syncedAt) {
    cache.syncedAt = nextSync;
    await dbSet(key, cache);
  }
  return { records: cache.records, changed: changed.length };
}

// Syncs review_statistics (kept in localStorage) and returns { cache, changed }.
export async function syncStats(token, onWait) {
  const cache = loadStatsCache();
  const nextSync = nextSyncDate();
  const query = cache.syncedAt ? `?${new URLSearchParams({ updated_after: cache.syncedAt })}` : '';
  const changed = await fetchAll(`${API_BASE}/review_statistics${query}`, token, onWait);
  for (const raw of changed) cache.s[raw.data.subject_id] = compactStat(raw);
  cache.syncedAt = nextSync;
  saveStatsCache(cache);
  return { cache, changed: changed.length };
}

// Static file built by scripts/build_japanese_data.py. Loaded once per page; null when it cannot be loaded.
let japaneseData = null;
export function loadJapaneseData() {
  japaneseData ??= fetch(JAPANESE_DATA_URL)
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
  return japaneseData;
}
