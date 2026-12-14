"use client";

import { useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Table, Td, Th } from "@/components/ui/table";
import type { ImportPreview } from "@/lib/import";
import { commitImportAction, previewImportAction } from "./actions";

export function ImportPanel({ templateHref }: { templateHref: string }) {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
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
        setDone(`Imported ${fileName}: ${p.fresh} new, ${p.replaced.length} replaced, ${p.identical} already the same, ${p.rejected.length} rejected.`);
        reset();
      } else setError(result.message);
    });

  const savable = preview ? preview.fresh + preview.replaced.length : 0;
  return (
    <section className="panel mt-8" aria-labelledby="import-title">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 id="import-title" className="text-base font-semibold">
          Import from CSV
        </h2>
        <a href={templateHref} className="text-sm text-primary underline underline-offset-4 hover:no-underline">
          Download template
        </a>
      </div>
      <div className="space-y-4 p-4">
        <p className="text-sm text-muted-foreground">
          The first row must be <code className="num rounded bg-muted px-1 text-xs">week_start,metric_key,value</code>. Dates as YYYY-MM-DD or MM/DD/YYYY and always a Monday. A row for a metric and
          week that already has a value <strong className="font-semibold text-foreground">replaces</strong> it. You see a preview before anything is saved.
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
            className="block w-full max-w-md text-sm file:mr-3 file:h-10 file:rounded-md file:border file:border-solid file:border-input file:bg-card file:px-3 file:text-sm file:font-medium file:text-foreground"
          />
        </div>

        <div aria-live="polite" className="space-y-3">
          {pending && <p className="text-sm text-muted-foreground">Working…</p>}
          {error && (
            <p role="alert" className="rounded-md border border-bad/40 bg-bad-soft px-3 py-2 text-sm">
              <strong>Not imported.</strong> {error}
            </p>
          )}
          {done && (
            <p role="status" className="rounded-md border border-good/40 bg-good-soft px-3 py-2 text-sm">
              <strong>Saved.</strong> {done} The dashboard is up to date.
            </p>
          )}

          {preview && (
            <>
              <h3 className="text-sm font-semibold">Preview of {fileName}: nothing is saved yet</h3>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {(
                  [
                    ["Rows in file", preview.total],
                    ["New", preview.fresh],
                    ["Will replace a value", preview.replaced.length],
                    ["Already the same", preview.identical],
                    ["Rejected", preview.rejected.length],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="rounded-md border border-border bg-background p-3">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="num text-xl font-semibold">{value}</dd>
                  </div>
                ))}
              </dl>
              {preview.duplicates.length > 0 && (
                <div className="rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-sm">
                  <p className="font-medium">The same metric and week appears more than once. The last row in the file is used:</p>
                  <ul className="mt-1 list-inside list-disc text-muted-foreground">
                    {preview.duplicates.map((d) => (
                      <li key={d.line}>
                        Line {d.line} ({d.key}, {d.week}) is overridden by line {d.usedLine}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {preview.replaced.length > 0 && (
                <div className="max-h-72 overflow-y-auto rounded-md border border-border">
                  <Table>
                    <caption className="sr-only">Values that will be replaced</caption>
                    <thead>
                      <tr>
                        <Th>Line</Th>
                        <Th>Week</Th>
                        <Th>Metric</Th>
                        <Th className="text-right">Stored now</Th>
                        <Th className="text-right">Will become</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.replaced.map((r) => (
                        <tr key={r.line}>
                          <Td className="num">{r.line}</Td>
                          <Td className="num whitespace-nowrap">{r.week}</Td>
                          <Td>{r.name}</Td>
                          <Td className="num text-right text-muted-foreground line-through">{r.oldText}</Td>
                          <Td className="num text-right font-semibold">{r.newText}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              )}
              {preview.rejected.length > 0 && (
                <div className="max-h-72 overflow-y-auto rounded-md border border-border">
                  <Table>
                    <caption className="sr-only">Rejected rows</caption>
                    <thead>
                      <tr>
                        <Th>Line</Th>
                        <Th>Why it was rejected</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rejected.map((r) => (
                        <tr key={`${r.line}-${r.reason}`}>
                          <Td className="num">{r.line}</Td>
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
      </div>
    </section>
  );
}
