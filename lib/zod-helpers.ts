import { z } from "zod";
import { isDate, isTime } from "./dates";
import { parsePeso } from "./format";

export const requiredText = (label: string, max = 120) =>
  z.string().trim().min(1, `${label} is required.`).max(max, `${label} is too long.`);

export const optionalText = (label: string, max = 200) =>
  z.string().trim().max(max, `${label} is too long.`).transform((v) => (v === "" ? null : v));

export const dateField = (label: string) => z.string().refine(isDate, `${label}: enter a valid date.`);

export const optionalDate = (label: string) =>
  z.string().refine((v) => v === "" || isDate(v), `${label}: enter a valid date.`).transform((v) => (v === "" ? null : v));

export const timeField = (label: string) => z.string().refine(isTime, `${label}: enter a time like 09:00.`);

export const optionalTime = (label: string) =>
  z.string().refine((v) => v === "" || isTime(v), `${label}: enter a time like 09:00.`).transform((v) => (v === "" ? null : v));

export const idField = (label: string) =>
  z.string().regex(/^\d+$/, `Choose a ${label}.`).transform(Number);

export const pesoField = (label: string) =>
  z.string().transform((v, ctx) => {
    const centavos = parsePeso(v);
    if (centavos === null) {
      ctx.addIssue({ code: "custom", message: `${label}: enter an amount like 25000 or 25,000.50.` });
      return z.NEVER;
    }
    return centavos;
  });

export const digitsField = () => z.string().transform((v) => v.replace(/\D/g, "") || null);
