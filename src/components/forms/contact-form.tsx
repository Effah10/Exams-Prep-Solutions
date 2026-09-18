"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function ContactForm() {
  const t = useTranslations("public.contact");

  return (
    <form className="space-y-4" aria-describedby="contact-foundation-note">
      <div>
        <Label htmlFor="name">{t("name")}</Label>
        <Input id="name" name="name" type="text" autoComplete="name" required disabled />
      </div>
      <div>
        <Label htmlFor="email">{t("email")}</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required disabled />
      </div>
      <div>
        <Label htmlFor="message">{t("message")}</Label>
        <Textarea id="message" name="message" required disabled />
      </div>
      <Button type="submit" disabled>
        {t("send")}
      </Button>
      <p id="contact-foundation-note" className="text-sm leading-6 text-muted">
        {t("placeholderNote")}
      </p>
    </form>
  );
}
