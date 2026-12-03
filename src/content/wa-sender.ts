import { base64ToBlob, base64ToUint8, uint8ToBase64 } from '../core/base64';
import { remuxWebmOpusToOgg } from '../core/ogg-opus-remuxer';
import type { SendMode, SoundStickerRecord } from '../core/types';

export type BridgeCommand =
  | { action: 'PING' }
  | { action: 'SEND_NATIVE_STICKER'; webpBase64: string; filename?: string }
  | {
      action: 'SEND_NATIVE_AUDIO_STICKER';
      webpBase64: string;
      filename?: string;
      audioBase64: string;
      audioMimeType: string;
      audioFilename: string;
      durationSec: number;
      emojis?: string[];
    }
  | {
      action: 'SEND_NATIVE_MEDIA';
      base64: string;
      mimeType: string;
      filename: string;
      mediaKind: 'ptt' | 'audio' | 'video';
      caption?: string;
    };

export interface BridgeReply {
  source: 'WA_SOUND_STICKERS_MAIN';
  requestId: string;
  ok: boolean;
  activeChatName?: string;
  nativeSupported?: boolean;
  fallbackRequired?: boolean;
  method?: string;
  reason?: string;
}

const SEND_BUTTON_SELECTOR = [
  'div[role="button"][aria-label="Enviar"]',
  'div[role="button"][aria-label="Send"]',
  'button[aria-label="Enviar"]',
  'button[aria-label="Send"]',
  'span[data-icon="wds-ic-send-filled"]',
  'span[data-icon="send"]',
  '[data-testid="send"]',
].join(',');

const ATTACH_BUTTON_SELECTOR = [
  '#main footer span[data-icon="plus-rounded"]',
  '#main footer span[data-icon="plus"]',
  '#main footer span[data-icon="clip"]',
  '#main footer button[aria-label="Adjuntar"]',
  '#main footer button[aria-label="Attach"]',
  '#main footer button[title="Adjuntar"]',
  '#main footer button[title="Attach"]',
].join(',');

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function slugifyName(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'sound_sticker'
  );
}

export function extensionForMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('audio/mp4')) return 'm4a';
  if (lower.includes('mp4')) return 'mp4';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('mpeg')) return 'mp3';
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('webp')) return 'webp';
  return 'bin';
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 1000);
}

export function downloadStickerAssets(record: SoundStickerRecord): void {
  const base = slugifyName(record.name);
  const webpBlob = base64ToBlob(record.webpBase64, 'image/webp');
  downloadBlob(webpBlob, `${base}.webp`);

  if (record.audioBase64) {
    const audioBlob = base64ToBlob(record.audioBase64, record.audioMimeType);
    const audioExt = extensionForMime(record.audioMimeType);
    setTimeout(() => {
      downloadBlob(audioBlob, `${base}_audio.${audioExt}`);
    }, 250);
  }
}

export function postBridgeCommand(
  command: BridgeCommand,
  timeoutMs?: number,
): Promise<BridgeReply | null> {
  const effectiveTimeout = timeoutMs ?? (command.action === 'PING' ? 2500 : 30000);

  return new Promise((resolve) => {
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMsg);
      resolve(null);
    }, effectiveTimeout);

    const onMsg = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data as BridgeReply | undefined;
      if (!data || data.source !== 'WA_SOUND_STICKERS_MAIN' || data.requestId !== requestId) {
        return;
      }
      window.clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve(data);
    };

    window.addEventListener('message', onMsg);
    window.postMessage(
      {
        source: 'WA_SOUND_STICKERS_CONTENT',
        requestId,
        ...command,
      },
      window.location.origin,
    );
  });
}

function getActiveChatDropTarget(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>('#main footer div[contenteditable="true"]') ??
    document.querySelector<HTMLElement>('#main div[contenteditable="true"][role="textbox"]') ??
    document.querySelector<HTMLElement>('#main')
  );
}

export function hasActiveChatOpen(): boolean {
  return document.querySelector('#main') !== null;
}

function createDataTransfer(files: File[]): DataTransfer {
  const dt = new DataTransfer();
  for (const file of files) {
    dt.items.add(file);
  }
  return dt;
}

function dispatchFileDropSync(target: HTMLElement, files: File[]): void {
  const dt = createDataTransfer(files);
  target.focus();
  for (const type of ['dragenter', 'dragover', 'drop'] as const) {
    target.dispatchEvent(
      new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      }),
    );
  }
}

