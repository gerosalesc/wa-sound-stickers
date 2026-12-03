export const PICKER_BTN_ID = 'wa-sound-stickers-picker-btn';
export const PICKER_SLOT_ID = 'wa-sound-stickers-picker-slot';
export const PICKER_STYLE_ID = 'wa-sound-stickers-picker-style';

export interface CreateControlSignals {
  ariaLabel?: string;
  title?: string;
  testId?: string;
  text?: string;
  iconNames?: string[];
  svgTitle?: string;
  hasSvg?: boolean;
}

interface CreateStickerTileAnchor {
  createBtn: HTMLElement;
  createTile: HTMLElement;
  tileList: HTMLElement;
  createBtnRect: DOMRect;
  createTileRect: DOMRect;
}

const CREATE_STICKER_PHRASE_RE =
  /\b(create|crear|criar|cr[ée]er|erstellen|crea)\b.*\bsticker\b|\bsticker\b.*\b(create|crear|criar|cr[ée]er|erstellen|crea)\b|\b(new|nuevo|nueva)\s+sticker\b/i;
const CREATE_SHORT_LABEL_RE = /^(create|crear|criar|cr[ée]er|erstellen|crea)$/i;
const CREATE_ICON_RE = /plus|add|create/i;

/**
 * Identifies WhatsApp Web's "+ Create" / "+ Crear" sticker tile button using
 * semantic attributes, localized labels, and icon presence.
 */
export function isCreateStickerControl(signals: CreateControlSignals): boolean {
  const attrs = [signals.ariaLabel, signals.title, signals.testId, signals.svgTitle]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join(' ');

  if (CREATE_STICKER_PHRASE_RE.test(attrs)) {
    return true;
  }

  const trimmedText = (signals.text ?? '').trim();
  if (CREATE_SHORT_LABEL_RE.test(trimmedText)) {
    const hasPlusIcon = (signals.iconNames ?? []).some((name) => CREATE_ICON_RE.test(name));
    if (signals.hasSvg === true || hasPlusIcon) {
      return true;
    }
  }

  return false;
}

function extractCreateControlSignals(el: HTMLElement): CreateControlSignals {
  const iconNames = Array.from(el.querySelectorAll<HTMLElement>('[data-icon]'))
    .map((node) => node.getAttribute('data-icon') ?? '')
    .filter(Boolean);
  const selfIcon = el.getAttribute('data-icon');
  if (selfIcon) iconNames.push(selfIcon);

  const svgTitle = el.querySelector('svg title')?.textContent ?? undefined;

  return {
    ariaLabel: el.getAttribute('aria-label') ?? undefined,
    title: el.getAttribute('title') ?? undefined,
    testId: el.getAttribute('data-testid') ?? undefined,
    text: el.textContent ?? undefined,
    iconNames,
    svgTitle,
    hasSvg: Boolean(el.querySelector('svg')),
  };
}

function isInsideStickerPickerContext(el: HTMLElement, hostEl: HTMLElement | null): boolean {
  let cur: HTMLElement | null = el.parentElement;
  for (let depth = 1; depth <= 6 && cur; depth++) {
    if (cur === document.body || cur === document.documentElement) break;
    if (hostEl && (cur === hostEl || hostEl.contains(cur))) break;
    if (cur.querySelector('img, canvas, input, [contenteditable="true"]')) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function findCreateStickerTileAnchor(
  doc: Document,
  hostId: string,
): CreateStickerTileAnchor | null {
  const hostEl = doc.getElementById(hostId);
  const candidates = Array.from(doc.querySelectorAll<HTMLElement>('button, [role="button"]')).filter(
    (el) => el.id !== PICKER_BTN_ID && (!hostEl || !hostEl.contains(el)),
  );

  for (const btn of candidates) {
    if (!isCreateStickerControl(extractCreateControlSignals(btn))) {
      continue;
    }

    const btnRect = btn.getBoundingClientRect();
    if (
      btnRect.width < 44 ||
      btnRect.width > 125 ||
      btnRect.height < 44 ||
      btnRect.height > 125 ||
      Math.abs(btnRect.width - btnRect.height) > 28
    ) {
      continue;
    }

    if (!isInsideStickerPickerContext(btn, hostEl)) {
      continue;
    }

    let tile: HTMLElement = btn;
    let cur = btn.parentElement;
    for (let depth = 1; depth <= 3 && cur; depth++) {
      if (cur === doc.body || cur === doc.documentElement) break;
      if (hostEl && (cur === hostEl || hostEl.contains(cur))) break;

      const curRect = cur.getBoundingClientRect();
      const singleChild = cur.children.length === 1;
      const tileSized =
        curRect.width >= 44 &&
        curRect.width <= 125 &&
        curRect.height >= 44 &&
        curRect.height <= 125;

      if (singleChild || tileSized) {
        tile = cur;
        cur = cur.parentElement;
      } else {
        break;
      }
    }

    const tileList = tile.parentElement;
    if (!tileList || tileList === doc.body || tileList === doc.documentElement) {
      continue;
    }

    return {
      createBtn: btn,
      createTile: tile,
      tileList,
      createBtnRect: btnRect,
      createTileRect: tile.getBoundingClientRect(),
    };
  }

  return null;
}

function detectDarkTheme(doc: Document): boolean {
  const body = doc.body;
  if (!body) return true;
  if (body.classList.contains('dark') || doc.documentElement.classList.contains('dark')) {
    return true;
  }

  const bg = doc.defaultView?.getComputedStyle(body).backgroundColor ?? '';
  const match = bg.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)/i);
  if (match) {
    const alpha = match[4] !== undefined ? Number(match[4]) : 1;
    if (alpha > 0) {
      const r = Number(match[1]);
      const g = Number(match[2]);
      const b = Number(match[3]);
      return 0.299 * r + 0.587 * g + 0.114 * b < 128;
    }
  }

  return true;
}

