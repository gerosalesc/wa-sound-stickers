import type { SoundStickerRecord, SoundStickerSummary } from '../core/types';

const DB_NAME = 'wa_sound_stickers_v1';
const DB_VERSION = 1;
const STORE_NAME = 'stickers';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('No se pudo abrir IndexedDB'));
    };
  });
  return dbPromise;
}

function toSummary(record: SoundStickerRecord): SoundStickerSummary {
  return {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    favorite: record.favorite,
    durationSec: record.durationSec,
    webpBytes: record.webpBytes,
    audioBytes: record.audioBytes,
    audioMimeType: record.audioMimeType,
    videoBytes: record.videoBytes,
    videoMimeType: record.videoMimeType,
    webpBase64: record.webpBase64,
    emojis: record.emojis,
  };
}

function runRead<T>(fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = fn(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('Error de lectura en IndexedDB'));
      }),
  );
}

function runWrite(fn: (store: IDBObjectStore) => void): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        fn(store);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Error de escritura en IndexedDB'));
      }),
  );
}

export async function listStickers(): Promise<SoundStickerSummary[]> {
  const all = await runRead<SoundStickerRecord[]>((store) => store.getAll());
  return all
    .map(toSummary)
    .sort((a, b) => {
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
}

export async function getSticker(id: string): Promise<SoundStickerRecord | null> {
  const record = await runRead<SoundStickerRecord | undefined>((store) => store.get(id));
  return record ?? null;
}

export async function putSticker(sticker: SoundStickerRecord): Promise<void> {
  await runWrite((store) => {
    store.put(sticker);
  });
}

export async function deleteSticker(id: string): Promise<void> {
  await runWrite((store) => {
    store.delete(id);
  });
}

export async function exportAllStickers(): Promise<SoundStickerRecord[]> {
  const all = await runRead<SoundStickerRecord[]>((store) => store.getAll());
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function importManyStickers(stickers: SoundStickerRecord[]): Promise<number> {
  const valid = stickers.filter(
    (s) =>
      typeof s?.id === 'string' &&
      typeof s?.name === 'string' &&
      typeof s?.webpBase64 === 'string' &&
      s.webpBase64.length > 0,
  );
  if (valid.length === 0) return 0;

  await runWrite((store) => {
    for (const item of valid) {
      store.put(item);
    }
  });
  return valid.length;
}
