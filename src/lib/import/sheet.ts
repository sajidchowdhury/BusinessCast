/**
 * Small AOA (array of arrays) helpers shared by the sheet parsers.
 * Moved out of template-parser so the purchase-order parser can use them
 * without a circular import.
 */
import { type AOA, type Cell, cellText } from "./core";

export function findHeader(
  rows: AOA,
  required: string[],
): { row: Cell[]; index: number } | null {
  const wanted = required.map((s) => s.toLowerCase());
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    const row = rows[r] ?? [];
    const cells = row.map((c) => cellText(c).toLowerCase());
    if (wanted.every((w) => cells.includes(w))) return { row, index: r };
  }
  return null;
}

export function colOf(header: Cell[], name: string): number {
  const target = name.toLowerCase();
  return header.findIndex((c) => cellText(c).toLowerCase() === target);
}

export function colAny(header: Cell[], names: string[]): number {
  for (const name of names) {
    const i = colOf(header, name);
    if (i >= 0) return i;
  }
  return -1;
}

export function isBlankRow(row: Cell[]): boolean {
  return row.every((c) => cellText(c) === "");
}
