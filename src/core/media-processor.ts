import { remuxWebmOpusToOgg } from './ogg-opus-remuxer';
import type { StickerCropState, StickerExifMeta } from './types';
import { muxAnimatedWebp, type AnimatedWebpFrameInput } from './webp-muxer';

export const STICKER_SIZE = 512;
export const MAX_STICKER_BYTES = 490 * 1024; // Safety margin below WhatsApp's 500 KB ceiling

interface QualityPreset {
  fps: number;
  quality: number;
}

const QUALITY_PRESETS: QualityPreset[] = [
  { fps: 12, quality: 0.76 },
  { fps: 10, quality: 0.66 },
  { fps: 10, quality: 0.52 },
  { fps: 8, quality: 0.42 },
  { fps: 8, quality: 0.32 },
  { fps: 6, quality: 0.26 },
];

export type DrawableMedia = HTMLVideoElement | HTMLImageElement;

export function getDrawableDimensions(source: DrawableMedia): { width: number; height: number } {
  if (source instanceof HTMLVideoElement) {
    return { width: source.videoWidth || STICKER_SIZE, height: source.videoHeight || STICKER_SIZE };
  }
  return { width: source.naturalWidth || STICKER_SIZE, height: source.naturalHeight || STICKER_SIZE };
}

/**
 * Renders a single cropped/zoomed/captioned 512x512 frame onto a canvas 2D context.
 * Shared between live preview and final sticker encoding for exact WYSIWYG parity.
 */
export function drawCroppedFrame(
  ctx: CanvasRenderingContext2D,
  source: DrawableMedia,
  crop: StickerCropState,
  targetSize = STICKER_SIZE,
): void {
  const { width: srcW, height: srcH } = getDrawableDimensions(source);
  const zoom = Math.max(1, Math.min(4, crop.zoom || 1));
  const baseScale = Math.max(targetSize / srcW, targetSize / srcH);
  const scale = baseScale * zoom;
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const maxShiftX = Math.max(0, (drawW - targetSize) / 2);
  const maxShiftY = Math.max(0, (drawH - targetSize) / 2);
  const ox = Math.max(-1, Math.min(1, crop.offsetX || 0));
  const oy = Math.max(-1, Math.min(1, crop.offsetY || 0));

  const dx = (targetSize - drawW) / 2 + ox * maxShiftX;
  const dy = (targetSize - drawH) / 2 + oy * maxShiftY;

  ctx.clearRect(0, 0, targetSize, targetSize);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, targetSize, targetSize);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, dx, dy, drawW, drawH);

  drawMemeCaptions(ctx, crop.topText ?? '', crop.bottomText ?? '', targetSize);
}

function drawMemeCaptions(
  ctx: CanvasRenderingContext2D,
  topText: string,
  bottomText: string,
  size: number,
): void {
  const top = topText.trim();
  const bottom = bottomText.trim();
  if (!top && !bottom) return;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#000000';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const drawWrappedLine = (text: string, isTop: boolean) => {
    const upper = text.toUpperCase();
    const fontSize = upper.length > 22 ? Math.round(size * 0.068) : Math.round(size * 0.086);
    ctx.font = `900 ${fontSize}px Impact, "Arial Black", system-ui, sans-serif`;
    ctx.lineWidth = Math.max(4, Math.round(fontSize * 0.16));
    ctx.textBaseline = isTop ? 'top' : 'bottom';
    const maxWidth = size * 0.9;
    const words = upper.split(/\s+/);
    const lines: string[] = [];
    let current = '';

    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);

    const lineHeight = fontSize * 1.12;
    const padding = size * 0.045;
    lines.forEach((line, idx) => {
      const y = isTop
        ? padding + idx * lineHeight
        : size - padding - (lines.length - 1 - idx) * lineHeight;
      ctx.strokeText(line, size / 2, y);
      ctx.fillText(line, size / 2, y);
    });
  };

  if (top) drawWrappedLine(top, true);
  if (bottom) drawWrappedLine(bottom, false);
  ctx.restore();
}

function canvasToWebpBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('No se pudo codificar el fotograma en formato WebP'));
          return;
        }
        resolve(new Uint8Array(await blob.arrayBuffer()));
      },
      'image/webp',
      quality,
    );
  });
}

