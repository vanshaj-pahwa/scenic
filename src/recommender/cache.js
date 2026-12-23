// Caches for the engine. Normalized features live in IndexedDB so a warm
// load makes no requests; when IndexedDB is missing or blocked everything
// falls back to memory for the visit. Entries carry their own timestamp
// and the reader decides how old is too old.

export const createMemoryCache = () => {
  const map = new Map();
  return {
    get: async (key) => (map.has(key) ? map.get(key) : null),
    set: async (key, value) => {
      map.set(key, value);
    },
    delete: async (key) => {
      map.delete(key);
    },
    clear: async () => {
      map.clear();
    },
  };
};

const DB_NAME = "scenic-recommender";
const STORE = "entries";

const openDb = (idb) =>
  new Promise((resolve, reject) => {
    let req;
    try {
      req = idb.open(DB_NAME, 1);
    } catch (e) {
      reject(e);
      return;
    }
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("blocked"));
  });

// IndexedDB-backed cache with the same interface. Any failure (private
// mode, quota, a corrupt database) quietly switches to memory.
export const createIdbCache = (idb = typeof indexedDB !== "undefined" ? indexedDB : null) => {
  const memory = createMemoryCache();
  let dbPromise = null;
  let broken = !idb;

  const db = () => {
    if (broken) return Promise.resolve(null);
    if (!dbPromise) {
      dbPromise = openDb(idb).catch(() => {
        broken = true;
        return null;
      });
    }
    return dbPromise;
  };

  const tx = async (mode, fn) => {
    const d = await db();
    if (!d) return undefined;
    return new Promise((resolve) => {
      try {
        const t = d.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        t.oncomplete = () => resolve(req ? req.result : undefined);
        t.onerror = () => resolve(undefined);
        t.onabort = () => resolve(undefined);
      } catch (e) {
        resolve(undefined);
      }
    });
  };

  return {
    get: async (key) => {
      const hit = await memory.get(key);
      if (hit) return hit;
      const value = await tx("readonly", (s) => s.get(key));
      return value && typeof value === "object" ? value : null;
    },
    set: async (key, value) => {
      await memory.set(key, value);
      await tx("readwrite", (s) => s.put(value, key));
    },
    delete: async (key) => {
      await memory.delete(key);
      await tx("readwrite", (s) => s.delete(key));
    },
    clear: async () => {
      await memory.clear();
      await tx("readwrite", (s) => s.clear());
    },
  };
};

// Read an entry written by `put`, or null when missing, malformed or older
// than ttl.
export const readFresh = async (cache, key, ttl, now) => {
  try {
    const entry = await cache.get(key);
    if (!entry || typeof entry !== "object" || !Number.isFinite(entry.at) || entry.data == null) return null;
    if (now - entry.at > ttl || entry.at > now + 60000) return null;
    return entry.data;
  } catch (e) {
    return null;
  }
};

export const put = async (cache, key, data, now) => {
  try {
    await cache.set(key, { at: now, data });
  } catch (e) {
    /* a cache that cannot be written is only slower */
  }
};
