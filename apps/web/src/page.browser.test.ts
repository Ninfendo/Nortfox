// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import page from "../index.html?raw";

describe("the page", () => {
  it("says that it is Swedish, the language of its texts before sign-in (D8)", () => {
    expect(page).toMatch(/<html lang="sv">/u);
  });
});
