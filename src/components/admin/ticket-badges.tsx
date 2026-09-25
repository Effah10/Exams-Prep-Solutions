import { cn } from "@/utils/cn";

const statusStyles = {
  open: "bg-sky-100 text-sky-800",
  in_progress: "bg-indigo-100 text-indigo-800",
  waiting: "bg-amber-100 text-amber-900",
  resolved: "bg-success-soft text-success",
  closed: "bg-slate-100 text-slate-700",
} as const;

const priorityStyles = {
  low: "bg-slate-100 text-slate-700",
  medium: "bg-sea-blue-soft text-sea-blue-dark",
  high: "bg-danger-soft text-danger",
} as const;

export function TicketStatusBadge({
  status,
  label,
}: {
  status: keyof typeof statusStyles;
  label: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold",
        statusStyles[status],
      )}
    >
      {label}
    </span>
  );
}

export function TicketPriorityBadge({
  priority,
  label,
}: {
  priority: keyof typeof priorityStyles;
  label: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold",
        priorityStyles[priority],
      )}
    >
      {label}
    </span>
  );
}
