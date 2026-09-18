import { z } from "zod";

export const contactSchema = z.object({
  name: z.string().trim().min(2, "contactName"),
  email: z.string().email("email"),
  message: z.string().trim().min(10, "contactMessage"),
});

export type ContactInput = z.infer<typeof contactSchema>;
