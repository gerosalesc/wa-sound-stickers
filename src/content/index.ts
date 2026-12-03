import { base64ToBlob, blobToBase64 } from '../core/base64';
import {
  decodeAndTrimAudioBuffer,
  drawCroppedFrame,
  encodeAnimatedStickerFromSource,
  renderAudioAndSyncedVideo,
  STICKER_SIZE,
  type DrawableMedia,
} from '../core/media-processor';
import {
  DEFAULT_SETTINGS,
  type CollectionExportPayload,
  type ExtensionSettings,
  type RuntimeMessage,
  type RuntimeResponse,
  type SendMode,
  type SoundStickerRecord,
  type SoundStickerSummary,
  type StickerCropState,
} from '../core/types';
import {
  startExpressionsPickerObserver,
  syncExpressionsPickerButtonState,
} from './picker-anchor';
import { STUDIO_SHADOW_CSS } from './styles';
import { downloadBlob, downloadStickerAssets, sendStickerToWhatsAppChat } from './wa-sender';

const HOST_ID = 'wa-sound-stickers-host';

type AudioSourceMode = 'video' | 'audio' | 'mic';

async function sendBg<T>(message: RuntimeMessage): Promise<T> {
  const response = (await chrome.runtime.sendMessage(message)) as RuntimeResponse<T>;
  if (!response?.ok) {
    throw new Error(response?.error || 'Error de comunicación con la extensión');
  }
  return response.data;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.round(bytes / 1024)} KB`;
}

function parseEmojiList(raw: string): string[] {
  const cleaned = raw.trim();
  if (!cleaned) return ['🔊'];
  return Array.from(cleaned).filter((ch) => ch.trim().length > 0).slice(0, 5);
}

class SoundStickersStudio {
  private shadow: ShadowRoot;
  private drawerEl!: HTMLElement;
  private statusTextEl!: HTMLElement;
  private statusBarEl!: HTMLElement;
  private tabCollectionBtn!: HTMLButtonElement;
  private tabCreatorBtn!: HTMLButtonElement;
  private collectionViewEl!: HTMLElement;
  private creatorViewEl!: HTMLElement;

  // Collection state
  private stickers: SoundStickerSummary[] = [];
  private settings: ExtensionSettings = { ...DEFAULT_SETTINGS };
  private searchQuery = '';
  private favoritesOnly = false;
  private pendingDeleteId: string | null = null;
  private activeAudioEl: HTMLAudioElement | null = null;
  private activeAudioUrl: string | null = null;

  // Collection elements
  private gridEl!: HTMLElement;
  private searchInput!: HTMLInputElement;
  private filterAllBtn!: HTMLButtonElement;
  private filterFavBtn!: HTMLButtonElement;
  private sendModeSelect!: HTMLSelectElement;
  private autoSendCheckbox!: HTMLInputElement;
  private importInput!: HTMLInputElement;

  // Creator state
  private mediaFile: File | null = null;
  private mediaUrl: string | null = null;
  private mediaEl: DrawableMedia | null = null;
  private mediaIsVideo = false;
  private mediaDurationSec = 5;
  private audioSourceMode: AudioSourceMode = 'video';
  private customAudioFile: File | null = null;
  private recordedMicBlob: Blob | null = null;
  private micRecorder: MediaRecorder | null = null;
  private micStream: MediaStream | null = null;
  private micTimerId: number | null = null;
  private micSeconds = 0;

  private crop: StickerCropState = {
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    topText: '',
    bottomText: '',
  };
  private startSec = 0;
  private durationSec = 5;
  private volumeGain = 1;
  private previewPlaying = false;
  private previewAudioCtx: AudioContext | null = null;
  private previewAudioSrc: AudioBufferSourceNode | null = null;
  private previewRafId: number | null = null;
  private isBusy = false;

  // Creator elements
  private mediaInput!: HTMLInputElement;
  private audioInput!: HTMLInputElement;
  private dropzoneEl!: HTMLElement;
  private mediaMetaEl!: HTMLElement;
  private previewCanvas!: HTMLCanvasElement;
  private previewCtx!: CanvasRenderingContext2D;
  private zoomInput!: HTMLInputElement;
  private zoomValueEl!: HTMLElement;
  private topTextInput!: HTMLInputElement;
  private bottomTextInput!: HTMLInputElement;
  private audioSourceSelect!: HTMLSelectElement;
  private audioFileRow!: HTMLElement;
  private micRow!: HTMLElement;
  private micBtn!: HTMLButtonElement;
  private micStatusEl!: HTMLElement;
  private startInput!: HTMLInputElement;
  private startValueEl!: HTMLElement;
  private durationInput!: HTMLInputElement;
  private durationValueEl!: HTMLElement;
  private volumeInput!: HTMLInputElement;
  private volumeValueEl!: HTMLElement;
  private nameInput!: HTMLInputElement;
  private emojisInput!: HTMLInputElement;
  private testPreviewBtn!: HTMLButtonElement;
  private saveBtn!: HTMLButtonElement;
  private saveSendBtn!: HTMLButtonElement;
  private progressBarEl!: HTMLElement;
  private progressLabelEl!: HTMLElement;

  constructor(shadow: ShadowRoot) {
    this.shadow = shadow;
    this.renderShell();
    this.bindEvents();
    void this.loadInitialData();
  }

  private renderShell(): void {
    const style = document.createElement('style');
    style.textContent = STUDIO_SHADOW_CSS;

    const isRealWhatsAppWeb = window.location.hostname === 'web.whatsapp.com';
    const root = document.createElement('div');
    root.innerHTML = `
      <button class="wss-launcher${isRealWhatsAppWeb ? ' wss-hidden' : ''}" type="button" title="Abrir Stickers con Sonido (Alt+S)">
        <span>🔊</span>
        <span>Stickers</span>
      </button>

      <aside class="wss-drawer" aria-label="Stickers con Sonido Studio">
        <div class="wss-header">
          <div class="wss-brand">
            <span>🔊 Sound Stickers</span>
            <span class="wss-badge">512×512 WebP</span>
          </div>
          <button class="wss-close" type="button" title="Cerrar (Alt+S)">✕</button>
        </div>

        <div class="wss-tabs">
          <button class="wss-tab active" data-tab="collection" type="button">Mi Colección</button>
          <button class="wss-tab" data-tab="creator" type="button">+ Crear Sticker</button>
        </div>

        <div class="wss-body" data-view="collection">
          <div class="wss-row">
            <input class="wss-input" data-el="search" type="search" placeholder="Buscar en tu colección..." />
          </div>

          <div class="wss-row" style="justify-content: space-between;">
            <div class="wss-row">
              <button class="wss-pill active" data-el="filter-all" type="button">Todos</button>
              <button class="wss-pill" data-el="filter-fav" type="button">★ Favoritos</button>
            </div>
            <div class="wss-row">
              <button class="wss-btn wss-btn-sm" data-el="export-btn" type="button" title="Exportar colección JSON">⬇ Respaldo</button>
              <button class="wss-btn wss-btn-sm" data-el="import-btn" type="button" title="Importar colección JSON">⬆ Importar</button>
              <input data-el="import-input" type="file" accept="application/json" hidden />
            </div>
          </div>

          <div class="wss-col" style="background:#182229;border:1px solid #2a3942;border-radius:10px;padding:8px;">
            <div class="wss-row" style="justify-content: space-between;">
              <label class="wss-label">Modo de envío en chat</label>
              <label class="wss-check">
                <input data-el="auto-send" type="checkbox" />
                <span>Auto-enviar</span>
              </label>
            </div>
            <select class="wss-select" data-el="send-mode">
              <option value="native_audio_sticker">Sticker con sonido integrado (Nativo WhatsApp)</option>
              <option value="sticker_and_audio">Sticker animado (.webp) + Audio por separado</option>
              <option value="video_with_sound">Video cuadrado 512×512 con sonido</option>
              <option value="sticker_only">Solo Sticker animado (.webp)</option>
              <option value="audio_only">Solo Audio</option>
            </select>
          </div>

          <div class="wss-grid" data-el="grid"></div>
        </div>

        <div class="wss-body" data-view="creator" style="display:none;">
          <div class="wss-dropzone" data-el="dropzone">
            <strong>Elige o arrastra un video / GIF / imagen</strong>
            <div class="wss-hint" style="margin-top:4px;">MP4, WebM, PNG, JPG, GIF — todo se procesa localmente</div>
            <input data-el="media-input" type="file" accept="video/*,image/*" hidden />
          </div>
          <div class="wss-hint" data-el="media-meta">Sin archivo seleccionado</div>

          <div class="wss-preview-box">
            <canvas class="wss-canvas" data-el="canvas" width="${STICKER_SIZE}" height="${STICKER_SIZE}"></canvas>
            <div class="wss-hint">Arrastra sobre el cuadro para encuadrar el rostro (512×512)</div>

            <div class="wss-row" style="width:100%;">
              <span class="wss-label" style="min-width:44px;">Zoom</span>
              <input class="wss-range" data-el="zoom" type="range" min="1" max="4" step="0.05" value="1" />
              <span class="wss-label" data-el="zoom-val" style="min-width:34px;text-align:right;">1.0×</span>
              <button class="wss-btn wss-btn-sm" data-el="center-btn" type="button">Centrar</button>
            </div>

            <div class="wss-row" style="width:100%;">
              <input class="wss-input" data-el="top-text" type="text" placeholder="Texto superior (opcional)" maxlength="45" />
              <input class="wss-input" data-el="bottom-text" type="text" placeholder="Texto inferior (opcional)" maxlength="45" />
            </div>
          </div>

          <div class="wss-col" style="background:#182229;border:1px solid #2a3942;border-radius:10px;padding:10px;">
            <label class="wss-label">Fuente de sonido</label>
            <select class="wss-select" data-el="audio-source">
              <option value="video">Audio del video</option>
              <option value="audio">Subir archivo de audio (MP3, OGG, WAV, M4A)</option>
              <option value="mic">Grabar con micrófono</option>
            </select>

            <div class="wss-row" data-el="audio-file-row" style="display:none;margin-top:4px;">
              <input class="wss-input" data-el="audio-input" type="file" accept="audio/*" />
            </div>

            <div class="wss-row" data-el="mic-row" style="display:none;margin-top:4px;">
              <button class="wss-btn wss-btn-sm" data-el="mic-btn" type="button">🎙 Grabar</button>
              <span class="wss-hint" data-el="mic-status">Listo para grabar</span>
            </div>

            <div class="wss-row" style="margin-top:4px;">
              <span class="wss-label" style="min-width:58px;">Inicio</span>
              <input class="wss-range" data-el="start-sec" type="range" min="0" max="10" step="0.1" value="0" />
              <span class="wss-label" data-el="start-val" style="min-width:38px;text-align:right;">0.0s</span>
            </div>

            <div class="wss-row">
              <span class="wss-label" style="min-width:58px;">Duración</span>
              <input class="wss-range" data-el="duration-sec" type="range" min="0.5" max="10" step="0.1" value="5" />
              <span class="wss-label" data-el="duration-val" style="min-width:38px;text-align:right;">5.0s</span>
              <button class="wss-btn wss-btn-sm" data-el="cap5-btn" type="button" title="Límite nativo de video-sticker en móvil">Máx 5s</button>
            </div>

            <div class="wss-row">
              <span class="wss-label" style="min-width:58px;">Volumen</span>
              <input class="wss-range" data-el="volume" type="range" min="0.2" max="2.5" step="0.1" value="1" />
              <span class="wss-label" data-el="volume-val" style="min-width:38px;text-align:right;">100%</span>
            </div>

            <button class="wss-btn" data-el="test-preview-btn" type="button">▶ Probar con sonido</button>
          </div>

          <div class="wss-row">
            <input class="wss-input" data-el="sticker-name" type="text" placeholder="Nombre del sticker (ej. Risas épicas)" maxlength="50" />
            <input class="wss-input" data-el="sticker-emojis" type="text" value="🔊😂" style="max-width:80px;text-align:center;" title="Emojis asociados" />
          </div>

          <div class="wss-col">
            <div class="wss-progress"><div class="wss-progress-bar" data-el="progress-bar"></div></div>
            <div class="wss-hint" data-el="progress-label">Listo para crear</div>
          </div>

          <div class="wss-row">
            <button class="wss-btn" data-el="save-btn" type="button" style="flex:1;">💾 Guardar en Colección</button>
            <button class="wss-btn wss-btn-primary" data-el="save-send-btn" type="button" style="flex:1;">🚀 Guardar y Enviar</button>
          </div>
        </div>

        <div class="wss-status" data-el="status-bar">
          <span data-el="status-text">Listo (Alt+S para abrir/cerrar)</span>
        </div>
      </aside>
    `;

    this.shadow.append(style, root);

    const q = <T extends Element>(sel: string): T => {
      const el = this.shadow.querySelector<T>(sel);
      if (!el) throw new Error(`Missing UI element: ${sel}`);
      return el;
    };

    this.drawerEl = q('.wss-drawer');
    this.statusBarEl = q('[data-el="status-bar"]');
    this.statusTextEl = q('[data-el="status-text"]');
    this.tabCollectionBtn = q('[data-tab="collection"]');
    this.tabCreatorBtn = q('[data-tab="creator"]');
    this.collectionViewEl = q('[data-view="collection"]');
    this.creatorViewEl = q('[data-view="creator"]');

    this.gridEl = q('[data-el="grid"]');
    this.searchInput = q('[data-el="search"]');
    this.filterAllBtn = q('[data-el="filter-all"]');
    this.filterFavBtn = q('[data-el="filter-fav"]');
    this.sendModeSelect = q('[data-el="send-mode"]');
    this.autoSendCheckbox = q('[data-el="auto-send"]');
    this.importInput = q('[data-el="import-input"]');

    this.mediaInput = q('[data-el="media-input"]');
    this.audioInput = q('[data-el="audio-input"]');
    this.dropzoneEl = q('[data-el="dropzone"]');
    this.mediaMetaEl = q('[data-el="media-meta"]');
    this.previewCanvas = q('[data-el="canvas"]');
    const ctx = this.previewCanvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D no disponible');
    this.previewCtx = ctx;
    this.zoomInput = q('[data-el="zoom"]');
    this.zoomValueEl = q('[data-el="zoom-val"]');
    this.topTextInput = q('[data-el="top-text"]');
    this.bottomTextInput = q('[data-el="bottom-text"]');
    this.audioSourceSelect = q('[data-el="audio-source"]');
    this.audioFileRow = q('[data-el="audio-file-row"]');
    this.micRow = q('[data-el="mic-row"]');
    this.micBtn = q('[data-el="mic-btn"]');
    this.micStatusEl = q('[data-el="mic-status"]');
    this.startInput = q('[data-el="start-sec"]');
    this.startValueEl = q('[data-el="start-val"]');
    this.durationInput = q('[data-el="duration-sec"]');
    this.durationValueEl = q('[data-el="duration-val"]');
    this.volumeInput = q('[data-el="volume"]');
    this.volumeValueEl = q('[data-el="volume-val"]');
    this.nameInput = q('[data-el="sticker-name"]');
    this.emojisInput = q('[data-el="sticker-emojis"]');
    this.testPreviewBtn = q('[data-el="test-preview-btn"]');
    this.saveBtn = q('[data-el="save-btn"]');
    this.saveSendBtn = q('[data-el="save-send-btn"]');
    this.progressBarEl = q('[data-el="progress-bar"]');
    this.progressLabelEl = q('[data-el="progress-label"]');

    this.drawEmptyCanvas();
  }

  private bindEvents(): void {
    const launcher = this.shadow.querySelector<HTMLButtonElement>('.wss-launcher');
    const closeBtn = this.shadow.querySelector<HTMLButtonElement>('.wss-close')!;
    launcher?.addEventListener('click', () => this.toggleDrawer());
    closeBtn.addEventListener('click', () => this.toggleDrawer(false));

    startExpressionsPickerObserver(
      HOST_ID,
      () => this.toggleDrawer(),
      () => this.drawerEl.classList.contains('open'),
    );

    chrome.runtime?.onMessage?.addListener((msg: { type?: string } | undefined) => {
      if (msg?.type === 'OPEN_STUDIO') {
        this.toggleDrawer(true);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        this.toggleDrawer();
      }
    });

    this.tabCollectionBtn.addEventListener('click', () => this.switchTab('collection'));
    this.tabCreatorBtn.addEventListener('click', () => this.switchTab('creator'));

    this.searchInput.addEventListener('input', () => {
      this.searchQuery = this.searchInput.value.trim().toLowerCase();
      this.renderGrid();
    });

    this.filterAllBtn.addEventListener('click', () => {
      this.favoritesOnly = false;
      this.filterAllBtn.classList.add('active');
      this.filterFavBtn.classList.remove('active');
      this.renderGrid();
    });

    this.filterFavBtn.addEventListener('click', () => {
      this.favoritesOnly = true;
      this.filterFavBtn.classList.add('active');
      this.filterAllBtn.classList.remove('active');
      this.renderGrid();
    });

    this.sendModeSelect.addEventListener('change', () => {
      this.settings.sendMode = this.sendModeSelect.value as SendMode;
      void sendBg({ type: 'SAVE_SETTINGS', settings: this.settings });
    });

    this.autoSendCheckbox.addEventListener('change', () => {
      this.settings.autoSend = this.autoSendCheckbox.checked;
      void sendBg({ type: 'SAVE_SETTINGS', settings: this.settings });
    });

    this.shadow.querySelector('[data-el="export-btn"]')!.addEventListener('click', () => {
      void this.handleExportCollection();
    });
    this.shadow.querySelector('[data-el="import-btn"]')!.addEventListener('click', () => {
      this.importInput.click();
    });
    this.importInput.addEventListener('change', () => {
      void this.handleImportCollection();
    });

    // Creator media selection
    this.dropzoneEl.addEventListener('click', () => this.mediaInput.click());
    this.dropzoneEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      this.dropzoneEl.classList.add('dragover');
    });
    this.dropzoneEl.addEventListener('dragleave', () => {
      this.dropzoneEl.classList.remove('dragover');
    });
    this.dropzoneEl.addEventListener('drop', (e) => {
      e.preventDefault();
      this.dropzoneEl.classList.remove('dragover');
      const file = e.dataTransfer?.files?.[0];
      if (file) void this.loadMediaFile(file);
    });
    this.mediaInput.addEventListener('change', () => {
      const file = this.mediaInput.files?.[0];
      if (file) void this.loadMediaFile(file);
    });

    // Interactive pan on canvas
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    this.previewCanvas.addEventListener('pointerdown', (e) => {
      if (!this.mediaEl) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      this.previewCanvas.setPointerCapture(e.pointerId);
    });
    this.previewCanvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = (e.clientX - lastX) / 90;
      const dy = (e.clientY - lastY) / 90;
      lastX = e.clientX;
      lastY = e.clientY;
      this.crop.offsetX = Math.max(-1, Math.min(1, this.crop.offsetX + dx));
      this.crop.offsetY = Math.max(-1, Math.min(1, this.crop.offsetY + dy));
      this.redrawPreview();
    });
    const endDrag = () => {
      dragging = false;
    };
    this.previewCanvas.addEventListener('pointerup', endDrag);
    this.previewCanvas.addEventListener('pointercancel', endDrag);

    this.zoomInput.addEventListener('input', () => {
      this.crop.zoom = Number(this.zoomInput.value);
      this.zoomValueEl.textContent = `${this.crop.zoom.toFixed(1)}×`;
      this.redrawPreview();
    });

    this.shadow.querySelector('[data-el="center-btn"]')!.addEventListener('click', () => {
      this.crop.zoom = 1;
      this.crop.offsetX = 0;
      this.crop.offsetY = 0;
      this.zoomInput.value = '1';
      this.zoomValueEl.textContent = '1.0×';
      this.redrawPreview();
    });

    this.topTextInput.addEventListener('input', () => {
      this.crop.topText = this.topTextInput.value;
      this.redrawPreview();
    });
    this.bottomTextInput.addEventListener('input', () => {
      this.crop.bottomText = this.bottomTextInput.value;
      this.redrawPreview();
    });

    this.audioSourceSelect.addEventListener('change', () => {
      this.audioSourceMode = this.audioSourceSelect.value as AudioSourceMode;
      this.audioFileRow.style.display = this.audioSourceMode === 'audio' ? 'flex' : 'none';
      this.micRow.style.display = this.audioSourceMode === 'mic' ? 'flex' : 'none';
    });

    this.audioInput.addEventListener('change', () => {
      this.customAudioFile = this.audioInput.files?.[0] ?? null;
    });

    this.micBtn.addEventListener('click', () => {
      void this.toggleMicRecording();
    });

    this.startInput.addEventListener('input', () => {
      this.startSec = Number(this.startInput.value);
      this.startValueEl.textContent = `${this.startSec.toFixed(1)}s`;
      if (this.mediaIsVideo && this.mediaEl instanceof HTMLVideoElement && !this.previewPlaying) {
        this.mediaEl.currentTime = this.startSec;
      }
    });

    this.durationInput.addEventListener('input', () => {
      this.durationSec = Number(this.durationInput.value);
      this.durationValueEl.textContent = `${this.durationSec.toFixed(1)}s`;
    });

    this.shadow.querySelector('[data-el="cap5-btn"]')!.addEventListener('click', () => {
      this.durationSec = Math.min(5, this.mediaIsVideo ? Math.max(0.5, this.mediaDurationSec - this.startSec) : 5);
      this.durationInput.value = String(this.durationSec);
      this.durationValueEl.textContent = `${this.durationSec.toFixed(1)}s`;
    });

    this.volumeInput.addEventListener('input', () => {
      this.volumeGain = Number(this.volumeInput.value);
      this.volumeValueEl.textContent = `${Math.round(this.volumeGain * 100)}%`;
    });

    this.testPreviewBtn.addEventListener('click', () => {
      if (this.previewPlaying) {
        this.stopCreatorPreview();
      } else {
        void this.startCreatorPreview();
      }
    });

    this.saveBtn.addEventListener('click', () => {
      void this.buildAndSaveSticker(false);
    });
    this.saveSendBtn.addEventListener('click', () => {
      void this.buildAndSaveSticker(true);
    });
  }

  private async loadInitialData(): Promise<void> {
    try {
      const [settings, stickers] = await Promise.all([
        sendBg<ExtensionSettings>({ type: 'GET_SETTINGS' }),
        sendBg<SoundStickerSummary[]>({ type: 'LIST_STICKERS' }),
      ]);
      this.settings = settings;
      this.stickers = stickers;
      const hasOption = Array.from(this.sendModeSelect.options).some(
        (opt) => opt.value === settings.sendMode,
      );
      if (!hasOption) {
        this.settings.sendMode = DEFAULT_SETTINGS.sendMode;
      }
      this.sendModeSelect.value = this.settings.sendMode;
      this.autoSendCheckbox.checked = settings.autoSend;
      this.renderGrid();
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  private toggleDrawer(force?: boolean): void {
    const next = force ?? !this.drawerEl.classList.contains('open');
    this.drawerEl.classList.toggle('open', next);
    syncExpressionsPickerButtonState(document, next);
    if (next) {
      if (this.stickers.length === 0) {
        this.switchTab('creator');
      }
      void this.refreshCollection();
    } else {
      this.stopCreatorPreview();
    }
  }

  private switchTab(tab: 'collection' | 'creator'): void {
    const isCol = tab === 'collection';
    this.tabCollectionBtn.classList.toggle('active', isCol);
    this.tabCreatorBtn.classList.toggle('active', !isCol);
    this.collectionViewEl.style.display = isCol ? 'flex' : 'none';
    this.creatorViewEl.style.display = isCol ? 'none' : 'flex';
    if (isCol) {
      this.stopCreatorPreview();
      void this.refreshCollection();
    }
  }

  private setStatus(text: string, tone: 'neutral' | 'success' | 'error' = 'neutral'): void {
    this.statusTextEl.textContent = text;
    this.statusBarEl.classList.remove('success', 'error');
    if (tone !== 'neutral') {
      this.statusBarEl.classList.add(tone);
    }
  }

  private async refreshCollection(): Promise<void> {
    this.stickers = await sendBg<SoundStickerSummary[]>({ type: 'LIST_STICKERS' });
    this.renderGrid();
  }

  private stopCardAudio(): void {
    if (this.activeAudioEl) {
      this.activeAudioEl.pause();
      this.activeAudioEl = null;
    }
    if (this.activeAudioUrl) {
      URL.revokeObjectURL(this.activeAudioUrl);
      this.activeAudioUrl = null;
    }
  }

  private async playStickerAudio(id: string): Promise<void> {
    this.stopCardAudio();
    const record = await sendBg<SoundStickerRecord>({ type: 'GET_STICKER', id });
    if (!record.audioBase64) {
      this.setStatus('Este sticker no tiene pista de audio.', 'error');
      return;
    }
    const blob = base64ToBlob(record.audioBase64, record.audioMimeType);
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    this.activeAudioUrl = url;
    this.activeAudioEl = audio;
    audio.addEventListener('ended', () => this.stopCardAudio(), { once: true });
    await audio.play();
    this.setStatus(`Reproduciendo "${record.name}" (${record.durationSec.toFixed(1)}s)`, 'success');
  }

  private renderGrid(): void {
    const filtered = this.stickers.filter((s) => {
      if (this.favoritesOnly && !s.favorite) return false;
      if (this.searchQuery && !s.name.toLowerCase().includes(this.searchQuery)) return false;
      return true;
    });

    this.gridEl.innerHTML = '';
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'wss-empty';
      empty.style.gridColumn = '1 / -1';
      empty.textContent =
        this.stickers.length === 0
          ? 'Tu colección está vacía. Ve a "+ Crear Sticker" para convertir un video o imagen en un sticker animado con sonido.'
          : 'No hay stickers que coincidan con el filtro.';
      this.gridEl.appendChild(empty);
      return;
    }

    for (const item of filtered) {
      const card = document.createElement('div');
      card.className = 'wss-card';

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'wss-thumb-wrap';
      const img = document.createElement('img');
      img.src = `data:image/webp;base64,${item.webpBase64}`;
      img.alt = item.name;
      const badges = document.createElement('div');
      badges.className = 'wss-thumb-badges';
      badges.innerHTML = `
        <span class="wss-mini-badge">${item.durationSec.toFixed(1)}s</span>
        <span class="wss-mini-badge">${formatBytes(item.webpBytes)}</span>
      `;
      thumbWrap.append(img, badges);

      const title = document.createElement('div');
      title.className = 'wss-card-title';
      title.textContent = item.name;
      title.title = `${item.name} (doble clic para renombrar)`;
      title.addEventListener('dblclick', () => {
        const nextName = window.prompt('Nuevo nombre del sticker:', item.name);
        if (nextName && nextName.trim()) {
          void sendBg({ type: 'RENAME_STICKER', id: item.id, name: nextName }).then(() =>
            this.refreshCollection(),
          );
        }
      });

      const sendBtn = document.createElement('button');
      sendBtn.className = 'wss-btn wss-btn-primary wss-btn-sm wss-card-send';
      sendBtn.type = 'button';
      sendBtn.textContent = 'Enviar';
      sendBtn.addEventListener('click', () => {
        if (sendBtn.disabled) return;
        sendBtn.disabled = true;
        sendBtn.textContent = 'Enviando...';
        this.setStatus(`Enviando "${item.name}" al chat...`, 'neutral');

        void (async () => {
          try {
            const full = await sendBg<SoundStickerRecord>({ type: 'GET_STICKER', id: item.id });
            const res = await sendStickerToWhatsAppChat(
              full,
              this.settings.sendMode,
              this.settings.autoSend,
            );
            this.setStatus(res.message, 'success');
          } catch (err) {
            console.warn('[WA Sound Stickers]', err);
            this.setStatus(err instanceof Error ? err.message : String(err), 'error');
          } finally {
            sendBtn.disabled = false;
            sendBtn.textContent = 'Enviar';
          }
        })();
      });

      const actions = document.createElement('div');
      actions.className = 'wss-card-actions';

      const playBtn = document.createElement('button');
      playBtn.className = 'wss-btn wss-btn-sm';
      playBtn.type = 'button';
      playBtn.textContent = '🔊';
      playBtn.title = 'Escuchar sonido';
      playBtn.addEventListener('click', () => {
        void this.playStickerAudio(item.id).catch((err) => {
          this.setStatus(err instanceof Error ? err.message : String(err), 'error');
        });
      });

      const favBtn = document.createElement('button');
      favBtn.className = 'wss-btn wss-btn-sm';
      favBtn.type = 'button';
      favBtn.textContent = item.favorite ? '★' : '☆';
      favBtn.title = 'Favorito';
      favBtn.addEventListener('click', () => {
        void sendBg({ type: 'TOGGLE_FAVORITE', id: item.id }).then(() =>
          this.refreshCollection(),
        );
      });

      const dlBtn = document.createElement('button');
      dlBtn.className = 'wss-btn wss-btn-sm';
      dlBtn.type = 'button';
      dlBtn.textContent = '⬇';
      dlBtn.title = 'Descargar .webp y audio';
      dlBtn.addEventListener('click', () => {
        void sendBg<SoundStickerRecord>({ type: 'GET_STICKER', id: item.id }).then((full) => {
          downloadStickerAssets(full);
          this.setStatus(`Descargando ${full.name}.webp y audio.`, 'success');
        });
      });

      const delBtn = document.createElement('button');
      delBtn.className = 'wss-btn wss-btn-sm wss-btn-danger';
      delBtn.type = 'button';
      const confirming = this.pendingDeleteId === item.id;
      delBtn.textContent = confirming ? '¿Sí?' : '🗑';
      delBtn.title = confirming ? 'Pulsa otra vez para borrar' : 'Eliminar sticker';
      delBtn.addEventListener('click', () => {
        if (this.pendingDeleteId !== item.id) {
          this.pendingDeleteId = item.id;
          this.renderGrid();
          return;
        }
        this.pendingDeleteId = null;
        void sendBg({ type: 'DELETE_STICKER', id: item.id }).then(() => {
          this.setStatus(`"${item.name}" eliminado.`, 'neutral');
          return this.refreshCollection();
        });
      });

      actions.append(playBtn, favBtn, dlBtn, delBtn);
      card.append(thumbWrap, title, sendBtn, actions);
      this.gridEl.appendChild(card);
    }
  }

  private async handleExportCollection(): Promise<void> {
    try {
      const payload = await sendBg<CollectionExportPayload>({ type: 'EXPORT_COLLECTION' });
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlob(blob, `wa-sound-stickers-backup-${stamp}.json`);
      this.setStatus(`Respaldo exportado (${payload.stickers.length} stickers).`, 'success');
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  private async handleImportCollection(): Promise<void> {
    const file = this.importInput.files?.[0];
    this.importInput.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const payload = JSON.parse(text) as CollectionExportPayload;
      const count = await sendBg<number>({ type: 'IMPORT_COLLECTION', payload });
      await this.refreshCollection();
      this.setStatus(`Se importaron ${count} stickers correctamente.`, 'success');
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  private drawEmptyCanvas(): void {
    this.previewCtx.fillStyle = '#0b141a';
    this.previewCtx.fillRect(0, 0, STICKER_SIZE, STICKER_SIZE);
    this.previewCtx.fillStyle = '#8696a0';
    this.previewCtx.font = '600 22px system-ui, sans-serif';
    this.previewCtx.textAlign = 'center';
    this.previewCtx.fillText('Vista previa 512×512', STICKER_SIZE / 2, STICKER_SIZE / 2);
  }

  private redrawPreview(): void {
    if (!this.mediaEl) {
      this.drawEmptyCanvas();
      return;
    }
    drawCroppedFrame(this.previewCtx, this.mediaEl, this.crop, STICKER_SIZE);
  }

  private async loadMediaFile(file: File): Promise<void> {
    this.stopCreatorPreview();
    if (this.mediaUrl) {
      URL.revokeObjectURL(this.mediaUrl);
      this.mediaUrl = null;
    }

    this.mediaFile = file;
    this.mediaUrl = URL.createObjectURL(file);
    this.mediaIsVideo = file.type.startsWith('video/');

    if (!this.nameInput.value.trim()) {
      this.nameInput.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 45);
    }

    try {
      if (this.mediaIsVideo) {
        const video = document.createElement('video');
        video.src = this.mediaUrl;
        video.muted = true;
        video.playsInline = true;
        video.preload = 'auto';
        await new Promise<void>((resolve, reject) => {
          video.addEventListener('loadeddata', () => resolve(), { once: true });
          video.addEventListener('error', () => reject(new Error('No se pudo cargar el video')), {
            once: true,
          });
        });
        this.mediaEl = video;
        this.mediaDurationSec = Math.max(0.5, video.duration || 5);
        this.startSec = 0;
        this.durationSec = Math.min(10, Math.max(0.5, this.mediaDurationSec));
        this.startInput.max = String(Math.max(0, this.mediaDurationSec - 0.5).toFixed(1));
        this.startInput.value = '0';
        this.startValueEl.textContent = '0.0s';
        this.durationInput.max = String(Math.min(10, this.mediaDurationSec).toFixed(1));
        this.durationInput.value = String(this.durationSec.toFixed(1));
        this.durationValueEl.textContent = `${this.durationSec.toFixed(1)}s`;
        this.audioSourceSelect.value = 'video';
        this.audioSourceMode = 'video';
        this.audioFileRow.style.display = 'none';
        this.micRow.style.display = 'none';
        this.mediaMetaEl.textContent = `${file.name} (${video.videoWidth}×${video.videoHeight}, ${this.mediaDurationSec.toFixed(1)}s)`;
      } else {
        const img = new Image();
        img.src = this.mediaUrl;
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('No se pudo cargar la imagen'));
        });
        this.mediaEl = img;
        this.mediaDurationSec = 10;
        this.startSec = 0;
        this.durationSec = 5;
        this.startInput.max = '0';
        this.startInput.value = '0';
        this.startValueEl.textContent = '0.0s';
        this.durationInput.max = '10';
        this.durationInput.value = '5';
        this.durationValueEl.textContent = '5.0s';
        if (this.audioSourceMode === 'video') {
          this.audioSourceMode = 'audio';
          this.audioSourceSelect.value = 'audio';
          this.audioFileRow.style.display = 'flex';
        }
        this.mediaMetaEl.textContent = `${file.name} (${img.naturalWidth}×${img.naturalHeight})`;
      }

      this.crop.zoom = 1;
      this.crop.offsetX = 0;
      this.crop.offsetY = 0;
      this.zoomInput.value = '1';
      this.zoomValueEl.textContent = '1.0×';
      this.redrawPreview();
      this.setStatus('Archivo cargado. Ajusta el encuadre o el recorte.', 'success');
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  private async toggleMicRecording(): Promise<void> {
    if (this.micRecorder && this.micRecorder.state === 'recording') {
      this.micRecorder.stop();
      return;
    }

    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: BlobPart[] = [];
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : undefined;
      const rec = mime ? new MediaRecorder(this.micStream, { mimeType: mime }) : new MediaRecorder(this.micStream);
      this.micRecorder = rec;
      this.micSeconds = 0;

      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      rec.onstop = () => {
        if (this.micTimerId !== null) window.clearInterval(this.micTimerId);
        this.micTimerId = null;
        this.micStream?.getTracks().forEach((t) => t.stop());
        this.micStream = null;
        this.recordedMicBlob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        this.micBtn.textContent = '🎙 Grabar';
        this.micStatusEl.textContent = `Grabado (${this.micSeconds.toFixed(1)}s)`;
        this.setStatus('Grabación de voz lista.', 'success');
      };

      rec.start(200);
      this.micBtn.textContent = '⏹ Detener';
      this.micStatusEl.textContent = 'Grabando 0.0s...';
      this.micTimerId = window.setInterval(() => {
        this.micSeconds += 0.2;
        this.micStatusEl.textContent = `Grabando ${this.micSeconds.toFixed(1)}s...`;
        if (this.micSeconds >= 10 && rec.state === 'recording') {
          rec.stop();
        }
      }, 200);
    } catch {
      this.setStatus('Permiso de micrófono denegado o no disponible.', 'error');
    }
  }

  private resolveAudioSourceBlob(): { blob: Blob; startAt: number } {
    if (this.audioSourceMode === 'video') {
      if (!this.mediaFile || !this.mediaIsVideo) {
        throw new Error('Selecciona un video o cambia la fuente de sonido.');
      }
      return { blob: this.mediaFile, startAt: this.startSec };
    }
    if (this.audioSourceMode === 'audio') {
      if (!this.customAudioFile) {
        throw new Error('Selecciona un archivo de audio para acompañar el sticker.');
      }
      return { blob: this.customAudioFile, startAt: 0 };
    }
    if (!this.recordedMicBlob) {
      throw new Error('Graba un audio con el micrófono primero.');
    }
    return { blob: this.recordedMicBlob, startAt: 0 };
  }

  private async startCreatorPreview(): Promise<void> {
    if (!this.mediaEl) {
      this.setStatus('Carga un video o imagen primero.', 'error');
      return;
    }

    try {
      const { blob, startAt } = this.resolveAudioSourceBlob();
      const audioBuf = await decodeAndTrimAudioBuffer(
        blob,
        startAt,
        this.durationSec,
        this.volumeGain,
      );

      this.stopCreatorPreview();
      this.previewPlaying = true;
      this.testPreviewBtn.textContent = '⏹ Detener vista previa';

      const ctx = new AudioContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      this.previewAudioCtx = ctx;
      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(ctx.destination);
      this.previewAudioSrc = src;

      if (this.mediaIsVideo && this.mediaEl instanceof HTMLVideoElement) {
        this.mediaEl.muted = true;
        this.mediaEl.currentTime = this.startSec;
        await this.mediaEl.play().catch(() => {});
      }

      src.start();
      const started = performance.now();
      const endMs = audioBuf.duration * 1000;

      const loop = () => {
        if (!this.previewPlaying) return;
        this.redrawPreview();
        if (performance.now() - started >= endMs) {
          this.stopCreatorPreview();
          return;
        }
        this.previewRafId = requestAnimationFrame(loop);
      };
      this.previewRafId = requestAnimationFrame(loop);
      src.onended = () => this.stopCreatorPreview();
    } catch (err) {
      this.stopCreatorPreview();
      this.setStatus(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  private stopCreatorPreview(): void {
    this.previewPlaying = false;
    this.testPreviewBtn.textContent = '▶ Probar con sonido';
    if (this.previewRafId !== null) {
      cancelAnimationFrame(this.previewRafId);
      this.previewRafId = null;
    }
    if (this.mediaIsVideo && this.mediaEl instanceof HTMLVideoElement) {
      this.mediaEl.pause();
    }
    try {
      this.previewAudioSrc?.stop();
    } catch {
      // Ignore already-stopped
    }
    this.previewAudioSrc = null;
    void this.previewAudioCtx?.close();
    this.previewAudioCtx = null;
  }

  private setProgress(label: string, fraction: number): void {
    this.progressLabelEl.textContent = label;
    this.progressBarEl.style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
  }

  private async buildAndSaveSticker(andSend: boolean): Promise<void> {
    if (this.isBusy) return;
    if (!this.mediaEl || !this.mediaFile) {
      this.setStatus('Carga un video o imagen primero.', 'error');
      return;
    }

    this.stopCreatorPreview();
    this.isBusy = true;
    this.saveBtn.disabled = true;
    this.saveSendBtn.disabled = true;

    try {
      const { blob: audioBlobSrc, startAt } = this.resolveAudioSourceBlob();
      this.setProgress('Procesando pista de audio...', 0.1);
      const audioBuffer = await decodeAndTrimAudioBuffer(
        audioBlobSrc,
        startAt,
        this.durationSec,
        this.volumeGain,
      );

      const id = `stk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const emojis = parseEmojiList(this.emojisInput.value);
      const webpResult = await encodeAnimatedStickerFromSource({
        source: this.mediaEl,
        isVideo: this.mediaIsVideo,
        startSec: this.startSec,
        durationSec: this.durationSec,
        crop: this.crop,
        exif: {
          packId: 'wa-sound-stickers-studio',
          packName: this.settings.defaultPackName,
          publisher: this.settings.defaultPublisher,
          emojis,
        },
        onProgress: (label, frac) => this.setProgress(label, 0.1 + frac * 0.45),
      });

      const renderedAV = await renderAudioAndSyncedVideo({
        source: this.mediaEl,
        isVideo: this.mediaIsVideo,
        videoStartSec: this.startSec,
        durationSec: this.durationSec,
        crop: this.crop,
        audioBuffer,
        onProgress: (label, frac) => this.setProgress(label, 0.55 + frac * 0.35),
      });

      this.setProgress('Guardando en tu colección...', 0.95);
      const [webpBase64, audioBase64, syncedVideoBase64] = await Promise.all([
        blobToBase64(webpResult.webpBlob),
        blobToBase64(renderedAV.audioBlob),
        blobToBase64(renderedAV.syncedVideoBlob),
      ]);

      const now = Date.now();
      const record: SoundStickerRecord = {
        id,
        name: this.nameInput.value.trim() || 'Sticker con sonido',
        createdAt: now,
        updatedAt: now,
        favorite: false,
        durationSec: this.durationSec,
        width: STICKER_SIZE,
        height: STICKER_SIZE,
        webpBytes: webpResult.webpBytes,
        audioBytes: renderedAV.audioBlob.size,
        audioMimeType: renderedAV.audioMimeType,
        videoBytes: renderedAV.syncedVideoBlob.size,
        videoMimeType: renderedAV.videoMimeType,
        webpBase64,
        audioBase64,
        syncedVideoBase64,
        emojis,
        crop: { ...this.crop },
      };

      await sendBg<string>({ type: 'SAVE_STICKER', sticker: record });
      this.setProgress(
        `Listo — WebP: ${formatBytes(record.webpBytes)} | Audio: ${formatBytes(record.audioBytes)}`,
        1,
      );
      this.setStatus(`"${record.name}" guardado en Mi Colección.`, 'success');

      if (andSend) {
        this.setStatus('Enviando sticker al chat...', 'neutral');
        const res = await sendStickerToWhatsAppChat(
          record,
          this.settings.sendMode,
          this.settings.autoSend,
        );
        this.setStatus(res.message, 'success');
      }

      this.switchTab('collection');
    } catch (err) {
      console.warn('[WA Sound Stickers]', err);
      this.setProgress('Error al crear sticker', 0);
      this.setStatus(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      this.isBusy = false;
      this.saveBtn.disabled = false;
      this.saveSendBtn.disabled = false;
    }
  }
}

function mountStudio(): void {
  if (document.getElementById(HOST_ID)) return;
  const host = document.createElement('div');
  host.id = HOST_ID;
  const shadow = host.attachShadow({ mode: 'open' });
  document.documentElement.appendChild(host);
  new SoundStickersStudio(shadow);
}

mountStudio();
