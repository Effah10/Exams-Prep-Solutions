import type { ReactNode } from "react";

import { AuthHashCatcher } from "@/components/auth/auth-hash-catcher";
import { AuthShell } from "@/components/layouts/auth-shell";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <AuthShell>
      <AuthHashCatcher />
      {children}
    </AuthShell>
  );
}