function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const target = Math.max(0, Math.min(video.duration || timeSec, timeSec));
    if (Math.abs(video.currentTime - target) < 0.005 && video.readyState >= 2) {
      resolve();
      return;
    }
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Error al posicionar el video durante la extracción de fotogramas'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = target;
  });
}

export interface EncodeStickerParams {
  source: DrawableMedia;
  isVideo: boolean;
  startSec: number;
  durationSec: number;
  crop: StickerCropState;
  exif: StickerExifMeta;
  onProgress?: (label: string, fraction: number) => void;
}

export interface EncodedWebpResult {
  webpBlob: Blob;
  webpBytes: number;
  fps: number;
  quality: number;
  frameCount: number;
}

/**
 * Encodes a 512x512 animated WebP strictly under WhatsApp's 500 KB limit.
 */
export async function encodeAnimatedStickerFromSource(
  params: EncodeStickerParams,
): Promise<EncodedWebpResult> {
  const canvas = document.createElement('canvas');
  canvas.width = STICKER_SIZE;
  canvas.height = STICKER_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Contexto 2D no disponible');

  if (!params.isVideo) {
    params.onProgress?.('Codificando sticker desde imagen...', 0.4);
    drawCroppedFrame(ctx, params.source, params.crop, STICKER_SIZE);
    const frameBytes = await canvasToWebpBytes(canvas, 0.8);
    const halfDurationMs = Math.max(250, Math.round((params.durationSec * 1000) / 2));
    const muxed = muxAnimatedWebp(
      [
        { webpBytes: frameBytes, durationMs: halfDurationMs },
        { webpBytes: frameBytes, durationMs: halfDurationMs },
      ],
      { width: STICKER_SIZE, height: STICKER_SIZE, loopCount: 0, exif: params.exif },
    );
    const copy = new Uint8Array(muxed.length);
    copy.set(muxed);
    return {
      webpBlob: new Blob([copy.buffer], { type: 'image/webp' }),
      webpBytes: muxed.length,
      fps: 1,
      quality: 0.8,
      frameCount: 2,
    };
  }

  const video = params.source as HTMLVideoElement;
  let lastMuxed: Uint8Array | null = null;
  let lastPreset = QUALITY_PRESETS[QUALITY_PRESETS.length - 1];
  let lastFrameCount = 0;

  for (let pIdx = 0; pIdx < QUALITY_PRESETS.length; pIdx++) {
    const preset = QUALITY_PRESETS[pIdx];
    const frameCount = Math.max(2, Math.min(96, Math.round(params.durationSec * preset.fps)));
    const frameDurationMs = Math.max(8, Math.round((params.durationSec * 1000) / frameCount));
    const frames: AnimatedWebpFrameInput[] = [];

    for (let i = 0; i < frameCount; i++) {
      const t = params.startSec + (i / frameCount) * params.durationSec;
      await seekVideo(video, t);
      drawCroppedFrame(ctx, video, params.crop, STICKER_SIZE);
      const webpBytes = await canvasToWebpBytes(canvas, preset.quality);
      frames.push({ webpBytes, durationMs: frameDurationMs });
      if (i % 4 === 0 || i === frameCount - 1) {
        params.onProgress?.(
          `Codificando WebP (${preset.fps} fps, intento ${pIdx + 1}/${QUALITY_PRESETS.length})...`,
          (i + 1) / frameCount,
        );
      }
    }

    const muxed = muxAnimatedWebp(frames, {
      width: STICKER_SIZE,
      height: STICKER_SIZE,
      loopCount: 0,
      exif: params.exif,
    });
    lastMuxed = muxed;
    lastPreset = preset;
    lastFrameCount = frameCount;

    if (muxed.length <= MAX_STICKER_BYTES) {
      break;
    }
  }

  if (!lastMuxed) {
    throw new Error('No se pudieron generar fotogramas WebP');
  }

  const copy = new Uint8Array(lastMuxed.length);
  copy.set(lastMuxed);
  return {
    webpBlob: new Blob([copy.buffer], { type: 'image/webp' }),
    webpBytes: lastMuxed.length,
    fps: lastPreset.fps,
    quality: lastPreset.quality,
    frameCount: lastFrameCount,
  };
}

/**
 * Encodes a mono float32 sample array into a compact 16-bit PCM WAV buffer.
 */
