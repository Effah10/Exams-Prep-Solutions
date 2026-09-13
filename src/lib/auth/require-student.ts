import "server-only";

export async function requireStudent(): Promise<never> {
  throw new Error("requireStudent will be implemented in the authentication stage.");
}
