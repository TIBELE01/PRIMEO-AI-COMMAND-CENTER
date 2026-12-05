/**
 * Export CSV : séparateur « ; » (Excel en français), fins de ligne CRLF, BOM UTF-8 pour que les
 * accents s'ouvrent correctement. Les cellules commençant par `= + - @` (ou tabulation / retour
 * chariot) sont préfixées d'une apostrophe : un tableur ne les exécute jamais comme une formule.
 */
export const CSV_BOM = "﻿";

export function csvCell(value: string | number | boolean | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(
  header: readonly string[],
  rows: readonly (readonly (string | number | boolean | null | undefined)[])[],
): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(";"));
  return `${CSV_BOM}${lines.join("\r\n")}\r\n`;
}