function ensurePickerStyles(doc: Document): void {
  if (doc.getElementById(PICKER_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = PICKER_STYLE_ID;
  style.textContent = `
#${PICKER_SLOT_ID} {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-sizing: border-box;
}
#${PICKER_BTN_ID} {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 6px 4px;
  margin: 0;
  max-width: 100%;
  max-height: 100%;
  box-sizing: border-box;
  cursor: pointer;
  flex-shrink: 0;
  font-weight: 500;
  line-height: 1.15;
  text-align: center;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
#${PICKER_BTN_ID}:hover {
  background-color: rgba(255, 255, 255, 0.10) !important;
  color: #e9edef !important;
}
#${PICKER_BTN_ID}[data-theme="light"]:hover {
  background-color: rgba(11, 20, 26, 0.06) !important;
  color: #111b21 !important;
}
#${PICKER_BTN_ID}[data-active="true"] {
  background-color: rgba(0, 168, 132, 0.16) !important;
  border-color: #00a884 !important;
  color: #25d366 !important;
}
#${PICKER_BTN_ID}[data-theme="light"][data-active="true"] {
  background-color: rgba(0, 168, 132, 0.14) !important;
  border-color: #00a884 !important;
  color: #008069 !important;
}
`;
  (doc.head ?? doc.documentElement).appendChild(style);
}

function applyButtonState(btn: HTMLButtonElement, doc: Document, open: boolean): void {
  btn.dataset.active = String(open);
  btn.dataset.theme = detectDarkTheme(doc) ? 'dark' : 'light';
  btn.setAttribute('aria-pressed', String(open));
}

function createSoundTileSvg(doc: Document): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const speaker = doc.createElementNS(ns, 'path');
  speaker.setAttribute('d', 'M10 6L6 9.5H3v5h3L10 18V6z');
  const wave = doc.createElementNS(ns, 'path');
  wave.setAttribute('d', 'M13.5 9.2a4 4 0 0 1 0 5.6');
  const plusV = doc.createElementNS(ns, 'path');
  plusV.setAttribute('d', 'M18.5 4v5');
  const plusH = doc.createElementNS(ns, 'path');
  plusH.setAttribute('d', 'M16 6.5h5');

  svg.append(speaker, wave, plusV, plusH);
  return svg;
}

function isTransparentColor(color: string): boolean {
  return !color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)';
}

function applyMirroredTileStyles(
  doc: Document,
  btn: HTMLButtonElement,
  anchor: CreateStickerTileAnchor,
): void {
  const win = doc.defaultView;
  const btnStyle = win?.getComputedStyle(anchor.createBtn);
  const labelNode = Array.from(anchor.createBtn.querySelectorAll<HTMLElement>('*')).find(
    (node) => node.children.length === 0 && Boolean(node.textContent?.trim()),
  );
  const labelStyle = labelNode ? win?.getComputedStyle(labelNode) : undefined;
  const isDark = detectDarkTheme(doc);

  const w = Math.round(anchor.createBtnRect.width);
  const h = Math.round(anchor.createBtnRect.height);
  if (w > 0 && h > 0) {
    btn.style.width = `${w}px`;
    btn.style.height = `${h}px`;
  }

  const radius = btnStyle?.borderRadius;
  btn.style.borderRadius = radius && radius !== '0px' ? radius : '14px';

  const bg = btnStyle?.backgroundColor ?? '';
  const hasBorder =
    btnStyle &&
    btnStyle.borderTopStyle !== 'none' &&
    btnStyle.borderTopWidth !== '0px' &&
    !isTransparentColor(btnStyle.borderTopColor);

  if (hasBorder) {
    btn.style.border = `${btnStyle.borderTopWidth} ${btnStyle.borderTopStyle} ${btnStyle.borderTopColor}`;
  } else if (!isTransparentColor(bg)) {
    btn.style.border = 'none';
  } else {
    btn.style.border = isDark
      ? '1px solid rgba(255, 255, 255, 0.12)'
      : '1px solid rgba(11, 20, 26, 0.10)';
  }

  if (!isTransparentColor(bg)) {
    btn.style.backgroundColor = bg;
  } else {
    btn.style.backgroundColor = isDark
      ? 'rgba(255, 255, 255, 0.05)'
      : 'rgba(11, 20, 26, 0.04)';
  }

  const textColor = labelStyle?.color ?? btnStyle?.color ?? '';
  btn.style.color = !isTransparentColor(textColor)
    ? textColor
    : isDark
      ? '#8696a0'
      : '#54656f';

  btn.style.fontFamily =
    labelStyle?.fontFamily || btnStyle?.fontFamily || 'inherit';
  btn.style.fontSize = labelStyle?.fontSize || btnStyle?.fontSize || '11.5px';
}

