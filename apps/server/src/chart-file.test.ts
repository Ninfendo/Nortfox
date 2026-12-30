// SPDX-License-Identifier: AGPL-3.0-only

// How the command that loads a chart template reads a file of the disk: whole
// when it takes it, and no more of a larger one than it needs to refuse it.

import type * as Fs from "node:fs";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ChartFileRefusal, MOST_FILE_BYTES, checkFileSize, readChartFile } from "./chart-file.ts";

/** The most bytes that the system gives in one read. A test makes them few: the system may give less than it is asked for. */
const system = vi.hoisted(() => ({ most: Number.POSITIVE_INFINITY }));

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof Fs>();
  const readSync = (file: number, into: Uint8Array, offset: number, length: number, position: number | null): number => real.readSync(file, into, offset, Math.min(length, system.most), position);
  return { ...real, readSync };
});

describe("a refusal", () => {
  it("holds every problem, and the first hundred in its message", () => {
    const problems = Array.from({ length: 101 }, (_, index) => `Problem ${String(index + 1)}.`);
    const refusal = new ChartFileRefusal(problems);
    expect(refusal.problems).toEqual(problems);
    expect(refusal.message.split("\n")).toEqual(problems.slice(0, 100));
  });
});

describe("a file that the command reads", () => {
  let folder: string;

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "nortfox-chart-file-"));
  });

  afterAll(async () => {
    await rm(folder, { recursive: true });
  });

  /** A file of the test's own with these bytes, and with zeros after them up to `length`. */
  async function fileOf(name: string, bytes: Buffer, length = bytes.length): Promise<string> {
    const path = join(folder, name);
    await writeFile(path, bytes);
    const file = await open(path, "r+");
    await file.truncate(length);
    await file.close();
    return path;
  }

  it("is read whole, also when it is empty or as large as the command takes", async () => {
    const bytes = Buffer.from("Påhittad kontoplan\r\n\u0000slut");
    expect(readChartFile(await fileOf("small", bytes))).toEqual(bytes);
    expect(readChartFile(await fileOf("empty", Buffer.alloc(0)))).toHaveLength(0);
    const largest = readChartFile(await fileOf("largest", bytes, MOST_FILE_BYTES));
    expect(largest).toHaveLength(MOST_FILE_BYTES);
    expect(largest.subarray(0, bytes.length)).toEqual(bytes);
    expect(() => {
      checkFileSize(largest);
    }).not.toThrow();
  });

  it("is read whole also when the system gives less of it than it is asked for", async () => {
    const bytes = Buffer.from("1110\n1120\n1130\n1140\n");
    const path = await fileOf("in-parts", bytes);
    system.most = 7;
    try {
      expect(readChartFile(path)).toEqual(bytes);
    } finally {
      system.most = Number.POSITIVE_INFINITY;
    }
  });

  it("is read no further than one byte past what the command takes, which is enough to refuse it", async () => {
    for (const length of [MOST_FILE_BYTES + 1, MOST_FILE_BYTES + 2, 4 * MOST_FILE_BYTES]) {
      const read = readChartFile(await fileOf("large", Buffer.from("x"), length));
      expect(read).toHaveLength(MOST_FILE_BYTES + 1);
      expect(() => {
        checkFileSize(read);
      }).toThrow(new ChartFileRefusal(["The file is larger than 5 MB."]));
    }
  });

  it("fails with the system's code when it is not there or is a folder", () => {
    expect(() => readChartFile(join(folder, "none"))).toThrow(expect.objectContaining({ code: "ENOENT" }) as Error);
    expect(() => readChartFile(folder)).toThrow(expect.objectContaining({ code: "EISDIR" }) as Error);
  });
});
