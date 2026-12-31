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
// one company says so, and a switch from it lands on Startsida (D54). An
// entry lists the keys that its page serves, which Kortkommandon shows and
// which the frame lets work (D29): the frame's keys, ? and Esc, unless the
// entry names its own; a page whose spec lists no ? leaves it out. In 2d
// the menu holds Startsida, and "Inställningar" with "Mitt utseende"; each
// later slice adds its own entries. This module is the only one that reads
// the operation map (eslint.config.js), so the map loads with the frame.

import { OPERATION_MAP, type OperationId } from "@nortfox/client/operation-map";
import type { TextKey } from "@nortfox/i18n";
import { APPEARANCE_PATH } from "../appearance/path.ts";

/** A key that a page serves: ? shows Kortkommandon, and Esc closes a dialog, a panel or a menu (app-shell.md, Kortkommandon). */
export type PageKey = "?" | "Esc";

/** The keys of the frame, which every page serves unless its entry names its own. */
export const FRAME_KEYS: readonly PageKey[] = ["?", "Esc"];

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
  /** The keys that its page serves, when they are not the frame's. */
  readonly keys?: readonly PageKey[];
}

/** A group of entries, such as "Inställningar". */
export interface MenuGroup {
  readonly id: string;
  readonly label: TextKey;
  readonly entries: readonly MenuEntry[];
}

export type MenuItem = MenuEntry | MenuGroup;

/** The menu of slice 2d: Startsida, at /, for every signed-in person, and last Inställningar, with Mitt utseende, both with the frame's keys (app-shell.md). */
export const MENU: readonly MenuItem[] = [
  { id: "start", path: "/", label: "start.title", operation: null, keys: FRAME_KEYS },
  { id: "settings", label: "menu.settings", entries: [{ id: "appearance", path: APPEARANCE_PATH, label: "appearance.page-title", operation: "getMyAppearance", keys: FRAME_KEYS }] },
];

/** The keys that an entry's page serves: its own, or the frame's; the frame's at an address that no entry has. */
export function keysOf(entry: MenuEntry | undefined): readonly PageKey[] {
  return entry?.keys ?? FRAME_KEYS;
}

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
