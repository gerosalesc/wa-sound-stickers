# Microsoft Edge Add-ons Submission & Auto-Publish Guide (\$0 / Free)

Microsoft Edge Add-ons accepts Chromium Manifest V3 `.zip` packages directly with **no registration fee (\$0)** and supports free automated updates via the **Publish API v1.1**.

---

## 1. Register Free in Microsoft Partner Center (\$0)

1. Go to the [Microsoft Partner Center — Edge Program](https://partner.microsoft.com/dashboard/microsoftedge/overview).
2. Sign in with a **personal Microsoft Account** (`@outlook.com`, `@hotmail.com`, etc. — Microsoft requires a personal MSA rather than a work/school Entra ID account for standard Edge Add-ons onboarding).
3. Enroll in the **Microsoft Edge** developer program (Account type: **Individual**, fee: **\$0**).

---

## 2. First Manual Submission (`v0.1.0`)

Because Microsoft assigns your `Product ID` only when an extension item is first created, the very first upload (`v0.1.0`) must be submitted once in Partner Center:

1. In **Partner Center → Microsoft Edge → Overview**, click **Create new extension**.
2. **Packages:** Upload `release/wa-sound-stickers-v0.1.0.zip` (or download it from [GitHub Release v0.1.0](https://github.com/gerosalesc/wa-sound-stickers/releases/tag/v0.1.0)).
3. **Availability:**
   - Visibility: `Public` (or `Hidden` if you only want link-based distribution)
   - Markets: All markets (or customize as preferred)
4. **Properties:**
   - Category: `Communication` (or `Productivity`)
   - **Privacy policy URL:** `https://github.com/gerosalesc/wa-sound-stickers/blob/main/store/PRIVACY_POLICY.md`
   - **Website / Support URL:** `https://github.com/gerosalesc/wa-sound-stickers/issues`
5. **Store Listings (English & Español):**
   - **Store Logo (`300×300` PNG):** upload `store/assets/edge-logo-300.png`
   - **Screenshots (`1280×800` or `640×480` PNG/JPEG — up to 6):**
     > Tip: run `npm run playground` to capture clean `1280×800` screenshots without exposing real WhatsApp chats.
   - **English (`en`)**
     - Name: `Sound Stickers Studio for WhatsApp Web`
     - Short description: `Create 512x512 animated stickers with sound from videos or images and manage your collection inside WhatsApp Web.`
     - Description:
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
   - **Español (`es`)**
     - Name: `Stickers con Sonido para WhatsApp Web`
     - Short description: `Crea stickers animados 512x512 con sonido desde videos o imágenes y guárdalos en tu colección dentro de WhatsApp Web.`
     - Description:
       ```text
       Crea stickers animados 512×512 con sonido integrado nativo de WhatsApp y administra tu propia colección directamente dentro de WhatsApp Web.

       FUNCIONES PRINCIPALES
       • Acceso integrado en WhatsApp Web: botón "Sonido" junto a "+ Crear" en el panel de Stickers, icono en la barra del navegador o atajo Alt+S.
       • Stickers nativos con sonido integrado: envía un único sticker reproducible con un toque (compatible para guardar en favoritos y reenviar en WhatsApp Web y móvil), además de modos alternativos (sticker + audio separado, video 512×512 con sonido, solo sticker o solo audio).
       • Recorte interactivo 1:1 con zoom (1.0× a 4.0×), desplazamiento para centrar rostros y texto superior/inferior estilo meme.
       • Compatible con videos (MP4, WebM), GIFs e imágenes estáticas.
       • Audio flexible: extrae el sonido del mismo video, adjunta un archivo de audio (MP3, OGG, WAV, M4A) o graba directamente con tu micrófono.
       • Procesamiento 100% local en el navegador: muxer WebP animado propio (512×512 px, < 500 KB, con metadatos EXIF de WhatsApp) + remuxer Ogg Opus puro sin subir archivos a servidores externos.
       • Colección persistente con búsqueda, favoritos, vista previa con sonido, descarga (.webp y audio) y respaldo/restauración en JSON.
       ```
6. **Notes for Certification (copy-paste for Edge reviewers):**
   ```text
   100% local in-browser extension with no external servers, no telemetry, and no remote code.

   Permissions & host access:
   - "storage": stores local user preferences (send mode, auto-send toggle, default pack name) in chrome.storage.local; created stickers are stored locally in IndexedDB.
   - "https://web.whatsapp.com/*": renders the "Sonido" button beside WhatsApp Web's Create Sticker tile, mounts a Shadow-DOM creator studio, and attaches user-selected WebP/Opus sticker media into the active WhatsApp Web chat via a bundled MAIN-world bridge script (dist/main-bridge.js) only when the user explicitly clicks Send.

   Testing tip: Sign into https://web.whatsapp.com, open any chat (or "Message yourself"), open the Emoji/Stickers panel and click "Sonido" next to "+ Create" (or press Alt+S). Select any local MP4/WebM/PNG/GIF file, trim/crop it, and click "Guardar y Enviar".
   ```
7. Click **Publish**!

---

## 3. Enable Automated Publishing on Future Releases (`v0.1.1+`)

Once the extension item exists in Partner Center, connect **Publish API v1.1** to GitHub Actions:

1. In Partner Center → **Microsoft Edge**, open **Publish API** in the left sidebar.
2. Enable/opt-in to **Publish API v1.1** (if prompted) and click **Create API credentials**.
3. Copy:
   - **Client ID** (`EDGE_CLIENT_ID`)
   - **API Key** (`EDGE_API_KEY`)
4. Open your extension's **Overview** page and copy its **Product ID** GUID (also visible in the URL `.../microsoftedge/<PRODUCT_ID>/...`) (`EDGE_PRODUCT_ID`).
5. Save the 3 secrets in GitHub using `gh` (or in **GitHub → Settings → Secrets and variables → Actions**):
   ```bash
   gh secret set EDGE_PRODUCT_ID
   gh secret set EDGE_CLIENT_ID
   gh secret set EDGE_API_KEY
   ```

From then on, running either:
- `npm run release:patch && git push origin main --follow-tags` (or `release:minor` / `release:major`), or
- **GitHub Actions → Release Extension → Run workflow**

will automatically test, build, validate, create the GitHub Release, upload the `.zip` to Edge Add-ons via API v1.1, and submit it for certification.

> **API Key rotation reminder:** Edge Partner Center API v1.1 keys periodically expire/rotate. When Microsoft prompts you to regenerate your API key in Partner Center → **Publish API**, simply run `gh secret set EDGE_API_KEY` to update the repository secret.
