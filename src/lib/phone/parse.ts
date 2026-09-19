import parsePhoneNumberFromString, {
  AsYouType,
  getCountryCallingCode,
  isSupportedCountry,
  type CountryCode,
  type PhoneNumber,
} from "libphonenumber-js";

export type CallingCountry = CountryCode;

export const DEFAULT_PHONE_COUNTRY: CallingCountry = "GH";

export const PRIORITY_CALLING_COUNTRIES = ["GH", "NG", "SL", "GM", "LR"] as const;

export type PhoneParseResult =
  | {
      ok: true;
      e164: string;
      country: CallingCountry;
      national: string;
    }
  | {
      ok: false;
      code: "phoneRequired" | "phoneInvalid";
    };

const SEPARATORS = /[\s().\-/]/g;

export function isCallingCountry(value: string | null | undefined): value is CallingCountry {
  return Boolean(value && isSupportedCountry(value));
}

export function callingCodeFor(country: CallingCountry) {
  return String(getCountryCallingCode(country));
}

export function formatCallingCodeTrigger(country: CallingCountry) {
  return `${country} +${callingCodeFor(country)}`;
}

function compactNumber(value: string) {
  return value.trim().replace(SEPARATORS, "");
}

function toInternationalInput(value: string) {
  const compact = compactNumber(value);
  if (compact.startsWith("00")) {
    return `+${compact.slice(2)}`;
  }

  return compact.startsWith("+") ? compact : null;
}

function looksInternational(value: string) {
  return toInternationalInput(value) !== null;
}

function parseStrict(text: string, defaultCountry?: CallingCountry) {
  return parsePhoneNumberFromString(
    text,
    defaultCountry ? { defaultCountry, extract: false } : { extract: false },
  );
}

function resolveCountry(parsed: PhoneNumber, selected?: CallingCountry): CallingCountry | undefined {
  if (parsed.country) {
    return parsed.country;
  }

  const possible = parsed.getPossibleCountries();
  if (possible.length === 1) {
    return possible[0];
  }

  if (
    selected &&
    parsed.countryCallingCode === getCountryCallingCode(selected) &&
    (possible.length === 0 || possible.includes(selected))
  ) {
    return selected;
  }

  return undefined;
}

function success(parsed: PhoneNumber, selected?: CallingCountry): PhoneParseResult {
  const country = resolveCountry(parsed, selected);
  if (!country || !parsed.isValid()) {
    return { ok: false, code: "phoneInvalid" };
  }

  return {
    ok: true,
    e164: parsed.number,
    country,
    national: parsed.formatNational(),
  };
}

export function parseRegisterPhone(
  input: string,
  selectedCountry?: string | null,
): PhoneParseResult {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, code: "phoneRequired" };
  }

  const selected = isCallingCountry(selectedCountry) ? selectedCountry : undefined;
  const international = toInternationalInput(trimmed);

  if (international) {
    const parsed = parseStrict(international) ?? (selected ? parseStrict(trimmed, selected) : undefined);
    if (!parsed) {
      return { ok: false, code: "phoneInvalid" };
    }

    return success(parsed, selected);
  }

  if (!selected) {
    return { ok: false, code: "phoneInvalid" };
  }

  const parsed = parseStrict(trimmed, selected);
  if (!parsed) {
    return { ok: false, code: "phoneInvalid" };
  }

  return success(parsed, selected);
}

export function detectCallingCountry(input: string): CallingCountry | undefined {
  const international = toInternationalInput(input);
  if (!international || international === "+") {
    return undefined;
  }

  const typer = new AsYouType();
  typer.input(international);
  const country = typer.getCountry();
  return country && isCallingCountry(country) ? country : undefined;
}

export function looksLikeInternationalPhone(input: string) {
  return looksInternational(input);
}
