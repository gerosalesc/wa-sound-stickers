// Runs in WhatsApp Web MAIN world to interact with Comet modules safely without eval/unsafe-eval.

import {
  buildNativeStickerAudioModel,
  inspectE2ESpecFieldNames,
  normalizeNestedAudioProto,
  normalizeUnixSeconds,
  unwrapAudioStickerProto,
  wrapStickerProtoAsAudioSticker,
  type AudioStickerFieldNames,
} from './audio-sticker-proto';

type BridgeAction =
  | 'PING'
  | 'SEND_NATIVE_STICKER'
  | 'SEND_NATIVE_AUDIO_STICKER'
  | 'SEND_NATIVE_MEDIA';

interface BridgeRequest {
  source: 'WA_SOUND_STICKERS_CONTENT';
  requestId: string;
  action: BridgeAction;
  webpBase64?: string;
  audioBase64?: string;
  audioMimeType?: string;
  audioFilename?: string;
  durationSec?: number;
  emojis?: string[];
  base64?: string;
  mimeType?: string;
  filename?: string;
  mediaKind?: 'ptt' | 'audio' | 'video';
  caption?: string;
}

interface BridgeResponse {
  source: 'WA_SOUND_STICKERS_MAIN';
  requestId: string;
  ok: boolean;
  activeChatName?: string;
  nativeSupported?: boolean;
  fallbackRequired?: boolean;
  method?: string;
  reason?: string;
}

type CometRequire = ((moduleName: string) => unknown) | undefined;

interface ChatCollectionLike {
  getActive?: () => Record<string, unknown> | undefined;
  findFirst?: (pred: (m: Record<string, unknown>) => boolean) => Record<string, unknown> | undefined;
  getModelsArray?: () => Array<Record<string, unknown>>;
}

interface OpaqueDataStatic {
  createFromData: (blob: BlobPart, type?: string) => Promise<Record<string, unknown>>;
}

interface MediaPrepLike {
  waitForPrep: () => Promise<Record<string, unknown>>;
  sendToChat: ((...args: unknown[]) => Promise<unknown>) & { length: number };
}

interface MsgKeyConstructor {
  new (opts: Record<string, unknown>): unknown;
  newId: () => Promise<string>;
}

interface UploadedMediaResult {
  url?: string;
  directPath?: string;
  mediaKey?: string;
  mediaKeyTimestamp?: number;
  encFilehash?: string;
  filehash: string;
  sidecar?: unknown;
  rawInfo: Record<string, unknown>;
}

interface PendingAudioStickerEntry {
  syntheticAudioMsg: Record<string, unknown>;
  audioUpload: UploadedMediaResult;
  seconds: number;
  fileLength: number;
  waveform?: Uint8Array;
  emoji?: string;
  timerId: number;
}

interface HookInstallState {
  createMsgHooked: boolean;
  mediaTypeHooked: boolean;
  typeAttrHooked: boolean;
  e2eModule: Record<string, unknown> | null;
  fieldNames: AudioStickerFieldNames;
  origCreateMsgProtobuf: ((...args: unknown[]) => unknown) | null;
  lastError?: string;
}

const pendingAudioStickers = new Map<string, PendingAudioStickerEntry>();

const hookState: HookInstallState = {
  createMsgHooked: false,
  mediaTypeHooked: false,
  typeAttrHooked: false,
  e2eModule: null,
  fieldNames: inspectE2ESpecFieldNames(null),
  origCreateMsgProtobuf: null,
};

function getCometRequire(): CometRequire {
  const win = window as unknown as { require?: CometRequire };
  return typeof win.require === 'function' ? win.require : undefined;
}

function getModulesMap(req: CometRequire): Record<string, unknown> | null {
  if (!req) return null;
  try {
    const debugMod = req('__debug') as { modulesMap?: Record<string, unknown> } | undefined;
    if (debugMod?.modulesMap && typeof debugMod.modulesMap === 'object') {
      return debugMod.modulesMap;
    }
  } catch {
    // Ignore when __debug is unavailable (e.g. non-Comet environment)
  }
  return null;
}

/**
 * Checks Comet's __debug.modulesMap before calling require(id) so unknown modules
 * never trigger Meta ErrorUtils console errors.
 */