function dispatchFilePaste(target: HTMLElement, files: File[]): void {
  const dt = createDataTransfer(files);
  target.focus();
  target.dispatchEvent(
    new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    }),
  );
}

function findMediaPreviewSendButton(): HTMLElement | null {
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(SEND_BUTTON_SELECTOR));
  const modalBtn = candidates.find((el) => !el.closest('#main footer'));
  if (!modalBtn) return null;
  return modalBtn.closest<HTMLElement>('button, [role="button"]') ?? modalBtn;
}

async function waitForMediaPreviewSendButton(timeoutMs = 2500): Promise<HTMLElement | null> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const btn = findMediaPreviewSendButton();
    if (btn) return btn;
    await sleep(120);
  }
  return null;
}

function pickMatchingFileInput(kind: 'image' | 'video' | 'audio'): HTMLInputElement | null {
  const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'));
  if (inputs.length === 0) return null;

  if (kind === 'image' || kind === 'video') {
    const mediaInput = inputs.find((inp) => {
      const acc = (inp.accept || '').toLowerCase();
      return acc.includes('image') || acc.includes('video');
    });
    if (mediaInput) return mediaInput;
  }

  if (kind === 'audio') {
    const audioOrAnyInput = inputs.find((inp) => {
      const acc = (inp.accept || '').toLowerCase();
      return acc.includes('audio') || acc === '*' || acc === '*/*' || acc === '';
    });
    if (audioOrAnyInput) return audioOrAnyInput;
  }

  return inputs[0];
}

async function injectViaAttachFileInput(
  files: File[],
  kind: 'image' | 'video' | 'audio',
): Promise<HTMLElement | null> {
  let input = pickMatchingFileInput(kind);

  if (!input) {
    const attachTrigger = document.querySelector<HTMLElement>(ATTACH_BUTTON_SELECTOR);
    if (attachTrigger) {
      const clickable =
        attachTrigger.closest<HTMLElement>('button, [role="button"]') ?? attachTrigger;
      clickable.click();

      const deadline = Date.now() + 600;
      while (Date.now() < deadline) {
        input = pickMatchingFileInput(kind);
        if (input) break;
        await sleep(80);
      }
    }
  }

  if (!input) return null;

  const dt = createDataTransfer(files);
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));

  return waitForMediaPreviewSendButton(1200);
}

async function injectViaTwoPhaseDrop(
  target: HTMLElement,
  files: File[],
): Promise<HTMLElement | null> {
  const mainEl = document.querySelector<HTMLElement>('#main') ?? target;
  const dt = createDataTransfer(files);

  target.focus();
  mainEl.dispatchEvent(
    new DragEvent('dragenter', {
      bubbles: true,
      cancelable: true,
      dataTransfer: dt,
    }),
  );

  await sleep(180);

  const dropTarget =
    document.querySelector<HTMLElement>('#main [data-testid*="drop"], #main div[role="region"]') ??
    target;
  for (const type of ['dragover', 'drop'] as const) {
    dropTarget.dispatchEvent(
      new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      }),
    );
  }

  return waitForMediaPreviewSendButton(1200);
}

async function sendViaVerifiedDomFallback(
  target: HTMLElement,
  files: File[],
  kind: 'image' | 'video' | 'audio',
  autoSend: boolean,
  bridgeReason?: string,
  previewLabel = 'Archivo cargado en la vista previa de WhatsApp; pulsa Enviar para confirmar.',
  sentLabel = 'Archivo enviado al chat activo.',
): Promise<SendStickerResult> {
  const isRealWhatsAppWeb = window.location.hostname === 'web.whatsapp.com';

  if (!isRealWhatsAppWeb) {
    // Local sandbox playground handles drop/paste directly on #main without a modal
    dispatchFileDropSync(target, files);
    return { message: sentLabel };
  }

  let sendBtn = await injectViaAttachFileInput(files, kind);
  if (!sendBtn) {
    sendBtn = await injectViaTwoPhaseDrop(target, files);
  }
  if (!sendBtn) {
    dispatchFilePaste(target, files);
    sendBtn = await waitForMediaPreviewSendButton(2500);
  }

  if (!sendBtn) {
    const detail = bridgeReason || 'WhatsApp Web no abrió la vista previa del archivo';
    throw new Error(
      `No se pudo enviar al chat (${detail}). Recarga WhatsApp Web e inténtalo de nuevo.`,
    );
  }

  if (autoSend) {
    sendBtn.click();
    return { message: sentLabel };
  }

  return { message: previewLabel };
}

interface PreparedAudioPayload {
  base64: string;
  mimeType: string;
  filename: string;
  file: File;
  isOggOpus: boolean;
}

