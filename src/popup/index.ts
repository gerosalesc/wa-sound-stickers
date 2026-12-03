import { base64ToBlob } from '../core/base64';
import type {
  CollectionExportPayload,
  RuntimeMessage,
  RuntimeResponse,
  SoundStickerRecord,
  SoundStickerSummary,
} from '../core/types';

async function sendBg<T>(message: RuntimeMessage): Promise<T> {
  const response = (await chrome.runtime.sendMessage(message)) as RuntimeResponse<T>;
  if (!response?.ok) {
    throw new Error(response?.error || 'Error de extensión');
  }
  return response.data;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 1000);
}

const gridEl = document.getElementById('grid') as HTMLElement;
const searchEl = document.getElementById('search') as HTMLInputElement;
const statusEl = document.getElementById('status') as HTMLElement;
const openWaBtn = document.getElementById('open-wa') as HTMLButtonElement;
const exportBtn = document.getElementById('export-btn') as HTMLButtonElement;
const importBtn = document.getElementById('import-btn') as HTMLButtonElement;
const importInput = document.getElementById('import-input') as HTMLInputElement;

let items: SoundStickerSummary[] = [];
let activeAudio: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;

function stopAudio(): void {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
}

function render(): void {
  const q = searchEl.value.trim().toLowerCase();
  const filtered = q ? items.filter((s) => s.name.toLowerCase().includes(q)) : items;

  gridEl.innerHTML = '';
  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent =
      items.length === 0
        ? 'Aún no hay stickers guardados. Abre WhatsApp Web y pulsa "Sonido" en Stickers (o Alt+S) para crear el primero.'
        : 'No hay resultados para esa búsqueda.';
    gridEl.appendChild(empty);
    return;
  }

  for (const item of filtered) {
    const card = document.createElement('div');
    card.className = 'card';

    const thumb = document.createElement('div');
    thumb.className = 'thumb';
    const img = document.createElement('img');
    img.src = `data:image/webp;base64,${item.webpBase64}`;
    img.alt = item.name;
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = `${item.durationSec.toFixed(1)}s · ${Math.round(item.webpBytes / 1024)} KB`;
    thumb.append(img, badge);

    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = item.name;

    const actions = document.createElement('div');
    actions.className = 'actions';

    const playBtn = document.createElement('button');
    playBtn.className = 'btn';
    playBtn.type = 'button';
    playBtn.textContent = '🔊';
    playBtn.title = 'Escuchar';
    playBtn.addEventListener('click', () => {
      void (async () => {
        try {
          stopAudio();
          const full = await sendBg<SoundStickerRecord>({ type: 'GET_STICKER', id: item.id });
          const url = URL.createObjectURL(base64ToBlob(full.audioBase64, full.audioMimeType));
          activeAudioUrl = url;
          activeAudio = new Audio(url);
          activeAudio.addEventListener('ended', stopAudio, { once: true });
          await activeAudio.play();
          statusEl.textContent = `Reproduciendo "${full.name}"`;
        } catch (err) {
          statusEl.textContent = err instanceof Error ? err.message : String(err);
        }
      })();
    });

    const dlBtn = document.createElement('button');
    dlBtn.className = 'btn';
    dlBtn.type = 'button';
    dlBtn.textContent = '⬇';
    dlBtn.title = 'Descargar .webp';
    dlBtn.addEventListener('click', () => {
      const slug = item.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'sticker';
      triggerDownload(base64ToBlob(item.webpBase64, 'image/webp'), `${slug}.webp`);
      statusEl.textContent = `Descargado ${slug}.webp`;
    });

    const favBtn = document.createElement('button');
    favBtn.className = 'btn';
    favBtn.type = 'button';
    favBtn.textContent = item.favorite ? '★' : '☆';
    favBtn.title = 'Favorito';
    favBtn.addEventListener('click', () => {
      void sendBg({ type: 'TOGGLE_FAVORITE', id: item.id }).then(refresh);
    });

    actions.append(playBtn, dlBtn, favBtn);
    card.append(thumb, title, actions);
    gridEl.appendChild(card);
  }
}

async function refresh(): Promise<void> {
  items = await sendBg<SoundStickerSummary[]>({ type: 'LIST_STICKERS' });
  render();
}

openWaBtn.addEventListener('click', () => {
  void sendBg({ type: 'OPEN_WHATSAPP_WEB' }).then(() => window.close());
});

searchEl.addEventListener('input', render);

exportBtn.addEventListener('click', () => {
  void sendBg<CollectionExportPayload>({ type: 'EXPORT_COLLECTION' }).then((payload) => {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    triggerDownload(blob, `wa-sound-stickers-backup-${new Date().toISOString().slice(0, 10)}.json`);
    statusEl.textContent = `Exportados ${payload.stickers.length} stickers.`;
  });
});

importBtn.addEventListener('click', () => importInput.click());
importInput.addEventListener('change', () => {
  const file = importInput.files?.[0];
  importInput.value = '';
  if (!file) return;
  void file.text().then(async (raw) => {
    const payload = JSON.parse(raw) as CollectionExportPayload;
    const count = await sendBg<number>({ type: 'IMPORT_COLLECTION', payload });
    await refresh();
    statusEl.textContent = `Importados ${count} stickers.`;
  });
});

void refresh();
