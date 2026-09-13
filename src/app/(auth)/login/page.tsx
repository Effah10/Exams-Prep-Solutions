import type { Metadata } from "next";
import Link from "next/link";

import { LoginForm } from "@/components/forms/login-form";
import { authRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Log in",
};

export default function LoginPage() {
  return (
    <>
      <h1 className="text-xl font-semibold text-foreground">Log in</h1>
      <p className="mt-2 text-sm text-muted">Access your student or admin account.</p>
      <div className="mt-6">
        <LoginForm />
      </div>
      <p className="mt-5 text-sm text-muted">
        New student?{" "}
        <Link href={authRoutes.register} className="font-medium text-sea-blue hover:underline">
          Start a free trial
        </Link>
      </p>
    </>
  );
}
