import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** What every server action returns, so forms can show a short message. */
export type ActionResult<T = undefined> = { ok: boolean; message: string; data?: T };
export const IDLE: ActionResult = { ok: true, message: "" };
