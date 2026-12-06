// SPDX-License-Identifier: AGPL-3.0-only

// The menu's definitions (plan 2.6, D27): each entry names the operation
// its screen opens with, or none when it needs only a sign-in, and reads
// that operation's permission from the client's operation map, never from
// openapi.json. A group holds entries, and shows when one of them does.

import { OPERATION_MAP, type OperationId } from "@nortfox/client/operation-map";
import { sv } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";
import { MENU, entriesOf, permissionOf, shownItems, type MenuEntry, type MenuItem } from "./menu.ts";

const entry = (operation: OperationId | null): MenuEntry => ({ id: "x", path: "/x", label: "start.title", operation });

describe("the menu", () => {
  it("names for each entry an operation of the client's operation map, and reads its permission there", () => {
    for (const one of entriesOf(MENU)) {
      if (one.operation !== null) {
        expect(OPERATION_MAP).toHaveProperty(one.operation);
        expect(permissionOf(one)).toBe(OPERATION_MAP[one.operation].permission);
      }
    }
    expect(permissionOf(entry("listUsers"))).toBe("users:read");
    expect(permissionOf(entry("getMe"))).toBe("signed-in");
    expect(permissionOf(entry(null))).toBe("signed-in");
  });

  it("holds Startsida first, at /, for every signed-in person, with each label in the catalogue", () => {
    expect(MENU[0]).toMatchObject({ id: "start", path: "/", label: "start.title", operation: null });
    for (const item of MENU) {
      expect(sv).toHaveProperty(item.label);
    }
    expect(new Set(entriesOf(MENU).map((one) => one.path)).size).toBe(entriesOf(MENU).length);
  });

  it("shows an entry whose permission the session holds, or that needs only a sign-in, and a group with one such entry", () => {
    const items: readonly MenuItem[] = [
      entry(null),
      { ...entry("listUsers"), id: "users", path: "/users" },
      { id: "group", label: "menu.settings", entries: [{ ...entry("listUsers"), id: "in-group", path: "/in-group" }] },
      { id: "open", label: "menu.settings", entries: [{ ...entry(null), id: "free", path: "/free" }] },
    ];
    expect(shownItems(items, []).map((item) => item.id)).toEqual(["x", "open"]);
    expect(shownItems(items, ["users:read"]).map((item) => item.id)).toEqual(["x", "users", "group", "open"]);
  });
});
