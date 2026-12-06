// SPDX-License-Identifier: AGPL-3.0-only

// The frame's menu (plan 2.6, D27; docs/design/app-shell.md, Module
// navigation): a list of definitions. An entry names the operation that its
// screen opens with, and reads that operation's permission from the
// client's operation map, a few KB that the generator writes beside the
// client, never from openapi.json. An entry with no operation needs only a
// sign-in. An entry whose permission the session lacks is hidden, and its
// address shows the you-may-not look. A group shows when one of its entries
// shows, so a permission that has the group's name, such as Bokföring's
// "Inställningar", never hides it. An entry whose address names a record of
// one company says so, and a switch from it lands on Startsida (D54). In 2d
// the menu holds Startsida; slice 2d's part 5 adds "Inställningar" with
// "Mitt utseende", and each later slice its own entries. This module and
// api/navigate.ts are the only ones that read the operation map
// (eslint.config.js).

import { OPERATION_MAP, type OperationId } from "@nortfox/client/operation-map";
import type { TextKey } from "@nortfox/i18n";

/** An entry of the menu, at an address of its own. */
export interface MenuEntry {
  readonly id: string;
  /** The entry's address, a path of the app. */
  readonly path: string;
  /** The key of its label in the catalogue. */
  readonly label: TextKey;
  /** The operation its screen opens with, whose permission it needs; none for an entry that needs only a sign-in. */
  readonly operation: OperationId | null;
  /** Whether its address names a record of one company, so a switch from it lands on Startsida. */
  readonly namesRecord?: boolean;
}

/** A group of entries, such as "Inställningar". */
export interface MenuGroup {
  readonly id: string;
  readonly label: TextKey;
  readonly entries: readonly MenuEntry[];
}

export type MenuItem = MenuEntry | MenuGroup;

/** The menu of slice 2d: Startsida, at /, for every signed-in person (app-shell.md). */
export const MENU: readonly MenuItem[] = [{ id: "start", path: "/", label: "start.title", operation: null }];

/** Whether an item is a group. */
export function isGroup(item: MenuItem): item is MenuGroup {
  return "entries" in item;
}

/** Every entry of the items, the groups' among them, in order. */
export function entriesOf(items: readonly MenuItem[]): readonly MenuEntry[] {
  return items.flatMap((item) => (isGroup(item) ? item.entries : [item]));
}

/** The permission an entry needs, from the operation map: signed-in for an entry with no operation. */
export function permissionOf(entry: MenuEntry): string {
  return entry.operation === null ? "signed-in" : OPERATION_MAP[entry.operation].permission;
}

/** The permissions that every signed-in session holds, which getMe does not list. */
const EVERY_SESSION: readonly string[] = ["public", "none", "signed-in"];

/** Whether a session with these permissions may open the entry. */
export function allows(entry: MenuEntry, permissions: readonly string[]): boolean {
  const permission = permissionOf(entry);
  return EVERY_SESSION.includes(permission) || permissions.includes(permission);
}

/** The items a session with these permissions sees: each entry it may open, and each group with one such entry, with only those. */
export function shownItems(items: readonly MenuItem[], permissions: readonly string[]): readonly MenuItem[] {
  return items.flatMap((item): MenuItem[] => {
    if (!isGroup(item)) {
      return allows(item, permissions) ? [item] : [];
    }
    const entries = item.entries.filter((entry) => allows(entry, permissions));
    return entries.length === 0 ? [] : [{ ...item, entries }];
  });
}
