import { cn } from "@/utils/cn";

const styles = {
  draft: "bg-slate-100 text-slate-700",
  published: "bg-success-soft text-success",
  archived: "bg-sea-blue-soft text-sea-blue-dark",
  active: "bg-success-soft text-success",
  inactive: "bg-danger-soft text-danger",
} as const;

export function StatusBadge({
  value,
}: {
  value: keyof typeof styles;
}) {
  return (
    <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium capitalize", styles[value])}>
      {value}
    </span>
  );
}
