import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectAuthIndexes, AUTH_INDEX_SPECS } from '../src/services/authIndexes.js';
import {
  inspectUserValues,
  planAuthIndexMigration
} from '../src/services/authIndexMigration.js';

function emptyValues() {
  return inspectUserValues([{ username: 'satyam' }]);
}

function snapshot(indexes, values = emptyValues()) {
  return {
    states: inspectAuthIndexes(indexes),
    values,
    collectionExists: true
  };
}

test('email preflight classifies scalar, empty, array, missing, and null fields without exposing values', () => {
  const values = inspectUserValues([
    { username: 'userone', email: 'private@example.test' },
    { username: 'usertwo', email: 'private@example.test' },
    { username: 'userthree', email: '' },
    { username: 'userfour', email: '' },
    { username: 'userfive', email: ['array@example.test', null] },
    { username: 'usersix' },
    { username: 'userseven', email: null },
    { username: 'usereight', email: [123] }
  ]);

  assert.deepEqual(values.emailFieldTypes, {
    string: 4,
    arrayContainingString: 1,
    arrayWithoutString: 1,
    missing: 1,
    null: 1,
    other: 0
  });
  assert.deepEqual(values.emailIndexValueDuplicates, [{ count: 2 }, { count: 2 }]);
  assert.equal(values.emailArrayWithStringCount, 1);
  assert.equal(JSON.stringify(values).includes('private@example.test'), false);
  assert.equal(JSON.stringify(values).includes('array@example.test'), false);
});

test('arrays containing strings block migration because they match the partial filter', () => {
  const values = inspectUserValues([
    { username: 'userone', email: ['private@example.test'] }
  ]);
  const result = planAuthIndexMigration(snapshot([
    { ...AUTH_INDEX_SPECS.username },
    { name: 'email_1', key: { email: 1 }, unique: true },
    { ...AUTH_INDEX_SPECS.phoneNumber }
  ], values));

  assert.ok(result.blockers.includes(
    'Array-valued email fields containing strings match the partial filter and must be resolved.'
  ));
});

test('interrupted migration recovery requires the exact phone index and only creates the missing email index', () => {
  const interrupted = snapshot([
    { ...AUTH_INDEX_SPECS.username },
    { ...AUTH_INDEX_SPECS.phoneNumber }
  ]);
  const ordinaryPlan = planAuthIndexMigration(interrupted);
  const recoveryPlan = planAuthIndexMigration(interrupted, { resumeInterrupted: true });

  assert.ok(ordinaryPlan.blockers.some((blocker) => blocker.includes('Email index is missing')));
  assert.deepEqual(recoveryPlan.blockers, []);
  assert.equal(recoveryPlan.recoveryApplicable, true);
  assert.deepEqual(
    planAuthIndexMigration(interrupted, { resumeInterrupted: true }),
    recoveryPlan
  );
  assert.deepEqual(recoveryPlan.actions, [
    { index: 'username', action: 'preserve existing unique index' },
    {
      index: 'email',
      action: 'create target partial unique index (interrupted migration recovery)'
    },
    { index: 'phoneNumber', action: 'already at target' }
  ]);
});

test('recovery stops on unexpected index definitions and is repeatable after completion', () => {
  const unexpected = snapshot([
    { ...AUTH_INDEX_SPECS.username },
    { ...AUTH_INDEX_SPECS.phoneNumber, sparse: true }
  ]);
  const blocked = planAuthIndexMigration(unexpected, { resumeInterrupted: true });
  assert.ok(blocked.blockers.some((blocker) => blocker.includes('exact phone_number_unique')));
  assert.equal(blocked.recoveryApplicable, false);

  const unexpectedEmail = snapshot([
    { ...AUTH_INDEX_SPECS.username },
    {
      ...AUTH_INDEX_SPECS.email,
      partialFilterExpression: { email: { $type: 'string', $gt: '' } }
    },
    { ...AUTH_INDEX_SPECS.phoneNumber }
  ]);
  const blockedEmail = planAuthIndexMigration(unexpectedEmail, { resumeInterrupted: true });
  assert.ok(blockedEmail.blockers.some((blocker) => blocker.includes('email index')));
  assert.equal(blockedEmail.recoveryApplicable, false);

  const beforeMigration = snapshot([
    { ...AUTH_INDEX_SPECS.username },
    { name: 'email_1', key: { email: 1 }, unique: true },
    { ...AUTH_INDEX_SPECS.phoneNumber }
  ]);
  const dryRun = planAuthIndexMigration(beforeMigration);
  assert.deepEqual(planAuthIndexMigration(beforeMigration), dryRun);

  const completed = snapshot([
    { ...AUTH_INDEX_SPECS.username },
    { ...AUTH_INDEX_SPECS.email },
    { ...AUTH_INDEX_SPECS.phoneNumber }
  ]);
  const first = planAuthIndexMigration(completed, { resumeInterrupted: true });
  const repeated = planAuthIndexMigration(completed, { resumeInterrupted: true });
  assert.deepEqual(repeated, first);
  assert.deepEqual(first.blockers, []);
  assert.equal(first.actions[1].action, 'already at target');
  assert.equal(first.recoveryApplicable, true);
});
