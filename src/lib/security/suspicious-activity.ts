import "server-only";

export type SuspiciousActivityEvent = {
  userId?: string;
  eventType: string;
  severity: "low" | "medium" | "high";
  metadata?: Record<string, unknown>;
};

export async function recordSuspiciousActivity(
  event: SuspiciousActivityEvent,
): Promise<void> {
  void event;
  throw new Error("Suspicious activity logging will be implemented with the security stage.");
}
