import { randomUUID } from "node:crypto";

/** Consistent text primary key strategy for all ClearEntry entities. */
export function createId() {
  return randomUUID();
}
