import mongoose from 'mongoose';
import { connectDatabase } from '../config/database.js';
import { env } from '../config/env.js';
import { normalizePhoneNumber } from '../utils/identity.js';

function duplicateGroups(values) {
  const grouped = new Map();
  for (const value of values) {
    if (value === null || value === undefined) continue;
    grouped.set(value, (grouped.get(value) ?? 0) + 1);
  }
  return [...grouped.values()]
    .filter((count) => count > 1)
    .map((count) => ({ count }));
}

function isSimpleUniqueIndex(index, field, partialFilter = null) {
  if (Object.keys(index.key ?? {}).length !== 1 || index.key?.[field] !== 1 || index.unique !== true) {
    return false;
  }
  if (!partialFilter) return !index.partialFilterExpression && index.sparse !== true;
  return index.partialFilterExpression?.[field]?.$type === 'string';
}

async function getLegacyAccountChecks(collection) {
  return Promise.all(env.allowedAccounts.map(async (account, index) => {
    const records = await collection.aggregate([
      {
        $match: {
          $expr: { $eq: [{ $toLower: '$username' }, account.username] }
        }
      },
      {
        $project: {
          _id: 0,
          hasUserId: { $ne: [{ $type: '$_id' }, 'missing'] },
          hasUsername: { $eq: [{ $type: '$username' }, 'string'] },
          hasEmail: {
            $cond: [
              { $eq: [{ $type: '$email' }, 'string'] },
              { $ne: [{ $trim: { input: '$email' } }, ''] },
              false
            ]
          },
          hasPasswordHash: { $eq: [{ $type: '$passwordHash' }, 'string'] },
          hasPhoneNumber: { $eq: [{ $type: '$phoneNumber' }, 'string'] }
        }
      }
    ]).toArray();
    const record = records.length === 1 ? records[0] : null;
    return {
      label: `configured legacy account ${index + 1}`,
      recordCount: records.length,
      fields: record,
      compatible: Boolean(record?.hasUserId && record.hasUsername && record.hasPasswordHash)
    };
  }));
}

function safeError(error) {
  const code = error?.code ?? error?.codeName ?? null;
  const knownMessages = {
    ECONNREFUSED: 'MongoDB endpoint refused the connection.',
    ENOTFOUND: 'MongoDB hostname could not be resolved.',
    ETIMEDOUT: 'MongoDB connection timed out.',
    EAI_AGAIN: 'MongoDB hostname resolution timed out.',
    13: 'MongoDB authentication or authorization failed.',
    18: 'MongoDB authentication failed.',
    26: 'MongoDB user collection does not exist.'
  };
  return {
    type: error?.name ?? 'Error',
    code,
    message: knownMessages[code] ?? 'Read-only audit failed during connection or collection inspection.'
  };
}

try {
  await connectDatabase();
  const collection = mongoose.connection.collection('users');
  let indexes = [];
  let users = [];
  let collectionExists = false;
  try {
    indexes = await collection.indexes();
    collectionExists = true;
    users = await collection.find({}, {
      projection: { _id: 0, username: 1, email: 1, phoneNumber: 1 }
    }).toArray();
  } catch (error) {
    if (error?.code !== 26 && error?.codeName !== 'NamespaceNotFound') throw error;
  }

  const normalizedPhones = [];
  let invalidPhoneCount = 0;
  for (const user of users) {
    if (typeof user.phoneNumber !== 'string') continue;
    try {
      normalizedPhones.push(normalizePhoneNumber(user.phoneNumber));
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      invalidPhoneCount += 1;
    }
  }
  const usernameDuplicates = duplicateGroups(users.map((user) => (
    typeof user.username === 'string' ? user.username.trim().toLowerCase() : null
  )));
  const emailDuplicates = duplicateGroups(users.map((user) => (
    typeof user.email === 'string' && user.email.trim() ? user.email.trim().toLowerCase() : null
  )));
  const emailIndexDuplicates = duplicateGroups(users.map((user) => (
    typeof user.email === 'string' ? user.email : null
  )));
  const phoneDuplicates = duplicateGroups(normalizedPhones);

  const emailIndexes = indexes.filter((index) => index.key?.email === 1);
  const usernameUniqueIndexPresent = indexes.some((index) => isSimpleUniqueIndex(index, 'username'));
  const emailPartialIndexPresent = indexes.some((index) => isSimpleUniqueIndex(index, 'email', 'email'));
  const phonePartialIndexPresent = indexes.some((index) => isSimpleUniqueIndex(index, 'phoneNumber', 'phoneNumber'));
  const accountChecks = collectionExists ? await getLegacyAccountChecks(collection) : [];
  const report = {
    collectionExists,
    userCount: users.length,
    indexes: indexes.map(({ name, key, unique, sparse, partialFilterExpression, collation }) => ({
      name,
      key,
      unique: Boolean(unique),
      sparse: Boolean(sparse),
      partialFilterExpression: partialFilterExpression ?? null,
      collation: collation ?? null
    })),
    duplicates: {
      usernamesCaseInsensitive: usernameDuplicates,
      emailsCaseInsensitive: emailDuplicates,
      emailValuesConflictingWithPartialIndex: emailIndexDuplicates,
      phoneNumbersNormalized: phoneDuplicates
    },
    invalidPhoneNumberCount: invalidPhoneCount,
    indexCompatibility: {
      usernameUniqueIndexPresent,
      emailIndexes,
      emailPartialIndexPresent,
      emailReplacementRequired: emailIndexes.some((index) => index.unique && !index.partialFilterExpression)
        && !emailPartialIndexPresent,
      emailPartialIndexSafeToCreate: emailDuplicates.length === 0 && emailIndexDuplicates.length === 0,
      phonePartialIndexPresent,
      phonePartialIndexSafeToCreate: phoneDuplicates.length === 0 && invalidPhoneCount === 0,
      usernameUniqueConstraintSafe: usernameDuplicates.length === 0
    },
    legacyAccounts: accountChecks
  };
  console.log(JSON.stringify(report, null, 2));
  if (usernameDuplicates.length || emailDuplicates.length || emailIndexDuplicates.length
    || phoneDuplicates.length || invalidPhoneCount > 0) {
    process.exitCode = 2;
  }
} catch (error) {
  console.error(JSON.stringify({ audit: 'failed', error: safeError(error) }, null, 2));
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
