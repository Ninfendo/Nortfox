// SPDX-License-Identifier: AGPL-3.0-only

// A person's own appearance, Utseende (issue #13, the theme switcher; plan
// 2.10 and 2.11): getMyAppearance, updateMyAppearance and resetMyAppearance.
// The values live in access.appearances, one row per person, which the
// person policies let the app read and write for the request's person alone.
//
// - With no row, the person has the company style's values. A company style
//   comes with slice 4g; until then that layer is empty, so the values are
//   NortFox's default, with Talformat browser, and the source is company.
// - A save resolves the values with the theme data and its locks, makes the
//   AA adjustment, and checks every contrast pair of the modes the values
//   use (packages/engine). A pair below its minimum refuses the whole save
//   with 422 contrast-too-low, with each failing pair in data.pairs, and
//   nothing is saved. The contract has refused every value outside the
//   catalogue already, with 400 at its field.
// - A save writes every value, as one row; of two saves at once the second
//   waits for the first's row and then writes its own, so one of them stays
//   whole. The locks hold when the values are used, never here: a saved value
//   comes back when its lock goes.
// - The one-key shortcuts switch, single_key_shortcuts, is saved with the
//   values and read back with them; it is on with no row (plan 2.10).
// - A reset deletes the row.
//
// A value that the catalogue no longer holds, which a later release could
// leave in a row, reads as the default's value of its setting.

import { getMyAppearance, resetMyAppearance, updateMyAppearance } from "@nortfox/contract";
import { APPEARANCE_SETTINGS, DEFAULT_APPEARANCE, contrastFailures, isAppearanceValue, resolveAppearance, type AppearanceSetting, type AppearanceValues } from "@nortfox/engine";
import { message } from "@nortfox/i18n";
import { handlePerson, ok, refused } from "../../api/operation.ts";
import type { Queryable } from "../../db/database.ts";

/** Each setting with its column in access.appearances, in the table's order. */
const COLUMNS: Readonly<Record<AppearanceSetting, string>> = {
  style: "style",
  base: "base",
  accent: "accent",
  chart: "chart",
  mode: "mode",
  radius: "radius",
  menu: "menu",
  menuAccent: "menu_accent",
  body: "body",
  heading: "heading",
  density: "density",
  rowTint: "row_tint",
  numberFormat: "number_format",
};

const SETTINGS = Object.keys(APPEARANCE_SETTINGS) as AppearanceSetting[];

/** A row of access.appearances: each setting's column, and the one-key shortcuts switch. */
type Row = Readonly<Record<string, string | boolean>>;

/** The values of a row: each column's id, or the default's where the catalogue no longer holds the id, and the switch. */
function valuesOf(row: Row): AppearanceValues {
  const ids = Object.fromEntries(
    SETTINGS.map((setting) => {
      const stored = String(row[COLUMNS[setting]]);
      return [setting, isAppearanceValue(setting, stored) ? stored : DEFAULT_APPEARANCE[setting]];
    }),
  );
  return { ...ids, singleKeyShortcuts: row["single_key_shortcuts"] === true } as unknown as AppearanceValues;
}

/** The person's saved values, or undefined when the person has none. */
async function savedValues(tx: Queryable, personId: string): Promise<AppearanceValues | undefined> {
  const found = await tx.query<Row>(`SELECT ${SETTINGS.map((setting) => COLUMNS[setting]).join(", ")}, single_key_shortcuts FROM access.appearances WHERE identity_id = $1`, [personId]);
  const [row] = found.rows;
  return row === undefined ? undefined : valuesOf(row);
}

export const getMyAppearanceHandler = handlePerson(getMyAppearance, async ({ context, tx }) => {
  const saved = await savedValues(tx, context.personId);
  return ok(saved === undefined ? { source: "company" as const, values: DEFAULT_APPEARANCE } : { source: "own" as const, values: saved });
});

/** The statement that saves every value of the person's row, made or changed, the switch among them. */
const SAVE = `INSERT INTO access.appearances (identity_id, ${SETTINGS.map((setting) => COLUMNS[setting]).join(", ")}, single_key_shortcuts, updated_at)
  VALUES ($1, ${SETTINGS.map((_, index) => `$${String(index + 2)}`).join(", ")}, $${String(SETTINGS.length + 2)}, $${String(SETTINGS.length + 3)})
  ON CONFLICT (identity_id) DO UPDATE SET ${SETTINGS.map((setting) => `${COLUMNS[setting]} = EXCLUDED.${COLUMNS[setting]}`).join(", ")},
    single_key_shortcuts = EXCLUDED.single_key_shortcuts, updated_at = EXCLUDED.updated_at`;

export const updateMyAppearanceHandler = handlePerson(updateMyAppearance, async ({ context, tx, now, services }, { body }) => {
  const failures = contrastFailures(resolveAppearance(body, services.appearance));
  if (failures.length > 0) {
    return refused({
      code: "contrast-too-low",
      detail: message("problem.contrast-too-low"),
      data: { pairs: failures.map(({ mode, foreground, background, ratio, minimum }) => ({ mode, foreground, background, ratio, minimum })) },
    });
  }
  await tx.query(SAVE, [context.personId, ...SETTINGS.map((setting) => body[setting]), body.singleKeyShortcuts, now()]);
  return ok({ source: "own" as const, values: body });
});

export const resetMyAppearanceHandler = handlePerson(resetMyAppearance, async ({ context, tx }) => {
  await tx.query("DELETE FROM access.appearances WHERE identity_id = $1", [context.personId]);
  return ok({});
});
