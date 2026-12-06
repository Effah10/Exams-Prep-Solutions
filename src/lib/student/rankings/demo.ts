import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { RankingDemoEntry } from "./types";

export type RankingDemoBundle = {
  enabled: boolean;
  entries: RankingDemoEntry[];
};

function parseDemoEntry(value: unknown): RankingDemoEntry | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" ? row.id : null;
  const displayName = typeof row.display_name === "string" ? row.display_name.trim() : "";
  const score = typeof row.score === "number" ? row.score : Number(row.score);
  const periodKey = typeof row.period_key === "string" ? row.period_key.trim() : "all";
  const sortOrder = typeof row.sort_order === "number" ? row.sort_order : Number(row.sort_order);
  if (!id || !displayName || !Number.isFinite(score) || score < 0 || score > 100) return null;
  return {
    id,
    displayName: displayName.slice(0, 40),
    score,
    periodKey: periodKey || "all",
    sortOrder: Number.isFinite(sortOrder) ? sortOrder : 0,
  };
}

export async function loadRankingDemoBundle(): Promise<RankingDemoBundle> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data: enabledValue, error: enabledError } = await supabase.rpc("ranking_demo_enabled");
    if (enabledError) return { enabled: false, entries: [] };

    const enabled = enabledValue === true;
    if (!enabled) return { enabled: false, entries: [] };

    const { data: rows, error: entriesError } = await supabase
      .from("ranking_demo_entries")
      .select("id, display_name, score, period_key, sort_order")
      .order("sort_order", { ascending: true });

    if (entriesError || !rows) return { enabled: true, entries: [] };

    const entries = rows.flatMap((row) => {
      const parsed = parseDemoEntry(row);
      return parsed ? [parsed] : [];
    });
    return { enabled: true, entries };
  } catch {
    return { enabled: false, entries: [] };
  }
}

export async function loadRankingDemoEnabledOnly(): Promise<boolean> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("ranking_demo_enabled");
    if (error) return false;
    return data === true;
  } catch {
    return false;
  }
}