import { Button } from "@/components/ui/button";
import { publicRoutes } from "@/lib/constants/routes";

type AccessDeniedProps = {
  title?: string;
  description?: string;
  homeHref?: string;
  homeLabel?: string;
};

export function AccessDenied({
  title = "Access denied",
  description = "You do not have permission to view this page.",
  homeHref = publicRoutes.home,
  homeLabel = "Back to home",
}: AccessDeniedProps) {
  return (
    <div className="mx-auto max-w-md px-4 py-16 text-center">
      <h1 className="text-xl font-semibold text-foreground">{title}</h1>
      <p className="mt-2 text-sm leading-6 text-muted">{description}</p>
      <div className="mt-6">
        <Button href={homeHref}>{homeLabel}</Button>
      </div>
    </div>
  );
}
