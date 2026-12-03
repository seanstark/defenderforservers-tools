"use strict";
(() => {
  const database = "arc-entra-cache-db";
  const store = "snapshots";
  const epochs = new Map();
  function transact(key, mode, action) {
    const epoch = epochs.get(key) || 0;
    return new Promise((resolve, reject) => {
      let db, tx, result, finished = false;
      const finish = error => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (error && tx) {
          try { tx.abort(); } catch (abortError) { console.warn("Snapshot transaction could not be aborted.", abortError); }
        }
        db?.close();
        if (error) reject(error);
        else resolve(result);
      };
      const timer = setTimeout(() => finish(new Error("Snapshot cache timed out.")), 1500);
      try {
        const request = indexedDB.open(database, 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store);
        };
        request.onblocked = () => finish(new Error("Snapshot cache is blocked."));
        request.onerror = () => finish(request.error || new Error("Snapshot cache could not be opened."));
        request.onsuccess = () => {
          db = request.result;
          if (finished || epoch !== (epochs.get(key) || 0)) { db.close(); finish(); return; }
          try {
            tx = db.transaction(store, mode);
            tx.oncomplete = () => finish();
            tx.onerror = () => finish(tx.error || new Error("Snapshot cache transaction failed."));
            tx.onabort = () => finish(tx.error || new Error("Snapshot cache transaction was aborted."));
            action(tx.objectStore(store), value => { result = value; });
          } catch (error) { finish(error); }
        };
      } catch (error) { finish(error); }
    });
  }
  function readSession(key) {
    try { return JSON.parse(sessionStorage.getItem(key) || "null"); }
    catch (error) { console.warn("Snapshot session cache could not be read.", error); return null; }
  }
  window.reportSnapshotCache = {
    async read(key) {
      const epoch = epochs.get(key) || 0;
      const session = readSession(key);
      let stored;
      try {
        stored = await transact(key, "readonly", (objectStore, done) => {
          objectStore.get(key).onsuccess = event => done(event.target.result);
        });
      } catch (error) { console.warn("Snapshot cache read failed; using session cache and live API.", error); }
      if (epoch !== (epochs.get(key) || 0)) return null;
      return Number(stored?.savedAt) > Number(session?.savedAt || 0) ? stored : session;
    },
    async write(key, record) {
      try {
        if (Number(readSession(key)?.savedAt || 0) <= record.savedAt) {
          if (record.items.length <= 1500) sessionStorage.setItem(key, JSON.stringify(record));
          else sessionStorage.removeItem(key);
        }
      } catch (error) { console.warn("Snapshot session cache could not be saved.", error); }
      try {
        await transact(key, "readwrite", objectStore => {
          objectStore.get(key).onsuccess = event => {
            if (Number(event.target.result?.savedAt || 0) <= record.savedAt) objectStore.put(record, key);
          };
        });
      } catch (error) { console.warn("Snapshot cache write failed; live report remains available.", error); }
    },
    clear(key) {
      epochs.set(key, (epochs.get(key) || 0) + 1);
      try { sessionStorage.removeItem(key); }
      catch (error) { console.warn("Snapshot session cache could not be cleared.", error); }
      void transact(key, "readwrite", objectStore => objectStore.delete(key))
        .catch(error => console.warn("Snapshot cache could not be cleared.", error));
    }
  };
})();
