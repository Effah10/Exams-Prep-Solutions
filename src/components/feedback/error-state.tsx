import { Button } from "@/components/ui/button";
import { cn } from "@/utils/cn";

type ErrorStateProps = {
  title?: string;
  description?: string;
  onRetry?: () => void;
  className?: string;
};

export function ErrorState({
  title = "Something went wrong",
  description = "The page could not be loaded. Try again in a moment.",
  onRetry,
  className,
}: ErrorStateProps) {
  return (
    <div className={cn("mx-auto max-w-md px-4 py-16 text-center", className)}>
      <h1 className="text-xl font-semibold text-foreground">{title}</h1>
      <p className="mt-2 text-sm leading-6 text-muted">{description}</p>
      {onRetry ? (
        <div className="mt-6">
          <Button type="button" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : null}
    </div>
  );
}
