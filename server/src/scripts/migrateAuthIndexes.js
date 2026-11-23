import mongoose from 'mongoose';
import { connectDatabase } from '../config/database.js';
import { env } from '../config/env.js';
import {
  AUTH_INDEX_SPECS,
  inspectAuthIndexes,
  LEGACY_EMAIL_INDEX_SPEC,
  matchesIndexSpec
} from '../services/authIndexes.js';
import { inspectUserValues, planAuthIndexMigration } from '../services/authIndexMigration.js';

const allowedArguments = new Set([
  '--apply',
  '--confirm-index-migration',
  '--confirm-production',
  '--resume-interrupted'
]);
const argumentsProvided = new Set(process.argv.slice(2));
const unknownArguments = [...argumentsProvided].filter((argument) => !allowedArguments.has(argument));
const applyRequested = argumentsProvided.has('--apply');
const indexMigrationConfirmed = argumentsProvided.has('--confirm-index-migration');
const productionConfirmed = argumentsProvided.has('--confirm-production');
const resumeInterrupted = argumentsProvided.has('--resume-interrupted');

function describeIndex(index) {
  return {
    name: index.name,
    key: index.key,
    unique: Boolean(index.unique),
    sparse: Boolean(index.sparse),
    partialFilterExpression: index.partialFilterExpression ?? null,
    collation: index.collation ?? null,
    expireAfterSeconds: index.expireAfterSeconds ?? null,
    hidden: Boolean(index.hidden)
  };
}

function describeIndexSpec(spec) {
  return {
    name: spec.name,
    key: spec.key,
    unique: spec.unique,
    partialFilterExpression: spec.partialFilterExpression ?? null
  };
}

async function getSnapshot(collection) {
  const indexes = await collection.indexes();
  const users = await collection.find({}, {
    projection: { _id: 0, username: 1, email: 1, phoneNumber: 1 }
  }).toArray();
  return {
    indexes,
    users,
    states: inspectAuthIndexes(indexes),
    values: inspectUserValues(users)
  };
}

function safeFailure(error) {
  const code = error?.code ?? error?.codeName ?? null;
  let message = 'Migration stopped. No private values were emitted.';
  if (code === 'ROLLBACK_FAILED') message = 'Email index replacement and rollback failed; manual index inspection is required.';
  else if (error?.emailIndexRestored) message = 'Target email index creation failed; the prior unique email index was restored.';
  else if (code === 11000) message = 'Unique index creation found a conflicting value; no value was emitted.';
  else if (code === 'INDEX_PLAN_CHANGED') message = 'Index definitions changed during preflight; rerun the dry run.';
  else if (code === 'PREFLIGHT_CHANGED') message = 'User values changed during preflight; rerun the dry run.';
  else if (code === 'RECOVERY_PREFLIGHT_FAILED') message = 'Interrupted-migration recovery preflight failed; no recovery index was created.';
  else if (code === 'INVALID_ARGUMENT') message = 'Unsupported migration argument.';
  else if (code === 'MISSING_CONFIRMATION') message = 'Apply mode requires explicit index-migration confirmation.';
  else if (code === 'PRODUCTION_CONFIRMATION_REQUIRED') message = 'Production apply requires explicit production confirmation.';
  else if (code === 'UNEXPECTED_PRODUCTION_CONFIRMATION') message = 'Production confirmation can only be used in production.';
  else if (code === 'NAMESPACE_NOT_FOUND' || code === 26) message = 'User collection does not exist.';
  else if (code === 'ECONNREFUSED') message = 'MongoDB endpoint refused the connection.';
  else if (code === 'ETIMEDOUT') message = 'MongoDB connection timed out.';
  else if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') message = 'MongoDB hostname resolution failed.';
  else if (code === 13 || code === 18) message = 'MongoDB authentication or authorization failed.';
  return { type: error?.name ?? 'Error', code, message };
}

function ensureExplicitConfirmation() {
  if (unknownArguments.length) throw Object.assign(new Error(), { code: 'INVALID_ARGUMENT' });
  if (productionConfirmed && !applyRequested) {
    throw Object.assign(new Error(), { code: 'UNEXPECTED_PRODUCTION_CONFIRMATION' });
  }
  if (applyRequested !== indexMigrationConfirmed) {
    throw Object.assign(new Error(), { code: 'MISSING_CONFIRMATION' });
  }
  if (productionConfirmed && env.NODE_ENV !== 'production') {
    throw Object.assign(new Error(), { code: 'UNEXPECTED_PRODUCTION_CONFIRMATION' });
  }
  if (applyRequested && env.NODE_ENV === 'production' && !productionConfirmed) {
    throw Object.assign(new Error(), { code: 'PRODUCTION_CONFIRMATION_REQUIRED' });
  }
}

async function createIndex(collection, spec) {
  const { name, unique, partialFilterExpression } = spec;
  return collection.createIndex(spec.key, {
    name,
    unique,
    ...(partialFilterExpression ? { partialFilterExpression } : {})
  });
}

async function replaceEmailIndex(collection, oldIndex) {
  await collection.dropIndex(oldIndex.name);
  try {
    await createIndex(collection, AUTH_INDEX_SPECS.email);
  } catch (creationError) {
    try {
      await createIndex(collection, LEGACY_EMAIL_INDEX_SPEC);
    } catch (rollbackError) {
      throw Object.assign(new Error(), {
        code: 'ROLLBACK_FAILED',
        cause: rollbackError
      });
    }
    throw Object.assign(new Error(), {
      code: creationError?.code ?? 'EMAIL_INDEX_REPLACEMENT_FAILED',
      emailIndexRestored: true,
      cause: creationError
    });
  }
}

