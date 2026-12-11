/**
 * Bounded in-memory cache with per-entry TTL expiration.
 */
export function createTtlCache({ maxSize = 250, ttlMs = 10 * 60 * 1000 } = {}) {
  const store = new Map();

  function get(key) {
    const entry = store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      store.delete(key);
      return undefined;
    }
    // Refresh insertion order for LRU eviction
    store.delete(key);
    store.set(key, entry);
    return entry.value;
  }

  function set(key, value, customTtlMs = ttlMs) {
    if (store.has(key)) store.delete(key);
    if (store.size >= maxSize) {
      const oldest = store.keys().next().value;
      if (oldest !== undefined) store.delete(oldest);
    }
    store.set(key, {
      value,
      expiresAt: Date.now() + customTtlMs
    });
  }

  function clear() {
    store.clear();
  }

  return {
    get,
    set,
    clear,
    get size() {
      return store.size;
    }
  };
}
