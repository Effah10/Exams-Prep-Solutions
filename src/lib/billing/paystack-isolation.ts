type TestTarget = "local" | "staging" | "production-test" | "blocked";

const loopback = new Set(["127.0.0.1", "localhost", "[::1]"]);
const productionHost = "examsprepsolutions.com";
const productionDatabase = "poykjcgbbjgbvzacyemm.supabase.co";

export function paystackTestTarget(appValue?: string, databaseValue?: string, stagingValue?: string, productionTestEnabled = false): TestTarget {
  try {
    const app = new URL(appValue ?? "");
    const database = new URL(databaseValue ?? "");
    if (loopback.has(app.hostname) && loopback.has(database.hostname)) return "local";
    if (app.origin === "https://" + productionHost && database.origin === "https://" + productionDatabase) {
      return productionTestEnabled ? "production-test" : "blocked";
    }
    if (app.protocol !== "https:" || app.hostname === productionHost || app.hostname === `www.${productionHost}` ||
        database.protocol !== "https:" || database.hostname === productionDatabase || !stagingValue) return "blocked";
    const staging = new URL(stagingValue);
    return database.origin === staging.origin ? "staging" : "blocked";
  } catch {
    return "blocked";
  }
}

export function isPaystackTestAccountAllowed(target: TestTarget, email?: string | null, allowlist = "") {
  if (target === "local") return true;
  const normalized = email?.trim().toLowerCase();
  return (target === "staging" || target === "production-test") && !!normalized &&
    allowlist.split(",").some((value) => value.trim().toLowerCase() === normalized);
}
