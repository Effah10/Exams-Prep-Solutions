import type { Metadata } from "next";

import { ProfileForm } from "@/components/forms/profile-form";
import { Card } from "@/components/ui/card";
import { requireStudent } from "@/lib/auth/require-student";

export const metadata: Metadata = {
  title: "Settings",
};

export default async function StudentSettingsPage() {
  const { profile, user } = await requireStudent();

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Settings</h1>
        <p className="mt-2 text-sm leading-6 text-muted">
          Update the details on your student profile. Your email is {user.email} and
          cannot be changed here.
        </p>
      </div>
      <Card>
        <ProfileForm profile={profile} />
      </Card>
    </div>
  );
}