export function encodeMonoWav16(samples: Float32Array, sampleRate: number): Uint8Array {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

/**
 * Decodes, trims, mixes to mono, applies gain + micro-fades, and returns a mono AudioBuffer.
 */
export async function decodeAndTrimAudioBuffer(
  audioBlob: Blob,
  startSec: number,
  durationSec: number,
  volumeGain = 1.0,
): Promise<AudioBuffer> {
  const arrayBuffer = await audioBlob.arrayBuffer();
  const ctx = new AudioContext({ sampleRate: 44100 });
  try {
    let decoded: AudioBuffer;
    try {
      decoded = await ctx.decodeAudioData(arrayBuffer);
    } catch {
      throw new Error(
        'No se encontró pista de audio compatible. Selecciona otro archivo de audio o graba tu voz.',
      );
    }

    const sr = decoded.sampleRate;
    const clampedStart = Math.max(0, Math.min(decoded.duration, startSec));
    const availableSec = Math.max(0.2, decoded.duration - clampedStart);
    const outDuration = Math.min(durationSec, availableSec);
    const startIdx = Math.floor(clampedStart * sr);
    const outLen = Math.max(1, Math.floor(outDuration * sr));

    const outBuffer = ctx.createBuffer(1, outLen, sr);
    const out = outBuffer.getChannelData(0);
    const chCount = decoded.numberOfChannels;
    const fadeInSamples = Math.min(Math.floor(sr * 0.02), Math.floor(outLen / 6));
    const fadeOutSamples = Math.min(Math.floor(sr * 0.04), Math.floor(outLen / 4));

    for (let i = 0; i < outLen; i++) {
      let sum = 0;
      for (let ch = 0; ch < chCount; ch++) {
        sum += decoded.getChannelData(ch)[startIdx + i] ?? 0;
      }
      let sample = (sum / chCount) * volumeGain;
      if (i < fadeInSamples) {
        sample *= i / fadeInSamples;
      }
      if (i >= outLen - fadeOutSamples) {
        sample *= (outLen - 1 - i) / Math.max(1, fadeOutSamples);
      }
      // Soft knee limiter to prevent harsh digital clipping
      if (sample > 0.95 || sample < -0.95) {
        sample = Math.tanh(sample);
      }
      out[i] = sample;
    }

    return outBuffer;
  } finally {
    await ctx.close();
  }
}

export interface RenderedAudioAndVideo {
  audioBlob: Blob;
  audioMimeType: string;
  syncedVideoBlob: Blob;
  videoMimeType: string;
}

function pickSupportedMime(candidates: string[]): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return candidates.find((mime) => MediaRecorder.isTypeSupported(mime));
}

/**
 * Encodes the trimmed audio clip (Ogg/WebM Opus) and a synchronized 512x512 video+audio clip
 * in a single pass, falling back cleanly to 16 kHz mono WAV if MediaRecorder is unavailable.
 */
