// SPDX-License-Identifier: AGPL-3.0-only

// A person's appearance through /v1 (issue #13; plan 2.10): getMyAppearance,
// updateMyAppearance and resetMyAppearance. With no saved values a person
// gets the company style's, which is NortFox's default until slice 4g, with
// Talformat browser. A save resolves the values and checks the contrast
// pairs of the modes they use, and a pair below its minimum refuses the whole
// save with 422 contrast-too-low and the pairs (I6). A value outside the
// catalogue, CSS text too, is 400 invalid-value at its field (I7). The values
// are the person's own: no other person's session or token reads or changes
// them (I27). The people and the companies are made up.

import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { APPEARANCE_SETTINGS, DEFAULT_APPEARANCE, SHADCN_THEMES, type AppearanceValues, type ThemeData } from "@nortfox/engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appPool, type AppPool } from "../../../test/api.ts";
import { freshDatabase, type TestDatabase } from "../../../test/database.ts";
import { expectNoTokensButIssuedFromSignInApps } from "../../../test/oauth.ts";
import { addSignInIdentity, getAs, jsonOf, signIn, signInApp, testClock, writeAs, type SignInApp } from "../../../test/sign-in.ts";
import { asToken, makeApiToken } from "../../../test/tokens.ts";
import { apiCompany, type ApiCompany } from "../../../test/users.ts";

const PATH = "/v1/me/appearance";

/**
 * shadcn's values with two text pairs that fail: stone's foreground in light mode made as light as its
 * background, and taupe's foreground in dark mode made as dark as its background.
 */
const FAILING: ThemeData = {
  ...(SHADCN_THEMES as unknown as ThemeData),
  stone: { light: { ...SHADCN_THEMES.stone.light, foreground: "oklch(0.98 0 0)" }, dark: SHADCN_THEMES.stone.dark },
  taupe: { light: SHADCN_THEMES.taupe.light, dark: { ...SHADCN_THEMES.taupe.dark, foreground: "oklch(0.18 0 0)" } },
};

