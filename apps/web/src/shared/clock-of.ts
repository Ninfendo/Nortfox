// SPDX-License-Identifier: AGPL-3.0-only

/** A time left, in seconds, as minutes and seconds: 1:05. */
export function clockOf(seconds: number): string {
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, "0")}`;
}
