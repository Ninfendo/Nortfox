// SPDX-License-Identifier: AGPL-3.0-only

// getAppearanceCatalogue (issue #13; plan 2.10): every setting's values in
// their order, each with its name in the person's language, Talformat's
// among them; whether each font has tabular digits; and the locks with their
// reasons. The people are made up.

import type { Client } from "pg";
import { APPEARANCE_SETTINGS, BASE_COLOURS, FONTS, LOCKS } from "@nortfox/engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { profile } from "../../../test/profile.ts";
import { addSignInIdentity, getAs, jsonOf, signIn, signInApp, testClock, type SignInApp } from "../../../test/sign-in.ts";

interface Option {
  readonly id: string;
  readonly name: string;
  readonly grey?: boolean;
  readonly tabularDigits?: boolean;
}

type Catalogue = Readonly<Record<string, readonly Option[]>> & { readonly locks: readonly { readonly id: string; readonly setting: string; readonly reason: string }[] };

describe("getAppearanceCatalogue", () => {
  let db: TestDatabase;
  let owner: Client;
  let pool: AppPool;
  let server: SignInApp;
  let session: string;

  beforeAll(async () => {
    db = await freshDatabase();
    owner = await db.connect("owner");
    pool = appPool(db, 3);
    server = signInApp(pool.database, { clock: testClock() });
    session = (await signIn(server, await addSignInIdentity(owner))).session;
  });

  afterAll(async () => {
    await pool.pool.end();
    await db.close();
  });

  const catalogue = async (): Promise<Catalogue> => jsonOf<Catalogue>(await getAs(server, session, "/v1/appearance/catalogue"));

  it("gives every setting's values in the catalogue's order, and each lock once", async () => {
    const found = await catalogue();
    expect(Object.keys(found)).toEqual([...Object.keys(APPEARANCE_SETTINGS), "locks"]);
    for (const [setting, values] of Object.entries(APPEARANCE_SETTINGS)) {
      expect(found[setting]?.map((option) => option.id), setting).toEqual([...values]);
    }
    expect(found.locks.map(({ id, setting }) => ({ id, setting }))).toEqual(LOCKS.map(({ id, setting }) => ({ id, setting })));
    expect(found["accent"]?.filter((option) => option.grey).map((option) => option.id)).toEqual([...BASE_COLOURS]);
    expect(found["chart"]?.filter((option) => option.grey).map((option) => option.id)).toEqual([...BASE_COLOURS]);
    expect(found["body"]?.map(({ id, tabularDigits }) => ({ id, tabularDigits }))).toEqual(FONTS.map(({ id, tabularDigits }) => ({ id, tabularDigits })));
  });

  it("names each value in Swedish for a person whose language is sv, and in English for one whose language is en", async () => {
    const swedish = await catalogue();
    expect(swedish["base"]?.map((option) => option.name)).toEqual(["Neutral", "Sten", "Zink", "Malva", "Oliv", "Dimma", "Gråbrun"]);
    expect(swedish["mode"]).toEqual([
      { id: "light", name: "Ljust" },
      { id: "dark", name: "Mörkt" },
      { id: "system", name: "System" },
    ]);
    expect(swedish["heading"]?.[0]).toEqual({ id: "inherit", name: "Samma som brödtext" });
    expect(swedish["body"]?.find((option) => option.id === "playfair-display")).toEqual({ id: "playfair-display", name: "Playfair", tabularDigits: true });
    expect(swedish.locks.find((lock) => lock.id === "lyra-square-corners")?.reason).toBe("Stilen Lyra har alltid raka hörn.");
    // Täthet's and Radfärg's words are docs/design/rules.md's, section 2.
    expect(swedish["density"]?.map((option) => option.name)).toEqual(["Kompakt", "Standard"]);
    expect(swedish["rowTint"]?.map((option) => option.name)).toEqual(["Av", "Åtgärd", "Alla"]);
    await jsonOf(await profile.updateMe(server, session, { language: "en" }));
    const english = await catalogue();
    expect(english["base"]?.map((option) => option.name)).toEqual(["Neutral", "Stone", "Zinc", "Mauve", "Olive", "Mist", "Taupe"]);
    expect(english["mode"]?.map((option) => option.name)).toEqual(["Light", "Dark", "System"]);
    expect(english["rowTint"]?.map((option) => option.name)).toEqual(["Off", "Action", "All"]);
    expect(english.locks.find((lock) => lock.id === "lyra-square-corners")?.reason).toBe("The Lyra style always has square corners.");
    await jsonOf(await profile.updateMe(server, session, { language: "sv" }));
  });

  it("names Talformat's values: the browser's option in words, and each fixed form by its example, -1 234,50 and -1,234.50", async () => {
    expect((await catalogue())["numberFormat"]).toEqual([
      { id: "browser", name: "Som webbläsarens språk" },
      { id: "space-comma", name: "-1 234,50" },
      { id: "comma-point", name: "-1,234.50" },
    ]);
  });
});
