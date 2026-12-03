import {
  deleteSticker,
  exportAllStickers,
  getSticker,
  importManyStickers,
  listStickers,
  putSticker,
} from '../src/background/db';
import {
  DEFAULT_SETTINGS,
  type CollectionExportPayload,
  type ExtensionSettings,
  type RuntimeMessage,
  type RuntimeResponse,
} from '../src/core/types';

const SETTINGS_STORAGE_KEY = 'wa_sound_stickers_playground_settings_v1';

function readLocalSettings(): ExtensionSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<ExtensionSettings>) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function writeLocalSettings(settings: ExtensionSettings): ExtensionSettings {
  const merged = { ...DEFAULT_SETTINGS, ...settings };
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(merged));
  return merged;
}

async function dispatchRuntimeMessage(message: RuntimeMessage): Promise<RuntimeResponse> {
  switch (message.type) {
    case 'LIST_STICKERS':
      return { ok: true, data: await listStickers() };
    case 'GET_STICKER': {
      const rec = await getSticker(message.id);
      return rec ? { ok: true, data: rec } : { ok: false, error: 'Sticker no encontrado' };
    }
    case 'SAVE_STICKER':
      await putSticker(message.sticker);
      return { ok: true, data: message.sticker.id };
    case 'TOGGLE_FAVORITE': {
      const rec = await getSticker(message.id);
      if (!rec) return { ok: false, error: 'Sticker no encontrado' };
      rec.favorite = !rec.favorite;
      rec.updatedAt = Date.now();
      await putSticker(rec);
      return { ok: true, data: rec.favorite };
    }
    case 'RENAME_STICKER': {
      const rec = await getSticker(message.id);
      if (!rec) return { ok: false, error: 'Sticker no encontrado' };
      rec.name = message.name.trim() || rec.name;
      rec.updatedAt = Date.now();
      await putSticker(rec);
      return { ok: true, data: rec.name };
    }
    case 'DELETE_STICKER':
      await deleteSticker(message.id);
      return { ok: true, data: true };
    case 'EXPORT_COLLECTION': {
      const stickers = await exportAllStickers();
      const payload: CollectionExportPayload = {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        stickers,
      };
      return { ok: true, data: payload };
    }
    case 'IMPORT_COLLECTION':
      return { ok: true, data: await importManyStickers(message.payload.stickers ?? []) };
    case 'GET_SETTINGS':
      return { ok: true, data: readLocalSettings() };
    case 'SAVE_SETTINGS':
      return { ok: true, data: writeLocalSettings(message.settings) };
    case 'OPEN_WHATSAPP_WEB':
      return { ok: true, data: true };
    default:
      return { ok: false, error: 'Acción no soportada en el sandbox' };
  }
}

const g = globalThis as unknown as {
  chrome?: {
    runtime?: {
      id?: string;
      sendMessage?: (message: RuntimeMessage) => Promise<RuntimeResponse>;
    };
  };
};

if (!g.chrome?.runtime?.id) {
  g.chrome = {
    ...(g.chrome ?? {}),
    runtime: {
      ...(g.chrome?.runtime ?? {}),
      sendMessage: (message: RuntimeMessage) => dispatchRuntimeMessage(message),
    },
  };
}
