import { z } from "zod";
import { parseCost, parseQty, parseSignedQty } from "./qty";

export const requiredText = (label: string, max = 120) =>
  z.string().trim().min(1, `${label} is required.`).max(max, `${label} is too long (${max} characters at most).`);

export const optionalText = (label: string, max = 200) =>
  z.string().trim().max(max, `${label} is too long (${max} characters at most).`).transform((v) => (v === "" ? null : v));

export const idField = (label: string) => z.string().regex(/^\d{1,9}$/, `Choose ${label}.`).transform(Number);

export const optionalId = () => z.string().regex(/^\d{0,9}$/).transform((v) => (v === "" ? null : Number(v)));

/** Text typed by a person -> whole thousandths. */
export const qtyField = (label: string) =>
  z.string().transform((v, ctx) => {
    const qty = parseQty(v);
    if (qty === null) {
      ctx.addIssue({ code: "custom", message: `${label}: enter a number of 0 or more with up to 3 decimals, for example 12 or 2.5.` });
      return z.NEVER;
    }
    return qty;
  });

export const optionalQty = (label: string) =>
  z.string().transform((v, ctx) => {
    if (v.trim() === "") return null;
    const qty = parseQty(v);
    if (qty === null) {
      ctx.addIssue({ code: "custom", message: `${label}: enter a number of 0 or more with up to 3 decimals, or leave it blank.` });
      return z.NEVER;
    }
    return qty;
  });

export const signedQtyField = (label: string) =>
  z.string().transform((v, ctx) => {
    const qty = parseSignedQty(v);
    if (qty === null) {
      ctx.addIssue({ code: "custom", message: `${label}: enter a number such as -2 or 5, with up to 3 decimals.` });
      return z.NEVER;
    }
    return qty;
  });

export const costField = (label: string) =>
  z.string().transform((v, ctx) => {
    const cost = parseCost(v);
    if (cost === null) {
      ctx.addIssue({ code: "custom", message: `${label}: enter an amount of 0 or more, for example 12.50.` });
      return z.NEVER;
    }
    return cost;
  });

export const optionalCost = (label: string) =>
  z.string().transform((v, ctx) => {
    if (v.trim() === "") return null;
    const cost = parseCost(v);
    if (cost === null) {
      ctx.addIssue({ code: "custom", message: `${label}: enter an amount of 0 or more, or leave it blank.` });
      return z.NEVER;
    }
    return cost;
  });

export const formKeyField = () => z.string().regex(/^[A-Za-z0-9-]{8,64}$/, "Reload the page and try again.");
