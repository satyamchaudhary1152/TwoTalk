import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldSendOnEnter } from '../src/utils/messageKeyboard.js';

test('Enter sends only according to Enter-to-send preference', () => {
  assert.equal(shouldSendOnEnter({ key: 'Enter', shiftKey: false, ctrlKey: false, metaKey: false, enterToSend: true }), true);
  assert.equal(shouldSendOnEnter({ key: 'Enter', shiftKey: false, ctrlKey: false, metaKey: false, enterToSend: false }), false);
});

test('Shift+Enter always inserts a line and Ctrl or Cmd+Enter sends', () => {
  assert.equal(shouldSendOnEnter({ key: 'Enter', shiftKey: true, ctrlKey: false, metaKey: false, enterToSend: true }), false);
  assert.equal(shouldSendOnEnter({ key: 'Enter', shiftKey: false, ctrlKey: true, metaKey: false, enterToSend: false }), true);
  assert.equal(shouldSendOnEnter({ key: 'Enter', shiftKey: false, ctrlKey: false, metaKey: true, enterToSend: false }), true);
});
