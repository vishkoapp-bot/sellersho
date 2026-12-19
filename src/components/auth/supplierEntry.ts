// Registration and sign-in are two views of the same SPA. Carry only the
// destination phone and delivery metadata across that transition, never a code.
export type SupplierEntry = { mobile: string; until?: number; pending?: boolean; registered?: boolean; sendError?: string };
let nextEntry: SupplierEntry | undefined;

export function prepareSupplierEntry(entry: SupplierEntry) {
  nextEntry = entry;
}

export function readSupplierEntry() {
  return nextEntry;
}

export function clearSupplierEntry() {
  nextEntry = undefined;
}
