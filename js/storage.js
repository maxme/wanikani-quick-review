// Browser storage: localStorage for small things (token, preferences, statistics), IndexedDB for the
// subjects and assignments. Every access is guarded: private browsing or blocked storage must not break the app.

import { STORAGE_PREFS, STORAGE_STATS } from './config.js';

export function storageGet(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
export function storageSet(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}
export function storageRemove(key) {
  try { window.localStorage.removeItem(key); } catch { /* storage unavailable */ }
}

export function loadPrefs() {
  try {
    return JSON.parse(storageGet(STORAGE_PREFS) || '{}');
  } catch { return {}; }
}

export function loadStatsCache() {
  try {
    const cache = JSON.parse(storageGet(STORAGE_STATS) || 'null');
    if (cache && typeof cache.syncedAt === 'string' && cache.s) return cache;
  } catch { /* corrupt cache: start again */ }
  return { syncedAt: null, s: {} };
}

export function saveStatsCache(cache) {
  storageSet(STORAGE_STATS, JSON.stringify({ syncedAt: cache.syncedAt, s: cache.s }));
}

// ---------- IndexedDB ----------
// Subjects and assignments of every level are kept here (too large for localStorage).
const DB_NAME = 'wk-quick-review';
const DB_STORE = 'cache';
// Bump when the compact format changes: older caches are then downloaded again.
// v2: subjects hold their visually similar kanji.
export const CACHE_VERSION = 2;
let dbPromise = null;

function openDb() {
  dbPromise ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return dbPromise;
}

// Runs one request on the store; resolves with its result, or null on any error.
async function dbRequest(mode, run) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DB_STORE, mode);
      const req = run(tx.objectStore(DB_STORE));
      tx.oncomplete = () => resolve(req.result ?? null);
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch { resolve(null); }
  });
}

export const dbGet = (key) => dbRequest('readonly', (store) => store.get(key));
export const dbSet = (key, value) => dbRequest('readwrite', (store) => store.put(value, key));
export const dbClear = () => dbRequest('readwrite', (store) => store.clear());

export async function readCollection(key) {
  const stored = await dbGet(key);
  return stored?.version === CACHE_VERSION ? stored : null;
}