function adaptSingleRowGridIfNeeded(anchor: CreateStickerTileAnchor): void {
  const { tileList, createTileRect } = anchor;
  const listStyle = tileList.ownerDocument.defaultView?.getComputedStyle(tileList);
  if (!listStyle || listStyle.display !== 'grid') return;

  const listRect = tileList.getBoundingClientRect();
  const isSingleRow = listRect.height <= Math.max(createTileRect.height * 1.45, 115);
  if (!isSingleRow) return;

  const tracks = listStyle.gridTemplateColumns.trim().split(/\s+/).filter(Boolean);
  if (tracks.length > 0 && tracks.length === tileList.children.length) {
    tileList.style.gridAutoFlow = 'column';
    tileList.style.gridAutoColumns = 'minmax(0, 1fr)';
    tileList.style.gridTemplateColumns = `repeat(${tracks.length + 1}, minmax(0, 1fr))`;
  }
}

/**
 * Injects a native-looking Sound Stickers tile right beside WhatsApp Web's "+ Create" tile.
 */
export function mountExpressionsPickerButton(
  doc: Document,
  hostId: string,
  onToggle: () => void,
  isOpen: () => boolean,
): HTMLButtonElement | null {
  const existing = doc.getElementById(PICKER_BTN_ID) as HTMLButtonElement | null;
  if (existing?.isConnected) {
    applyButtonState(existing, doc, isOpen());
    return existing;
  }

  // Clean up any orphaned wrapper slot if WhatsApp unmounted the button
  const orphanSlot = doc.getElementById(PICKER_SLOT_ID);
  if (orphanSlot) {
    orphanSlot.remove();
  }

  const anchor = findCreateStickerTileAnchor(doc, hostId);
  if (!anchor) return null;

  ensurePickerStyles(doc);
  adaptSingleRowGridIfNeeded(anchor);

  const btn = doc.createElement('button');
  btn.id = PICKER_BTN_ID;
  btn.type = 'button';
  btn.title = 'Agregar sticker con sonido (Alt+S)';
  btn.setAttribute('aria-label', 'Agregar sticker con sonido');

  const label = doc.createElement('span');
  label.textContent = 'Sonido';
  btn.append(createSoundTileSvg(doc), label);

  applyMirroredTileStyles(doc, btn, anchor);
  applyButtonState(btn, doc, isOpen());

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    onToggle();
  });

  if (anchor.createTile !== anchor.createBtn) {
    const slot = doc.createElement('div');
    slot.id = PICKER_SLOT_ID;
    const tileW = Math.round(anchor.createTileRect.width);
    const tileH = Math.round(anchor.createTileRect.height);
    if (tileW > 0 && tileH > 0) {
      slot.style.width = `${tileW}px`;
      slot.style.height = `${tileH}px`;
    }
    slot.appendChild(btn);
    anchor.createTile.insertAdjacentElement('afterend', slot);
  } else {
    anchor.createTile.insertAdjacentElement('afterend', btn);
  }

  return btn;
}

/**
 * Syncs the visual active state of the injected picker button with the Studio drawer.
 */
export function syncExpressionsPickerButtonState(doc: Document, isOpen: boolean): void {
  const btn = doc.getElementById(PICKER_BTN_ID) as HTMLButtonElement | null;
  if (!btn?.isConnected) return;
  applyButtonState(btn, doc, isOpen);
}

/**
 * Watches WhatsApp Web's DOM with a RAF-coalesced MutationObserver to mount the tile
 * whenever the user opens the Stickers panel showing "+ Create".
 */
export function startExpressionsPickerObserver(
  hostId: string,
  onToggle: () => void,
  isOpen: () => boolean,
): () => void {
  let rafId: number | null = null;

  const tryMount = () => {
    rafId = null;
    if (document.getElementById(PICKER_BTN_ID)?.isConnected) return;
    mountExpressionsPickerButton(document, hostId, onToggle, isOpen);
  };

  tryMount();

  const observer = new MutationObserver(() => {
    if (document.getElementById(PICKER_BTN_ID)?.isConnected) return;
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(tryMount);
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  return () => {
    observer.disconnect();
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  };
}
