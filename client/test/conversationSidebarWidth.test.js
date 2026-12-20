import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampConversationSidebarWidth,
  getConversationSidebarWidthBounds,
  MAX_CONVERSATION_SIDEBAR_WIDTH,
  MIN_CONVERSATION_SIDEBAR_WIDTH
} from '../src/utils/conversationSidebarWidth.js';

test('sidebar width bounds preserve room for navigation and the main workspace', () => {
  assert.deepEqual(getConversationSidebarWidthBounds(1920), { min: 280, max: 480 });
  assert.deepEqual(getConversationSidebarWidthBounds(701), { min: 280, max: 293 });
  assert.deepEqual(getConversationSidebarWidthBounds(390), { min: 280, max: 480 });
});

test('restored sidebar widths are rounded and clamped to current viewport bounds', () => {
  assert.equal(clampConversationSidebarWidth(400.4, 1920), 400);
  assert.equal(clampConversationSidebarWidth(700, 1024), MAX_CONVERSATION_SIDEBAR_WIDTH);
  assert.equal(clampConversationSidebarWidth(160, 1920), MIN_CONVERSATION_SIDEBAR_WIDTH);
  assert.equal(clampConversationSidebarWidth(400, 390), 400);
  assert.equal(clampConversationSidebarWidth('invalid', 1920), 340);
});
