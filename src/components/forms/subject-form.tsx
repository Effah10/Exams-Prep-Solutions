"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import { saveSubjectAction } from "@/lib/content/actions";
import type { SubjectRecord } from "@/lib/content/queries";
import type { ContentFormState } from "@/lib/validators/content";

const initialState: ContentFormState = {};

export function SubjectForm({ subject }: { subject?: SubjectRecord }) {
  const [state, formAction, pending] = useActionState(saveSubjectAction, initialState);
  const t = useTranslations("content");
  const tCommon = useTranslations("common");
  const messages = useCodedMessages();

  return (
    <form action={formAction} className="space-y-4">
      {subject ? <input type="hidden" name="id" value={subject.id} /> : null}
      {state.error ? <Alert variant="error">{messages.error(state.error)}</Alert> : null}
      <Field id="name" label={t("subjectName")} error={messages.field(state.fieldErrors, "name")}>
        <Input id="name" name="name" required defaultValue={subject?.name} />
      </Field>
      <Field id="description" label={t("shortDescription")} hint={tCommon("optional")}>
        <Textarea id="description" name="description" rows={3} className="min-h-24" defaultValue={subject?.description ?? ""} />
      </Field>
      <Field id="displayOrder" label={t("displayOrder")} hint={t("displayOrderHint")}>
        <Input id="displayOrder" name="displayOrder" type="number" min={0} defaultValue={subject?.displayOrder ?? 0} />
      </Field>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="isCore" defaultChecked={subject?.isCore ?? true} className="size-4 accent-sea-blue" />
        {t("coreSubject")}
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="isActive" defaultChecked={subject?.isActive ?? true} className="size-4 accent-sea-blue" />
        {t("active")}
      </label>
      <Button type="submit" pending={pending} pendingLabel={messages.pleaseWait}>
        {subject ? t("saveSubject") : t("createSubject")}
      </Button>
    </form>
  );
}
