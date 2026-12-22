import type { PythonCodeRunRecord } from "../../types";

export function pythonRunKey(messageId: string, codeHash: string): string {
  return `${messageId}:${codeHash}`;
}

export function indexPythonRuns(
  records: PythonCodeRunRecord[],
): Record<string, PythonCodeRunRecord> {
  return Object.fromEntries(
    records.map((record) => [pythonRunKey(record.messageId, record.codeHash), record]),
  );
}