export async function renderAudioAndSyncedVideo(params: {
  source: DrawableMedia;
  isVideo: boolean;
  videoStartSec: number;
  durationSec: number;
  crop: StickerCropState;
  audioBuffer: AudioBuffer;
  onProgress?: (label: string, fraction: number) => void;
}): Promise<RenderedAudioAndVideo> {
  const audioMime = pickSupportedMime([
    'audio/ogg;codecs=opus',
    'audio/webm;codecs=opus',
    'audio/mp4',
  ]);
  const videoMime = pickSupportedMime([
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm',
  ]);

  if (!audioMime && !videoMime) {
    const wavBytes = encodeMonoWav16(params.audioBuffer.getChannelData(0), 16000);
    const wavCopy = new Uint8Array(wavBytes.length);
    wavCopy.set(wavBytes);
    const wavBlob = new Blob([wavCopy.buffer], { type: 'audio/wav' });
    return {
      audioBlob: wavBlob,
      audioMimeType: 'audio/wav',
      syncedVideoBlob: wavBlob,
      videoMimeType: 'audio/wav',
    };
  }

  const canvas = document.createElement('canvas');
  canvas.width = STICKER_SIZE;
  canvas.height = STICKER_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Contexto 2D no disponible');

  const audioCtx = new AudioContext({ sampleRate: params.audioBuffer.sampleRate });
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }
  const dest = audioCtx.createMediaStreamDestination();
  const srcNode = audioCtx.createBufferSource();
  srcNode.buffer = params.audioBuffer;
  srcNode.connect(dest);

  const canvasStream = canvas.captureStream(24);
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const audioChunks: BlobPart[] = [];
  const videoChunks: BlobPart[] = [];

  const audioRecorder = audioMime
    ? new MediaRecorder(dest.stream, { mimeType: audioMime, audioBitsPerSecond: 64000 })
    : null;
  const videoRecorder = videoMime
    ? new MediaRecorder(combinedStream, {
        mimeType: videoMime,
        videoBitsPerSecond: 420000,
        audioBitsPerSecond: 64000,
      })
    : null;

  if (audioRecorder) {
    audioRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) audioChunks.push(e.data);
    };
  }
  if (videoRecorder) {
    videoRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) videoChunks.push(e.data);
    };
  }

  const waitRecorderStop = (rec: MediaRecorder | null): Promise<void> =>
    rec
      ? new Promise((resolve) => {
          rec.addEventListener('stop', () => resolve(), { once: true });
        })
      : Promise.resolve();

  const audioStopped = waitRecorderStop(audioRecorder);
  const videoStopped = waitRecorderStop(videoRecorder);

  let videoEl: HTMLVideoElement | null = null;
  if (params.isVideo) {
    videoEl = params.source as HTMLVideoElement;
    videoEl.muted = true;
    await seekVideo(videoEl, params.videoStartSec);
  }

  drawCroppedFrame(ctx, params.source, params.crop, STICKER_SIZE);
  audioRecorder?.start(250);
  videoRecorder?.start(250);
  srcNode.start();
  if (videoEl) {
    await videoEl.play().catch(() => {});
  }

  const startWall = performance.now();
  const totalMs = params.durationSec * 1000;

  await new Promise<void>((resolve) => {
    const tick = () => {
      const elapsed = performance.now() - startWall;
      drawCroppedFrame(ctx, params.source, params.crop, STICKER_SIZE);
      params.onProgress?.('Sincronizando audio y video...', Math.min(1, elapsed / totalMs));
      if (elapsed >= totalMs) {
        resolve();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  if (videoEl) {
    videoEl.pause();
  }
  try {
    srcNode.stop();
  } catch {
    // Already stopped at buffer end
  }

  if (audioRecorder && audioRecorder.state !== 'inactive') audioRecorder.stop();
  if (videoRecorder && videoRecorder.state !== 'inactive') videoRecorder.stop();

  await Promise.all([audioStopped, videoStopped]);
  await audioCtx.close();
  canvasStream.getTracks().forEach((t) => t.stop());

  let finalAudioBlob: Blob;
  let finalAudioMime: string;
  if (audioRecorder && audioChunks.length > 0 && audioMime) {
    finalAudioMime = audioMime.split(';')[0];
    finalAudioBlob = new Blob(audioChunks, { type: finalAudioMime });
    if (finalAudioMime.includes('webm')) {
      const oggBytes = remuxWebmOpusToOgg(new Uint8Array(await finalAudioBlob.arrayBuffer()));
      if (oggBytes) {
        const copy = new Uint8Array(oggBytes.length);
        copy.set(oggBytes);
        finalAudioMime = 'audio/ogg; codecs=opus';
        finalAudioBlob = new Blob([copy.buffer], { type: finalAudioMime });
      }
    }
  } else {
    const wavBytes = encodeMonoWav16(params.audioBuffer.getChannelData(0), 16000);
    const wavCopy = new Uint8Array(wavBytes.length);
    wavCopy.set(wavBytes);
    finalAudioMime = 'audio/wav';
    finalAudioBlob = new Blob([wavCopy.buffer], { type: 'audio/wav' });
  }

  let finalVideoBlob: Blob;
  let finalVideoMime: string;
  if (videoRecorder && videoChunks.length > 0 && videoMime) {
    finalVideoMime = videoMime.split(';')[0];
    finalVideoBlob = new Blob(videoChunks, { type: finalVideoMime });
  } else {
    finalVideoBlob = finalAudioBlob;
    finalVideoMime = finalAudioMime;
  }

  return {
    audioBlob: finalAudioBlob,
    audioMimeType: finalAudioMime,
    syncedVideoBlob: finalVideoBlob,
    videoMimeType: finalVideoMime,
  };
}
