import assert from 'node:assert/strict';
import test from 'node:test';
import { createConversationRequestGuard } from '../src/utils/conversationRequestGuard.js';

function deferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

async function applyWhenCurrent(guard, request, response, visibleMessages) {
  const messages = await response;
  if (guard.isCurrent(request)) visibleMessages.splice(0, visibleMessages.length, ...messages);
}

test('a late initial or pagination response cannot replace the switched conversation messages', async () => {
  const guard = createConversationRequestGuard('conversation-a');
  const visibleMessages = [];
  const responseA = deferred();
  const requestA = guard.capture();
  const applyingA = applyWhenCurrent(guard, requestA, responseA.promise, visibleMessages);

  guard.setConversation('conversation-b');
  const responseB = deferred();
  const requestB = guard.capture();
  const applyingB = applyWhenCurrent(guard, requestB, responseB.promise, visibleMessages);

  responseB.resolve(['message-b']);
  await applyingB;
  responseA.resolve(['message-a']);
  await applyingA;

  assert.deepEqual(visibleMessages, ['message-b']);
});

test('rapid A to B to C switching rejects delayed A and B responses', async () => {
  const guard = createConversationRequestGuard('conversation-a');
  const visibleMessages = [];
  const responseA = deferred();
  const requestA = guard.capture();
  const applyingA = applyWhenCurrent(guard, requestA, responseA.promise, visibleMessages);

  guard.setConversation('conversation-b');
  const responseB = deferred();
  const requestB = guard.capture();
  const applyingB = applyWhenCurrent(guard, requestB, responseB.promise, visibleMessages);

  guard.setConversation('conversation-c');
  const responseC = deferred();
  const requestC = guard.capture();
  const applyingC = applyWhenCurrent(guard, requestC, responseC.promise, visibleMessages);

  responseC.resolve(['message-c']);
  await applyingC;
  responseB.resolve(['message-b']);
  await applyingB;
  responseA.resolve(['message-a']);
  await applyingA;

  assert.deepEqual(visibleMessages, ['message-c']);
});
