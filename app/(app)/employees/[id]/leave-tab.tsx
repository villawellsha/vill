import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { LeaveRequestsTable } from "@/components/leave-requests";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { FileLeaveForm } from "@/app/(app)/leave/file-form";
import { setCreditsAction } from "@/app/(app)/leave/actions";
import { getDb } from "@/lib/db";
import type { Employee } from "@/lib/employees";
import { balancesForEmployee, listLeaveTypes, listRequests } from "@/lib/leave";

export async function LeaveTab({ employee, year: yearParam, today }: { employee: Employee; year?: string; today: string }) {
  const db = await getDb();
  const year = Number(yearParam) || Number(today.slice(0, 4));
  const balances = (await balancesForEmployee(db, employee.id, year)).filter((b) => b.type.active || b.used > 0);
  const requests = await listRequests(db, { employeeId: employee.id });
  const types = (await listLeaveTypes(db, true)).map((t) => ({ id: t.id, label: `${t.name}${t.paid ? "" : " (unpaid)"}` }));
  const href = (y: number) => `/employees/${employee.id}?tab=leave&year=${y}`;
  const resigned = employee.employment_status === "resigned";

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Balances for {year}</CardTitle>
          <div className="flex gap-2">
            <Link href={href(year - 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>
              ← {year - 1}
            </Link>
            <Link href={href(year + 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>
              {year + 1} →
            </Link>
          </div>
        </CardHeader>
        {balances.length === 0 ? (
          <EmptyState title="No leave types yet.">
            <Link href="/settings#leave-types" className={buttonVariants({ size: "sm" })}>
              Add a leave type in settings
            </Link>
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th sticky>Leave type</Th>
                <Th className="text-right">Credits</Th>
                <Th className="text-right">Used</Th>
                <Th className="text-right">Remaining</Th>
                <Th>Edit credits for {year}</Th>
              </tr>
            </thead>
            <tbody>
              {balances.map((b) => (
                <tr key={b.type.id}>
                  <Td sticky>
                    {b.type.name}
                    {!b.type.paid && <span className="block text-xs font-normal text-muted-foreground">Unpaid</span>}
                  </Td>
                  <Td className="tabular text-right">
                    {b.credits === null ? "No limit" : b.credits}
                    {b.overridden && <span className="block text-xs text-muted-foreground">edited (default {b.type.annual_credits})</span>}
                  </Td>
                  <Td className="tabular text-right">{b.used}</Td>
                  <Td className="tabular text-right font-semibold">{b.remaining === null ? "—" : b.remaining}</Td>
                  <Td>
                    {b.type.annual_credits === null ? (
                      <span className="text-xs text-muted-foreground">Nothing to edit</span>
                    ) : (
                      <ActionForm
                        key={`${b.credits}-${b.overridden}`}
                        action={setCreditsAction.bind(null, employee.id, b.type.id, year)}
                        className="flex flex-wrap items-center gap-2"
                        messageClassName="basis-full"
                      >
                        <Input
                          name="credits"
                          type="number"
                          min={0}
                          max={366}
                          step={1}
                          defaultValue={b.credits ?? 0}
                          aria-label={`${b.type.name} credits for ${year}`}
                          className="h-9 w-20 tabular"
                        />
                        <SubmitButton size="sm" variant="outline">
                          Save
                        </SubmitButton>
                        {b.overridden && (
                          <SubmitButton size="sm" variant="ghost" name="reset" value="1">
                            Use default
                          </SubmitButton>
                        )}
                      </ActionForm>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {!resigned && types.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>File a request</CardTitle>
          </CardHeader>
          <CardContent>
            <FileLeaveForm employees={[]} types={types} today={today} fixedEmployeeId={employee.id} />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Requests</CardTitle>
        </CardHeader>
        {requests.length === 0 ? (
          <EmptyState title="No leave requests for this employee yet.">{resigned ? "This employee has resigned." : "File one with the form above."}</EmptyState>
        ) : (
          <LeaveRequestsTable requests={requests} showEmployee={false} />
        )}
      </Card>
    </div>
  );
}
