/** Pure helpers mirroring migration 052 streak and weekly-day rules. */

export function computeStreaks(days: string[], today: string) {
  const sorted = [...new Set(days)].sort();
  if (sorted.length === 0) {
    return { currentStreak: 0, bestStreak: 0 };
  }

  let best = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = new Date(`${sorted[i - 1]}T00:00:00Z`);
    const cur = new Date(`${sorted[i]}T00:00:00Z`);
    const diff = (cur.getTime() - prev.getTime()) / 86_400_000;
    run = diff === 1 ? run + 1 : 1;
    if (run > best) best = run;
  }

  const latest = sorted[sorted.length - 1]!;
  const todayDate = new Date(`${today}T00:00:00Z`);
  const latestDate = new Date(`${latest}T00:00:00Z`);
  const gap = (todayDate.getTime() - latestDate.getTime()) / 86_400_000;
  if (gap !== 0 && gap !== 1) {
    return { currentStreak: 0, bestStreak: best };
  }

  let current = 1;
  for (let i = sorted.length - 2; i >= 0; i -= 1) {
    const later = new Date(`${sorted[i + 1]}T00:00:00Z`);
    const earlier = new Date(`${sorted[i]}T00:00:00Z`);
    if ((later.getTime() - earlier.getTime()) / 86_400_000 === 1) {
      current += 1;
    } else {
      break;
    }
  }
  return { currentStreak: current, bestStreak: best };
}

export function weekStartMonday(isoDay: string) {
  const date = new Date(`${isoDay}T00:00:00Z`);
  const day = date.getUTCDay(); // 0 Sun … 6 Sat
  const offset = day === 0 ? 6 : day - 1;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
}

export function weeklyDaysMet(days: string[], weekStart: string) {
  const end = new Date(`${weekStart}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 7);
  const endIso = end.toISOString().slice(0, 10);
  return new Set(days.filter((day) => day >= weekStart && day < endIso)).size;
}

export function weeklyGoalProgress(daysMet: number, target = 5) {
  if (target <= 0) return 0;
  return Math.min(1, daysMet / target);
}
