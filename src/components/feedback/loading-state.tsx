import { BrandSpinner } from "@/components/public/brand-spinner";
import { cn } from "@/utils/cn";

type LoadingStateProps = {
  brandName: string;
  tagline: string;
  className?: string;
  /** Full-viewport overlay (route transitions). Inline centres within the parent. */
  fullScreen?: boolean;
};

/**
 * Default branded loader — same motif as the homepage intro.
 * Use this for route `loading.tsx` and Suspense fallbacks instead of a bare CSS spinner.
 */
export function LoadingState({
  brandName,
  tagline,
  className,
  fullScreen = true,
}: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={brandName}
      className={cn(
        "flex flex-col items-center justify-center gap-4 bg-[#f6f1e8] p-6",
        fullScreen ? "fixed inset-0 z-[100]" : "min-h-[12rem] w-full py-16",
        className,
      )}
    >
      <BrandSpinner size="lg" eager />
      <div className="flex flex-col items-center gap-1.5 text-center">
        <p className="m-0 text-xl font-extrabold tracking-tight text-[#01357b] sm:text-2xl">
          {brandName}
        </p>
        <p className="m-0 text-sm font-semibold text-[#5b7a9c]">{tagline}</p>
      </div>
    </div>
  );
}
