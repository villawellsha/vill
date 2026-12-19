/** What a form action hands back, so the form can show the result and keep what was typed. */
export type FormState = {
  ok?: boolean;
  message?: string;
  errors?: Record<string, string>;
  /** Typed values to put back in the form. Never a password. */
  values?: Record<string, string>;
};

export const emptyFormState: FormState = {};
