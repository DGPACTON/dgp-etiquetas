// Histórico dos últimos arquivos, guardado só neste aparelho (IndexedDB).

const DB = "dgp-etiquetas", STORE = "arquivos", KEEP = 12, MAX_BYTES = 20 * 1024 * 1024;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run(mode, fn) {
  return openDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const result = fn(tx.objectStore(STORE));
    tx.oncomplete = () => { db.close(); resolve(result?.result ?? result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  }));
}

export async function listHistory() {
  try {
    const all = await run("readonly", s => s.getAll());
    return (all || []).sort((a, b) => b.date - a.date).map(({ blob, ...meta }) => meta);
  } catch { return []; }
}

export async function getHistoryFile(id) {
  const item = await run("readonly", s => s.get(id));
  return item ? new File([item.blob], item.name, { type: item.type }) : null;
}

export async function addHistory(file, meta) {
  if (!file || file.size > MAX_BYTES) return;
  try {
    const all = await run("readonly", s => s.getAll());
    // Mesmo arquivo de novo: substitui a entrada antiga.
    const dup = (all || []).filter(i => i.name === file.name && i.size === file.size);
    const old = (all || []).sort((a, b) => b.date - a.date).slice(KEEP - 1);
    await run("readwrite", s => {
      for (const i of [...dup, ...old]) s.delete(i.id);
      s.add({ name: file.name, type: file.type, size: file.size, blob: file, date: Date.now(), ...meta });
    });
  } catch { /* histórico é opcional */ }
}
