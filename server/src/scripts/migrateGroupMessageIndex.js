import mongoose from 'mongoose';
import { connectDatabase } from '../config/database.js';
import { env } from '../config/env.js';
import { GroupMessage } from '../models/GroupMessage.js';

const applyRequested = process.argv.includes('--apply');
const migrationConfirmed = process.argv.includes('--confirm-index-migration');
const productionConfirmed = process.argv.includes('--confirm-production');
const unknownArguments = process.argv.slice(2).filter((argument) => ![
  '--apply',
  '--confirm-index-migration',
  '--confirm-production'
].includes(argument));

const targetName = 'unique_group_sender_client_message';
const legacyName = 'senderId_1_clientMessageId_1';

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function ensureConfirmation() {
  if (unknownArguments.length) fail('INVALID_ARGUMENT', 'Unsupported migration argument.');
  if (productionConfirmed && !applyRequested) {
    fail('UNEXPECTED_PRODUCTION_CONFIRMATION', 'Production confirmation requires --apply.');
  }
  if (applyRequested !== migrationConfirmed) {
    fail('MISSING_CONFIRMATION', 'Apply mode requires --confirm-index-migration.');
  }
  if (productionConfirmed && env.NODE_ENV !== 'production') {
    fail('UNEXPECTED_PRODUCTION_CONFIRMATION', 'Production confirmation is only valid in production.');
  }
  if (applyRequested && env.NODE_ENV === 'production' && !productionConfirmed) {
    fail('PRODUCTION_CONFIRMATION_REQUIRED', 'Production apply requires --confirm-production.');
  }
}

function hasTargetKey(index) {
  return index?.key?.groupId === 1
    && index.key.senderId === 1
    && index.key.clientMessageId === 1
    && index.unique === true;
}

async function run() {
  ensureConfirmation();
  await connectDatabase();
  const collection = mongoose.connection.collection(GroupMessage.collection.name);
  const indexes = await collection.indexes();
  const target = indexes.find((index) => index.name === targetName);
  const legacy = indexes.find((index) => index.name === legacyName);

  if (target && !hasTargetKey(target)) {
    fail('TARGET_INDEX_CONFLICT', 'The target index name has an unexpected key definition.');
  }
  if (legacy && (
    legacy.key?.senderId !== 1
    || legacy.key?.clientMessageId !== 1
    || legacy.unique !== true
  )) {
    fail('LEGACY_INDEX_CONFLICT', 'The legacy index definition is unexpected.');
  }

  const plan = {
    mode: applyRequested ? 'apply' : 'dry-run',
    targetExists: Boolean(target),
    legacyExists: Boolean(legacy),
    actions: []
  };
  if (!target) plan.actions.push('create unique_group_sender_client_message');
  if (legacy) plan.actions.push('drop senderId_1_clientMessageId_1');

  if (applyRequested) {
    if (!target) {
      await collection.createIndex(
        { groupId: 1, senderId: 1, clientMessageId: 1 },
        { unique: true, name: targetName }
      );
    }
    if (legacy) await collection.dropIndex(legacyName);
  }

  console.log(JSON.stringify(plan));
}

try {
  await run();
} catch (error) {
  console.error(JSON.stringify({
    code: error?.code ?? error?.name ?? 'ERROR',
    message: error?.message ?? 'Group-message index migration failed.'
  }));
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
