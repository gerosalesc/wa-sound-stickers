import {
  DEFAULT_SETTINGS,
  type CollectionExportPayload,
  type ExtensionSettings,
  type RuntimeMessage,
  type RuntimeResponse,
} from '../core/types';
import {
  deleteSticker,
  exportAllStickers,
  getSticker,
  importManyStickers,
  listStickers,
  putSticker,
} from './db';

const SETTINGS_KEY = 'wa_sound_stickers_settings_v1';

async function getSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  return {
    ...DEFAULT_SETTINGS,
    ...(stored[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined),
  };
}

async function saveSettings(settings: ExtensionSettings): Promise<ExtensionSettings> {
  const merged: ExtensionSettings = { ...DEFAULT_SETTINGS, ...settings };
  await chrome.storage.local.set({ [SETTINGS_KEY]: merged });
  return merged;
}

async function openOrFocusWhatsAppWeb(): Promise<void> {
  const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
  const existing = tabs[0];
  if (existing?.id !== undefined) {
    await chrome.tabs.update(existing.id, { active: true });
    if (existing.windowId !== undefined) {
      await chrome.windows.update(existing.windowId, { focused: true });
    }
    await chrome.tabs.sendMessage(existing.id, { type: 'OPEN_STUDIO' }).catch(() => {});
    return;
  }
  await chrome.tabs.create({ url: 'https://web.whatsapp.com/' });
}

async function handleMessage(message: RuntimeMessage): Promise<RuntimeResponse> {
  switch (message.type) {
    case 'LIST_STICKERS': {
      const summaries = await listStickers();
      return { ok: true, data: summaries };
    }
    case 'GET_STICKER': {
      const record = await getSticker(message.id);
      if (!record) return { ok: false, error: 'Sticker no encontrado' };
      return { ok: true, data: record };
    }
    case 'SAVE_STICKER': {
      await putSticker(message.sticker);
      return { ok: true, data: message.sticker.id };
    }
    case 'TOGGLE_FAVORITE': {
      const record = await getSticker(message.id);
      if (!record) return { ok: false, error: 'Sticker no encontrado' };
      record.favorite = !record.favorite;
      record.updatedAt = Date.now();
      await putSticker(record);
      return { ok: true, data: record.favorite };
    }
    case 'RENAME_STICKER': {
      const record = await getSticker(message.id);
      if (!record) return { ok: false, error: 'Sticker no encontrado' };
      record.name = message.name.trim() || record.name;
      record.updatedAt = Date.now();
      await putSticker(record);
      return { ok: true, data: record.name };
    }
    case 'DELETE_STICKER': {
      await deleteSticker(message.id);
      return { ok: true, data: true };
    }
    case 'EXPORT_COLLECTION': {
      const stickers = await exportAllStickers();
      const payload: CollectionExportPayload = {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        stickers,
      };
      return { ok: true, data: payload };
    }
    case 'IMPORT_COLLECTION': {
      if (!message.payload || !Array.isArray(message.payload.stickers)) {
        return { ok: false, error: 'Archivo de respaldo inválido' };
      }
      const importedCount = await importManyStickers(message.payload.stickers);
      return { ok: true, data: importedCount };
    }
    case 'GET_SETTINGS': {
      const settings = await getSettings();
      return { ok: true, data: settings };
    }
    case 'SAVE_SETTINGS': {
      const saved = await saveSettings(message.settings);
      return { ok: true, data: saved };
    }
    case 'OPEN_WHATSAPP_WEB': {
      await openOrFocusWhatsAppWeb();
      return { ok: true, data: true };
    }
    default:
      return { ok: false, error: 'Acción no soportada' };
  }
}

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
  handleMessage(message)
    .then(sendResponse)
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      sendResponse({ ok: false, error: msg });
    });
  return true; // Keep message channel open for async response
});
