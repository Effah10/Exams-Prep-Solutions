/** Compare import row versions without rounding PostgreSQL microseconds away. */

const STAMP = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(?:Z|([+-])(\d{2})(?::?(\d{2}))?)?$/;

/** Microseconds since the Unix epoch, or null when the text is not a timestamp. */
export function importStampMicros(value: string): bigint | null {
  const match = value.trim().match(STAMP);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, fraction = "", sign = "+", offHours = "0", offMinutes = "0"] = match;
  const utc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
  if (Number.isNaN(utc)) return null;
  const offsetMinutes = (sign === "-" ? -1 : 1) * (Number(offHours) * 60 + Number(offMinutes));
  const digits = `${fraction}000000`.slice(0, 6);
  const millis = utc - offsetMinutes * 60_000 + Number(digits.slice(0, 3));
  return BigInt(millis) * BigInt(1000) + BigInt(digits.slice(3));
}

/** Negative when left is older, positive when left is newer, zero when they are the same instant. */
export function compareImportStamps(left: string, right: string): number | null {
  const a = importStampMicros(left);
  const b = importStampMicros(right);
  if (a == null || b == null) return null;
  return a < b ? -1 : a > b ? 1 : 0;
}