function safeRequire(
  req: CometRequire,
  id: string,
  modulesMap: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!req) return null;
  if (modulesMap && !Object.prototype.hasOwnProperty.call(modulesMap, id)) {
    return null;
  }
  try {
    const mod = req(id);
    return mod && (typeof mod === 'object' || typeof mod === 'function')
      ? (mod as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function findModuleWithExport(
  req: CometRequire,
  modulesMap: Record<string, unknown> | null,
  exportName: string,
  exactNames: string[],
  namePattern: RegExp,
): { moduleId: string; mod: Record<string, unknown> } | null {
  for (const name of exactNames) {
    const mod = safeRequire(req, name, modulesMap);
    if (typeof mod?.[exportName] === 'function') {
      return { moduleId: name, mod };
    }
  }

  if (!modulesMap) return null;

  for (const [id, rawEntry] of Object.entries(modulesMap)) {
    if (!/^(?:use)?WA/.test(id)) continue;
    const entry = rawEntry as { exports?: Record<string, unknown> } | undefined;
    if (typeof entry?.exports?.[exportName] === 'function') {
      return { moduleId: id, mod: entry.exports };
    }
  }

  for (const id of Object.keys(modulesMap)) {
    if (!namePattern.test(id)) continue;
    const mod = safeRequire(req, id, modulesMap);
    if (typeof mod?.[exportName] === 'function') {
      return { moduleId: id, mod };
    }
  }

  return null;
}

function findProtobufsE2EModule(
  req: CometRequire,
  modulesMap: Record<string, unknown> | null,
): Record<string, unknown> | null {
  const isE2E = (mod: Record<string, unknown> | null): boolean =>
    Boolean(mod?.MessageSpec && (mod.StickerMessageSpec || mod.Message$StickerMessageSpec));

  for (const hint of ['WAWebProtobufsE2E.pb', 'WAWebProtobufsE2E']) {
    const mod = safeRequire(req, hint, modulesMap);
    if (isE2E(mod)) return mod;
  }

  if (!modulesMap) return null;

  for (const [id, rawEntry] of Object.entries(modulesMap)) {
    if (!/^WAWeb/.test(id)) continue;
    const entry = rawEntry as { exports?: Record<string, unknown> } | undefined;
    if (entry?.exports && isE2E(entry.exports)) {
      return entry.exports;
    }
  }

  for (const id of Object.keys(modulesMap)) {
    if (!/^WAWeb.*Proto.*E2E/i.test(id)) continue;
    const mod = safeRequire(req, id, modulesMap);
    if (isE2E(mod)) return mod;
  }

  return null;
}

function resolveOpaqueData(mod: Record<string, unknown> | null): OpaqueDataStatic | null {
  if (!mod) return null;
  const candidate =
    typeof (mod as unknown as OpaqueDataStatic).createFromData === 'function'
      ? mod
      : (mod.OpaqueData ?? mod.default);
  if (
    candidate &&
    (typeof candidate === 'object' || typeof candidate === 'function') &&
    typeof (candidate as OpaqueDataStatic).createFromData === 'function'
  ) {
    return candidate as OpaqueDataStatic;
  }
  return null;
}

function resolveMsgKey(mod: Record<string, unknown> | null): MsgKeyConstructor | null {
  if (!mod) return null;
  const candidate = typeof mod === 'function' ? mod : (mod.MsgKey ?? mod.default);
  if (
    typeof candidate === 'function' &&
    typeof (candidate as unknown as MsgKeyConstructor).newId === 'function'
  ) {
    return candidate as unknown as MsgKeyConstructor;
  }
  return null;
}

function resolvePrepRawMedia(
  req: CometRequire,
  modulesMap: Record<string, unknown> | null,
): ((data: unknown, options: Record<string, unknown>) => MediaPrepLike) | null {
  const prepRawMod = safeRequire(req, 'WAWebPrepRawMedia', modulesMap);
  if (typeof prepRawMod?.prepRawMedia === 'function') {
    return prepRawMod.prepRawMedia as (data: unknown, options: Record<string, unknown>) => MediaPrepLike;
  }
  const mediaPrepMod = safeRequire(req, 'WAWebMediaPrep', modulesMap);
  if (typeof mediaPrepMod?.prepRawMedia === 'function') {
    return mediaPrepMod.prepRawMedia as (data: unknown, options: Record<string, unknown>) => MediaPrepLike;
  }
  return null;
}

function pickActiveFromCollection(col: unknown): Record<string, unknown> | null {
  if (!col || typeof col !== 'object') return null;
  const c = col as ChatCollectionLike;
  if (typeof c.getActive === 'function') {
    const active = c.getActive();
    if (active) return active;
  }
  if (typeof c.findFirst === 'function') {
    const active = c.findFirst((m) => Boolean(m?.active));
    if (active) return active;
  }
  if (typeof c.getModelsArray === 'function') {
    const models = c.getModelsArray();
    const active = models.find((m) => Boolean(m?.active));
    if (active) return active;
  }
  return null;
}

function findActiveChat(
  req: CometRequire,
  modulesMap: Record<string, unknown> | null,
): Record<string, unknown> | null {
  const collectionsMod = safeRequire(req, 'WAWebCollections', modulesMap);
  const chatCollectionMod = safeRequire(req, 'WAWebChatCollection', modulesMap);
  const chatModelMod = safeRequire(req, 'WAWebChatModel', modulesMap);

  const candidates: unknown[] = [
    collectionsMod?.Chat,
    chatCollectionMod?.ChatCollection,
    chatCollectionMod?.default,
    chatModelMod?.ChatCollection,
    collectionsMod?.WAWebNewsletterCollection,
    collectionsMod?.Newsletter,
  ];

  for (const candidate of candidates) {
    const active = pickActiveFromCollection(candidate);
    if (active) return active;
  }
  return null;
}

function getChatDisplayName(chat: Record<string, unknown> | null): string | undefined {
  if (!chat) return undefined;
  const formatted = chat.formattedTitle ?? chat.name;
  if (typeof formatted === 'string' && formatted.trim()) return formatted;
  const contact = chat.contact as Record<string, unknown> | undefined;
  if (typeof contact?.name === 'string' && contact.name.trim()) return contact.name;
  if (typeof contact?.pushname === 'string' && contact.pushname.trim()) return contact.pushname;
  return undefined;
}

function checkNativeCapabilities(
  req: CometRequire,
  modulesMap: Record<string, unknown> | null,
): { supported: boolean; reason: string } {
  if (!req) {
    return {
      supported: false,
      reason: 'Comet module loader unavailable; using DOM upload fallback',
    };
  }

  const uploadManager = safeRequire(req, 'WAWebUploadManager', modulesMap);
  const sendAction = safeRequire(req, 'WAWebSendMsgChatAction', modulesMap);
  const msgKey = resolveMsgKey(safeRequire(req, 'WAWebMsgKey', modulesMap));
  const opaqueData = resolveOpaqueData(safeRequire(req, 'WAWebMediaOpaqueData', modulesMap));
  const prepRawMedia = resolvePrepRawMedia(req, modulesMap);

  const hasDirectSticker =
    typeof uploadManager?.encryptAndUpload === 'function' &&
    typeof sendAction?.addAndSendMsgToChat === 'function' &&
    Boolean(msgKey);
  const hasMediaPrep = Boolean(opaqueData) && Boolean(prepRawMedia);

  if (!hasDirectSticker && !hasMediaPrep) {
    return {
      supported: false,
      reason: 'WhatsApp Web native media modules unavailable; using DOM fallback',
    };
  }

  return {
    supported: true,
    reason:
      hasDirectSticker && hasMediaPrep
        ? 'Native sticker & media dispatchers ready'
        : hasDirectSticker
          ? 'Native direct sticker dispatcher ready'
          : 'Native MediaPrep dispatcher ready',
  };
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const commaIdx = base64.indexOf(',');
  const clean = commaIdx >= 0 ? base64.slice(commaIdx + 1) : base64;
  const binary = atob(clean);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
  }
  return btoa(chunks.join(''));
}

async function sha256Base64(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return uint8ArrayToBase64(new Uint8Array(digest));
}

function randomMediaKeyBase64(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return uint8ArrayToBase64(bytes);
}

function isAnimatedWebpBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 21) return false;
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (riff !== 'RIFF' || webp !== 'WEBP') return false;

  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const fourCC = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3],
    );
    const size =
      (bytes[offset + 4] |
        (bytes[offset + 5] << 8) |
        (bytes[offset + 6] << 16) |
        (bytes[offset + 7] << 24)) >>>
      0;

    if (fourCC === 'VP8X' && offset + 9 <= bytes.length) {
      if ((bytes[offset + 8] & 0x02) !== 0) return true;
    } else if (fourCC === 'ANIM' || fourCC === 'ANMF') {
      return true;
    }

    offset += 8 + size + (size % 2);
  }
  return false;
}

async function generateAudioWaveform(
  file: File,
): Promise<{ duration: number; waveform: Uint8Array } | undefined> {
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return undefined;

  const ctx = new AudioCtx();
  try {
    const audioData = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(audioData);
    const rawData = audioBuffer.getChannelData(0);
    const samples = 64;
    const blockSize = Math.max(1, Math.floor(rawData.length / samples));
    const filtered: number[] = [];

    for (let i = 0; i < samples; i++) {
      const start = blockSize * i;
      let sum = 0;
      let count = 0;
      for (let j = 0; j < blockSize && start + j < rawData.length; j++) {
        sum += Math.abs(rawData[start + j]);
        count++;
      }
      filtered.push(count > 0 ? sum / count : 0);
    }

    const maxPeak = Math.max(...filtered);
    const scale = maxPeak > 0 ? 1 / maxPeak : 0;
    const waveform = new Uint8Array(
      filtered.map((val) => Math.min(100, Math.floor(100 * val * scale))),
    );

    return {
      duration: Math.max(1, Math.round(audioBuffer.duration)),
      waveform,
    };
  } catch {
    return undefined;
  } finally {
    await ctx.close().catch(() => {});
  }
}

