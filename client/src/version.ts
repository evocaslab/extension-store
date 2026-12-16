import { StoreError } from "./errors.ts";

/** A version as browsers read it: 1 to 4 numbers from 0 to 65535, joined by dots, without leading zeros. */
export function parseVersion(text: string): [number, number, number, number] {
  const parts = text.split(".");
  if (parts.length > 4) {
    throw new StoreError("malformed_release", `version ${JSON.stringify(text)}`);
  }
  const numbers = parts.map((piece) => {
    const ok = /^(0|[1-9][0-9]*)$/.test(piece) && Number(piece) <= 65535;
    if (!ok) {
      throw new StoreError("malformed_release", `version ${JSON.stringify(text)}`);
    }
    return Number(piece);
  });
  return [numbers[0] ?? 0, numbers[1] ?? 0, numbers[2] ?? 0, numbers[3] ?? 0];
}

/** -1, 0 or 1; a missing number counts as 0, so `1.2` equals `1.2.0` and `1.10` is newer than `1.9`. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const x = parseVersion(a);
  const y = parseVersion(b);
  for (let i = 0; i < 4; i += 1) {
    const difference = Math.sign((x[i] ?? 0) - (y[i] ?? 0));
    if (difference !== 0) {
      return difference as -1 | 1;
    }
  }
  return 0;
}
