"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { fields, guarded } from "@/lib/action";
import { getDb } from "@/lib/db";
import {
  addDocument,
  addPositionEntry,
  addSalaryEntry,
  createEmployee,
  createSchema,
  detailsSchema,
  documentSchema,
  employmentSchema,
  positionEntrySchema,
  removeDocument,
  salaryEntrySchema,
  updateDetails,
  updateEmployment,
} from "@/lib/employees";
import type { ActionResult } from "@/lib/utils";

const DETAILS = ["employee_no", "first_name", "middle_name", "last_name", "birth_date", "email", "mobile", "address", "sss_no", "philhealth_no", "pagibig_no", "tin"] as const;
const EMPLOYMENT = ["schedule_id", "date_hired", "date_separated", "employment_status"] as const;

export async function createEmployeeAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(() => {
    const input = createSchema.parse(fields(data, [...DETAILS, ...EMPLOYMENT, "position_id", "department_id", "base_monthly_salary"]));
    const { id, warnings } = createEmployee(getDb(), input);
    revalidatePath("/employees");
    redirect(`/employees/${id}?added=1${warnings.length ? `&warn=${encodeURIComponent(warnings.join(" "))}` : ""}`);
  });
}

export async function updateDetailsAction(id: number, _p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(() => {
    const { warnings } = updateDetails(getDb(), id, detailsSchema.parse(fields(data, DETAILS)));
    revalidatePath("/employees");
    return { ok: true, message: "Details updated.", warnings };
  });
}

export async function updateEmploymentAction(id: number, _p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(() => {
    updateEmployment(getDb(), id, employmentSchema.parse(fields(data, EMPLOYMENT)));
    revalidatePath("/", "layout");
    return { ok: true, message: "Employment updated." };
  });
}

export async function addSalaryAction(id: number, _p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(() => {
    addSalaryEntry(getDb(), id, salaryEntrySchema.parse(fields(data, ["effective_date", "monthly_salary", "note"])));
    revalidatePath(`/employees/${id}`);
    return { ok: true, message: "Salary entry added." };
  });
}

export async function addPositionAction(id: number, _p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(() => {
    addPositionEntry(getDb(), id, positionEntrySchema.parse(fields(data, ["effective_date", "position_id", "department_id", "note"])));
    revalidatePath("/", "layout");
    return { ok: true, message: "Position entry added." };
  });
}

export async function addDocumentAction(id: number, _p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(() => {
    addDocument(getDb(), id, documentSchema.parse(fields(data, ["file_name", "note"])));
    revalidatePath(`/employees/${id}`);
    return { ok: true, message: "Document listed." };
  });
}

export async function removeDocumentAction(id: number, documentId: number, _p: ActionResult, _d: FormData): Promise<ActionResult> {
  void _d;
  return guarded(() => {
    removeDocument(getDb(), id, documentId);
    revalidatePath(`/employees/${id}`);
    return { ok: true, message: "Document entry removed." };
  });
}
