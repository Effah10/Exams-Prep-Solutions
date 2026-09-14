import type { ReactNode } from "react";

import { AuthHashCatcher } from "@/components/auth/auth-hash-catcher";
import { BrandMark } from "@/components/layouts/brand-mark";
import { publicRoutes } from "@/lib/constants/routes";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col bg-[linear-gradient(180deg,#eef6f4_0%,#f4f8f7_28%,#f4f8f7_100%)]">
      <AuthHashCatcher />
      <header className="px-4 py-5">
        <BrandMark href={publicRoutes.home} />
      </header>
      <main id="main-content" tabIndex={-1} className="flex flex-1 items-start justify-center px-4 pb-12">
        <div className="w-full max-w-md overflow-hidden rounded-xl border border-border bg-white shadow-[0_1px_2px_rgba(18,49,58,0.06)]">
          <div className="h-1 bg-sea-blue" aria-hidden="true" />
          <div className="p-6">{children}</div>
        </div>
      </main>
    </div>
  );
}
