import type { ReactNode } from "react";

import { StudentNav } from "@/components/layouts/student-nav";
import { requireStudent } from "@/lib/auth/require-student";

export const dynamic = "force-dynamic";

export default async function StudentLayout({ children }: { children: ReactNode }) {
  const { profile } = await requireStudent();

  return (
    <div className="flex min-h-full flex-col bg-background">
      <StudentNav fullName={profile.fullName} />
      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-24 lg:pb-8">
        {children}
      </main>
    </div>
  );
}
