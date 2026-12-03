export const STUDIO_SHADOW_CSS = `
:host {
  all: initial;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  color: #e9edef;
}

* {
  box-sizing: border-box;
}

.wss-launcher {
  position: fixed;
  right: 18px;
  bottom: 84px;
  z-index: 999990;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 15px;
  border-radius: 999px;
  border: 1px solid rgba(0, 168, 132, 0.55);
  background: linear-gradient(135deg, #00a884, #00755c);
  color: #ffffff;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}

.wss-launcher:hover {
  transform: translateY(-2px);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.52);
}

.wss-launcher.wss-hidden {
  display: none;
}

.wss-drawer {
  position: fixed;
  top: 14px;
  right: 14px;
  bottom: 14px;
  width: 410px;
  max-width: calc(100vw - 24px);
  z-index: 999999;
  display: none;
  flex-direction: column;
  background: #111b21;
  border: 1px solid #2a3942;
  border-radius: 16px;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.65);
  overflow: hidden;
}

.wss-drawer.open {
  display: flex;
}

.wss-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  background: #202c33;
  border-bottom: 1px solid #2a3942;
}

.wss-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 700;
  color: #e9edef;
}

.wss-badge {
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 999px;
  background: rgba(0, 168, 132, 0.22);
  color: #25d366;
  font-weight: 600;
}

.wss-close {
  background: transparent;
  border: none;
  color: #aebac1;
  font-size: 18px;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 8px;
}

.wss-close:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
}

.wss-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  background: #182229;
  border-bottom: 1px solid #2a3942;
}

.wss-tab {
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  color: #8696a0;
  padding: 10px 12px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.wss-tab.active {
  color: #00a884;
  border-bottom-color: #00a884;
  background: rgba(0, 168, 132, 0.08);
}

.wss-body {
  flex: 1;
  overflow-y: auto;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.wss-body::-webkit-scrollbar {
  width: 6px;
}

.wss-body::-webkit-scrollbar-thumb {
  background: #374045;
  border-radius: 3px;
}

.wss-status {
  padding: 8px 12px;
  font-size: 12px;
  border-top: 1px solid #2a3942;
  background: #182229;
  color: #aebac1;
  min-height: 34px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.wss-status.error {
  color: #ff8a80;
}

.wss-status.success {
  color: #25d366;
}

.wss-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.wss-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.wss-input,
.wss-select {
  width: 100%;
  background: #202c33;
  border: 1px solid #2a3942;
  border-radius: 8px;
  color: #e9edef;
  padding: 7px 10px;
  font-size: 12.5px;
  outline: none;
}

.wss-input:focus,
.wss-select:focus {
  border-color: #00a884;
}

.wss-label {
  font-size: 11.5px;
  color: #8696a0;
  font-weight: 600;
}

.wss-btn {
  border: 1px solid #2a3942;
  background: #202c33;
  color: #e9edef;
  border-radius: 8px;
  padding: 7px 11px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  transition: background 0.12s ease, border-color 0.12s ease;
}

.wss-btn:hover:not(:disabled) {
  background: #2a3942;
}

.wss-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.wss-btn-primary {
  background: #00a884;
  border-color: #00a884;
  color: #111b21;
}

.wss-btn-primary:hover:not(:disabled) {
  background: #06cf9c;
  border-color: #06cf9c;
}

.wss-btn-danger {
  color: #ff8a80;
}

.wss-btn-sm {
  padding: 5px 8px;
  font-size: 11.5px;
}

.wss-pill {
  padding: 5px 10px;
  border-radius: 999px;
  border: 1px solid #2a3942;
  background: #202c33;
  color: #aebac1;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.wss-pill.active {
  background: rgba(0, 168, 132, 0.2);
  border-color: #00a884;
  color: #25d366;
}

.wss-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.wss-card {
  background: #202c33;
  border: 1px solid #2a3942;
  border-radius: 12px;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.wss-thumb-wrap {
  position: relative;
  width: 100%;
  aspect-ratio: 1 / 1;
  border-radius: 8px;
  overflow: hidden;
  background: #0b141a;
  display: flex;
  align-items: center;
  justify-content: center;
}

.wss-thumb-wrap img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.wss-thumb-badges {
  position: absolute;
  left: 6px;
  right: 6px;
  bottom: 6px;
  display: flex;
  justify-content: space-between;
  pointer-events: none;
}

.wss-mini-badge {
  background: rgba(11, 20, 26, 0.78);
  color: #e9edef;
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 999px;
  backdrop-filter: blur(4px);
}

.wss-card-title {
  font-size: 12px;
  font-weight: 600;
  color: #e9edef;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wss-card-actions {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 4px;
}

.wss-card-send {
  width: 100%;
}

.wss-dropzone {
  border: 1.5px dashed #3b4a54;
  border-radius: 12px;
  padding: 12px;
  text-align: center;
  background: #182229;
  cursor: pointer;
  font-size: 12px;
  color: #aebac1;
}

.wss-dropzone:hover,
.wss-dropzone.dragover {
  border-color: #00a884;
  background: rgba(0, 168, 132, 0.08);
}

.wss-preview-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  background: #182229;
  border: 1px solid #2a3942;
  border-radius: 12px;
  padding: 10px;
}

.wss-canvas {
  width: 248px;
  height: 248px;
  border-radius: 10px;
  border: 1px solid #374045;
  background: #0b141a;
  cursor: grab;
  touch-action: none;
}

.wss-canvas:active {
  cursor: grabbing;
}

.wss-hint {
  font-size: 11px;
  color: #8696a0;
  text-align: center;
}

.wss-range {
  width: 100%;
  accent-color: #00a884;
}

.wss-progress {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: #202c33;
  overflow: hidden;
}

.wss-progress-bar {
  height: 100%;
  width: 0%;
  background: linear-gradient(90deg, #00a884, #25d366);
  transition: width 0.15s ease;
}

.wss-empty {
  text-align: center;
  padding: 28px 16px;
  color: #8696a0;
  font-size: 12.5px;
  line-height: 1.5;
  background: #182229;
  border: 1px dashed #2a3942;
  border-radius: 12px;
}

.wss-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: #aebac1;
  cursor: pointer;
}
`;
