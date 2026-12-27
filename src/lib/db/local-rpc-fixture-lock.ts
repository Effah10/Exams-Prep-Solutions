type SqlClient = {
  query: (sql: string, params?: unknown[]) => Promise<unknown>;
};

/** Serialises local RPC fixtures that publish papers or write import/question rows. */
export async function lockLocalRpcFixture(client: SqlClient) {
  await client.query("select pg_advisory_xact_lock(87234150)");
}
