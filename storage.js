'use strict';

(function (global) {
  const SCHEMA_VERSION = 1;
  const PREFS_KEY = 'tax-radar.prefs.v1';
  const DEDUP_FALLBACK_KEY = 'tax-radar.dedup.v1';
  const DB_NAME = 'tax-radar-dedup';
  const STORE_NAME = 'invoices';

  const DEFAULT_PREFS = {
    schemaVersion: SCHEMA_VERSION,
    targetTaxId: '',
    targetPeriod: '',
    allowPrevPeriod: false,
    sound: true,
    vibrate: true,
    adaptiveEnhance: true,
    showBinarizedPreview: false
  };

  function loadPrefs() {
    try {
      const raw = global.localStorage?.getItem(PREFS_KEY);
      if (!raw) return { ...DEFAULT_PREFS };
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PREFS };
      return {
        ...DEFAULT_PREFS,
        ...parsed,
        schemaVersion: SCHEMA_VERSION,
        targetTaxId: String(parsed.targetTaxId || '').replace(/\D/g, '').slice(0, 8),
        targetPeriod: /^\d{3}-\d{2}$/.test(parsed.targetPeriod || '') ? parsed.targetPeriod : '',
        allowPrevPeriod: Boolean(parsed.allowPrevPeriod),
        sound: parsed.sound !== false,
        vibrate: parsed.vibrate !== false,
        adaptiveEnhance: parsed.adaptiveEnhance !== false,
        showBinarizedPreview: Boolean(parsed.showBinarizedPreview)
      };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  function savePrefs(prefs) {
    try {
      const payload = { ...DEFAULT_PREFS, ...prefs, schemaVersion: SCHEMA_VERSION };
      global.localStorage?.setItem(PREFS_KEY, JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  function loadFallbackMap() {
    try {
      const raw = global.localStorage?.getItem(DEDUP_FALLBACK_KEY);
      if (!raw) return new Map();
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return new Map();
      return new Map(arr.filter((item) => item && item.invoiceNo).map((item) => [item.invoiceNo, item]));
    } catch {
      return new Map();
    }
  }

  function saveFallbackMap(map) {
    try {
      global.localStorage?.setItem(DEDUP_FALLBACK_KEY, JSON.stringify([...map.values()]));
    } catch {
      // Memory fallback still holds the map for this session.
    }
  }

  /**
   * Minimal KB-only invoice track dedup index stored in IndexedDB (no images, no PII).
   * Falls back seamlessly to localStorage / in-memory Map when IndexedDB is unavailable.
   */
  function createDedupStore() {
    let dbPromise = null;
    let memory = loadFallbackMap();
    let mode = 'memory';

    function openDb() {
      if (dbPromise) return dbPromise;
      if (typeof global.indexedDB === 'undefined') {
        mode = 'localStorage';
        dbPromise = Promise.resolve(null);
        return dbPromise;
      }
      dbPromise = new Promise((resolve) => {
        try {
          const req = global.indexedDB.open(DB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              db.createObjectStore(STORE_NAME, { keyPath: 'invoiceNo' });
            }
          };
          req.onsuccess = () => {
            mode = 'indexedDB';
            resolve(req.result);
          };
          req.onerror = () => {
            mode = 'localStorage';
            resolve(null);
          };
          req.onblocked = () => {
            mode = 'localStorage';
            resolve(null);
          };
        } catch {
          mode = 'localStorage';
          resolve(null);
        }
      });
      return dbPromise;
    }

    async function get(invoiceNo) {
      const db = await openDb();
      if (!db) return memory.get(invoiceNo) || null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(invoiceNo);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(memory.get(invoiceNo) || null);
        } catch {
          resolve(memory.get(invoiceNo) || null);
        }
      });
    }

    async function put(entry) {
      // Strictly store ONLY lightweight track metadata — never images or full item text.
      const compact = {
        invoiceNo: entry.invoiceNo,
        period: entry.period,
        buyerTaxId: entry.buyerTaxId,
        sellerTaxId: entry.sellerTaxId,
        totalAmount: entry.totalAmount,
        seenAt: entry.seenAt || new Date().toISOString()
      };
      memory.set(compact.invoiceNo, compact);
      const db = await openDb();
      if (!db) {
        saveFallbackMap(memory);
        return;
      }
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(compact);
          tx.oncomplete = () => resolve();
          tx.onerror = () => {
            saveFallbackMap(memory);
            resolve();
          };
        } catch {
          saveFallbackMap(memory);
          resolve();
        }
      });
    }

    async function remove(invoiceNo) {
      memory.delete(invoiceNo);
      const db = await openDb();
      if (!db) {
        saveFallbackMap(memory);
        return;
      }
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).delete(invoiceNo);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }

    async function count() {
      const db = await openDb();
      if (!db) return memory.size;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).count();
          req.onsuccess = () => resolve(req.result || 0);
          req.onerror = () => resolve(memory.size);
        } catch {
          resolve(memory.size);
        }
      });
    }

    async function clear() {
      memory.clear();
      saveFallbackMap(memory);
      const db = await openDb();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }

    async function getMode() {
      await openDb();
      return mode;
    }

    return { get, put, remove, count, clear, getMode };
  }

  const api = {
    SCHEMA_VERSION,
    PREFS_KEY,
    DEDUP_FALLBACK_KEY,
    DEFAULT_PREFS,
    loadPrefs,
    savePrefs,
    createDedupStore
  };

  global.TaxRadarStorage = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
