import "server-only";

export async function requireUser(): Promise<never> {
  throw new Error("requireUser will be implemented in the authentication stage.");
}
