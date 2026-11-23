import assert from 'node:assert/strict';
import test from 'node:test';
import { registrationSchema, loginSchema } from '../src/utils/authSchemas.js';
import { normalizePhoneNumber } from '../src/utils/identity.js';
import { User } from '../src/models/User.js';

test('phone numbers normalize to E.164 and require a country code', () => {
  assert.equal(normalizePhoneNumber(' +1 (415) 555-2671 '), '+14155552671');
  assert.equal(normalizePhoneNumber('0044 20 7946 0958'), '+442079460958');
  assert.throws(() => normalizePhoneNumber('415-555-2671'), /country code/);
  assert.throws(() => normalizePhoneNumber('+0123456789'), /country code/);
});

test('registration canonicalizes usernames and validates confirmation', () => {
  const result = registrationSchema.parse({
    phoneNumber: '+1 415 555 2671',
    username: 'Alice.Example',
    password: 'a-strong-password',
    confirmPassword: 'a-strong-password'
  });
  assert.equal(result.phoneNumber, '+14155552671');
  assert.equal(result.username, 'alice.example');

  assert.equal(registrationSchema.safeParse({
    phoneNumber: '4155552671',
    username: 'Alice',
    password: 'short',
    confirmPassword: 'different'
  }).success, false);
});

test('login accepts the new identifier and legacy username field', () => {
  assert.equal(loginSchema.parse({ identifier: '+14155552671', password: 'password' }).identifier, '+14155552671');
  assert.equal(loginSchema.parse({ username: 'legacy-user', password: 'password' }).username, 'legacy-user');
  assert.equal(loginSchema.safeParse({ identifier: 'one', username: 'two', password: 'x' }).success, false);
});

test('user indexes are unique and serialization excludes phone numbers and password hashes', () => {
  const indexes = User.schema.indexes();
  assert.ok(indexes.some(([keys, options]) => keys.username === 1 && options.unique));
  assert.ok(indexes.some(([keys, options]) => (
    keys.email === 1
    && options.unique
    && options.partialFilterExpression?.email?.$type === 'string'
  )));
  assert.ok(indexes.some(([keys, options]) => (
    keys.phoneNumber === 1
    && options.unique
    && options.partialFilterExpression?.phoneNumber?.$type === 'string'
  )));

  const user = new User({
    username: 'alice',
    phoneNumber: '+14155552671',
    passwordHash: 'not-a-real-hash',
    displayName: 'Alice'
  });
  assert.equal(user.toJSON().phoneNumber, undefined);
  assert.equal(user.toJSON().passwordHash, undefined);
  assert.equal(user.toObject().phoneNumber, undefined);
});
