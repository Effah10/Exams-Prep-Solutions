import { cn } from "@/utils/cn";

type LoadingStateProps = {
  label?: string;
  className?: string;
};

export function LoadingState({ label = "Loading", className }: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn("flex flex-col items-center justify-center gap-3 py-16 text-muted", className)}
    >
      <span className="h-8 w-8 animate-spin rounded-full border-2 border-border border-t-sea-blue" />
      <p className="text-sm">{label}</p>
    </div>
  );
}