function getUploadQpl(req: CometRequire, modulesMap: Record<string, unknown> | null): unknown {
  const qplMod = safeRequire(req, 'WAWebStartMediaUploadQpl', modulesMap);
  if (typeof qplMod?.startMediaUploadQpl !== 'function') return undefined;
  try {
    return (qplMod.startMediaUploadQpl as (args: { entryPoint: string }) => unknown)({
      entryPoint: 'MediaUpload',
    });
  } catch {
    return undefined;
  }
}

async function uploadViaUploadManager(
  req: CometRequire,
  modulesMap: Record<string, unknown> | null,
  file: File,
  bytes: Uint8Array<ArrayBuffer>,
  uploadType: 'sticker' | 'audio',
): Promise<UploadedMediaResult> {
  const uploadManager = safeRequire(req, 'WAWebUploadManager', modulesMap);
  if (typeof uploadManager?.encryptAndUpload !== 'function') {
    throw new Error('WAWebUploadManager.encryptAndUpload unavailable');
  }

  const filehash = await sha256Base64(bytes);
  const mediaKey = randomMediaKeyBase64();
  const uploadQpl = getUploadQpl(req, modulesMap);
  const controller = new AbortController();

  const encryptAndUpload = uploadManager.encryptAndUpload as (
    args: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;

  const uploadedInfo = await encryptAndUpload({
    blob: file,
    type: uploadType,
    signal: controller.signal,
    mediaKey,
    ...(uploadQpl !== undefined ? { uploadQpl } : {}),
  });

  return {
    url: (uploadedInfo.url ??
      uploadedInfo.mmsUrl ??
      uploadedInfo.clientUrl ??
      uploadedInfo.deprecatedMms3Url) as string | undefined,
    directPath: uploadedInfo.directPath as string | undefined,
    mediaKey: (uploadedInfo.mediaKey as string | undefined) ?? mediaKey,
    mediaKeyTimestamp: normalizeUnixSeconds(uploadedInfo.mediaKeyTimestamp as number | undefined),
    encFilehash: (uploadedInfo.encFilehash ??
      uploadedInfo.uploadhash ??
      uploadedInfo.uploadHash) as string | undefined,
    filehash: (uploadedInfo.filehash as string | undefined) ?? filehash,
    sidecar: uploadedInfo.sidecar ?? uploadedInfo.streamingSidecar,
    rawInfo: uploadedInfo,
  };
}

async function prepareAndUploadViaMmsV4(
  req: CometRequire,
  modulesMap: Record<string, unknown> | null,
  file: File,
  mimeType: string,
  prepOptions: Record<string, unknown>,
  isNewsletter: boolean,
  mediaKind: 'ptt' | 'audio' | 'video',
): Promise<{
  mediaData: Record<string, unknown>;
  mediaJson: Record<string, unknown>;
  mediaObject: Record<string, unknown>;
  mediaEntry: Record<string, unknown>;
}> {
  const OpaqueData = resolveOpaqueData(safeRequire(req, 'WAWebMediaOpaqueData', modulesMap));
  const prepRawMedia = resolvePrepRawMedia(req, modulesMap);
  const mediaStorage = safeRequire(req, 'WAWebMediaStorage', modulesMap);
  const mmsTypes = safeRequire(req, 'WAWebMmsMediaTypes', modulesMap);
  const mmsUpload = safeRequire(req, 'WAWebMediaMmsV4Upload', modulesMap);

  if (
    !OpaqueData ||
    !prepRawMedia ||
    typeof mediaStorage?.getOrCreateMediaObject !== 'function' ||
    typeof mmsTypes?.msgToMediaType !== 'function' ||
    typeof mmsUpload?.uploadMedia !== 'function'
  ) {
    throw new Error('WAWebMediaStorage/MmsV4Upload modules unavailable');
  }

  const opaqueData = await OpaqueData.createFromData(file, mimeType);
  const mediaPrep = prepRawMedia(opaqueData, prepOptions);
  const mediaData = await mediaPrep.waitForPrep();
  const filehash = mediaData.filehash as string | undefined;
  if (!filehash) {
    throw new Error('mediaData.filehash missing after waitForPrep');
  }

  const getOrCreateMediaObject = mediaStorage.getOrCreateMediaObject as (
    hash: string,
  ) => Record<string, unknown>;
  const mediaObject = getOrCreateMediaObject(filehash);

  const msgToMediaType = mmsTypes.msgToMediaType as (args: Record<string, unknown>) => unknown;
  const mediaType = msgToMediaType({
    type: mediaData.type,
    isGif: mediaData.isGif,
    isNewsletter,
  });

  if (mediaKind === 'ptt' && mediaData.type === 'ptt' && !mediaData.waveform) {
    const wf = await generateAudioWaveform(file);
    if (wf) {
      mediaData.waveform = wf.waveform;
      mediaData.duration = mediaData.duration ?? wf.duration;
    }
  }

  const blobObj = mediaData.mediaBlob as Record<string, unknown> | undefined;
  if (!blobObj || typeof blobObj.url !== 'function') {
    mediaData.mediaBlob = await OpaqueData.createFromData(
      (mediaData.mediaBlob as BlobPart) ?? file,
      (blobObj?.type as string | undefined) ?? mimeType,
    );
  }

  const readyBlob = mediaData.mediaBlob as {
    url?: () => string;
    autorelease?: () => void;
    formData?: () => unknown;
  };
  if (typeof readyBlob.url === 'function') {
    mediaData.renderableUrl = readyBlob.url();
  }

  const mediaJson =
    typeof (mediaData as { toJSON?: () => Record<string, unknown> }).toJSON === 'function'
      ? (mediaData as { toJSON: () => Record<string, unknown> }).toJSON()
      : { ...mediaData };

  const consolidate = mediaObject.consolidate as ((data: Record<string, unknown>) => void) | undefined;
  consolidate?.(mediaJson);
  readyBlob.autorelease?.();

  const mediaDataUtils = safeRequire(req, 'WAWebMediaDataUtils', modulesMap);
  const blobCacheMod = safeRequire(req, 'WAWebMediaInMemoryBlobCache', modulesMap);
  const shouldUseMediaCache = mediaDataUtils?.shouldUseMediaCache as
    | ((castType: unknown) => boolean)
    | undefined;
  const castToV4 = mmsTypes.castToV4 as ((t: unknown) => unknown) | undefined;
  const blobCache = blobCacheMod?.InMemoryMediaBlobCache as
    | { put?: (hash: string, data: unknown) => void }
    | undefined;

  if (
    shouldUseMediaCache &&
    castToV4 &&
    shouldUseMediaCache(castToV4(mediaObject.type)) &&
    blobCache?.put &&
    typeof readyBlob.formData === 'function'
  ) {
    blobCache.put(filehash, readyBlob.formData());
  }

  const uploadMedia = mmsUpload.uploadMedia as (
    args: Record<string, unknown>,
  ) => Promise<{ mediaEntry?: Record<string, unknown> }>;
  const uploaded = await uploadMedia({
    mimetype: mediaData.mimetype,
    mediaObject,
    mediaType,
  });

  const mediaEntry = uploaded?.mediaEntry;
  if (!mediaEntry) {
    throw new Error('uploadMedia returned empty mediaEntry');
  }

  return { mediaData, mediaJson, mediaObject, mediaEntry };
}

function validateUploadedAudio(res: UploadedMediaResult): UploadedMediaResult {
  const missing: string[] = [];
  if (typeof res.url !== 'string' || !res.url) missing.push('url');
  if (typeof res.directPath !== 'string' || !res.directPath) missing.push('directPath');
  if (typeof res.mediaKey !== 'string' || !res.mediaKey) missing.push('mediaKey');
  if (typeof res.encFilehash !== 'string' || !res.encFilehash) missing.push('encFilehash');
  if (typeof res.filehash !== 'string' || !res.filehash) missing.push('filehash');
  if (missing.length > 0) {
    throw new Error(`Uploaded audio missing required fields: ${missing.join(', ')}`);
  }
  return res;
}

async function uploadAudioForSticker(
  req: CometRequire,
  modulesMap: Record<string, unknown> | null,
  oggFile: File,
  oggBytes: Uint8Array<ArrayBuffer>,
): Promise<UploadedMediaResult> {
  const errors: string[] = [];

  try {
    const res = await uploadViaUploadManager(req, modulesMap, oggFile, oggBytes, 'audio');
    return validateUploadedAudio(res);
  } catch (err) {
    errors.push(`uploadManager: ${errorMessage(err)}`);
  }

  try {
    const filehash = await sha256Base64(oggBytes);
    const { mediaObject, mediaEntry } = await prepareAndUploadViaMmsV4(
      req,
      modulesMap,
      oggFile,
      'audio/ogg; codecs=opus',
      { isAudio: true, isPtt: false },
      false,
      'audio',
    );
    return validateUploadedAudio({
      url: (mediaEntry.mmsUrl ?? mediaEntry.deprecatedMms3Url) as string | undefined,
      directPath: mediaEntry.directPath as string | undefined,
      mediaKey: mediaEntry.mediaKey as string | undefined,
      mediaKeyTimestamp: normalizeUnixSeconds(mediaEntry.mediaKeyTimestamp as number | undefined),
      encFilehash: (mediaEntry.encFilehash ?? mediaEntry.uploadHash) as string | undefined,
      filehash: (mediaObject.filehash as string | undefined) ?? filehash,
      sidecar: mediaEntry.sidecar,
      rawInfo: mediaEntry,
    });
  } catch (err) {
    errors.push(`mmsV4: ${errorMessage(err)}`);
  }

  throw new Error(errors.join(' | '));
}

function wrapExportedFunction<T extends (...args: unknown[]) => unknown>(
  mod: Record<string, unknown>,
  exportName: string,
  wrapperFactory: (orig: T) => T,
): { ok: boolean; orig?: T } {
  const orig = mod[exportName] as T | undefined;
  if (typeof orig !== 'function') return { ok: false };
  const boundOrig = orig.bind(mod) as T;
  const wrapped = wrapperFactory(boundOrig);

  try {
    mod[exportName] = wrapped;
    if (mod[exportName] === wrapped) {
      return { ok: true, orig: boundOrig };
    }
  } catch {
    // Try defineProperty fallback if property has a setter/getter descriptor
  }

  try {
    const desc = Object.getOwnPropertyDescriptor(mod, exportName);
    if (!desc || desc.configurable) {
      Object.defineProperty(mod, exportName, {
        configurable: true,
        enumerable: desc?.enumerable ?? true,
        value: wrapped,
        writable: true,
      });
      if (mod[exportName] === wrapped) {
        return { ok: true, orig: boundOrig };
      }
    }
  } catch {
    // Non-configurable property
  }

  return { ok: false };
}

function extractMsgIds(msg: unknown, proto?: unknown): string[] {
  const ids: string[] = [];

  const pushStr = (val: unknown) => {
    if (typeof val === 'string' && val) ids.push(val);
  };

  const pushKey = (key: unknown) => {
    if (typeof key === 'string' && key) {
      ids.push(key);
      return;
    }
    if (key && typeof key === 'object') {
      const k = key as Record<string, unknown>;
      pushStr(k.id);
      pushStr(k._serialized);
      pushStr(k.$1);
    }
  };

  if (msg && typeof msg === 'object') {
    const rec = msg as Record<string, unknown>;
    pushKey(rec.id);
    pushKey(rec.__x_id);
    pushStr(rec.directPath);
    pushStr(rec.filehash);
    const dataRec = rec.data as Record<string, unknown> | undefined;
    if (dataRec) {
      pushKey(dataRec.id);
      pushStr(dataRec.directPath);
      pushStr(dataRec.filehash);
    }
  }

  if (proto && typeof proto === 'object') {
    const pRec = proto as Record<string, unknown>;
    const f = hookState.fieldNames;
    const directSticker = (pRec[f.stickerField] ?? pRec.stickerMessage) as
      | Record<string, unknown>
      | undefined;
    pushStr(directSticker?.directPath);

    const wrapped = (pRec[f.wrapperField] ?? pRec.audioStickerMessage) as
      | Record<string, unknown>
      | undefined;
    const innerMsg = wrapped?.[f.innerMessageField] as Record<string, unknown> | undefined;
    const innerSticker = (innerMsg?.[f.stickerField] ?? innerMsg?.stickerMessage) as
      | Record<string, unknown>
      | undefined;
    pushStr(innerSticker?.directPath);
  }

  return ids;
}

function findPendingAudioEntry(msg: unknown, proto?: unknown): PendingAudioStickerEntry | null {
  for (const id of extractMsgIds(msg, proto)) {
    const entry = pendingAudioStickers.get(id);
    if (entry) return entry;
  }
  return null;
}

function toMatchingBinary(
  bytes: Uint8Array<ArrayBuffer>,
  preferArrayBuffer: boolean,
): Uint8Array<ArrayBuffer> | ArrayBuffer {
  if (preferArrayBuffer) {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  return bytes;
}

function findAudioSpecFieldByTag(
  e2eModule: Record<string, unknown> | null,
  tag: number,
  fallback: string,
): string {
  const root =
    e2eModule && !e2eModule.AudioMessageSpec && e2eModule.default && typeof e2eModule.default === 'object'
      ? (e2eModule.default as Record<string, unknown>)
      : e2eModule;
  const audioSpec = (root?.AudioMessageSpec ?? root?.Message$AudioMessageSpec) as
    | { internalSpec?: Record<string, unknown> }
    | undefined;
  const specMap = audioSpec?.internalSpec;
  if (specMap && typeof specMap === 'object') {
    for (const [name, entry] of Object.entries(specMap)) {
      if (Array.isArray(entry) && entry[0] === tag) {
        return name;
      }
    }
  }
  return fallback;
}

function findStickerSampleBinaryPref(
  proto: Record<string, unknown>,
  fields: AudioStickerFieldNames,
): boolean {
  const wrapped = proto[fields.wrapperField] as Record<string, unknown> | undefined;
  const innerMsg = wrapped?.[fields.innerMessageField] as Record<string, unknown> | undefined;
  const sticker = (proto[fields.stickerField] ?? innerMsg?.[fields.stickerField]) as
    | Record<string, unknown>
    | undefined;
  const sample = sticker?.fileSha256 ?? sticker?.fileSHA256 ?? sticker?.mediaKey;
  return sample instanceof ArrayBuffer;
}

function buildDirectAudioProto(
  proto: Record<string, unknown>,
  entry: PendingAudioStickerEntry,
): Record<string, unknown> {
  const e2e = hookState.e2eModule;
  const preferArrayBuffer = findStickerSampleBinaryPref(proto, hookState.fieldNames);
  const f = (tag: number, fallback: string) => findAudioSpecFieldByTag(e2e, tag, fallback);

  const audioProto: Record<string, unknown> = {
    [f(1, 'url')]: entry.audioUpload.url ?? '',
    [f(2, 'mimetype')]: 'audio/ogg; codecs=opus',
    [f(3, 'fileSha256')]: toMatchingBinary(
      base64ToUint8Array(entry.audioUpload.filehash),
      preferArrayBuffer,
    ),
    [f(4, 'fileLength')]: entry.fileLength,
    [f(5, 'seconds')]: Math.max(1, Math.round(entry.seconds)),
  };

  if (entry.audioUpload.mediaKey) {
    audioProto[f(7, 'mediaKey')] = toMatchingBinary(
      base64ToUint8Array(entry.audioUpload.mediaKey),
      preferArrayBuffer,
    );
  }
  if (entry.audioUpload.encFilehash) {
    audioProto[f(8, 'fileEncSha256')] = toMatchingBinary(
      base64ToUint8Array(entry.audioUpload.encFilehash),
      preferArrayBuffer,
    );
  }
  if (entry.audioUpload.directPath) {
    audioProto[f(9, 'directPath')] = entry.audioUpload.directPath;
  }
  if (entry.audioUpload.mediaKeyTimestamp !== undefined) {
    audioProto[f(10, 'mediaKeyTimestamp')] = entry.audioUpload.mediaKeyTimestamp;
  }
  if (entry.audioUpload.sidecar) {
    const sidecarVal = entry.audioUpload.sidecar;
    if (typeof sidecarVal === 'string') {
      audioProto[f(18, 'streamingSidecar')] = toMatchingBinary(
        base64ToUint8Array(sidecarVal),
        preferArrayBuffer,
      );
    } else if (sidecarVal instanceof Uint8Array) {
      const copy = new Uint8Array(new ArrayBuffer(sidecarVal.length));
      copy.set(sidecarVal);
      audioProto[f(18, 'streamingSidecar')] = toMatchingBinary(copy, preferArrayBuffer);
    } else {
      audioProto[f(18, 'streamingSidecar')] = sidecarVal;
    }
  }
  if (entry.waveform) {
    const wfCopy = new Uint8Array(new ArrayBuffer(entry.waveform.length));
    wfCopy.set(entry.waveform);
    audioProto[f(19, 'waveform')] = toMatchingBinary(wfCopy, preferArrayBuffer);
  }

  return normalizeNestedAudioProto(audioProto, entry.seconds, entry.fileLength, entry.waveform);
}

function installAudioStickerHooks(
  req: CometRequire,
  modulesMap: Record<string, unknown> | null,
): HookInstallState {
  if (!hookState.e2eModule) {
    hookState.e2eModule = findProtobufsE2EModule(req, modulesMap);
    hookState.fieldNames = inspectE2ESpecFieldNames(hookState.e2eModule);
  }

  if (!hookState.createMsgHooked) {
    const createProtoFound = findModuleWithExport(
      req,
      modulesMap,
      'createMsgProtobuf',
      ['WAWebCreateMsgProtobuf', 'WAWebMsgProtobuf', 'WAWebProtobufCreateMsg'],
      /^WAWeb.*Proto/i,
    );
    if (createProtoFound) {
      const res = wrapExportedFunction(
        createProtoFound.mod,
        'createMsgProtobuf',
        (orig) => {
          hookState.origCreateMsgProtobuf = orig;
          return function wrappedCreateMsgProtobuf(...args: unknown[]): unknown {
            const proto = orig(...args);
            if (!proto || typeof proto !== 'object') return proto;

            const entry = findPendingAudioEntry(args[0], proto);
            if (!entry) return proto;

            const protoObj = proto as Record<string, unknown>;
            const innerNative = unwrapAudioStickerProto(
              protoObj,
              hookState.fieldNames.wrapperField,
              hookState.fieldNames.innerMessageField,
            );
            const nativeSticker = innerNative?.[hookState.fieldNames.stickerField] as
              | Record<string, unknown>
              | undefined;
            if (nativeSticker?.[hookState.fieldNames.audioField]) {
              return wrapStickerProtoAsAudioSticker(
                protoObj,
                {},
                hookState.fieldNames,
                entry.emoji,
              );
            }

            let audioMessageProto: Record<string, unknown> | null = null;
            try {
              const synthProto = orig(entry.syntheticAudioMsg) as
                | Record<string, unknown>
                | undefined;
              const rawAudio = synthProto?.audioMessage as Record<string, unknown> | undefined;
              if (rawAudio && (rawAudio.directPath || rawAudio.mediaKey || rawAudio.url || rawAudio.URL)) {
                const preferArrayBuffer = findStickerSampleBinaryPref(
                  protoObj,
                  hookState.fieldNames,
                );
                let wfVal: Uint8Array | ArrayBuffer | undefined;
                if (entry.waveform) {
                  const wfCopy = new Uint8Array(new ArrayBuffer(entry.waveform.length));
                  wfCopy.set(entry.waveform);
                  wfVal = toMatchingBinary(wfCopy, preferArrayBuffer);
                }
                audioMessageProto = normalizeNestedAudioProto(
                  rawAudio,
                  entry.seconds,
                  entry.fileLength,
                  wfVal,
                );
              }
            } catch {
              audioMessageProto = null;
            }

            if (!audioMessageProto) {
              audioMessageProto = buildDirectAudioProto(protoObj, entry);
            }

            return wrapStickerProtoAsAudioSticker(
              protoObj,
              audioMessageProto,
              hookState.fieldNames,
              entry.emoji,
            );
          };
        },
      );
      hookState.createMsgHooked = res.ok;
      if (!res.ok) {
        hookState.lastError = `Cannot wrap createMsgProtobuf in ${createProtoFound.moduleId}`;
      }
    } else {
      hookState.lastError = 'createMsgProtobuf module not found in Comet store';
    }
  }

  if (!hookState.mediaTypeHooked) {
    const mediaTypeFound = findModuleWithExport(
      req,
      modulesMap,
      'mediaTypeFromProtobuf',
      ['WAWebMediaTypeFromProtobuf'],
      /^WAWeb.*Proto/i,
    );
    if (mediaTypeFound) {
      const res = wrapExportedFunction(
        mediaTypeFound.mod,
        'mediaTypeFromProtobuf',
        (orig) =>
          function wrappedMediaTypeFromProtobuf(...args: unknown[]): unknown {
            const inner = unwrapAudioStickerProto(
              args[0],
              hookState.fieldNames.wrapperField,
              hookState.fieldNames.innerMessageField,
            );
            if (inner) {
              return orig(inner) ?? 'sticker';
            }
            return orig(...args);
          },
      );
      hookState.mediaTypeHooked = res.ok;
    }
  }

  if (!hookState.typeAttrHooked) {
    const typeAttrFound = findModuleWithExport(
      req,
      modulesMap,
      'typeAttributeFromProtobuf',
      ['WAWebTypeAttributeFromProtobuf'],
      /^WAWeb.*Proto/i,
    );
    if (typeAttrFound) {
      const res = wrapExportedFunction(
        typeAttrFound.mod,
        'typeAttributeFromProtobuf',
        (orig) =>
          function wrappedTypeAttributeFromProtobuf(...args: unknown[]): unknown {
            const inner = unwrapAudioStickerProto(
              args[0],
              hookState.fieldNames.wrapperField,
              hookState.fieldNames.innerMessageField,
            );
            if (inner) {
              return orig(inner) ?? 'media';
            }
            return orig(...args);
          },
      );
      hookState.typeAttrHooked = res.ok;
    }
  }

  return hookState;
}

async function buildBaseOutgoingMessage(
  req: CometRequire,
  modulesMap: Record<string, unknown> | null,
  chat: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const mePrefs = safeRequire(req, 'WAWebUserPrefsMeUser', modulesMap);
  const widFactory = safeRequire(req, 'WAWebWidFactory', modulesMap);
  const MsgKey = resolveMsgKey(safeRequire(req, 'WAWebMsgKey', modulesMap));
  if (!MsgKey) {
    throw new Error('WAWebMsgKey module unavailable');
  }

  const getMaybeMeLidUser = mePrefs?.getMaybeMeLidUser as (() => unknown) | undefined;
  const getMaybeMePnUser = mePrefs?.getMaybeMePnUser as (() => unknown) | undefined;
  const lidUser = getMaybeMeLidUser?.();
  const meUser = getMaybeMePnUser?.();

  const chatId = chat.id as
    | {
        isGroup?: () => boolean;
        isLid?: () => boolean;
        isStatus?: () => boolean;
      }
    | undefined;
  const isGroup = typeof chatId?.isGroup === 'function' ? chatId.isGroup() : false;
  const isLid = typeof chatId?.isLid === 'function' ? chatId.isLid() : false;
  const isStatus = typeof chatId?.isStatus === 'function' ? chatId.isStatus() : false;

  const groupMeta = chat.groupMetadata as { isLidAddressingMode?: boolean } | undefined;
  let from = isGroup
    ? groupMeta?.isLidAddressingMode
      ? lidUser
      : meUser
    : isLid
      ? lidUser
      : meUser;
  from = from ?? lidUser ?? meUser;
  if (!from) {
    throw new Error('Could not resolve active sender WID');
  }

  let participant: unknown;
  if (isGroup || isStatus) {
    const asUserWidOrThrow = widFactory?.asUserWidOrThrow as ((w: unknown) => unknown) | undefined;
    participant = asUserWidOrThrow ? asUserWidOrThrow(from) : from;
  }

  const newId = await MsgKey.newId();
  const newMsgKey = new MsgKey({
    from,
    to: chat.id,
    id: newId,
    participant,
    selfDir: 'out',
  });

  const ephemeralMod = safeRequire(req, 'WAWebGetEphemeralFieldsMsgActionsUtils', modulesMap);
  const getEphemeralFields = ephemeralMod?.getEphemeralFields as
    | ((targetChat: Record<string, unknown>) => Record<string, unknown>)
    | undefined;
  const ephemeralFields = getEphemeralFields ? (getEphemeralFields(chat) ?? {}) : {};

  return {
    id: newMsgKey,
    ack: 0,
    from,
    to: chat.id,
    local: true,
    self: 'out',
    t: Math.floor(Date.now() / 1000),
    isNewMsg: true,
    ...ephemeralFields,
  };
}

async function dispatchAddAndSend(
  sendAction: Record<string, unknown>,
  chat: Record<string, unknown>,
  message: Record<string, unknown>,
  onQueued?: () => void,
): Promise<void> {
  const addAndSendMsgToChat = sendAction.addAndSendMsgToChat as
    | ((
        targetChat: Record<string, unknown>,
        msg: Record<string, unknown>,
      ) => unknown)
    | undefined;
  if (typeof addAndSendMsgToChat !== 'function') {
    throw new Error('addAndSendMsgToChat unavailable');
  }

  const rawResult = await addAndSendMsgToChat(chat, message);
  if (Array.isArray(rawResult)) {
    if (rawResult[0]) {
      await rawResult[0];
      onQueued?.();
    }
    if (rawResult[1]) {
      const ackRes = (await rawResult[1]) as { messageSendResult?: unknown } | undefined;
      if (
        ackRes &&
        typeof ackRes === 'object' &&
        ackRes.messageSendResult &&
        ackRes.messageSendResult !== 'OK'
      ) {
        throw new Error(`Message rejected: ${String(ackRes.messageSendResult)}`);
      }
    }
  }
}

async function invokeMediaPrepSendToChat(
  mediaPrep: MediaPrepLike,
  chat: Record<string, unknown>,
  options: Record<string, unknown>,
): Promise<void> {
  if (typeof mediaPrep.sendToChat !== 'function') {
    throw new Error('mediaPrep.sendToChat unavailable');
  }

  const result =
    mediaPrep.sendToChat.length === 1
      ? await mediaPrep.sendToChat({ chat, options })
      : await mediaPrep.sendToChat(chat, options);

  if (
    result &&
    typeof result === 'object' &&
    'messageSendResult' in result &&
    (result as { messageSendResult?: unknown }).messageSendResult &&
    (result as { messageSendResult?: unknown }).messageSendResult !== 'OK'
  ) {
    throw new Error(
      `sendToChat rejected: ${String((result as { messageSendResult?: unknown }).messageSendResult)}`,
    );
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function sendNativeSticker(
  req: CometRequire,
  modulesMap: Record<string, unknown> | null,
  chat: Record<string, unknown>,
  webpBase64: string,
  filename?: string,
): Promise<{ ok: boolean; method?: string; reason?: string }> {
  const bytes = base64ToUint8Array(webpBase64);
  const animated = isAnimatedWebpBytes(bytes);
  const file = new File([bytes], filename || 'sticker.webp', { type: 'image/webp' });
  const errors: string[] = [];

  const isNewsletter = Boolean((chat as { isNewsletter?: boolean }).isNewsletter);

  // Path 1: WAWebUploadManager.encryptAndUpload + WAWebSendMsgChatAction.addAndSendMsgToChat
  const sendAction = safeRequire(req, 'WAWebSendMsgChatAction', modulesMap);
  if (!isNewsletter && typeof sendAction?.addAndSendMsgToChat === 'function') {
    let queued = false;
    try {
      const uploaded = await uploadViaUploadManager(req, modulesMap, file, bytes, 'sticker');
      const baseMsg = await buildBaseOutgoingMessage(req, modulesMap, chat);
      const message: Record<string, unknown> = {
        ...baseMsg,
        ...uploaded.rawInfo,
        id: baseMsg.id,
        clientUrl: uploaded.url,
        deprecatedMms3Url: uploaded.url,
        uploadhash: uploaded.encFilehash,
        size: file.size,
        type: 'sticker',
        mimetype: 'image/webp',
        filehash: uploaded.filehash,
        width: 512,
        height: 512,
        isAnimated: animated,
      };
      delete message.__x_id;

      await dispatchAddAndSend(sendAction, chat, message, () => {
        queued = true;
      });

      return { ok: true, method: 'WAWebUploadManager+addAndSendMsgToChat' };
    } catch (err) {
      if (queued) {
        return { ok: false, reason: errorMessage(err) };
      }
      errors.push(`uploadManager: ${errorMessage(err)}`);
    }
  } else {
    errors.push('uploadManager: WAWebSendMsgChatAction unavailable');
  }

  // Path 2: WAWebMediaOpaqueData + WAWebPrepRawMedia + mediaPrep.sendToChat
  const OpaqueData = resolveOpaqueData(safeRequire(req, 'WAWebMediaOpaqueData', modulesMap));
  const prepRawMedia = resolvePrepRawMedia(req, modulesMap);
  if (OpaqueData && prepRawMedia) {
    try {
      const opaqueData = await OpaqueData.createFromData(file, 'image/webp');
      const mediaPrep = prepRawMedia(opaqueData, { asSticker: true });
      const mediaData = await mediaPrep.waitForPrep();
      if (animated && mediaData) {
        mediaData.mediaBlob = await OpaqueData.createFromData(file, 'image/webp');
      }
      await invokeMediaPrepSendToChat(mediaPrep, chat, { addEvenWhilePreparing: false });
      return { ok: true, method: 'WAWebPrepRawMedia.sendToChat' };
    } catch (err) {
      errors.push(`mediaPrep: ${errorMessage(err)}`);
    }
  } else {
    errors.push('mediaPrep: WAWebMediaOpaqueData or WAWebPrepRawMedia unavailable');
  }

  return { ok: false, reason: errors.join(' | ') };
}

async function sendNativeAudioSticker(
  req: CometRequire,
  modulesMap: Record<string, unknown> | null,
  chat: Record<string, unknown>,
  data: BridgeRequest,
): Promise<{ ok: boolean; method?: string; reason?: string }> {
  if ((chat as { isNewsletter?: boolean }).isNewsletter) {
    return {
      ok: false,
      reason: 'Los canales de WhatsApp no soportan stickers con sonido integrado.',
    };
  }

  const sendAction = safeRequire(req, 'WAWebSendMsgChatAction', modulesMap);
  if (typeof sendAction?.addAndSendMsgToChat !== 'function') {
    return { ok: false, reason: 'WAWebSendMsgChatAction.addAndSendMsgToChat no disponible.' };
  }

  // Install opportunistic safety-net hooks without blocking native MsgModel.stickerAudio dispatch
  const hooks = installAudioStickerHooks(req, modulesMap);

  const webpBytes = base64ToUint8Array(data.webpBase64!);
  const animated = isAnimatedWebpBytes(webpBytes);
  const webpFile = new File([webpBytes], data.filename || 'sticker.webp', {
    type: 'image/webp',
  });

  const oggBytes = base64ToUint8Array(data.audioBase64!);
  const oggFile = new File([oggBytes], data.audioFilename || 'sticker_audio.ogg', {
    type: 'audio/ogg; codecs=opus',
  });

  const [stickerUpload, audioUpload, wf] = await Promise.all([
    uploadViaUploadManager(req, modulesMap, webpFile, webpBytes, 'sticker'),
    uploadAudioForSticker(req, modulesMap, oggFile, oggBytes),
    generateAudioWaveform(oggFile),
  ]);

  const seconds = Math.max(1, Math.round(wf?.duration ?? data.durationSec ?? 1));
  const stickerAudio = buildNativeStickerAudioModel({
    directPath: audioUpload.directPath,
    url: audioUpload.url,
    mediaKey: audioUpload.mediaKey,
    mediaKeyTimestamp: audioUpload.mediaKeyTimestamp,
    filehash: audioUpload.filehash,
    encFilehash: audioUpload.encFilehash,
    size: oggBytes.length,
    durationSec: seconds,
  });

  const baseMsg = await buildBaseOutgoingMessage(req, modulesMap, chat);
  const msgIds = extractMsgIds(baseMsg);
  const primaryId = msgIds[0];
  if (!primaryId) {
    throw new Error('No se pudo obtener el ID de mensaje saliente');
  }

  const syntheticAudioMsg: Record<string, unknown> = {
    ...baseMsg,
    type: 'audio',
    ptt: false,
    mimetype: 'audio/ogg; codecs=opus',
    duration: seconds,
    seconds,
    filehash: audioUpload.filehash,
    encFilehash: audioUpload.encFilehash,
    uploadhash: audioUpload.encFilehash,
    mediaKey: audioUpload.mediaKey,
    mediaKeyTimestamp: audioUpload.mediaKeyTimestamp,
    directPath: audioUpload.directPath,
    clientUrl: audioUpload.url,
    deprecatedMms3Url: audioUpload.url,
    size: oggBytes.length,
    fileLength: oggBytes.length,
    ...(audioUpload.sidecar ? { streamingSidecar: audioUpload.sidecar } : {}),
    ...(wf?.waveform ? { waveform: wf.waveform } : {}),
  };

  const cleanupKeys = [
    ...msgIds,
    ...(typeof stickerUpload.directPath === 'string' && stickerUpload.directPath
      ? [stickerUpload.directPath]
      : []),
    ...(stickerUpload.filehash ? [stickerUpload.filehash] : []),
  ];
  const timerId = window.setTimeout(() => {
    for (const k of cleanupKeys) {
      pendingAudioStickers.delete(k);
    }
  }, 60000);

  const entry: PendingAudioStickerEntry = {
    syntheticAudioMsg,
    audioUpload,
    seconds,
    fileLength: oggBytes.length,
    waveform: wf?.waveform,
    emoji: data.emojis?.[0],
    timerId,
  };
  for (const k of cleanupKeys) {
    pendingAudioStickers.set(k, entry);
  }

  const message: Record<string, unknown> = {
    ...baseMsg,
    ...stickerUpload.rawInfo,
    id: baseMsg.id,
    clientUrl: stickerUpload.url,
    deprecatedMms3Url: stickerUpload.url,
    uploadhash: stickerUpload.encFilehash,
    size: webpFile.size,
    type: 'sticker',
    mimetype: 'image/webp',
    filehash: stickerUpload.filehash,
    width: 512,
    height: 512,
    isAnimated: animated,
    stickerSentTs: Date.now(),
    stickerPremiumStatus: 0,
    stickerAudio,
  };
  delete message.__x_id;

  let queued = false;
  try {
    await dispatchAddAndSend(sendAction, chat, message, () => {
      queued = true;
    });
    console.info('[WA Sound Stickers] Native audio sticker dispatched', {
      duration: seconds,
      audioBytes: oggBytes.length,
      hasStickerAudio: true,
      hookActive: hooks.createMsgHooked,
    });
    return { ok: true, method: 'WAWebNativeStickerAudio' };
  } catch (err) {
    if (!queued) {
      window.clearTimeout(timerId);
      for (const k of cleanupKeys) {
        pendingAudioStickers.delete(k);
      }
    }
    return { ok: false, reason: errorMessage(err) };
  }
}

async function sendNativeMedia(
  req: CometRequire,
  modulesMap: Record<string, unknown> | null,
  chat: Record<string, unknown>,
  base64: string,
  mimeType: string,
  filename: string,
  mediaKind: 'ptt' | 'audio' | 'video',
  caption?: string,
): Promise<{ ok: boolean; method?: string; reason?: string }> {
  const OpaqueData = resolveOpaqueData(safeRequire(req, 'WAWebMediaOpaqueData', modulesMap));
  const prepRawMedia = resolvePrepRawMedia(req, modulesMap);
  if (!OpaqueData || !prepRawMedia) {
    return { ok: false, reason: 'WAWebMediaOpaqueData or WAWebPrepRawMedia unavailable' };
  }

  const bytes = base64ToUint8Array(base64);
  const file = new File([bytes], filename, { type: mimeType });
  const errors: string[] = [];

  const prepOptions: Record<string, unknown> = {};
  if (mediaKind === 'ptt') {
    prepOptions.isPtt = true;
    const precomputed = await generateAudioWaveform(file);
    if (precomputed) {
      prepOptions.precomputedFields = precomputed;
    }
  } else if (mediaKind === 'audio') {
    prepOptions.isAudio = true;
    prepOptions.isPtt = false;
  } else {
    prepOptions.asGif = false;
    prepOptions.asDocument = false;
  }

  // Path 1: MediaPrep.sendToChat
  try {
    const opaqueData = await OpaqueData.createFromData(file, mimeType);
    const mediaPrep = prepRawMedia(opaqueData, prepOptions);
    await mediaPrep.waitForPrep();
    await invokeMediaPrepSendToChat(mediaPrep, chat, {
      addEvenWhilePreparing: false,
      ...(caption ? { caption } : {}),
    });
    return { ok: true, method: 'WAWebPrepRawMedia.sendToChat' };
  } catch (err) {
    errors.push(`mediaPrep: ${errorMessage(err)}`);
  }

  // Path 2: MMS v4 uploadMedia + WAWebSendMsgChatAction.addAndSendMsgToChat
  const sendAction = safeRequire(req, 'WAWebSendMsgChatAction', modulesMap);
  if (typeof sendAction?.addAndSendMsgToChat === 'function') {
    try {
      const { mediaData, mediaJson, mediaObject, mediaEntry } = await prepareAndUploadViaMmsV4(
        req,
        modulesMap,
        file,
        mimeType,
        prepOptions,
        Boolean((chat as { isNewsletter?: boolean }).isNewsletter),
        mediaKind,
      );

      const baseMsg = await buildBaseOutgoingMessage(req, modulesMap, chat);
      const message: Record<string, unknown> = {
        ...baseMsg,
        ...mediaData,
        ...mediaJson,
        id: baseMsg.id,
        clientUrl: mediaEntry.mmsUrl,
        deprecatedMms3Url: mediaEntry.deprecatedMms3Url,
        directPath: mediaEntry.directPath,
        mediaKey: mediaEntry.mediaKey,
        mediaKeyTimestamp: mediaEntry.mediaKeyTimestamp,
        filehash: mediaObject.filehash,
        encFilehash: mediaEntry.encFilehash,
        uploadhash: mediaEntry.uploadHash,
        size: mediaObject.size,
        streamingSidecar: mediaEntry.sidecar,
        firstFrameSidecar: mediaEntry.firstFrameSidecar,
        ...(caption ? { caption } : {}),
      };
      delete message.__x_id;

      await dispatchAddAndSend(sendAction, chat, message);
      return { ok: true, method: 'WAWebMediaMmsV4Upload+addAndSendMsgToChat' };
    } catch (err) {
      errors.push(`mmsUpload: ${errorMessage(err)}`);
    }
  } else {
    errors.push('mmsUpload: WAWebSendMsgChatAction unavailable');
  }

  return { ok: false, reason: errors.join(' | ') };
}

function respond(payload: Omit<BridgeResponse, 'source'>): void {
  window.postMessage(
    {
      source: 'WA_SOUND_STICKERS_MAIN',
      ...payload,
    } satisfies BridgeResponse,
    window.location.origin,
  );
}

window.addEventListener('message', async (event: MessageEvent) => {
  if (event.source !== window) return;
  const data = event.data as BridgeRequest | undefined;
  if (!data || data.source !== 'WA_SOUND_STICKERS_CONTENT' || !data.requestId) return;

  const req = getCometRequire();
  const modulesMap = getModulesMap(req);

  if (data.action === 'PING') {
    const chat = findActiveChat(req, modulesMap);
    const cap = checkNativeCapabilities(req, modulesMap);
    respond({
      requestId: data.requestId,
      ok: true,
      activeChatName: getChatDisplayName(chat),
      nativeSupported: cap.supported,
      reason: cap.reason,
    });
    return;
  }

  const chat = findActiveChat(req, modulesMap);
  if (!chat) {
    respond({
      requestId: data.requestId,
      ok: false,
      fallbackRequired: true,
      reason: 'No active chat found via WhatsApp Web store',
    });
    return;
  }

  const activeChatName = getChatDisplayName(chat);
  const cap = checkNativeCapabilities(req, modulesMap);
  if (!cap.supported) {
    respond({
      requestId: data.requestId,
      ok: false,
      activeChatName,
      fallbackRequired: true,
      reason: cap.reason,
    });
    return;
  }

  if (data.action === 'SEND_NATIVE_AUDIO_STICKER') {
    if (!data.webpBase64 || !data.audioBase64) {
      respond({
        requestId: data.requestId,
        ok: false,
        activeChatName,
        fallbackRequired: false,
        reason: 'Missing webpBase64 or audioBase64 payload',
      });
      return;
    }

    try {
      const res = await sendNativeAudioSticker(req, modulesMap, chat, data);
      respond({
        requestId: data.requestId,
        ok: res.ok,
        activeChatName,
        nativeSupported: true,
        fallbackRequired: false,
        method: res.method,
        reason: res.reason,
      });
    } catch (err) {
      respond({
        requestId: data.requestId,
        ok: false,
        activeChatName,
        nativeSupported: true,
        fallbackRequired: false,
        reason: errorMessage(err),
      });
    }
    return;
  }

  if (data.action === 'SEND_NATIVE_STICKER') {
    if (!data.webpBase64) {
      respond({
        requestId: data.requestId,
        ok: false,
        activeChatName,
        fallbackRequired: false,
        reason: 'Missing webpBase64 payload',
      });
      return;
    }

    const res = await sendNativeSticker(req, modulesMap, chat, data.webpBase64, data.filename);
    respond({
      requestId: data.requestId,
      ok: res.ok,
      activeChatName,
      nativeSupported: true,
      fallbackRequired: !res.ok,
      method: res.method,
      reason: res.reason,
    });
    return;
  }

  if (data.action === 'SEND_NATIVE_MEDIA') {
    if (!data.base64 || !data.mimeType || !data.filename || !data.mediaKind) {
      respond({
        requestId: data.requestId,
        ok: false,
        activeChatName,
        fallbackRequired: false,
        reason: 'Missing media payload fields',
      });
      return;
    }

    const res = await sendNativeMedia(
      req,
      modulesMap,
      chat,
      data.base64,
      data.mimeType,
      data.filename,
      data.mediaKind,
      data.caption,
    );
    respond({
      requestId: data.requestId,
      ok: res.ok,
      activeChatName,
      nativeSupported: true,
      fallbackRequired: !res.ok,
      method: res.method,
      reason: res.reason,
    });
  }
});
