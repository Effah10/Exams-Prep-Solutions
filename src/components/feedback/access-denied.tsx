import { Button } from "@/components/ui/button";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";

type AccessDeniedProps = {
  title?: string;
  description?: string;
};

export function AccessDenied({
  title = "Access denied",
  description = "You do not have permission to view this page.",
}: AccessDeniedProps) {
  return (
    <div className="mx-auto max-w-md px-4 py-16 text-center">
      <h1 className="text-xl font-semibold text-foreground">{title}</h1>
      <p className="mt-2 text-sm leading-6 text-muted">{description}</p>
      <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
        <Button href={publicRoutes.home} variant="secondary">
          Back to home
        </Button>
        <Button href={authRoutes.login}>Log in</Button>
      </div>
    </div>
  );
}
