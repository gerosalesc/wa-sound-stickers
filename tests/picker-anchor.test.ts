import { describe, expect, it } from 'vitest';
import { isCreateStickerControl } from '../src/content/picker-anchor';

describe('picker-anchor isCreateStickerControl', () => {
  it('matches WhatsApp + Create / + Crear sticker tiles across languages', () => {
    expect(isCreateStickerControl({ text: 'Create', hasSvg: true })).toBe(true);
    expect(isCreateStickerControl({ text: 'Create', iconNames: ['plus'] })).toBe(true);
    expect(isCreateStickerControl({ text: 'Crear', hasSvg: true })).toBe(true);
    expect(isCreateStickerControl({ text: 'Criar', iconNames: ['wds-ic-plus'] })).toBe(true);
    expect(isCreateStickerControl({ ariaLabel: 'Create sticker' })).toBe(true);
    expect(isCreateStickerControl({ ariaLabel: 'Crear sticker' })).toBe(true);
    expect(isCreateStickerControl({ title: 'New sticker' })).toBe(true);
    expect(isCreateStickerControl({ svgTitle: 'Nuevo sticker' })).toBe(true);
  });

  it('rejects unrelated controls and plain text without icon/SVG', () => {
    expect(isCreateStickerControl({ text: 'Create', hasSvg: false })).toBe(false);
    expect(isCreateStickerControl({ ariaLabel: 'Create group', hasSvg: true })).toBe(false);
    expect(isCreateStickerControl({ ariaLabel: 'Create poll', hasSvg: true })).toBe(false);
    expect(isCreateStickerControl({ ariaLabel: 'Stickers', iconNames: ['sticker'] })).toBe(false);
    expect(isCreateStickerControl({ text: 'GIF', hasSvg: false })).toBe(false);
    expect(isCreateStickerControl({ ariaLabel: 'Attach', iconNames: ['plus-rounded'] })).toBe(false);
    expect(isCreateStickerControl({ ariaLabel: 'Send', iconNames: ['wds-ic-send-filled'] })).toBe(false);
  });
});
