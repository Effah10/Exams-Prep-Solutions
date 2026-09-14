import type { Metadata } from "next";

import { EmptyState } from "@/components/feedback/empty-state";
import { Card } from "@/components/ui/card";
import { requireStudent } from "@/lib/auth/require-student";
import { studentRoutes } from "@/lib/constants/routes";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Student dashboard",
};

export default async function StudentDashboardPage() {
  const { profile, user } = await requireStudent();

  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm font-medium text-sea-blue">Student account</p>
        <h1 className="mt-1 text-2xl font-semibold text-foreground">Hello, {profile.fullName}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          You are signed in as {user.email}. Practice, mock exams and progress
          tracking will appear here after content is published. No sample scores
          are shown.
        </p>
      </div>
      <Card>
        <h2 className="text-base font-semibold text-foreground">Account</h2>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted">Role</dt>
            <dd className="mt-1 font-medium capitalize">{profile.role}</dd>
          </div>
          <div>
            <dt className="text-muted">Country</dt>
            <dd className="mt-1 font-medium">{profile.countryCode}</dd>
          </div>
          <div>
            <dt className="text-muted">Candidate type</dt>
            <dd className="mt-1 font-medium capitalize">{profile.candidateType ?? "Not set"}</dd>
          </div>
          <div>
            <dt className="text-muted">Phone</dt>
            <dd className="mt-1 font-medium">{profile.phone ?? "Not set"}</dd>
          </div>
        </dl>
        <div className="mt-5">
          <Button href={studentRoutes.settings} variant="secondary">
            Update profile
          </Button>
        </div>
      </Card>
      <EmptyState
        title="Learning tools are not connected yet"
        description="Subjects, CBT mocks and AI support will be added in later stages. Your account and profile are ready."
      />
    </div>
  );
}
