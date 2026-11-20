import test from 'node:test';
import assert from 'node:assert/strict';
import { hasAllowedImageSignature } from '../src/utils/imageValidation.js';

test('accepts supported image signatures only when they match the declared MIME type', () => {
  const examples = [
    ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0x00])],
    ['image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
    ['image/gif', Buffer.from('GIF89a')],
    ['image/webp', Buffer.from('RIFF0000WEBP')]
  ];

  for (const [mime, bytes] of examples) {
    assert.equal(hasAllowedImageSignature(bytes, mime), true, `${mime} should be accepted`);
    const differentMime = examples.find(([otherMime]) => otherMime !== mime)[0];
    assert.equal(hasAllowedImageSignature(bytes, differentMime), false, `${mime} bytes should not pass as ${differentMime}`);
  }
});

test('rejects unknown MIME types and data without an image signature', () => {
  assert.equal(hasAllowedImageSignature(Buffer.from('not an image'), 'image/png'), false);
  assert.equal(hasAllowedImageSignature(Buffer.from([0xff, 0xd8, 0xff]), 'application/octet-stream'), false);
});
