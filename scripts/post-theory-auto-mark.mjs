// One invocation per minute. The application owns all job leases and retries.
const secret = process.env.THEORY_AUTO_MARK_SECRET?.trim()
const url = process.env.NEXT_PUBLIC_APP_URL
try {
  if (!secret || !url) throw new Error()
  const base = new URL(url)
  const loopback = base.protocol === "http:" && ["localhost", "127.0.0.1"].includes(base.hostname)
  if (base.username || base.password || (base.protocol !== "https:" && !loopback)) throw new Error()
  const response = await fetch(new URL("/api/internal/theory-auto-mark", base), {
    method: "POST",
    headers: { "x-theory-auto-secret": secret },
    redirect: "error",
    signal: AbortSignal.timeout(58000),
  })
  if (!response.ok) {
    console.error("Theory worker HTTP", response.status)
    process.exitCode = 1
  } else {
    const { claimed, enabled } = await response.json()
    if (!Number.isSafeInteger(claimed) || claimed < 0 || typeof enabled !== "boolean") throw new Error()
    console.log("Theory worker enabled=%s claimed=%d", enabled, claimed)
  }
} catch (error) {
  console.error(error?.name === "TimeoutError" ? "Theory worker timeout" : "Check worker configuration, connectivity and response")
  process.exitCode = 1
}
