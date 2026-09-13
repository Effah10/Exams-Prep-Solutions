export type RateLimitResult = {
  success: boolean;
  remaining: number;
  resetAt: Date;
};

export async function checkRateLimit(key: string): Promise<RateLimitResult> {
  void key;
  throw new Error("Rate limiting will be implemented with the security stage.");
}
