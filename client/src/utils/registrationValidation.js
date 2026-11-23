export function normalizePhoneNumber(value) {
  const compact = value.trim().replace(/[\s().-]/g, '');
  const normalized = compact.startsWith('00') ? `+${compact.slice(2)}` : compact;
  return /^\+[1-9]\d{7,14}$/.test(normalized) ? normalized : null;
}

export function validateRegistration({ phoneNumber, username, password, confirmPassword }) {
  const errors = {};
  if (!normalizePhoneNumber(phoneNumber)) {
    errors.phoneNumber = 'Enter a valid phone number with its country code, such as +14155552671.';
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,29}$/.test(username.trim())) {
    errors.username = 'Use 3–30 letters, numbers, dots, underscores or hyphens; start with a letter or number.';
  }
  if (password.length < 12) errors.password = 'Password must be at least 12 characters.';
  else if (password.length > 200) errors.password = 'Password cannot be longer than 200 characters.';
  if (!confirmPassword) errors.confirmPassword = 'Please confirm your password.';
  else if (confirmPassword !== password) errors.confirmPassword = 'Passwords do not match.';
  return errors;
}
