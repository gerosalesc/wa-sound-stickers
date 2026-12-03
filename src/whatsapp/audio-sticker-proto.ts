export interface AudioStickerFieldNames {
  wrapperField: string;
  innerMessageField: string;
  stickerField: string;
  audioField: string;
  premiumField: string;
  emojisField: string;
  hasWrapperInSpec: boolean;
  hasAudioInStickerSpec: boolean;
}

export interface NativeStickerAudioModel {
  directPath: string;
  deprecatedMms3Url: string;
  mediaKey: string;
  mediaKeyTimestamp: number;
  filehash: string;
  encFilehash: string;
  size: number;
  mimetype: 'audio/ogg; codecs=opus';
  duration: number;
}

export function normalizeUnixSeconds(ts?: number): number {
  if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
    return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts);
  }
  return Math.floor(Date.now() / 1000);
}

/**
 * Builds the exact 9-key stickerAudio sub-model expected by WhatsApp Web's native MsgModel.
 */
export function buildNativeStickerAudioModel(params: {
  directPath?: string;
  url?: string;
  mediaKey?: string;
  mediaKeyTimestamp?: number;
  filehash?: string;
  encFilehash?: string;
  size: number;
  durationSec: number;
}): NativeStickerAudioModel {
  const missing: string[] = [];
  if (typeof params.directPath !== 'string' || !params.directPath) missing.push('directPath');
  if (typeof params.url !== 'string' || !params.url) missing.push('url');
  if (typeof params.mediaKey !== 'string' || !params.mediaKey) missing.push('mediaKey');
  if (typeof params.filehash !== 'string' || !params.filehash) missing.push('filehash');
  if (typeof params.encFilehash !== 'string' || !params.encFilehash) missing.push('encFilehash');
  if (missing.length > 0) {
    throw new Error(`Audio upload missing required fields: ${missing.join(', ')}`);
  }

  return {
    directPath: params.directPath!,
    deprecatedMms3Url: params.url!,
    mediaKey: params.mediaKey!,
    mediaKeyTimestamp: normalizeUnixSeconds(params.mediaKeyTimestamp),
    filehash: params.filehash!,
    encFilehash: params.encFilehash!,
    size: params.size,
    mimetype: 'audio/ogg; codecs=opus',
    duration: Math.max(1, Math.round(params.durationSec)),
  };
}

const OUTER_WRAPPER_KEYS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'deviceSentMessage',
] as const;

type InternalSpecMap = Record<string, unknown>;

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' ? (val as Record<string, unknown>) : null;
}

function getInternalSpec(specObj: unknown): InternalSpecMap | null {
  const rec = asRecord(specObj);
  return rec ? asRecord(rec.internalSpec) : null;
}

function findFieldByTag(spec: InternalSpecMap | null, targetTag: number): string | null {
  if (!spec) return null;
  for (const [fieldName, entry] of Object.entries(spec)) {
    if (Array.isArray(entry) && entry[0] === targetTag) {
      return fieldName;
    }
  }
  return null;
}

function getNestedFieldInternalSpec(
  spec: InternalSpecMap | null,
  fieldName: string,
): InternalSpecMap | null {
  if (!spec) return null;
  const entry = spec[fieldName];
  if (!Array.isArray(entry) || entry.length < 3) return null;
  return getInternalSpec(entry[2]);
}

/**
 * Inspects WhatsApp Web's compiled WAWebProtobufsE2E.pb specs to resolve the exact
 * generated property names for Message tag 134 (audioStickerMessage) and
 * StickerMessage tags 24/25/26, falling back to canonical names when specs are absent.
 */
export function inspectE2ESpecFieldNames(
  e2eModule: Record<string, unknown> | null,
): AudioStickerFieldNames {
  const root =
    e2eModule && !e2eModule.MessageSpec && asRecord(e2eModule.default)
      ? asRecord(e2eModule.default)
      : e2eModule;

  const messageSpec = getInternalSpec(root?.MessageSpec);

  const discoveredWrapper = findFieldByTag(messageSpec, 134);
  const wrapperField = discoveredWrapper ?? 'audioStickerMessage';
  const hasWrapperInSpec = discoveredWrapper !== null;

  const stickerField = findFieldByTag(messageSpec, 26) ?? 'stickerMessage';

  const futureProofSpec =
    getInternalSpec(root?.FutureProofMessageSpec) ??
    getNestedFieldInternalSpec(messageSpec, wrapperField);
  const innerMessageField = findFieldByTag(futureProofSpec, 1) ?? 'message';

  const stickerSpec =
    getInternalSpec(root?.StickerMessageSpec) ??
    getInternalSpec(root?.Message$StickerMessageSpec) ??
    getNestedFieldInternalSpec(messageSpec, stickerField);

  const discoveredAudio = findFieldByTag(stickerSpec, 26);
  const audioField = discoveredAudio ?? 'audioMessage';
  const hasAudioInStickerSpec = discoveredAudio !== null;

  const premiumField = findFieldByTag(stickerSpec, 24) ?? 'premium';
  const emojisField = findFieldByTag(stickerSpec, 25) ?? 'emojis';

  return {
    wrapperField,
    innerMessageField,
    stickerField,
    audioField,
    premiumField,
    emojisField,
    hasWrapperInSpec,
    hasAudioInStickerSpec,
  };
}

