const PHONE_NUMBER_PATTERN = /^\+[1-9]\d{7,14}$/;

export function normalizePhoneNumber(value) {
  if (typeof value !== 'string') throw new TypeError('Enter a valid phone number with its country code.');

  const compact = value.trim().replace(/[\s().-]/g, '');
  const normalized = compact.startsWith('00') ? `+${compact.slice(2)}` : compact;
  if (!PHONE_NUMBER_PATTERN.test(normalized)) {
    throw new TypeError('Enter a valid phone number with its country code, such as +14155552671.');
  }
  return normalized;
}

export function normalizeUsername(value) {
  return value.trim().toLowerCase();
}
