import type { ReactNode } from "react";

import { AuthHashCatcher } from "@/components/auth/auth-hash-catcher";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <AuthHashCatcher />
      {children}
    </>
  );
}
