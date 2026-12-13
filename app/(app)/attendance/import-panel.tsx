"use client";

import { useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { commitImportAction, previewImportAction, type PreviewResult } from "./actions";

type Preview = Extract<PreviewResult, { ok: true }>["preview"];

export function ImportPanel() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [pending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setText("");
    setFileName("");
    setPreview(null);
    setError("");
    if (inputRef.current) inputRef.current.value = "";
  };

  const onFile = async (file: File | undefined) => {
    setDone("");
    setError("");
    setPreview(null);
    if (!file) return;
    const content = await file.text();
    setText(content);
    setFileName(file.name);
    startTransition(async () => {
      const result = await previewImportAction(content);
      if (result.ok) setPreview(result.preview);
      else setError(result.message);
    });
  };

  const confirm = () =>
    startTransition(async () => {
      const result = await commitImportAction(text);
      if (result.ok) {
        const p = result.preview;
        setDone(`Imported ${fileName}: ${p.adds} added, ${p.updates} updated, ${p.rejected.length} rejected.`);
        reset();
      } else setError(result.message);
    });

  if (!open) {
    return (
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        Import CSV
      </Button>
    );
  }

  const savable = preview ? preview.adds + preview.updates : 0;
  return (
    <Card className="order-last w-full basis-full">
      <CardHeader>
        <CardTitle>Import attendance from CSV</CardTitle>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            reset();
            setDone("");
            setOpen(false);
          }}
        >
          Close
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          The first row must be <code className="rounded bg-muted px-1">employee_no,date,time_in,time_out</code>. Dates as YYYY-MM-DD or MM/DD/YYYY; times as
          HH:MM or h:mm AM/PM; time_out may be empty. A row for an employee and date that already has a record replaces it.
        </p>
        <div>
          <label htmlFor="csv-file" className="mb-1 block text-sm font-medium">
            CSV file
          </label>
          <input
            ref={inputRef}
            id="csv-file"
            type="file"
            accept=".csv,text/csv"
            onChange={(event) => onFile(event.target.files?.[0])}
            className="block w-full text-sm file:mr-3 file:h-10 file:rounded-md file:border file:border-input file:bg-card file:px-3 file:text-sm file:font-medium"
          />
        </div>

        <div aria-live="polite" className="space-y-3">
          {pending && <p className="text-sm text-muted-foreground">Working…</p>}
          {error && (
            <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
              <strong>Not imported.</strong> {error}
            </p>
          )}
          {done && (
            <p role="status" className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-900">
              <strong>Saved.</strong> {done}
            </p>
          )}

          {preview && (
            <>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ["Rows in file", preview.total],
                  ["Will be added", preview.adds],
                  ["Will update a record", preview.updates],
                  ["Rejected", preview.rejected.length],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-md border border-border p-3">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="tabular text-xl font-semibold">{value}</dd>
                  </div>
                ))}
              </dl>
              {preview.duplicates > 0 && (
                <p className="text-sm text-muted-foreground">
                  {preview.duplicates} earlier row{preview.duplicates === 1 ? "" : "s"} repeated an employee and date; the last row in the file is used.
                </p>
              )}
              {preview.rejected.length > 0 && (
                <div className="max-h-72 overflow-y-auto rounded-md border border-border">
                  <Table>
                    <thead>
                      <tr>
                        <Th>Line</Th>
                        <Th>Why it was rejected</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rejected.map((r) => (
                        <tr key={`${r.line}-${r.reason}`}>
                          <Td className="tabular">{r.line}</Td>
                          <Td>{r.reason}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={confirm} disabled={pending || savable === 0}>
                  {savable === 0 ? "Nothing to save" : `Save ${savable} row${savable === 1 ? "" : "s"}`}
                </Button>
                <Button type="button" variant="outline" onClick={reset} disabled={pending}>
                  Choose another file
                </Button>
              </div>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
