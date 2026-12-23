// SPDX-License-Identifier: AGPL-3.0-only

// What a value holds that code can reach: each value under it, through its
// own properties, enumerable or not, keyed by a string or a symbol, through
// those of its prototypes up to the built-in ones, with each getter read on
// the value itself, and through each entry of a Map or a Set. The scans of
// the BankID certificate's secrets read it (plan F13). inspect shows a
// Buffer as spaced hex, cut at 50 bytes, and a Uint8Array as decimals, so a
// search of its text for a file's bytes cannot find them. This walk gives
// the bytes themselves. A closure's variables and a class's private fields
// are out of its reach, as they are out of every caller's.

/** The prototypes where the walk stops: the language's own, which hold no value of a test. */
const BUILT_IN: ReadonlySet<object> = new Set([
  Object.prototype,
  Function.prototype,
  Array.prototype,
  Date.prototype,
  Error.prototype,
  Map.prototype,
  Set.prototype,
  RegExp.prototype,
  Promise.prototype,
]);

/** What the walk found: each binary value, as its bytes, and each text, of a value or of a key. */
export interface Reached {
  readonly bytes: readonly Uint8Array[];
  readonly texts: readonly string[];
}

/** Each binary value and each text that `root` holds, as the header says. */
export function reachable(root: unknown): Reached {
  const bytes: Uint8Array[] = [];
  const texts: string[] = [];
  const seen = new Set<object>();
  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      texts.push(value);
      return;
    }
    if ((typeof value !== "object" && typeof value !== "function") || value === null || seen.has(value)) {
      return;
    }
    seen.add(value);
    if (ArrayBuffer.isView(value)) {
      bytes.push(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
      return;
    }
    if (value instanceof ArrayBuffer || value instanceof SharedArrayBuffer) {
      bytes.push(new Uint8Array(value));
      return;
    }
    if (value instanceof Map || value instanceof Set) {
      for (const [key, entry] of value.entries()) {
        visit(key);
        visit(entry);
      }
    }
    for (let holder: object | null = value; holder !== null && !BUILT_IN.has(holder); holder = Reflect.getPrototypeOf(holder)) {
      for (const key of Reflect.ownKeys(holder)) {
        if (typeof key === "string") {
          texts.push(key);
        }
        let found: unknown;
        try {
          found = Reflect.get(holder, key, value);
        } catch {
          // A getter that throws holds nothing to read.
          continue;
        }
        visit(found);
      }
    }
  };
  visit(root);
  return { bytes, texts };
}

/** Whether `bytes` holds a part of `file`: its first, middle or last 24 bytes, or the whole of a shorter file. */
export function holdsPartOf(bytes: Uint8Array, file: Buffer): boolean {
  const width = Math.min(24, file.length);
  if (width === 0) {
    return false;
  }
  const within = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const middle = Math.floor((file.length - width) / 2);
  return [0, middle, file.length - width].some((at) => within.includes(file.subarray(at, at + width)));
}
