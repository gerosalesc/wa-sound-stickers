export type SendMode =
  | 'native_audio_sticker'
  | 'sticker_and_audio'
  | 'video_with_sound'
  | 'sticker_only'
  | 'audio_only';

export interface StickerExifMeta {
  packId: string;
  packName: string;
  publisher: string;
  emojis: string[];
}

export interface StickerCropState {
  zoom: number;
  offsetX: number;
  offsetY: number;
  topText?: string;
  bottomText?: string;
}

export interface SoundStickerRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  favorite: boolean;
  durationSec: number;
  width: 512;
  height: 512;
  webpBytes: number;
  audioBytes: number;
  audioMimeType: string;
  videoBytes: number;
  videoMimeType: string;
  webpBase64: string;
  audioBase64: string;
  syncedVideoBase64: string;
  emojis: string[];
  crop?: StickerCropState;
}

export interface SoundStickerSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  favorite: boolean;
  durationSec: number;
  webpBytes: number;
  audioBytes: number;
  audioMimeType: string;
  videoBytes: number;
  videoMimeType: string;
  webpBase64: string;
  emojis: string[];
}

export interface ExtensionSettings {
  sendMode: SendMode;
  autoSend: boolean;
  defaultPackName: string;
  defaultPublisher: string;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  sendMode: 'native_audio_sticker',
  autoSend: false,
  defaultPackName: 'Sound Stickers Studio',
  defaultPublisher: 'WA Sound Stickers',
};

export interface CollectionExportPayload {
  schemaVersion: 1;
  exportedAt: string;
  stickers: SoundStickerRecord[];
}

export type RuntimeMessage =
  | { type: 'LIST_STICKERS' }
  | { type: 'GET_STICKER'; id: string }
  | { type: 'SAVE_STICKER'; sticker: SoundStickerRecord }
  | { type: 'TOGGLE_FAVORITE'; id: string }
  | { type: 'RENAME_STICKER'; id: string; name: string }
  | { type: 'DELETE_STICKER'; id: string }
  | { type: 'EXPORT_COLLECTION' }
  | { type: 'IMPORT_COLLECTION'; payload: CollectionExportPayload }
  | { type: 'GET_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; settings: ExtensionSettings }
  | { type: 'OPEN_WHATSAPP_WEB' };

export type RuntimeResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };
