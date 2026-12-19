import { FieldsForm } from "@/components/forms/fields-form";
import { saveEmployeeAction } from "@/lib/hr/actions";
import type { EmployeeRow } from "@/lib/supabase/database.types";

type Option = { value: string; label: string };

/** Add or change an employee record (rule 53). Private details and pay are on their own screens. */
export function EmployeeForm({ employee, properties, supervisors, idPrefix }: { employee?: EmployeeRow; properties: Option[]; supervisors: Option[]; idPrefix: string }) {
  return (
    <FieldsForm
      action={saveEmployeeAction}
      fields={[
        { name: "full_name", label: "Full name", kind: "text", maxLength: 200, autoComplete: "off" },
        { name: "employee_no", label: "Employee number", kind: "text", maxLength: 40, optional: true },
        { name: "position", label: "Position", kind: "text", maxLength: 120, optional: true },
        { name: "property_id", label: "Works at", kind: "select", optional: true, emptyLabel: "No one property", options: properties, hint: "This gives no access to the property. Caretaker access comes only from the caretaker assignments, which the admin keeps: update those too." },
        { name: "supervisor_id", label: "Reports to", kind: "select", optional: true, emptyLabel: "Nobody", options: supervisors },
        { name: "hired_on", label: "First day", kind: "date", optional: true },
        { name: "ended_on", label: "Last day", kind: "date", optional: true },
        { name: "status", label: "Status", kind: "select", options: [{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }] },
      ]}
      values={
        employee
          ? {
              full_name: employee.full_name,
              employee_no: employee.employee_no,
              position: employee.position,
              property_id: employee.property_id ?? "",
              supervisor_id: employee.supervisor_id ?? "",
              hired_on: employee.hired_on ?? "",
              ended_on: employee.ended_on ?? "",
              status: employee.status,
            }
          : { status: "active" }
      }
      hidden={employee ? { employee_id: employee.id } : {}}
      submitLabel={employee ? "Save" : "Add employee"}
      idPrefix={idPrefix}
    />
  );
}
