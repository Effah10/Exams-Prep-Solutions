export function extendAccessWindow(
  currentPeriodEndsAt: string,
  orderedPeriods: { starts_at: string; expires_at: string }[],
) {
  let expiresAt = currentPeriodEndsAt;
  const upcoming = [];
  for (const period of orderedPeriods) {
    if (Date.parse(period.starts_at) > Date.parse(expiresAt)) break;
    if (Date.parse(period.expires_at) <= Date.parse(expiresAt)) continue;
    expiresAt = period.expires_at;
    upcoming.push({ startsAt: period.starts_at, expiresAt: period.expires_at });
  }
  return { currentPeriodEndsAt, expiresAt, upcoming };
}
