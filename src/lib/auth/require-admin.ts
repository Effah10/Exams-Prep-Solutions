import "server-only";

export async function requireAdmin(): Promise<never> {
  throw new Error("requireAdmin will be implemented in the authentication stage.");
}
