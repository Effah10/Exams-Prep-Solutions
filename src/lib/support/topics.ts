export const CONTACT_TOPICS = [
  "general",
  "account",
  "subjects",
  "plans",
  "technical",
  "correction",
] as const;

export type ContactTopic = (typeof CONTACT_TOPICS)[number];

export function isContactTopic(value: string): value is ContactTopic {
  return (CONTACT_TOPICS as readonly string[]).includes(value);
}

export function topicNeedsTransactionReference(topic: ContactTopic) {
  return topic === "plans";
}

export function topicNeedsPageReference(topic: ContactTopic) {
  return topic === "technical" || topic === "correction";
}
