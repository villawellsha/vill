export type Role = "owner" | "staff";
/** Who is acting. Always built from the session cookie, never from a form. */
export type Actor = {
  role: Role;
  name: string;
  /**
   * True for the suite Manager (SPEC-07 section 5): everything the owner can
   * do except cost corrections, the ledger check and the integration page.
   */
  manager?: boolean;
  /** How the person signed in: the app's own login, or the suite launcher. */
  via?: "own" | "suite";
};
export type Kind = "consumable" | "reusable";
