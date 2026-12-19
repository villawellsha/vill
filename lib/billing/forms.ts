import type { FormReader } from "@/lib/forms/read";
import { isUuid } from "@/lib/inventory/ids";
import { pesosToCentavos } from "@/lib/money";

/** An amount typed in pesos, as whole centavos above zero. Marks the field when it is not one. */
export function readAmount(form: FormReader, name: string, required: string): number | null {
  const typed = form.text(name, { max: 20 });
  if (typed === "") {
    form.errors[name] = required;
    return null;
  }
  const centavos = pesosToCentavos(typed);
  if (centavos === null || centavos <= 0) {
    form.errors[name] = "Enter an amount in pesos, for example 8500 or 8,500.50.";
    return null;
  }
  return centavos;
}

/** The charges ticked on a form: every posted `charge` value that is an id, each once. */
export function tickedCharges(formData: FormData): string[] {
  return [...new Set(formData.getAll("charge").filter(isUuid))];
}
