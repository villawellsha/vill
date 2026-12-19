import { z } from "zod";
import { HR_ROLES, ROLES } from "./roles";

const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter an email address, like name@example.com."));

// bcrypt, which Supabase Auth uses, reads at most 72 bytes.
const newPassword = z
  .string()
  .min(8, "Use at least 8 characters.")
  .max(72, "Use at most 72 characters.");

export const signUpSchema = z.object({
  full_name: z.string().trim().min(1, "Enter your name.").max(200, "That name is too long."),
  email,
  password: newPassword,
  consent: z.literal("on", { error: "Tick the box to agree to the privacy notice." }),
});

export const signInSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password."),
});

export const resetRequestSchema = z.object({ email });

export const updatePasswordSchema = z
  .object({ password: newPassword, confirm: z.string() })
  .refine((value) => value.password === value.confirm, {
    path: ["confirm"],
    message: "The two passwords are not the same.",
  });

export const profileSchema = z.object({
  full_name: z.string().trim().min(1, "Enter your name.").max(200, "That name is too long."),
  mobile: z
    .string()
    .trim()
    .max(40, "That number is too long.")
    .regex(/^(\+?[0-9][0-9 ()-]{6,})?$/, "Enter a mobile number using digits, like 0917 123 4567."),
});

export const roleChangeSchema = z.object({
  user_id: z.uuid(),
  role: z.enum(ROLES),
  hr_role: z.enum(HR_ROLES),
});

/** First message per field, for showing under each input. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    out[key] ??= issue.message;
  }
  return out;
}
