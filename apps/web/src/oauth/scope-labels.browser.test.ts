// SPDX-License-Identifier: AGPL-3.0-only

// The label of each scope (plan D37; docs/design/screens/login.md, section
// 6): scope.<name>, of the scope's own name. The type check takes any
// message for a scope, so a label under another scope's name would pass it,
// and a person would then approve one right while reading the name of
// another.

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";
import { SCOPE_LABELS } from "./scope-labels.ts";

const swedish = translator("sv", sv);

describe("SCOPE_LABELS", () => {
  it.each(Object.entries(SCOPE_LABELS))("gives %s the message of its own name", (scope, label) => {
    expect(label.key).toBe(`scope.${scope}`);
  });

  it("gives each scope a text of its own", () => {
    const labels = Object.values(SCOPE_LABELS).map((label) => swedish.text(label));
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).not.toContain("");
  });
});
