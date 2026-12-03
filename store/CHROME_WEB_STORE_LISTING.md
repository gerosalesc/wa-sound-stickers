# Chrome Web Store Listing & First-Release Guide

Guía lista para copiar y pegar al subir `release/wa-sound-stickers-v<version>.zip` en el [Chrome Web Store Developer Console](https://chrome.google.com/webstore/devconsole).

---

## 1. Store Listing (Información de ficha)

- **Extension Name (`es`):** `Stickers con Sonido para WhatsApp Web`
- **Extension Name (`en`):** `Sound Stickers Studio for WhatsApp Web`
- **Short Summary (`<= 132 chars`, sincronizado con `src/_locales/`):**
  - `es`: `Crea stickers animados 512x512 con sonido desde videos o imágenes y guárdalos en tu colección dentro de WhatsApp Web.`
  - `en`: `Create 512x512 animated stickers with sound from videos or images and manage your collection inside WhatsApp Web.`
- **Category:** `Productivity` (alternativa: `Social & Communication`)
- **Language:** `Español` + `English`
- **Official Privacy Policy URL:**
  `https://github.com/gerosalesc/wa-sound-stickers/blob/main/store/PRIVACY_POLICY.md`
- **Homepage / Support URL:**
  `https://github.com/gerosalesc/wa-sound-stickers`

### Detailed Description (`es`)
```text
Crea stickers animados 512×512 con sonido integrado nativo de WhatsApp y administra tu propia colección directamente dentro de WhatsApp Web.

FUNCIONES PRINCIPALES
• Acceso integrado en WhatsApp Web: botón "Sonido" junto a "+ Crear" en el panel de Stickers, icono en la barra de Chrome o atajo Alt+S.
• Stickers nativos con sonido integrado: envía un único sticker reproducible con un toque (compatible para guardar en favoritos y reenviar en WhatsApp Web y móvil), además de modos alternativos (sticker + audio separado, video 512×512 con sonido, solo sticker o solo audio).
• Recorte interactivo 1:1 con zoom (1.0× a 4.0×), desplazamiento para centrar rostros y texto superior/inferior estilo meme.
• Compatible con videos (MP4, WebM), GIFs e imágenes estáticas.
• Audio flexible: extrae el sonido del mismo video, adjunta un archivo de audio (MP3, OGG, WAV, M4A) o graba directamente con tu micrófono.
• Procesamiento 100% local en el navegador: muxer WebP animado propio (512×512 px, < 500 KB, con metadatos EXIF de WhatsApp) + remuxer Ogg Opus puro sin subir archivos a servidores externos.
• Colección persistente con búsqueda, favoritos, vista previa con sonido, descarga (.webp y audio) y respaldo/restauración en JSON.
```

### Detailed Description (`en`)
```text
Create 512×512 animated stickers with native WhatsApp integrated sound and manage your collection directly inside WhatsApp Web.

KEY FEATURES
• Seamless WhatsApp Web integration: "Sonido" tile next to "+ Create" in the Stickers panel, toolbar popup, or Alt+S shortcut.
• Native integrated sound stickers: send a single tap-to-play animated sticker with embedded Opus audio (saveable to favorites and forwardable across WhatsApp Web & mobile), plus fallback send modes (sticker + audio, 512×512 square video with sound, sticker only, audio only).
• Interactive 1:1 crop studio: pan & zoom (1.0×–4.0×) to frame faces cleanly plus optional top/bottom caption text.
• Works with MP4/WebM videos, GIFs, and static images.
• Flexible audio sources: keep video audio, attach an external audio track, or record directly via microphone.
• 100% local in-browser processing: built-in animated WebP muxer (512×512 px, < 500 KB, WhatsApp EXIF chunk) and pure TypeScript Ogg Opus remuxer with zero external servers.
• Persistent local collection with search, favorites, audio preview, asset download, and JSON backup/restore.
```

---

## 2. Store Assets Checklist
- **Store Icon (`128×128` PNG):** `src/icons/icon-128.png`
- **Screenshots (`1280×800` o `640×400` PNG/JPEG — sin chats privados reales):**
  > Tip: ejecuta `npm run playground` y abre el simulador local en `1280×800` (o usa un chat contigo mismo limpio en WhatsApp Web) para capturar 2–4 pantallazos limpios:
  1. Vista **Mi Colección** dentro del Studio en WhatsApp Web con stickers y selector de modo nativo.
  2. Pestaña **+ Crear Sticker** mostrando la vista previa `512×512`, zoom y controles de recorte de audio.
  3. Botón **Sonido** integrado junto a **+ Create / + Crear** en el panel de Stickers.
  4. Popup de la barra de herramientas.

---

## 3. Privacy Practices Tab (Formulario de revisión Chrome Web Store)

- **Single Purpose Description:**
  `Create 512x512 animated WhatsApp stickers paired with Opus audio clips and manage a local sticker collection inside WhatsApp Web.`

- **Permission Justifications:**
  - **`storage`**:
    `Stores local user preferences (default send mode, auto-send option, and sticker pack metadata) using chrome.storage.local. No data leaves the device.`
  - **Host permission (`https://web.whatsapp.com/*`)**:
    `Displays the Studio launcher tile ("Sonido") next to WhatsApp Web's Create Sticker button, opens the Shadow-DOM creator drawer, and dispatches user-selected WebP/Opus sticker media into the active WhatsApp Web chat via a bundled MAIN-world bridge script only when the user clicks Send.`

- **Are you using Remote code?**:
  `No, I am not using Remote code` — todo el código JS, el muxer WebP animado y el remuxer Ogg Opus están empaquetados dentro del `.zip`.

- **Data Usage Disclosures:**
  - Marca **NO** recolección de datos personales, mensajes, historial ni telemetría.
  - Marca las **3 certificaciones** finales de cumplimiento (Limited Use / no venta / sin perfilado).

---

## 4. Primera subida manual + Automatización para siguientes versiones

> La Chrome Web Store Publish API exige que la **primera subida** de una extensión nueva se cree manualmente en el Developer Console para generar su `Extension ID` de 32 caracteres.

1. Descarga `wa-sound-stickers-v0.1.0.zip` desde el [GitHub Release v0.1.0](https://github.com/gerosalesc/wa-sound-stickers/releases/tag/v0.1.0) (o usa `release/wa-sound-stickers-v0.1.0.zip` generado en local).
2. En **Chrome Web Store Developer Console** → **New Item** → sube el `.zip` y completa los campos de arriba.
3. Copia el **Extension ID** asignado (32 letras) y tu **Publisher ID** (en *Account / Publisher settings*).
4. Para que los siguientes releases (`v0.1.1+`) se suban y publiquen solos desde GitHub Actions, configura estos 5 secretos en GitHub (`Settings → Secrets and variables → Actions`):
   - `CHROME_EXTENSION_ID`
   - `CHROME_PUBLISHER_ID`
   - `CHROME_CLIENT_ID`
   - `CHROME_CLIENT_SECRET`
   - `CHROME_REFRESH_TOKEN`

Ejemplo con `gh`:
```bash
gh secret set CHROME_EXTENSION_ID
gh secret set CHROME_PUBLISHER_ID
gh secret set CHROME_CLIENT_ID
gh secret set CHROME_CLIENT_SECRET
gh secret set CHROME_REFRESH_TOKEN
```
