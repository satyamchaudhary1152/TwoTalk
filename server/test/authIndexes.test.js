import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTH_INDEX_SPECS,
  inspectAuthIndexes,
  LEGACY_EMAIL_INDEX_SPEC,
  matchesIndexSpec
} from '../src/services/authIndexes.js';

test('auth index inspection recognizes the audited legacy state', () => {
  const states = inspectAuthIndexes([
    { name: '_id_', key: { _id: 1 }, unique: true },
    { ...AUTH_INDEX_SPECS.username },
    { ...LEGACY_EMAIL_INDEX_SPEC }
  ]);
  assert.equal(states.username.state, 'ready');
  assert.equal(states.email.state, 'legacy');
  assert.equal(states.phoneNumber.state, 'missing');
});

test('auth index inspection recognizes idempotent target state', () => {
  const states = inspectAuthIndexes([
    { ...AUTH_INDEX_SPECS.username },
    { ...AUTH_INDEX_SPECS.email },
    { ...AUTH_INDEX_SPECS.phoneNumber }
  ]);
  assert.equal(states.username.state, 'ready');
  assert.equal(states.email.state, 'ready');
  assert.equal(states.phoneNumber.state, 'ready');
});

test('auth index inspection rejects index definitions with unexpected options', () => {
  const states = inspectAuthIndexes([
    { ...AUTH_INDEX_SPECS.username, collation: { locale: 'en', strength: 2 } },
    {
      ...AUTH_INDEX_SPECS.email,
      partialFilterExpression: { email: { $type: 'string', $gt: '' } }
    },
    { ...AUTH_INDEX_SPECS.phoneNumber, sparse: true }
  ]);
  assert.equal(states.username.state, 'unexpected');
  assert.equal(states.email.state, 'unexpected');
  assert.equal(states.phoneNumber.state, 'unexpected');
  assert.equal(matchesIndexSpec(
    { ...AUTH_INDEX_SPECS.email, hidden: true },
    AUTH_INDEX_SPECS.email
  ), false);
  assert.equal(matchesIndexSpec(
    { ...AUTH_INDEX_SPECS.phoneNumber, storageEngine: { wiredTiger: {} } },
    AUTH_INDEX_SPECS.phoneNumber
  ), false);
});
