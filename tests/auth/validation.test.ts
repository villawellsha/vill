import { describe, expect, it } from "vitest";
import { profileSchema, roleChangeSchema, signInSchema, signUpSchema, updatePasswordSchema } from "@/lib/auth/validation";
import { authErrorMessage } from "@/lib/auth/errors";

describe("sign-up form", () => {
  const good = { full_name: " Ana Cruz ", email: " Ana@Example.test ", password: "long-enough-1", consent: "on" };

  it("accepts a complete form, trims the name and lowercases the email", () => {
    const parsed = signUpSchema.parse(good);
    expect(parsed).toMatchObject({ full_name: "Ana Cruz", email: "ana@example.test", password: "long-enough-1" });
  });

  it("needs consent to the privacy notice", () => {
    const result = signUpSchema.safeParse({ ...good, consent: undefined });
    expect(result.success).toBe(false);
  });

  it("needs a name, a real email and a password of at least 8 characters", () => {
    expect(signUpSchema.safeParse({ ...good, full_name: " " }).success).toBe(false);
    expect(signUpSchema.safeParse({ ...good, email: "not-an-email" }).success).toBe(false);
    expect(signUpSchema.safeParse({ ...good, password: "short" }).success).toBe(false);
    expect(signUpSchema.safeParse({ ...good, password: "x".repeat(73) }).success).toBe(false);
  });
});

describe("other auth forms", () => {
  it("sign-in needs an email and a password", () => {
    expect(signInSchema.safeParse({ email: "a@example.test", password: "x" }).success).toBe(true);
    expect(signInSchema.safeParse({ email: "a@example.test", password: "" }).success).toBe(false);
  });

  it("a new password must be typed twice the same", () => {
    expect(updatePasswordSchema.safeParse({ password: "long-enough-1", confirm: "long-enough-1" }).success).toBe(true);
    expect(updatePasswordSchema.safeParse({ password: "long-enough-1", confirm: "different-one" }).success).toBe(false);
  });

  it("profile: name required, mobile optional but phone-like", () => {
    expect(profileSchema.safeParse({ full_name: "Ana", mobile: "" }).success).toBe(true);
    expect(profileSchema.safeParse({ full_name: "Ana", mobile: "+63 917 123 4567" }).success).toBe(true);
    expect(profileSchema.safeParse({ full_name: "Ana", mobile: "call me" }).success).toBe(false);
    expect(profileSchema.safeParse({ full_name: "", mobile: "" }).success).toBe(false);
  });

  it("role change: only the five roles and the four hr_roles, and a real id", () => {
    const id = "3f0e8a52-0f1c-4a55-9b1e-0d5a3c6f7a11";
    expect(roleChangeSchema.safeParse({ user_id: id, role: "caretaker", hr_role: "none" }).success).toBe(true);
    expect(roleChangeSchema.safeParse({ user_id: id, role: "owner", hr_role: "none" }).success).toBe(false);
    expect(roleChangeSchema.safeParse({ user_id: id, role: "staff", hr_role: "boss" }).success).toBe(false);
    expect(roleChangeSchema.safeParse({ user_id: "1", role: "staff", hr_role: "none" }).success).toBe(false);
  });
});

describe("auth error messages", () => {
  it("are plain, and never repeat the provider's raw text", () => {
    expect(authErrorMessage({ code: "invalid_credentials", message: "Invalid login credentials" })).toBe(
      "The email or password is not right.",
    );
    expect(authErrorMessage({ code: "email_not_confirmed", message: "x" })).toMatch(/confirm/i);
    expect(authErrorMessage({ status: 429, message: "x" })).toMatch(/wait/i);
    expect(authErrorMessage({ code: "weak_password", message: "x" })).toMatch(/stronger|longer/i);
    expect(authErrorMessage({ code: "something_new", message: "internal detail 123" })).not.toMatch(/internal detail/);
  });
});