async function runMigration() {
  let phase = 'validation';
  const completedActions = [];
  try {
    ensureExplicitConfirmation();
    phase = 'connect';
    await connectDatabase();

    const collection = mongoose.connection.collection('users');
    let snapshot = await getSnapshot(collection);
    let migrationPlan = planAuthIndexMigration({
      states: snapshot.states,
      values: snapshot.values,
      collectionExists: true
    }, { resumeInterrupted });
    let issues = migrationPlan.blockers;

    const plan = {
      mode: applyRequested
        ? (resumeInterrupted ? 'resume' : 'apply')
        : (resumeInterrupted ? 'resume-dry-run' : 'dry-run'),
      resumeInterrupted,
      environment: env.NODE_ENV,
      indexDefinitions: {
        current: snapshot.indexes.map(describeIndex),
        target: Object.fromEntries(Object.entries(AUTH_INDEX_SPECS).map(([field, spec]) => [
          field,
          describeIndexSpec(spec)
        ]))
      },
      preflight: {
        userCount: snapshot.users.length,
        values: snapshot.values,
        emailIndexState: snapshot.states.email.state,
        phoneIndexState: snapshot.states.phoneNumber.state,
        usernameIndexState: snapshot.states.username.state
      },
      actions: migrationPlan.actions,
      blockers: issues
    };
    console.log(JSON.stringify(plan, null, 2));
    if (issues.length) {
      process.exitCode = 2;
      return;
    }
    if (!applyRequested) {
      console.log('Dry run complete. No indexes or documents were modified.');
      return;
    }

    phase = 'revalidation';
    snapshot = await getSnapshot(collection);
    migrationPlan = planAuthIndexMigration({
      states: snapshot.states,
      values: snapshot.values,
      collectionExists: true
    }, { resumeInterrupted });
    issues = migrationPlan.blockers;
    if (issues.length) throw Object.assign(new Error(), { code: 'PREFLIGHT_CHANGED' });

    if (snapshot.states.phoneNumber.state === 'missing') {
      phase = 'phone-index';
      await createIndex(collection, AUTH_INDEX_SPECS.phoneNumber);
      completedActions.push('created phone_number_unique');
    }

    if (snapshot.states.email.state === 'legacy') {
      phase = 'email-index-revalidation';
      snapshot = await getSnapshot(collection);
      migrationPlan = planAuthIndexMigration({
        states: snapshot.states,
        values: snapshot.values,
        collectionExists: true
      });
      issues = migrationPlan.blockers;
      if (issues.length || snapshot.states.email.state !== 'legacy') {
        throw Object.assign(new Error(), { code: 'PREFLIGHT_CHANGED' });
      }
      phase = 'email-index-replacement';
      await replaceEmailIndex(collection, snapshot.states.email.index);
      completedActions.push('replaced email_1 with email_present_unique');
    }

    if (resumeInterrupted) {
      phase = 'recovery-email-index-revalidation';
      console.log(JSON.stringify({
        recoveryOperation: 'verify-email-index-and-phone-index-state',
        status: 'started'
      }));
      snapshot = await getSnapshot(collection);
      migrationPlan = planAuthIndexMigration({
        states: snapshot.states,
        values: snapshot.values,
        collectionExists: true
      }, { resumeInterrupted: true });
      issues = migrationPlan.blockers;
      if (issues.length) {
        console.log(JSON.stringify({
          recoveryOperation: 'verify-email-index-and-phone-index-state',
          status: 'blocked',
          blockers: issues
        }));
        throw Object.assign(new Error(), {
          code: 'RECOVERY_PREFLIGHT_FAILED',
          blockers: issues
        });
      }
      console.log(JSON.stringify({
        recoveryOperation: 'verify-email-index-and-phone-index-state',
        status: 'complete',
        emailIndexState: snapshot.states.email.state,
        phoneIndexState: snapshot.states.phoneNumber.state
      }));

      if (snapshot.states.email.state === 'missing') {
        phase = 'recovery-email-index-create';
        console.log(JSON.stringify({
          recoveryOperation: 'create-email_present_unique',
          status: 'started'
        }));
        await createIndex(collection, AUTH_INDEX_SPECS.email);
        completedActions.push('created email_present_unique during interrupted-migration recovery');
        console.log(JSON.stringify({
          recoveryOperation: 'create-email_present_unique',
          status: 'complete',
          index: AUTH_INDEX_SPECS.email.name
        }));
      } else {
        console.log(JSON.stringify({
          recoveryOperation: 'create-email_present_unique',
          status: 'skipped',
          reason: 'Target email index is already present.'
        }));
      }
    }

    phase = 'verification';
    snapshot = await getSnapshot(collection);
    migrationPlan = planAuthIndexMigration({
      states: snapshot.states,
      values: snapshot.values,
      collectionExists: true
    }, { resumeInterrupted });
    issues = migrationPlan.blockers;
    if (issues.length) throw Object.assign(new Error(), { code: 'INDEX_PLAN_CHANGED' });
    console.log(JSON.stringify({
      migration: 'complete',
      indexes: snapshot.indexes.map(describeIndex),
      userDocumentsModified: false
    }, null, 2));
  } catch (error) {
    if (phase.startsWith('recovery-')) {
      console.error(JSON.stringify({
        recoveryOperation: phase,
        status: 'failed',
        error: safeFailure(error)
      }));
    }
    console.error(JSON.stringify({
      migration: 'stopped',
      phase,
      completedActions,
      blockers: error?.blockers ?? [],
      error: safeFailure(error)
    }, null, 2));
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

await runMigration();
