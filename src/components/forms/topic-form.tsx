"use client";

import { useActionState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, firstFieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { saveTopicAction } from "@/lib/content/actions";
import type { SubjectRecord, TopicRecord } from "@/lib/content/queries";
import type { ContentFormState } from "@/lib/validators/content";

const initialState: ContentFormState = {};

export function TopicForm({
  topic,
  subjects,
  defaultSubjectId,
}: {
  topic?: TopicRecord;
  subjects: SubjectRecord[];
  defaultSubjectId?: string;
}) {
  const [state, formAction, pending] = useActionState(saveTopicAction, initialState);

  return (
    <form action={formAction} className="space-y-4">
      {topic ? <input type="hidden" name="id" value={topic.id} /> : null}
      {state.error ? <Alert variant="error">{state.error}</Alert> : null}
      <Field id="subjectId" label="Subject" error={firstFieldError(state.fieldErrors, "subjectId")}>
        <Select id="subjectId" name="subjectId" required defaultValue={topic?.subjectId ?? defaultSubjectId ?? ""}>
          <option value="">Select subject</option>
          {subjects.map((subject) => (
            <option key={subject.id} value={subject.id}>
              {subject.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="name" label="Topic name" error={firstFieldError(state.fieldErrors, "name")}>
        <Input id="name" name="name" required defaultValue={topic?.name} />
      </Field>
      <Field id="syllabusReference" label="Syllabus reference" hint="Optional.">
        <Input id="syllabusReference" name="syllabusReference" defaultValue={topic?.syllabusReference ?? ""} />
      </Field>
      <Field id="description" label="Short description" hint="Optional.">
        <Textarea id="description" name="description" rows={3} className="min-h-24" defaultValue={topic?.description ?? ""} />
      </Field>
      <Field id="displayOrder" label="Display order">
        <Input id="displayOrder" name="displayOrder" type="number" min={0} defaultValue={topic?.displayOrder ?? 0} />
      </Field>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="isActive" defaultChecked={topic?.isActive ?? true} className="size-4 accent-sea-blue" />
        Active
      </label>
      <Button type="submit" pending={pending}>
        {topic ? "Save topic" : "Create topic"}
      </Button>
    </form>
  );
}
