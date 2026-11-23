import assert from 'node:assert/strict';
import test from 'node:test';
import { selectMongoDnsServers } from '../src/utils/mongodbDns.js';

test('MongoDB DNS defaults preserve development and production behavior', () => {
  assert.deepEqual(selectMongoDnsServers('development'), ['8.8.8.8', '8.8.4.4']);
  assert.equal(selectMongoDnsServers('production'), null);
});

test('MongoDB DNS override is explicit and validates IP addresses', () => {
  assert.deepEqual(
    selectMongoDnsServers('production', '8.8.8.8, 8.8.4.4'),
    ['8.8.8.8', '8.8.4.4']
  );
  assert.throws(
    () => selectMongoDnsServers('production', 'dns.example.com'),
    /MONGODB_DNS_SERVERS must contain comma-separated IP addresses/
  );
  assert.throws(
    () => selectMongoDnsServers('production', '8.8.8.8,'),
    /MONGODB_DNS_SERVERS must contain comma-separated IP addresses/
  );
});
