# Privacy Policy — Stickers con Sonido para WhatsApp Web

**Effective date:** December 3, 2026

**Stickers con Sonido para WhatsApp Web** ("the Extension") processes all media, audio, and sticker data **100% locally inside your browser**.

## 1. Data We Do Not Collect
We do **not** collect, transmit, sell, or share any personal data, WhatsApp messages, contacts, chat histories, media files, audio recordings, usage analytics, or telemetry with any external server or third party.

## 2. Local Storage & Processing
- Video, image, and audio files you select are decoded, cropped (`512×512` WebP), and remuxed (`audio/ogg; codecs=opus` + optional synchronized video) locally on your device using standard browser Web APIs (`Canvas`, `Web Audio API`, `MediaRecorder`).
- Your saved sound stickers, favorites, and preferences are stored exclusively in local browser storage (`IndexedDB` and `chrome.storage.local`).
- You can export (`.json` backup) or delete any sticker from your local collection at any time.

## 3. Permissions & WhatsApp Web Integration
- **`storage`**: Used solely to save your local extension settings (send mode, auto-send toggle, default sticker pack metadata).
- **`https://web.whatsapp.com/*`**: Used exclusively to:
  1. Render the **Sonido** shortcut tile next to WhatsApp Web's **+ Create** sticker button (`Alt+S` shortcut and Shadow-DOM Studio drawer).
  2. Attach and send user-selected native sound stickers (`image/webp` + `audio/ogg; codecs=opus`) in the currently open WhatsApp Web chat composer via a local bundled `MAIN`-world bridge script **only when the user explicitly clicks Send**.
- No remote code is fetched or executed at any time. The `MAIN`-world bridge reads only the active WhatsApp Web UI modules needed to dispatch the user-chosen media attachment and never exfiltrates session data or messages.

## 4. Microphone Access (Optional)
If you choose to record a custom voice clip for a sticker, the browser prompts you for explicit microphone permission (`getUserMedia`) only while recording is active. Recorded audio remains stored locally in your browser.

## 5. Contact & Issues
For privacy questions or support, please open an issue at:
https://github.com/gerosalesc/wa-sound-stickers/issues
