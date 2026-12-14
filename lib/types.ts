export type Role = "owner" | "staff";
/** Who is acting. Always built from the session cookie, never from a form. */
export type Actor = { role: Role; name: string };
export type Kind = "consumable" | "reusable";
