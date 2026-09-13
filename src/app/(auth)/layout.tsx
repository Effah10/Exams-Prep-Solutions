import type { ReactNode } from "react";

import { BrandMark } from "@/components/layouts/brand-mark";
import { publicRoutes } from "@/lib/constants/routes";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col bg-background">
      <header className="px-4 py-5">
        <BrandMark href={publicRoutes.home} />
      </header>
      <main id="main-content" tabIndex={-1} className="flex flex-1 items-start justify-center px-4 pb-12">
        <div className="w-full max-w-md rounded-xl border border-border bg-white p-6 shadow-sm">
          {children}
        </div>
      </main>
    </div>
  );
}
