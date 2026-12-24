import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ICON_PATHS, ICON_NAMES } from '../lib/icons.ts';

const REQUIRED = [
  'calendar', 'search', 'receipt', 'camera', 'clock', 'calendar-repeat',
  'phone', 'bell', 'repeat', 'download', 'refresh', 'spinner', 'plus',
  'check', 'warning', 'edit', 'undo', 'document', 'paperclip', 'factory',
  'tag', 'building', 'pin', 'user', 'worker', 'inbox', 'palette', 'close',
  'chevron-left', 'chevron-right', 'menu', 'sort', 'eraser', 'hand', 'redo',
  'ballpen', 'pencil', 'marker', 'stamp', 'printer',
  'lasso', 'shapes', 'text', 'note', 'photo', 'ruler', 'copy', 'trash', 'front', 'back', 'floors',
  'notebook', 'pages', 'page-add', 'home', 'more', 'grip',
];

test('all required icons exist and are non-empty', () => {
  for (const n of REQUIRED) {
    assert.ok(ICON_NAMES.includes(n as never), `missing icon name: ${n}`);
    assert.ok((ICON_PATHS as Record<string, string>)[n]?.length > 0, `empty icon markup: ${n}`);
  }
});