function prepareAudioPayload(record: SoundStickerRecord, base: string): PreparedAudioPayload | null {
  if (!record.audioBase64) return null;

  const rawBytes = base64ToUint8(record.audioBase64);
  if (record.audioMimeType.toLowerCase().includes('webm')) {
    const oggBytes = remuxWebmOpusToOgg(rawBytes);
    if (oggBytes) {
      const copy = new Uint8Array(new ArrayBuffer(oggBytes.length));
      copy.set(oggBytes);
      const mimeType = 'audio/ogg; codecs=opus';
      const filename = `${base}_audio.ogg`;
      return {
        base64: uint8ToBase64(copy),
        mimeType,
        filename,
        file: new File([copy.buffer], filename, { type: mimeType }),
        isOggOpus: true,
      };
    }
  }

  const mimeType = record.audioMimeType || 'audio/ogg';
  const filename = `${base}_audio.${extensionForMime(mimeType)}`;
  const copy = new Uint8Array(new ArrayBuffer(rawBytes.length));
  copy.set(rawBytes);
  return {
    base64: record.audioBase64,
    mimeType,
    filename,
    file: new File([copy.buffer], filename, { type: mimeType }),
    isOggOpus: mimeType.toLowerCase().includes('ogg'),
  };
}

async function sendAudioNativeWithRetry(audio: PreparedAudioPayload): Promise<BridgeReply | null> {
  const initialKind: 'ptt' | 'audio' = audio.isOggOpus ? 'ptt' : 'audio';
  const firstReply = await postBridgeCommand({
    action: 'SEND_NATIVE_MEDIA',
    base64: audio.base64,
    mimeType: audio.mimeType,
    filename: audio.filename,
    mediaKind: initialKind,
  });

  if (firstReply?.ok || initialKind !== 'ptt') {
    return firstReply;
  }

  console.warn(
    '[WA Sound Stickers] Native PTT failed, retrying as regular audio:',
    firstReply?.reason,
  );
  return postBridgeCommand({
    action: 'SEND_NATIVE_MEDIA',
    base64: audio.base64,
    mimeType: audio.mimeType,
    filename: audio.filename,
    mediaKind: 'audio',
  });
}

export interface SendStickerResult {
  message: string;
}

