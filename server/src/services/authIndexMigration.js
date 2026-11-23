import { normalizePhoneNumber } from '../utils/identity.js';

function duplicateGroups(values) {
  const counts = new Map();
  for (const value of values) {
    if (value === null || value === undefined) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.values()].filter((count) => count > 1).map((count) => ({ count }));
}

export function inspectUserValues(users) {
  const usernames = [];
  const emails = [];
  const exactEmailIndexValues = [];
  const phoneNumbers = [];
  const emailFieldTypes = {
    string: 0,
    arrayContainingString: 0,
    arrayWithoutString: 0,
    missing: 0,
    null: 0,
    other: 0
  };
  let nonCanonicalUsernameCount = 0;
  let nonCanonicalEmailCount = 0;
  let nonCanonicalPhoneNumberCount = 0;
  let invalidPhoneNumberCount = 0;

  for (const user of users) {
    if (typeof user.username === 'string') {
      const normalized = user.username.trim().toLowerCase();
      usernames.push(normalized);
      if (!normalized || user.username !== normalized) nonCanonicalUsernameCount += 1;
    } else {
      nonCanonicalUsernameCount += 1;
    }

    if (!Object.hasOwn(user, 'email') || user.email === undefined) {
      emailFieldTypes.missing += 1;
    } else if (user.email === null) {
      emailFieldTypes.null += 1;
    } else if (typeof user.email === 'string') {
      emailFieldTypes.string += 1;
      exactEmailIndexValues.push(user.email);
      const trimmed = user.email.trim();
      if (trimmed) {
        const normalized = trimmed.toLowerCase();
        emails.push(normalized);
        if (user.email !== normalized) nonCanonicalEmailCount += 1;
      }
    } else if (Array.isArray(user.email)) {
      if (user.email.some((value) => typeof value === 'string')) {
        emailFieldTypes.arrayContainingString += 1;
      } else {
        emailFieldTypes.arrayWithoutString += 1;
      }
    } else {
      emailFieldTypes.other += 1;
    }

    if (typeof user.phoneNumber === 'string') {
      try {
        const normalized = normalizePhoneNumber(user.phoneNumber);
        phoneNumbers.push(normalized);
        if (user.phoneNumber !== normalized) nonCanonicalPhoneNumberCount += 1;
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
        invalidPhoneNumberCount += 1;
      }
    }
  }

  return {
    usernamesCaseInsensitiveDuplicates: duplicateGroups(usernames),
    nonCanonicalUsernameCount,
    emailFieldTypes,
    emailsCaseInsensitiveDuplicates: duplicateGroups(emails),
    emailIndexValueDuplicates: duplicateGroups(exactEmailIndexValues),
    nonCanonicalEmailCount,
    emailArrayWithStringCount: emailFieldTypes.arrayContainingString,
    phoneNumbersNormalizedDuplicates: duplicateGroups(phoneNumbers),
    invalidPhoneNumberCount,
    nonCanonicalPhoneNumberCount
  };
}

export function planAuthIndexMigration(
  { states, values, collectionExists },
  { resumeInterrupted = false } = {}
) {
  const blockers = [];
  if (!collectionExists) blockers.push('User collection is missing.');
  if (states.username.state !== 'ready') {
    blockers.push('Existing username_1 index does not match the required unique index.');
  }

  if (resumeInterrupted) {
    if (!['missing', 'ready'].includes(states.email.state)) {
      blockers.push('Recovery requires the email index to be missing or already at the target definition.');
    }
    if (states.phoneNumber.state !== 'ready') {
      blockers.push('Recovery requires the exact phone_number_unique index to be present.');
    }
  } else {
    if (!['legacy', 'ready'].includes(states.email.state)) {
      blockers.push('Email index is missing or has an unexpected definition.');
    }
    if (!['missing', 'ready'].includes(states.phoneNumber.state)) {
      blockers.push('Phone index exists with an unexpected definition.');
    }
  }

  if (values.usernamesCaseInsensitiveDuplicates.length) blockers.push('Case-insensitive username duplicates exist.');
  if (values.nonCanonicalUsernameCount) blockers.push('Username values are not all canonical lowercase values.');
  if (values.emailArrayWithStringCount) {
    blockers.push('Array-valued email fields containing strings match the partial filter and must be resolved.');
  }
  if (values.emailsCaseInsensitiveDuplicates.length) blockers.push('Case-insensitive email duplicates exist.');
  if (values.emailIndexValueDuplicates.length) blockers.push('Email values conflict with the proposed partial unique index.');
  if (values.nonCanonicalEmailCount) blockers.push('Non-empty email values are not all canonical lowercase values.');
  if (values.phoneNumbersNormalizedDuplicates.length) blockers.push('Normalized phone number duplicates exist.');
  if (values.invalidPhoneNumberCount) blockers.push('Invalid phone number values exist.');
  if (values.nonCanonicalPhoneNumberCount) blockers.push('Phone number values are not all in normalized form.');

  const emailAction = states.email.state === 'legacy'
    ? 'replace legacy unique index'
    : states.email.state === 'missing' && resumeInterrupted
      ? 'create target partial unique index (interrupted migration recovery)'
      : states.email.state === 'ready'
        ? 'already at target'
        : 'blocked by unexpected state';
  const phoneAction = states.phoneNumber.state === 'missing'
    ? 'create unique partial index'
    : states.phoneNumber.state === 'ready'
      ? 'already at target'
      : 'blocked by unexpected state';

  return {
    blockers,
    recoveryApplicable: resumeInterrupted
      && states.phoneNumber.state === 'ready'
      && ['missing', 'ready'].includes(states.email.state),
    actions: [
      { index: 'username', action: 'preserve existing unique index' },
      { index: 'email', action: emailAction },
      { index: 'phoneNumber', action: phoneAction }
    ]
  };
}
