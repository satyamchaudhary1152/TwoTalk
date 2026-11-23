import { User } from '../models/User.js';

export const AUTH_INDEX_SPECS = {
  username: {
    name: 'username_1',
    key: { username: 1 },
    unique: true
  },
  email: {
    name: 'email_present_unique',
    key: { email: 1 },
    unique: true,
    partialFilterExpression: { email: { $type: 'string' } }
  },
  phoneNumber: {
    name: 'phone_number_unique',
    key: { phoneNumber: 1 },
    unique: true,
    partialFilterExpression: { phoneNumber: { $type: 'string' } }
  }
};

export const LEGACY_EMAIL_INDEX_SPEC = {
  name: 'email_1',
  key: { email: 1 },
  unique: true
};

export function matchesIndexSpec(index, spec) {
  const allowedDefinitionKeys = new Set([
    'name',
    'key',
    'ns',
    'v',
    'unique',
    'background',
    'partialFilterExpression'
  ]);
  if (Object.keys(index).some((key) => !allowedDefinitionKeys.has(key))) return false;

  const expectedKeyEntries = Object.entries(spec.key);
  const actualKeyEntries = Object.entries(index.key ?? {});
  const keyMatches = expectedKeyEntries.length === actualKeyEntries.length
    && expectedKeyEntries.every(([key, direction], indexPosition) => (
      actualKeyEntries[indexPosition]?.[0] === key
      && actualKeyEntries[indexPosition]?.[1] === direction
    ));
  const expectedPartial = spec.partialFilterExpression ?? null;
  const partialField = expectedPartial ? Object.keys(expectedPartial)[0] : null;
  const partialMatches = expectedPartial
    ? Object.keys(index.partialFilterExpression ?? {}).length === 1
      && Object.keys(index.partialFilterExpression?.[partialField] ?? {}).length === 1
      && index.partialFilterExpression[partialField]?.$type === expectedPartial[partialField].$type
    : !index.partialFilterExpression;

  return index.name === spec.name
    && keyMatches
    && index.unique === spec.unique
    && index.sparse !== true
    && !index.collation
    && index.expireAfterSeconds === undefined
    && index.hidden !== true
    && partialMatches;
}

function getFieldIndexState(indexes, field, targetSpec, legacySpec = null) {
  const expectedNames = [targetSpec.name, ...(legacySpec ? [legacySpec.name] : [])];
  const nameConflicts = indexes.filter((index) => expectedNames.includes(index.name)
    && !matchesIndexSpec(index, index.name === targetSpec.name ? targetSpec : legacySpec));
  if (nameConflicts.length) return { state: 'unexpected', index: null, extras: nameConflicts };

  const fieldIndexes = indexes.filter((index) => Object.hasOwn(index.key ?? {}, field));
  if (!fieldIndexes.length) return { state: 'missing', index: null, extras: [] };
  if (fieldIndexes.length === 1 && matchesIndexSpec(fieldIndexes[0], targetSpec)) {
    return { state: 'ready', index: fieldIndexes[0], extras: [] };
  }
  if (legacySpec && fieldIndexes.length === 1 && matchesIndexSpec(fieldIndexes[0], legacySpec)) {
    return { state: 'legacy', index: fieldIndexes[0], extras: [] };
  }
  return { state: 'unexpected', index: null, extras: fieldIndexes };
}

export function inspectAuthIndexes(indexes) {
  return {
    username: getFieldIndexState(indexes, 'username', AUTH_INDEX_SPECS.username),
    email: getFieldIndexState(indexes, 'email', AUTH_INDEX_SPECS.email, LEGACY_EMAIL_INDEX_SPEC),
    phoneNumber: getFieldIndexState(indexes, 'phoneNumber', AUTH_INDEX_SPECS.phoneNumber)
  };
}

export async function registrationIndexesReady() {
  let indexes;
  try {
    indexes = await User.collection.indexes();
  } catch (error) {
    if (error?.code === 26 || error?.codeName === 'NamespaceNotFound') return false;
    throw error;
  }

  const states = inspectAuthIndexes(indexes);
  return states.username.state === 'ready'
    && states.email.state === 'ready'
    && states.phoneNumber.state === 'ready';
}
