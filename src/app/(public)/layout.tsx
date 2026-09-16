import type { ReactNode } from "react";

import { AuthHashCatcher } from "@/components/auth/auth-hash-catcher";
import { PublicFooter } from "@/components/layouts/public-footer";
import { PublicHeader } from "@/components/layouts/public-header";
import chrome from "@/components/layouts/public-site.module.css";
import { getPostAuthPath } from "@/lib/auth/safe-redirect";
import { getOptionalAuth } from "@/lib/auth/require-user";
import { cn } from "@/utils/cn";

export default async function PublicLayout({ children }: { children: ReactNode }) {
  const auth = await getOptionalAuth();
  const dashboardHref = auth?.profile.isActive ? getPostAuthPath(auth.profile.role) : undefined;

  return (
    <div className={cn("brand-scope", chrome.shell)}>
      <AuthHashCatcher />
      <PublicHeader dashboardHref={dashboardHref} />
      <main id="main-content" tabIndex={-1} className="min-w-0 flex-1">
        {children}
      </main>
      <PublicFooter />
    </div>
  );
}
