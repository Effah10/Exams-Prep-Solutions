import { TRIAL_DAYS } from "@/lib/billing/plans";

export const appConfig = {
  name: "Exam Preparation Solutions Platform",
  shortName: "EPS Platform",
  organisation: "TabTech Systems",
  description:
    "Mobile-first WASSCE exam preparation with CBT mocks, progress tracking and AI learning support.",
  address: "BL 930 Plover Street, AH-1124-3423",
  supportEmail: "support@examsprepsolutions.com",
  supportPhoneDisplay: "0557108588",
  supportPhoneTel: "+233557108588",
  websiteLabel: "examsprepsolutions.com",
  websiteUrl: "https://examsprepsolutions.com",
  trialDays: TRIAL_DAYS,
  brandPlaceholder: {
    label: "EPS",
    note: "Temporary brand mark. Replace when the official logo is supplied.",
  },
} as const;
