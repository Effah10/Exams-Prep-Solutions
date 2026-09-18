"use client";

import { useTranslations } from "next-intl";

import { firstFieldError } from "@/components/ui/field";
import { isErrorMessageCode } from "@/i18n/error-codes";
import { isValidationCode } from "@/i18n/validation-codes";

export function useCodedMessages() {
  const tErrors = useTranslations("errors");
  const tValidation = useTranslations("validation");
  const tCommon = useTranslations("common");

  return {
    pleaseWait: tCommon("pleaseWait"),
    error(code?: string) {
      if (!code) {
        return undefined;
      }

      return isErrorMessageCode(code) ? tErrors(code) : tErrors("unknown");
    },
    field(fieldErrors: Record<string, string[] | undefined> | undefined, name: string) {
      const raw = firstFieldError(fieldErrors, name);
      if (!raw) {
        return undefined;
      }

      return isValidationCode(raw) ? tValidation(raw) : raw;
    },
  };
}
