import { z } from "zod";

export const subjectSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2, "subjectName").max(80),
  description: z.string().trim().max(400).optional(),
  displayOrder: z.coerce.number().int().min(0).max(1000),
  isCore: z.boolean().default(true),
  isActive: z.boolean().default(true),
});

export const topicSchema = z.object({
  id: z.string().uuid().optional(),
  subjectId: z.string().uuid("selectSubject"),
  name: z.string().trim().min(2, "topicName").max(120),
  description: z.string().trim().max(400).optional(),
  syllabusReference: z.string().trim().max(80).optional(),
  displayOrder: z.coerce.number().int().min(0).max(1000),
  isActive: z.boolean().default(true),
});

export type SubjectInput = z.infer<typeof subjectSchema>;
export type TopicInput = z.infer<typeof topicSchema>;
export type ContentFormState = {
  error?: string;
  success?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  id?: string;
};
