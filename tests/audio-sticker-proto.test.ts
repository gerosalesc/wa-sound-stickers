import { describe, expect, it } from 'vitest';
import {
  buildNativeStickerAudioModel,
  inspectE2ESpecFieldNames,
  normalizeNestedAudioProto,
  normalizeUnixSeconds,
  unwrapAudioStickerProto,
  wrapStickerProtoAsAudioSticker,
} from '../src/whatsapp/audio-sticker-proto';

describe('audio-sticker-proto', () => {
  it('resolves standard, renamed, and fallback field names from WAWebProtobufsE2E specs', () => {
    const standardMod = {
      MessageSpec: {
        internalSpec: {
          __oneofs__: { content: ['stickerMessage', 'audioStickerMessage'] },
          stickerMessage: [26, 0],
          audioStickerMessage: [134, 0],
        },
      },
      FutureProofMessageSpec: {
        internalSpec: {
          message: [1, 0],
        },
      },
      StickerMessageSpec: {
        internalSpec: {
          premium: [24, 0],
          emojis: [25, 0],
          audioMessage: [26, 0],
        },
      },
    };

    expect(inspectE2ESpecFieldNames(standardMod)).toEqual({
      wrapperField: 'audioStickerMessage',
      innerMessageField: 'message',
      stickerField: 'stickerMessage',
      audioField: 'audioMessage',
      premiumField: 'premium',
      emojisField: 'emojis',
      hasWrapperInSpec: true,
      hasAudioInStickerSpec: true,
    });

    const renamedNestedMod = {
      MessageSpec: {
        internalSpec: {
          stickerPayload: [26, 0],
          soundStickerMsg: [
            134,
            0,
            {
              internalSpec: {
                innerPayload: [1, 0],
              },
            },
          ],
        },
      },
      Message$StickerMessageSpec: {
        internalSpec: {
          premiumFlag: [24, 0],
          emojiStr: [25, 0],
          embeddedAudio: [26, 0],
        },
      },
    };

    expect(inspectE2ESpecFieldNames(renamedNestedMod)).toEqual({
      wrapperField: 'soundStickerMsg',
      innerMessageField: 'innerPayload',
      stickerField: 'stickerPayload',
      audioField: 'embeddedAudio',
      premiumField: 'premiumFlag',
      emojisField: 'emojiStr',
      hasWrapperInSpec: true,
      hasAudioInStickerSpec: true,
    });

    expect(inspectE2ESpecFieldNames(null)).toEqual({
      wrapperField: 'audioStickerMessage',
      innerMessageField: 'message',
      stickerField: 'stickerMessage',
      audioField: 'audioMessage',
      premiumField: 'premium',
      emojisField: 'emojis',
      hasWrapperInSpec: false,
      hasAudioInStickerSpec: false,
    });
  });

  it('normalizes nested AudioMessage with exact Ogg Opus mimetype, seconds >= 1, and strips ptt', () => {
    const wf = new Uint8Array([10, 20, 30]);
    const normalized = normalizeNestedAudioProto(
      {
        url: 'https://mmg.whatsapp.net/v/t62.7114-24/abc',
        mimetype: 'audio/ogg',
        ptt: true,
        directPath: '/v/t62.7114-24/abc',
      },
      0.3,
      14200,
      wf,
    );

    expect(normalized.mimetype).toBe('audio/ogg; codecs=opus');
    expect(normalized.seconds).toBe(1);
    expect(normalized.fileLength).toBe(14200);
    expect(normalized.waveform).toBe(wf);
    expect('ptt' in normalized).toBe(false);

    const existingWf = new Uint8Array([99]);
    const keepsExisting = normalizeNestedAudioProto(
      { ptt: false, waveform: existingWf },
      4.6,
      2048,
      wf,
    );
    expect(keepsExisting.seconds).toBe(5);
    expect(keepsExisting.waveform).toBe(existingWf);
    expect('ptt' in keepsExisting).toBe(false);
  });

  it('wraps top-level stickerMessage into tag 134 audioStickerMessage while preserving messageContextInfo', () => {
    const fields = inspectE2ESpecFieldNames(null);
    const contextInfo = { messageSecret: new Uint8Array([1, 2, 3]) };
    const audioProto = { mimetype: 'audio/ogg; codecs=opus', seconds: 3, fileLength: 4096 };
    const proto: Record<string, unknown> = {
      stickerMessage: {
        url: 'https://mmg.whatsapp.net/sticker',
        mimetype: 'image/webp',
        width: 512,
        height: 512,
      },
      messageContextInfo: contextInfo,
    };

    const result = wrapStickerProtoAsAudioSticker(proto, audioProto, fields, '🔊');
    expect(result).toBe(proto);
    expect('stickerMessage' in result).toBe(false);
    expect(result.messageContextInfo).toBe(contextInfo);

    const wrapped = result.audioStickerMessage as Record<string, unknown>;
    const inner = wrapped.message as Record<string, unknown>;
    const sticker = inner.stickerMessage as Record<string, unknown>;
    expect(sticker.url).toBe('https://mmg.whatsapp.net/sticker');
    expect(sticker.premium).toBe(0);
    expect(sticker.emojis).toBe('🔊');
    expect(sticker.audioMessage).toBe(audioProto);
  });

  it('handles ephemeralMessage and deviceSentMessage outer wrappers without clobbering them', () => {
    const fields = inspectE2ESpecFieldNames(null);
    const audioProto = { mimetype: 'audio/ogg; codecs=opus', seconds: 2, fileLength: 1024 };
    const proto: Record<string, unknown> = {
      deviceSentMessage: {
        destinationJid: '12345@s.whatsapp.net',
        message: {
          ephemeralMessage: {
            message: {
              stickerMessage: {
                url: 'https://mmg.whatsapp.net/ephemeral-sticker',
                mimetype: 'image/webp',
              },
            },
          },
        },
      },
      messageContextInfo: { padding: 1 },
    };

    wrapStickerProtoAsAudioSticker(proto, audioProto, fields, '😂');

    const deviceInner = (proto.deviceSentMessage as Record<string, unknown>).message as Record<
      string,
      unknown
    >;
    const ephemeralInner = (deviceInner.ephemeralMessage as Record<string, unknown>)
      .message as Record<string, unknown>;
    expect('stickerMessage' in ephemeralInner).toBe(false);

    const wrapped = ephemeralInner.audioStickerMessage as Record<string, unknown>;
    const sticker = (wrapped.message as Record<string, unknown>).stickerMessage as Record<
      string,
      unknown
    >;
    expect(sticker.url).toBe('https://mmg.whatsapp.net/ephemeral-sticker');
    expect(sticker.audioMessage).toBe(audioProto);
    expect(sticker.premium).toBe(0);
    expect(sticker.emojis).toBe('😂');
    expect(proto.messageContextInfo).toEqual({ padding: 1 });
  });

  it('unwraps audioStickerMessage cleanly for mediaTypeFromProtobuf and typeAttributeFromProtobuf', () => {
    const innerStickerMsg = {
      stickerMessage: {
        mimetype: 'image/webp',
        audioMessage: { mimetype: 'audio/ogg; codecs=opus' },
      },
    };

    expect(unwrapAudioStickerProto({ audioStickerMessage: { message: innerStickerMsg } })).toBe(
      innerStickerMsg,
    );

    expect(
      unwrapAudioStickerProto({
        ephemeralMessage: {
          message: {
            audioStickerMessage: { message: innerStickerMsg },
          },
        },
      }),
    ).toBe(innerStickerMsg);

    expect(unwrapAudioStickerProto({ stickerMessage: { mimetype: 'image/webp' } })).toBeNull();
    expect(unwrapAudioStickerProto(null)).toBeNull();
  });

  it('normalizes Unix timestamps to seconds', () => {
    expect(normalizeUnixSeconds(1796309510)).toBe(1796309510);
    expect(normalizeUnixSeconds(1796309510123)).toBe(1796309510);
    const nowSec = Math.floor(Date.now() / 1000);
    expect(normalizeUnixSeconds(undefined)).toBeGreaterThanOrEqual(nowSec - 2);
    expect(normalizeUnixSeconds(0)).toBeGreaterThanOrEqual(nowSec - 2);
  });

  it('builds the exact 9-key WhatsApp Web stickerAudio model and rejects incomplete uploads', () => {
    const model = buildNativeStickerAudioModel({
      directPath: '/v/t62.7114-24/12345',
      url: 'https://mmg.whatsapp.net/v/t62.7114-24/12345',
      mediaKey: 'base64Key==',
      mediaKeyTimestamp: 1796309510999,
      filehash: 'sha256Plain==',
      encFilehash: 'sha256Enc==',
      size: 24576,
      durationSec: 5.8,
    });

    expect(model).toEqual({
      directPath: '/v/t62.7114-24/12345',
      deprecatedMms3Url: 'https://mmg.whatsapp.net/v/t62.7114-24/12345',
      mediaKey: 'base64Key==',
      mediaKeyTimestamp: 1796309510,
      filehash: 'sha256Plain==',
      encFilehash: 'sha256Enc==',
      size: 24576,
      mimetype: 'audio/ogg; codecs=opus',
      duration: 6,
    });
    expect(Object.keys(model)).toEqual([
      'directPath',
      'deprecatedMms3Url',
      'mediaKey',
      'mediaKeyTimestamp',
      'filehash',
      'encFilehash',
      'size',
      'mimetype',
      'duration',
    ]);

    expect(() =>
      buildNativeStickerAudioModel({
        directPath: '',
        url: 'https://mmg.whatsapp.net/a',
        mediaKey: '',
        filehash: 'h',
        encFilehash: 'eh',
        size: 100,
        durationSec: 2,
      }),
    ).toThrow(/directPath.*mediaKey/);
  });

  it('preserves native audioStickerMessage binary fields while enforcing Ogg Opus mimetype and stripping ptt', () => {
    const fields = inspectE2ESpecFieldNames(null);
    const nativeSha = new Uint8Array([9, 8, 7]);
    const nativeAudio = {
      url: 'https://mmg.whatsapp.net/native-audio',
      directPath: '/v/native-audio',
      fileSha256: nativeSha,
      mimetype: 'audio/ogg',
      ptt: true,
      seconds: 6,
    };
    const proto: Record<string, unknown> = {
      audioStickerMessage: {
        message: {
          stickerMessage: {
            url: 'https://mmg.whatsapp.net/native-sticker',
            audioMessage: nativeAudio,
          },
        },
      },
    };

    wrapStickerProtoAsAudioSticker(proto, { url: 'fallback' }, fields, '🔊');

    const innerSticker = (
      (proto.audioStickerMessage as Record<string, unknown>).message as Record<string, unknown>
    ).stickerMessage as Record<string, unknown>;
    const preservedAudio = innerSticker.audioMessage as Record<string, unknown>;
    expect(preservedAudio).toBe(nativeAudio);
    expect(preservedAudio.fileSha256).toBe(nativeSha);
    expect(preservedAudio.url).toBe('https://mmg.whatsapp.net/native-audio');
    expect(preservedAudio.mimetype).toBe('audio/ogg; codecs=opus');
    expect('ptt' in preservedAudio).toBe(false);
  });
});
