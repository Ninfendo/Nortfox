// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import { cn } from "./cn.ts";

describe("cn", () => {
  it("joins classes, and drops what is not one", () => {
    expect(cn("flex", undefined, null, false, "gap-2", ["px-2", { "py-1": true, hidden: false }])).toBe("flex gap-2 px-2 py-1");
  });

  it("lets the last of two Tailwind classes that clash win", () => {
    expect(cn("px-2 text-sm", "px-4")).toBe("text-sm px-4");
  });

  it("keeps the style hooks, which are no Tailwind classes", () => {
    expect(cn("cn-button cn-button-variant-default", "cn-button-variant-outline")).toBe(
      "cn-button cn-button-variant-default cn-button-variant-outline",
    );
  });

  it("runs in a browser", () => {
    expect(typeof document.createRange).toBe("function");
  });
});
