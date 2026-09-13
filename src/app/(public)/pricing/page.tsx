import type { Metadata } from "next";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { appConfig } from "@/lib/config";
import { authRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Pricing",
};

export default function PricingPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-semibold text-foreground">Pricing</h1>
      <p className="mt-3 text-sm leading-6 text-muted">
        Students begin with a {appConfig.trialDays}-day trial. Paid plans will
        control subject access, mock exams, retakes and daily AI limits.
      </p>
      <Card className="mt-6">
        <h2 className="text-lg font-semibold text-foreground">Trial first, plans next</h2>
        <p className="mt-2 text-sm leading-6 text-muted">
          Plan names and prices will be stored in the database during the
          subscriptions stage. This page does not invent commercial prices
          before those records exist.
        </p>
        <div className="mt-5">
          <Button href={authRoutes.register}>Start free trial</Button>
        </div>
      </Card>
    </div>
  );
}
