const VALIDATION_CODES = [
  "email",
  "passwordRequired",
  "passwordMin",
  "passwordUpper",
  "passwordLower",
  "passwordDigit",
  "passwordSymbol",
  "passwordMax",
  "fullName",
  "nameTooLong",
  "phoneRequired",
  "phoneInvalid",
  "country",
  "candidateType",
  "schoolName",
  "schoolTooLong",
  "confirmPassword",
  "passwordMismatch",
  "contactName",
  "contactMessage",
  "contactMessageMax",
  "contactTopic",
  "contactRefTooLong",
  "subjectName",
  "selectSubject",
  "selectTopic",
  "topicName",
  "optionText",
  "markingPoint",
  "marksPositive",
  "questionText",
  "minOptions",
  "oneCorrect",
  "modelAnswer",
  "minPoints",
] as const;

export type ValidationCode = (typeof VALIDATION_CODES)[number];

const known = new Set<string>(VALIDATION_CODES);

export function isValidationCode(value: string | undefined): value is ValidationCode {
  return Boolean(value && known.has(value));
}
