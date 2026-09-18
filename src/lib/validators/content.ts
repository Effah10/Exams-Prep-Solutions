import { z } from "zod";

import { DIFFICULTY_LEVELS, QUESTION_STATUSES, QUESTION_TYPES } from "@/types";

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

const optionSchema = z.object({
  optionText: z.string().trim().min(1, "optionText").max(500),
  isCorrect: z.boolean(),
  displayOrder: z.coerce.number().int().min(1).max(8),
});

const markingPointSchema = z.object({
  pointText: z.string().trim().min(1, "markingPoint").max(500),
  marks: z.coerce.number().gt(0, "marksPositive").max(50),
  displayOrder: z.coerce.number().int().min(1).max(20),
});

export const questionSchema = z
  .object({
    id: z.string().uuid().optional(),
    subjectId: z.string().uuid("selectSubject"),
    topicId: z.string().uuid("selectTopic"),
    questionType: z.enum(QUESTION_TYPES),
    questionText: z.string().trim().min(8, "questionText").max(8000),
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
        ctx.addIssue({ code: "custom", path: ["options"], message: "minOptions" });
      }
      if (options.filter((option) => option.isCorrect).length !== 1) {
        ctx.addIssue({
          code: "custom",
          path: ["options"],
          message: "oneCorrect",
        });
      }
    } else {
      if (!value.modelAnswer) {
        ctx.addIssue({ code: "custom", path: ["modelAnswer"], message: "modelAnswer" });
      }
      if (!value.markingPoints?.length) {
        ctx.addIssue({
          code: "custom",
          path: ["markingPoints"],
          message: "minPoints",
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