describe("a person's appearance", () => {
  let db: TestDatabase;
  let app: Client;
  let owner: Client;
  let pool: AppPool;
  let server: SignInApp;
  let failing: SignInApp;
  let alfa: ApiCompany;

  beforeAll(async () => {
    db = await freshDatabase();
    app = await db.connect("app");
    owner = await db.connect("owner");
    pool = appPool(db, 6);
    server = signInApp(pool.database, { clock: testClock() });
    failing = signInApp(pool.database, { clock: testClock(), options: { appearanceThemes: FAILING } });
    alfa = await apiCompany(server, { app, owner }, "Testbolaget Utseende AB");
  });

  afterAll(async () => {
    expectNoTokensButIssuedFromSignInApps();
    await pool.pool.end();
    await db.close();
  });

  /** A person signed in on `target`, in no company. */
  async function signedIn(target: SignInApp = server): Promise<string> {
    return (await signIn(target, await addSignInIdentity(owner))).session;
  }

  const read = async (session: string, target: SignInApp = server): Promise<unknown> => jsonOf(await getAs(target, session, PATH));
  const save = (session: string, values: unknown, target: SignInApp = server, key?: string): Promise<Response> =>
    writeAs(target, session, "PUT", PATH, values, key === undefined ? {} : { key });

  it("gives a person with no saved values the company style's, NortFox's default, with Talformat browser", async () => {
    expect(await read(await signedIn())).toEqual({ source: "company", values: DEFAULT_APPEARANCE });
    expect(DEFAULT_APPEARANCE.numberFormat).toBe("browser");
    expect(await read(alfa.session)).toEqual({ source: "company", values: DEFAULT_APPEARANCE });
  });

  it("saves the values and reads them back as the person's own, in every company", async () => {
    const session = await signedIn();
    const values: AppearanceValues = { ...DEFAULT_APPEARANCE, style: "lyra", base: "olive", accent: "teal", chart: "amber", mode: "system", menu: "inverted", body: "lora", heading: "playfair-display" };
    expect(await jsonOf(await save(session, values))).toEqual({ source: "own", values });
    expect(await read(session)).toEqual({ source: "own", values });
  });

  it("reads Talformat back, and a reset gives browser again (F1, the API's half)", async () => {
    const session = await signedIn();
    expect(await jsonOf(await save(session, { ...DEFAULT_APPEARANCE, numberFormat: "comma-point" }))).toEqual({ source: "own", values: { ...DEFAULT_APPEARANCE, numberFormat: "comma-point" } });
    expect(await read(session)).toMatchObject({ source: "own", values: { numberFormat: "comma-point" } });
    await jsonOf(await save(session, { ...DEFAULT_APPEARANCE, numberFormat: "space-comma" }));
    expect(await read(session)).toMatchObject({ values: { numberFormat: "space-comma" } });
    expect((await writeAs(server, session, "DELETE", PATH, undefined)).status).toBe(204);
    expect(await read(session)).toEqual({ source: "company", values: DEFAULT_APPEARANCE });
  });

  it("keeps a saved value that a lock overrides: the lock holds when the values are used, never when they are saved", async () => {
    const session = await signedIn();
    const values = { ...DEFAULT_APPEARANCE, style: "lyra", radius: "large", menu: "inverted-translucent", menuAccent: "bold", mode: "dark", body: "raleway" } as const;
    await jsonOf(await save(session, values));
    expect(await read(session)).toEqual({ source: "own", values });
  });

  it("refuses a theme whose contrast pairs fail with 422 contrast-too-low and the pairs, and saves nothing (I6)", async () => {
    const session = await signedIn(failing);
    const refused = await jsonOf<{ code: string; data: { pairs: unknown[] }; detail: string }>(await save(session, { ...DEFAULT_APPEARANCE, base: "stone", accent: "stone", chart: "stone" }, failing), 422);
    expect(refused).toEqual({
      type: "about:blank",
      title: "Unprocessable Content",
      status: 422,
      code: "contrast-too-low",
      detail: "Utseendet sparades inte: minst ett färgpar klarar inte kontrastkravet efter justeringen. data.pairs anger varje par.",
      data: { pairs: [{ mode: "light", foreground: "foreground", background: "background", ratio: expect.closeTo(1.04, 1) as number, minimum: 4.5 }] },
    });
    expect(await read(session, failing)).toEqual({ source: "company", values: DEFAULT_APPEARANCE });
    // The same base in dark mode uses none of the failing values, so it is saved.
    await jsonOf(await save(session, { ...DEFAULT_APPEARANCE, base: "stone", accent: "stone", chart: "stone", mode: "dark" }, failing));
    // And with system, which uses both modes, the light mode's pair refuses it again.
    await jsonOf(await save(session, { ...DEFAULT_APPEARANCE, base: "stone", accent: "stone", chart: "stone", mode: "system" }, failing), 422);
    expect(await read(session, failing)).toMatchObject({ source: "own", values: { mode: "dark" } });
  });

  it("checks the dark mode's pairs too for system: a pair that fails only in dark mode refuses the save (I6)", async () => {
    const session = await signedIn(failing);
    const taupe = { ...DEFAULT_APPEARANCE, base: "taupe", accent: "taupe", chart: "taupe" } as const;
    const refused = await jsonOf<{ code: string; data: { pairs: unknown[] } }>(await save(session, { ...taupe, mode: "system" }, failing), 422);
    expect(refused.code).toBe("contrast-too-low");
    expect(refused.data.pairs).toEqual([{ mode: "dark", foreground: "foreground", background: "background", ratio: expect.closeTo(1.05, 1) as number, minimum: 4.5 }]);
    expect(await read(session, failing)).toEqual({ source: "company", values: DEFAULT_APPEARANCE });
    // Light mode uses none of the failing values, so it is saved.
    await jsonOf(await save(session, { ...taupe, mode: "light" }, failing));
    expect(await read(session, failing)).toEqual({ source: "own", values: { ...taupe, mode: "light" } });
  });

  it("refuses by REST a value outside the catalogue, and CSS text, in each field with 400 invalid-value at its pointer (I7)", async () => {
    const session = await signedIn();
    for (const setting of Object.keys(APPEARANCE_SETTINGS)) {
      for (const bad of ["gray", "red;}", "url(x)"]) {
        const refused = await jsonOf<{ code: string; errors: { code: string; pointer: string }[] }>(await save(session, { ...DEFAULT_APPEARANCE, [setting]: bad }), 400);
        expect(refused.code).toBe("invalid-request");
        expect(refused.errors.map(({ code, pointer }) => ({ code, pointer }))).toEqual([{ code: "invalid-value", pointer: `/${setting}` }]);
      }
    }
    expect(await read(session)).toEqual({ source: "company", values: DEFAULT_APPEARANCE });
  });

  it("the shortcuts switch is read back and reset: on by default, off once saved so, on and off again on the saved row, and on after Återställ (I32)", async () => {
    const session = await signedIn();
    expect(await read(session)).toEqual({ source: "company", values: { ...DEFAULT_APPEARANCE, singleKeyShortcuts: true } });
    const off: AppearanceValues = { ...DEFAULT_APPEARANCE, singleKeyShortcuts: false };
    expect(await jsonOf(await save(session, off))).toEqual({ source: "own", values: off });
    expect(await read(session)).toEqual({ source: "own", values: off });
    // The row exists now, so each later save changes it: the switch on again, then off with another value.
    const on: AppearanceValues = { ...DEFAULT_APPEARANCE, singleKeyShortcuts: true };
    expect(await jsonOf(await save(session, on))).toEqual({ source: "own", values: on });
    expect(await read(session)).toEqual({ source: "own", values: on });
    const offInDark: AppearanceValues = { ...DEFAULT_APPEARANCE, mode: "dark", singleKeyShortcuts: false };
    expect(await jsonOf(await save(session, offInDark))).toEqual({ source: "own", values: offInDark });
    expect(await read(session)).toEqual({ source: "own", values: offInDark });
    expect((await writeAs(server, session, "DELETE", PATH, undefined)).status).toBe(204);
    expect(await read(session)).toEqual({ source: "company", values: DEFAULT_APPEARANCE });
    expect(DEFAULT_APPEARANCE.singleKeyShortcuts).toBe(true);
  });

  it("refuses a save that leaves out the shortcuts switch, or gives it as a string, with 400 at /singleKeyShortcuts (I32)", async () => {
    const session = await signedIn();
    const without = Object.fromEntries(Object.entries(DEFAULT_APPEARANCE).filter(([field]) => field !== "singleKeyShortcuts"));
    for (const [body, code] of [
      [without, "missing-field"],
      [{ ...DEFAULT_APPEARANCE, singleKeyShortcuts: "false" }, "invalid-type"],
    ] as const) {
      const refused = await jsonOf<{ code: string; errors: { code: string; pointer: string }[] }>(await save(session, body), 400);
      expect(refused.code).toBe("invalid-request");
      expect(refused.errors.map(({ code: found, pointer }) => ({ code: found, pointer }))).toEqual([{ code, pointer: "/singleKeyShortcuts" }]);
    }
    expect(await read(session)).toEqual({ source: "company", values: DEFAULT_APPEARANCE });
  });

  it("gives a repeat with the same key the first answer, and a key of another request 422", async () => {
    const session = await signedIn();
    const key = randomUUID();
    const first = await jsonOf(await save(session, { ...DEFAULT_APPEARANCE, mode: "dark" }, server, key));
    await jsonOf(await save(session, { ...DEFAULT_APPEARANCE, mode: "system" }));
    expect(await jsonOf(await save(session, { ...DEFAULT_APPEARANCE, mode: "dark" }, server, key))).toEqual(first);
    expect(await read(session)).toMatchObject({ values: { mode: "system" } });
    expect((await jsonOf<{ code: string }>(await save(session, { ...DEFAULT_APPEARANCE, mode: "light" }, server, key), 422)).code).toBe("idempotency-key-reused");
  });

  it("answers two saves at once with 200 each, and keeps one of them whole", async () => {
    const session = await signedIn();
    const one = { ...DEFAULT_APPEARANCE, base: "zinc", accent: "zinc", chart: "zinc" } as const;
    const two = { ...DEFAULT_APPEARANCE, base: "mist", accent: "red", chart: "blue" } as const;
    const answers = await Promise.all([save(session, one), save(session, two)]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    const kept = ((await read(session)) as { values: AppearanceValues }).values;
    expect([one, two]).toContainEqual(kept);
  });

  it("gives a value that the catalogue no longer holds the default's value of its setting", async () => {
    const person = await addSignInIdentity(owner);
    const session = (await signIn(server, person)).session;
    await jsonOf(await save(session, { ...DEFAULT_APPEARANCE, mode: "dark", style: "mira" }));
    await owner.query("UPDATE access.appearances SET style = 'retired-style' WHERE identity_id = $1", [person.id]);
    expect(await read(session)).toEqual({ source: "own", values: { ...DEFAULT_APPEARANCE, mode: "dark" } });
  });

  it("lets no other person's session or token read or change a person's values (I27, the API's half)", async () => {
    const alva = await signedIn();
    const bodil = await signedIn();
    await jsonOf(await save(alva, { ...DEFAULT_APPEARANCE, base: "taupe", accent: "taupe", chart: "taupe" }));
    // Bodil's session and her token read, save and reset only her own.
    expect(await read(bodil)).toEqual({ source: "company", values: DEFAULT_APPEARANCE });
    await jsonOf(await save(bodil, { ...DEFAULT_APPEARANCE, mode: "dark" }));
    expect((await writeAs(server, bodil, "DELETE", PATH, undefined)).status).toBe(204);
    const token = (await makeApiToken(server, alfa.session, { scopes: ["profile"] })).token;
    expect(await jsonOf(await asToken(server, token, "GET", PATH))).toEqual({ source: "company", values: DEFAULT_APPEARANCE });
    await jsonOf(await asToken(server, token, "PUT", PATH, { body: { ...DEFAULT_APPEARANCE, mode: "system" } }));
    expect(await read(alfa.session)).toMatchObject({ source: "own", values: { mode: "system" } });
    expect((await asToken(server, token, "DELETE", PATH)).status).toBe(204);
    // Alva's own values are as she saved them.
    expect(await read(alva)).toEqual({ source: "own", values: { ...DEFAULT_APPEARANCE, base: "taupe", accent: "taupe", chart: "taupe" } });
  });
});
