import { z } from "zod";

import { DIFFICULTY_LEVELS, QUESTION_STATUSES, QUESTION_TYPES } from "@/types";

export const subjectSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2, "Enter a subject name").max(80),
  description: z.string().trim().max(400).optional(),
  displayOrder: z.coerce.number().int().min(0).max(1000),
  isCore: z.boolean().default(true),
  isActive: z.boolean().default(true),
});

export const topicSchema = z.object({
  id: z.string().uuid().optional(),
  subjectId: z.string().uuid("Select a subject"),
  name: z.string().trim().min(2, "Enter a topic name").max(120),
  description: z.string().trim().max(400).optional(),
  syllabusReference: z.string().trim().max(80).optional(),
  displayOrder: z.coerce.number().int().min(0).max(1000),
  isActive: z.boolean().default(true),
});

const optionSchema = z.object({
  optionText: z.string().trim().min(1, "Enter option text").max(500),
  isCorrect: z.boolean(),
  displayOrder: z.coerce.number().int().min(1).max(8),
});

const markingPointSchema = z.object({
  pointText: z.string().trim().min(1, "Enter a marking point").max(500),
  marks: z.coerce.number().gt(0, "Marks must be greater than 0").max(50),
  displayOrder: z.coerce.number().int().min(1).max(20),
});

export const questionSchema = z
  .object({
    id: z.string().uuid().optional(),
    subjectId: z.string().uuid("Select a subject"),
    topicId: z.string().uuid("Select a topic"),
    questionType: z.enum(QUESTION_TYPES),
    questionText: z.string().trim().min(8, "Enter the question").max(8000),
    year: z.number().int().min(1990).max(2100).optional(),
    source: z.string().trim().max(120).optional(),
    difficulty: z.enum(DIFFICULTY_LEVELS).default("medium"),
    explanation: z.string().trim().max(4000).optional(),
    modelAnswer: z.string().trim().max(8000).optional(),
    status: z.enum(QUESTION_STATUSES).default("draft"),
    options: z.array(optionSchema).max(8).optional(),
    markingPoints: z.array(markingPointSchema).max(20).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.questionType === "objective") {
      const options = value.options ?? [];
      if (options.length < 2) {
        ctx.addIssue({ code: "custom", path: ["options"], message: "Add at least two options." });
      }
      if (options.filter((option) => option.isCorrect).length !== 1) {
        ctx.addIssue({
          code: "custom",
          path: ["options"],
          message: "Mark exactly one option as correct.",
        });
      }
    } else {
      if (!value.modelAnswer) {
        ctx.addIssue({ code: "custom", path: ["modelAnswer"], message: "Enter a model answer." });
      }
      if (!value.markingPoints?.length) {
        ctx.addIssue({
          code: "custom",
          path: ["markingPoints"],
          message: "Add at least one marking point.",
        });
      }
    }
  });

export const questionStatusSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(QUESTION_STATUSES),
});

export type SubjectInput = z.infer<typeof subjectSchema>;
export type TopicInput = z.infer<typeof topicSchema>;
export type QuestionInput = z.infer<typeof questionSchema>;
export type ContentFormState = {
  error?: string;
  success?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  id?: string;
};
