# Stickers con Sonido para WhatsApp Web (`wa-sound-stickers`)

Extensión de Chrome (**Manifest V3**) para crear stickers animados `512×512` (`< 500 KB`) con sonido sincronizado (`audio/ogg; codecs=opus`) desde videos, GIFs o imágenes, guardarlos en tu colección local y enviarlos como **stickers nativos con sonido integrado** en **WhatsApp Web**.

## Características
- **Stickers nativos con sonido integrado:** envía un único sticker reproducible con un toque (compatible para agregar a favoritos y reenviar en WhatsApp Web y móvil), además de modos alternativos (`sticker + audio`, video cuadrado `512×512` con sonido, solo sticker o solo audio).
- **Integrado en WhatsApp Web:** botón **Sonido** junto a **+ Crear / + Create** dentro del panel de Stickers, atajo `Alt+S` y popup en la barra del navegador.
- **Procesamiento 100% local:** muxer WebP animado propio (`VP8X` + `ANIM` + `ANMF` + chunk `EXIF` de WhatsApp) y remuxer WebM → Ogg Opus puro en TypeScript, sin servidores externos ni `eval`.
- **Encuadre interactivo:** arrastra y haz zoom (`1.0×` a `4.0×`) en la vista previa `512×512` para centrar rostros o añadir texto superior/inferior.
- **Audio flexible:** extrae y recorta el sonido del video, adjunta un audio externo (`MP3`, `OGG`, `WAV`, `M4A`) o graba directamente con tu micrófono.
- **Colección persistente y respaldo:** guardada en el `IndexedDB` de la extensión (compartida entre WhatsApp Web y el popup) con búsqueda, favoritos, vista previa con sonido, descarga `.webp`/audio y exportar/importar `.json`.

## Desarrollo y uso local
```bash
npm install
npm run build           # Compila dist/
npm run typecheck       # Verifica tipos TypeScript
npm test                # Ejecuta pruebas unitarias (Vitest)
npm run package         # Compila dist/, empaqueta release/*.zip y valida CWS
npm run check           # Ejecuta typecheck + test + package
npm run release:check   # Dry-run completo del release actual sin tocar git
npm run publish:edge    # Sube/publica manualmente en Microsoft Edge Add-ons (API v1.1)
```

### Cargar en Chrome ahora mismo (Modo desarrollador)
1. Abre `chrome://extensions` en Chrome / Chromium.
2. Activa **Modo de desarrollador** (arriba a la derecha).
3. Pulsa **Cargar descomprimida** y selecciona la carpeta `dist/`.
4. Abre [https://web.whatsapp.com](https://web.whatsapp.com), abre el panel de **Stickers** y pulsa **Sonido** junto a **+ Crear** (o presiona `Alt+S`).

## Ciclo de CI y Release automatizado
- **CI (`.github/workflows/ci.yml`):** en cada `push` a `main`, `pull_request` o disparo manual (`workflow_dispatch`), ejecuta `typecheck`, `test`, `package` (con validación estricta de bundle/MV3 sobre `dist/` y el `.zip`) y guarda el `.zip` + `.sha256` como artefactos.
- **Release (`.github/workflows/release.yml`):**
  - Se dispara automáticamente al publicar un tag `v*.*.*`, o manualmente desde la pestaña **Actions → Release Extension → Run workflow** (eligiendo `bump: patch | minor | major | none`, `publish_edge: publish | upload_only | skip` y `publish_cws: skip | publish | upload_only`).
  - Valida coincidencia entre `package.json`, `src/manifest.json` y el tag.
  - Publica el **GitHub Release** con `release/wa-sound-stickers-v<version>.zip` y su archivo `.sha256`.
  - **Microsoft Edge Add-ons (\$0 / Gratis — objetivo principal):** si están configurados los 3 secretos `EDGE_PRODUCT_ID`, `EDGE_CLIENT_ID` y `EDGE_API_KEY`, [publish-edge.mjs](scripts/publish-edge.mjs) sube el `.zip` y lo envía automáticamente a certificación mediante la **Edge Publish API v1.1**.
  - **Chrome Web Store (opcional):** si en algún momento agregas los 5 secretos (`CHROME_EXTENSION_ID`, `CHROME_PUBLISHER_ID`, `CHROME_CLIENT_ID`, `CHROME_CLIENT_SECRET`, `CHROME_REFRESH_TOKEN`), también puede publicar en Chrome Web Store vía `chrome-webstore-upload-cli@4.0.2`.

### Publicar una nueva versión desde local
```bash
npm run release:patch   # Pre-check, bump en package.json + src/manifest.json, tag y .zip
git push origin main --follow-tags
```

Consulta [EDGE_ADDONS_LISTING.md](store/EDGE_ADDONS_LISTING.md), [CHROME_WEB_STORE_LISTING.md](store/CHROME_WEB_STORE_LISTING.md) y [PRIVACY_POLICY.md](store/PRIVACY_POLICY.md) para los textos, logo `300×300`, justificaciones de permisos y pasos de publicación.
