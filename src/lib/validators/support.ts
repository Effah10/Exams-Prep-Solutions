import { z } from "zod";

export const contactSchema = z.object({
  name: z.string().trim().min(2, "Enter your name"),
  email: z.string().email("Enter a valid email address"),
  message: z.string().trim().min(10, "Enter a short message"),
});

export type ContactInput = z.infer<typeof contactSchema>;
