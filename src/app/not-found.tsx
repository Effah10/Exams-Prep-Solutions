import { Button } from "@/components/ui/button";
import { publicRoutes } from "@/lib/constants/routes";

export default function NotFound() {
  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-md px-4 py-16 text-center">
      <h1 className="text-xl font-semibold text-foreground">Page not found</h1>
      <p className="mt-2 text-sm leading-6 text-muted">
        This route is not part of the current foundation.
      </p>
      <div className="mt-6">
        <Button href={publicRoutes.home}>Back to home</Button>
      </div>
    </main>
  );
}