export async function sendStickerToWhatsAppChat(
  record: SoundStickerRecord,
  mode: SendMode,
  autoSend: boolean,
): Promise<SendStickerResult> {
  if (!hasActiveChatOpen()) {
    throw new Error('Abre primero un chat en WhatsApp Web para poder enviar el sticker.');
  }

  const target = getActiveChatDropTarget();
  if (!target) {
    throw new Error('No se encontró el área de mensaje del chat activo.');
  }

  const base = slugifyName(record.name);
  const webpFile = new File([base64ToBlob(record.webpBase64, 'image/webp')], `${base}.webp`, {
    type: 'image/webp',
  });
  const audio = prepareAudioPayload(record, base);
  const videoFile = record.syncedVideoBase64
    ? new File(
        [base64ToBlob(record.syncedVideoBase64, record.videoMimeType)],
        `${base}_video.${extensionForMime(record.videoMimeType)}`,
        { type: record.videoMimeType },
      )
    : null;

  if (mode === 'native_audio_sticker') {
    if (!audio) {
      throw new Error(
        'Este sticker no tiene pista de audio. Usa "Solo Sticker animado (.webp)" o recrea el sticker con sonido.',
      );
    }
    if (!audio.isOggOpus) {
      throw new Error(
        'Los stickers nativos con sonido requieren audio Ogg Opus. Recrea este sticker en Chrome.',
      );
    }
    if (audio.file.size > 950 * 1024) {
      throw new Error(
        'El audio supera el límite (~950 KB) para stickers con sonido de WhatsApp. Acorta la duración.',
      );
    }

    const reply = await postBridgeCommand({
      action: 'SEND_NATIVE_AUDIO_STICKER',
      webpBase64: record.webpBase64,
      filename: `${base}.webp`,
      audioBase64: audio.base64,
      audioMimeType: 'audio/ogg; codecs=opus',
      audioFilename: audio.filename,
      durationSec: record.durationSec,
      emojis: record.emojis,
    });

    if (reply?.ok) {
      return { message: 'Sticker nativo con sonido integrado enviado al chat.' };
    }

    if (window.location.hostname !== 'web.whatsapp.com') {
      return sendViaVerifiedDomFallback(
        target,
        [webpFile, audio.file],
        'image',
        autoSend,
        reply?.reason,
        'Sticker y audio cargados en la vista previa; pulsa Enviar para confirmar.',
        'Sticker nativo con sonido simulado en el sandbox.',
      );
    }

    console.warn('[WA Sound Stickers] Native audio sticker failed:', reply?.reason);
    throw new Error(
      `No se pudo enviar como sticker nativo con sonido (${reply?.reason || 'sin respuesta del puente de WhatsApp Web'}).`,
    );
  }

  if (mode === 'video_with_sound') {
    if (videoFile && record.syncedVideoBase64) {
      const videoReply = await postBridgeCommand({
        action: 'SEND_NATIVE_MEDIA',
        base64: record.syncedVideoBase64,
        mimeType: record.videoMimeType,
        filename: videoFile.name,
        mediaKind: 'video',
      });
      if (videoReply?.ok) {
        return { message: 'Video 512×512 con sonido enviado al chat.' };
      }
      console.warn('[WA Sound Stickers] Native video failed, using DOM fallback:', videoReply?.reason);
      return sendViaVerifiedDomFallback(
        target,
        [videoFile],
        'video',
        autoSend,
        videoReply?.reason,
        'Video cargado en la vista previa; pulsa Enviar para confirmar.',
        'Video cuadrado 512×512 con sonido enviado al chat.',
      );
    }

    if (!audio) {
      throw new Error('Este sticker no tiene video sincronizado disponible.');
    }
    const audioReply = await sendAudioNativeWithRetry(audio);
    if (audioReply?.ok) {
      return { message: 'Nota de voz enviada al chat.' };
    }
    console.warn('[WA Sound Stickers] Native audio fallback failed:', audioReply?.reason);
    return sendViaVerifiedDomFallback(
      target,
      [audio.file],
      'audio',
      autoSend,
      audioReply?.reason,
      'Audio cargado en la vista previa; pulsa Enviar.',
      'Audio enviado al chat activo.',
    );
  }

  if (mode === 'audio_only') {
    if (!audio) {
      throw new Error('Este sticker no contiene pista de audio.');
    }
    const audioReply = await sendAudioNativeWithRetry(audio);
    if (audioReply?.ok) {
      return { message: 'Nota de voz enviada al chat.' };
    }
    console.warn('[WA Sound Stickers] Native audio failed, using DOM fallback:', audioReply?.reason);
    return sendViaVerifiedDomFallback(
      target,
      [audio.file],
      'audio',
      autoSend,
      audioReply?.reason,
      'Audio cargado en la vista previa; pulsa Enviar.',
      'Audio enviado al chat activo.',
    );
  }

  // sticker_only or sticker_and_audio
  const stickerReply = await postBridgeCommand({
    action: 'SEND_NATIVE_STICKER',
    webpBase64: record.webpBase64,
    filename: `${base}.webp`,
  });

  if (stickerReply?.ok) {
    if (mode === 'sticker_and_audio' && audio) {
      await sleep(350);
      const audioReply = await sendAudioNativeWithRetry(audio);
      if (audioReply?.ok) {
        return { message: 'Sticker animado y nota de voz enviados al chat.' };
      }
      console.warn(
        '[WA Sound Stickers] Sticker sent natively, but native audio failed; using DOM fallback:',
        audioReply?.reason,
      );
      try {
        const domRes = await sendViaVerifiedDomFallback(
          target,
          [audio.file],
          'audio',
          autoSend,
          audioReply?.reason,
          'Sticker enviado; audio cargado en la vista previa (pulsa Enviar).',
          'Sticker animado y audio enviados al chat.',
        );
        return domRes;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Sticker enviado, pero no se pudo enviar el audio (${msg}).`);
      }
    }
    return { message: 'Sticker animado enviado al chat.' };
  }

  console.warn('[WA Sound Stickers] Native sticker failed, using DOM fallback:', stickerReply?.reason);
  const files: File[] =
    mode === 'sticker_and_audio' && audio ? [webpFile, audio.file] : [webpFile];

  return sendViaVerifiedDomFallback(
    target,
    files,
    'image',
    autoSend,
    stickerReply?.reason,
    mode === 'sticker_and_audio'
      ? 'Sticker y audio cargados en la vista previa; pulsa Enviar para confirmar.'
      : 'Sticker cargado en la vista previa; pulsa Enviar para confirmar.',
    mode === 'sticker_and_audio'
      ? 'Sticker WebP (512×512) y audio enviados al chat.'
      : 'Sticker WebP (512×512) enviado al chat.',
  );
}
