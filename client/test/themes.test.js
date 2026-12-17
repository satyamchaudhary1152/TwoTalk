import assert from 'node:assert/strict';
import test from 'node:test';
import { getSavedTheme } from '../src/utils/themes.js';

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function withSavedTheme(savedTheme, callback) {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: () => savedTheme }
  });
  try {
    callback();
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete globalThis.localStorage;
  }
}

test('defaults to the light theme when no preference has been saved', () => {
  withSavedTheme(null, () => assert.equal(getSavedTheme(), 'daylight'));
});

test('preserves a previously selected supported theme', () => {
  withSavedTheme('rose', () => assert.equal(getSavedTheme(), 'rose'));
});