/**
 * Normalizes the nested AudioMessage inside StickerMessage (tag 26):
 * enforces exact "audio/ogg; codecs=opus" mimetype, integer seconds >= 1,
 * fileLength, optional waveform, and removes ptt.
 */
export function normalizeNestedAudioProto(
  audioProto: Record<string, unknown>,
  seconds: number,
  fileLength: number,
  waveform?: Uint8Array | ArrayBuffer,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    ...audioProto,
    mimetype: 'audio/ogg; codecs=opus',
    seconds: Math.max(1, Math.round(seconds)),
    fileLength,
  };
  if (waveform !== undefined && out.waveform === undefined) {
    out.waveform = waveform;
  }
  delete out.ptt;
  return out;
}

function descendOuterWrappers(proto: Record<string, unknown>): Record<string, unknown> {
  let current = proto;
  const seen = new Set<Record<string, unknown>>();

  for (let depth = 0; depth < 8; depth++) {
    if (seen.has(current)) break;
    seen.add(current);

    let descended = false;
    for (const key of OUTER_WRAPPER_KEYS) {
      const wrapper = asRecord(current[key]);
      const inner = asRecord(wrapper?.message);
      if (inner) {
        current = inner;
        descended = true;
        break;
      }
    }
    if (!descended) break;
  }

  return current;
}

/**
 * Rewrites an outgoing Message protobuf object so its StickerMessage (tag 26)
 * embeds AudioMessage (StickerMessage tag 26) inside top-level tag 134
 * (audioStickerMessage), preserving outer wrappers and messageContextInfo.
 */
export function wrapStickerProtoAsAudioSticker(
  proto: Record<string, unknown>,
  audioMessageProto: Record<string, unknown>,
  fields: AudioStickerFieldNames,
  emoji?: string,
): Record<string, unknown> {
  const container = descendOuterWrappers(proto);
  const cleanEmoji = emoji?.trim();

  const existingWrapped = asRecord(container[fields.wrapperField]);
  if (existingWrapped) {
    const innerMsg = asRecord(existingWrapped[fields.innerMessageField]);
    const innerSticker = asRecord(innerMsg?.[fields.stickerField]);
    if (innerSticker) {
      const existingAudio = asRecord(innerSticker[fields.audioField]);
      if (existingAudio) {
        existingAudio.mimetype = 'audio/ogg; codecs=opus';
        delete existingAudio.ptt;
      } else {
        innerSticker[fields.audioField] = audioMessageProto;
      }
      if (innerSticker[fields.premiumField] === undefined) {
        innerSticker[fields.premiumField] = 0;
      }
      if (cleanEmoji && innerSticker[fields.emojisField] === undefined) {
        innerSticker[fields.emojisField] = cleanEmoji;
      }
    }
    return proto;
  }

  const stickerMsg = asRecord(container[fields.stickerField]);
  if (!stickerMsg) {
    return proto;
  }

  stickerMsg[fields.audioField] = audioMessageProto;
  if (stickerMsg[fields.premiumField] === undefined) {
    stickerMsg[fields.premiumField] = 0;
  }
  if (cleanEmoji && stickerMsg[fields.emojisField] === undefined) {
    stickerMsg[fields.emojisField] = cleanEmoji;
  }

  delete container[fields.stickerField];
  container[fields.wrapperField] = {
    [fields.innerMessageField]: {
      [fields.stickerField]: stickerMsg,
    },
  };

  return proto;
}

/**
 * Extracts the inner Message from an audioStickerMessage wrapper (tag 134)
 * so mediaTypeFromProtobuf / typeAttributeFromProtobuf recognize it as a sticker.
 */
export function unwrapAudioStickerProto(
  proto: unknown,
  wrapperField = 'audioStickerMessage',
  innerMessageField = 'message',
): Record<string, unknown> | null {
  const root = asRecord(proto);
  if (!root) return null;

  const container = descendOuterWrappers(root);
  const wrapped = asRecord(container[wrapperField]);
  const inner = asRecord(wrapped?.[innerMessageField]);
  return inner;
}
