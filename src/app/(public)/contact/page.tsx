import type { Metadata } from "next";

import { ContactForm } from "@/components/forms/contact-form";
import { Card } from "@/components/ui/card";
import { appConfig } from "@/lib/config";

export const metadata: Metadata = {
  title: "Contact",
};

export default function ContactPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-semibold text-foreground">Contact</h1>
      <p className="mt-3 text-sm leading-6 text-muted">
        Use this page for platform enquiries. Support tickets for signed-in
        students will be added later.
      </p>
      <Card className="mt-6">
        <p className="text-sm font-medium text-foreground">{appConfig.organisation}</p>
        <p className="mt-1 text-sm text-muted">{appConfig.address}</p>
        <div className="mt-6">
          <ContactForm />
        </div>
      </Card>
    </div>
  );
}
