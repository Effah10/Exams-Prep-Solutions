/**
 * Chosen password composition for new passwords.
 * Supabase Auth's bcrypt ceiling is 72 bytes (Go len), not 72 characters.
 * Hosted Auth settings are not changed from here.
 */
export const PASSWORD_MIN_CHARACTERS = 12;
export const PASSWORD_AUTH_MAX_BYTES = 72;
export const PASSWORD_UPPERCASE = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const PASSWORD_LOWERCASE = "abcdefghijklmnopqrstuvwxyz";
export const PASSWORD_DIGITS = "0123456789";
/** The symbol set named by Supabase Auth's password documentation. */
export const PASSWORD_SYMBOLS = "!@#$%^&*()_+-=[]{};'\\:\"|<>?,./`~";

export type PasswordRequirementStatus = {
  minLength: boolean;
  uppercase: boolean;
  lowercase: boolean;
  digit: boolean;
  symbol: boolean;
  withinAuthBytes: boolean;
  matches: boolean;
};

export function passwordCharacterLength(password: string) {
  return Array.from(password).length;
}

export function passwordUtf8Bytes(password: string) {
  return new TextEncoder().encode(password).length;
}

function containsAny(value: string, characters: string) {
  for (const character of characters) {
    if (value.includes(character)) return true;
  }
  return false;
}

export function passwordMeetsComposition(password: string) {
  return (
    passwordCharacterLength(password) >= PASSWORD_MIN_CHARACTERS &&
    containsAny(password, PASSWORD_UPPERCASE) &&
    containsAny(password, PASSWORD_LOWERCASE) &&
    containsAny(password, PASSWORD_DIGITS) &&
    containsAny(password, PASSWORD_SYMBOLS) &&
    passwordUtf8Bytes(password) <= PASSWORD_AUTH_MAX_BYTES
  );
}

export function passwordRequirementStatus(password: string, confirmPassword: string): PasswordRequirementStatus {
  const minLength = passwordCharacterLength(password) >= PASSWORD_MIN_CHARACTERS;
  const uppercase = containsAny(password, PASSWORD_UPPERCASE);
  const lowercase = containsAny(password, PASSWORD_LOWERCASE);
  const digit = containsAny(password, PASSWORD_DIGITS);
  const symbol = containsAny(password, PASSWORD_SYMBOLS);
  const withinAuthBytes = passwordUtf8Bytes(password) <= PASSWORD_AUTH_MAX_BYTES;
  const valid = minLength && uppercase && lowercase && digit && symbol && withinAuthBytes;
  return {
    minLength,
    uppercase,
    lowercase,
    digit,
    symbol,
    withinAuthBytes,
    matches: valid && confirmPassword.length > 0 && password === confirmPassword,
  };
}
