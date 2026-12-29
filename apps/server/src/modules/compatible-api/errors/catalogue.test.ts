// SPDX-License-Identifier: AGPL-3.0-only

// The compatible surface's error catalogue (issue #14, Errors; plan 2.4):
// each code of the slice with its status, shape and message, as the
// established API gives them. A 400 and the 500 have lower-case keys inside
// ErrorInformation, the routing errors and the one of a path id that is not
// an integer are bare, a 404 and the 403 of a request with no token are
// capitalised, and the 401 of a token that names nothing is
// {"message":"unauthorized"}. The messages are fixed texts, the same for
// every person's language, and never packages/i18n's (plan D8).

import { describe, expect, it } from "vitest";
import { bearer, buildTestApp, testResolver, tokenPrincipalOf, untouchedDatabase } from "../../../../test/api.ts";
import { wireResponse } from "../wire/json.ts";
import { CATALOGUE, UNAUTHORIZED, compatibleError, type CodedEntry } from "./catalogue.ts";

/** The start of an escape, a backslash and u, so each expected escape below names its code unit in hex. */
const U = "\\u";

/** The answer's body, as the wire writes it. */
async function wired(entry: Parameters<typeof compatibleError>[0], values?: Readonly<Record<string, string>>): Promise<{ status: number; text: string }> {
  const response = wireResponse(compatibleError(entry, values));
  return { status: response.status, text: await response.text() };
}

/** Each code: its status, shape and message (issue #14, the table of errors; plan D40), and after them those of later slices. */
const ROWS: readonly (readonly [code: number, status: number, shape: CodedEntry["shape"], message: string])[] = [
  [2000764, 400, "bare", "No such route.(method: {method}, path: {path})"],
  [2004968, 400, "bare", "Fältet id är inte ett heltal"],
  [2000588, 400, "lower", "Ogiltig parameter i anropet."],
  [2002585, 400, "lower", "Värdet måste vara ett heltal ({value})."],
  [2001357, 400, "lower", "Värdet har ett för stort värde (9223372036854775807)"],
  [2000866, 400, "lower", "Felaktig sorteringsordning har angivits."],
  [2000865, 400, "lower", "Ett felaktigt fält för sortering har använts."],
  [2000587, 400, "lower", "Ett ogiltigt filter har använts."],
  [2001889, 400, "lower", "Angiven sida hittades ej ({page})."],
  [2000734, 400, "lower", "Ogiltig tidstämpel."],
  [2000302, 400, "lower", "Failed to format date. Not given in any of the valid formats."],
  [2000647, 400, "lower", "Endast numeriskt id är tillåtet."],
  [2000689, 400, "lower", "Bokföringsåret existerar inte."],
  [1000029, 400, "lower", "Internal error"],
  [2000690, 400, "lower", "Felaktigt datumformat för GET-parameter financialyeardate."],
  [2001415, 400, "lower", "Inget bokföringsår existerar för valt datum."],
  [2000663, 400, "lower", "Har inte behörighet för scope."],
  [2000311, 403, "upper", "Kan inte logga in, access-token eller client-secret saknas."],
  [2001392, 400, "lower", "Ingen eller felaktig typ av data."],
  [2001399, 400, "lower", "Felaktigt fältnamn ({field})"],
  [2000996, 400, "lower", "Fältet är av typen float. ({field})"],
  [2000321, 400, "lower", "Fältet {field} är endast läsbart."],
  [2000320, 400, "lower", "Fältet {field} är endast läsbart."],
  [2002115, 400, "lower", "Error deserializing JSON: JSON_ERROR_SYNTAX"],
  [1000030, 400, "lower", "Invalid response type"],
  [1000031, 400, "lower", "Invalid content type"],
  [1000003, 500, "lower", "System exception"],
  // Slice 3a, the shared rules (issue #294, The new codes).
  [2001452, 400, "lower", "Kontot måste vara numeriskt och mellan ett till fyra tecken långt."],
  [2000342, 400, "lower", "Nyckelfältet {field} får inte ändras."],
  [2000995, 400, "lower", "Fältet får endast innehålla numeriska värden utan decimaler. ({field})"],
  [2000134, 400, "lower", "Värdet måste vara en boolean ({value})"],
  [0, 400, "lower", "Fältet {field} saknas"],
  [2000107, 400, "lower", "Värdet är för långt ({value})"],
  [2000359, 400, "lower", "Värdet innehåller ej tillåtna tecken. ({value})"],
  [1000002, 400, "lower", "Ett av fälten innehåller ej tillåtna tecken eller klassas som riskfylld."],
];

/** A not-found refusal's row that a test passes in, with a code seen live (plan D44): 3b ships it with the year's read. */
const NOT_FOUND: CodedEntry = { code: 2000424, status: 404, shape: "upper", message: "Kan inte hitta bokföringsåret." };

describe("the catalogue", () => {
  it("holds exactly the codes of the slice, each with its status, shape and message", () => {
    const held = Object.values(CATALOGUE).map((entry) => [entry.code, entry.status, entry.shape, entry.message] as const);
    expect([...held].sort((a, b) => a[0] - b[0])).toEqual([...ROWS].sort((a, b) => a[0] - b[0]));
  });

  it("gives each code once", () => {
    const codes = Object.values(CATALOGUE).map((entry) => entry.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("has no row for 2000310, which the slice does not use (plan D57)", () => {
    expect(Object.values(CATALOGUE).map((entry) => entry.code)).not.toContain(2000310);
  });
});

describe("compatibleError", () => {
  it("writes a 400 with lower-case keys inside ErrorInformation", async () => {
    expect(await wired(CATALOGUE.unknownParameter)).toEqual({
      status: 400,
      text: String.raw`{"ErrorInformation":{"error":1,"message":"Ogiltig parameter i anropet.","code":2000588}}`,
    });
  });

  it("writes the 500 with lower-case keys, as a 400", async () => {
    expect(await wired(CATALOGUE.systemException)).toEqual({
      status: 500,
      text: String.raw`{"ErrorInformation":{"error":1,"message":"System exception","code":1000003}}`,
    });
  });

  it("writes the routing error bare, with the method and the path, and / as \\/", async () => {
    expect(await wired(CATALOGUE.noSuchRoute, { method: "GET", path: "3/companyinformation/1" })).toEqual({
      status: 400,
      text: String.raw`{"error":1,"message":"No such route.(method: GET, path: 3\/companyinformation\/1)","code":2000764}`,
    });
  });

  it("writes the error of a path id that is not an integer bare", async () => {
    expect(await wired(CATALOGUE.idNotInteger)).toEqual({ status: 400, text: `{"error":1,"message":"F${U}00e4ltet id ${U}00e4r inte ett heltal","code":2004968}` });
  });

  it("writes a test-only not-found row with capitalised keys", async () => {
    expect(await wired(NOT_FOUND)).toEqual({
      status: 404,
      text: `{"ErrorInformation":{"Error":1,"Message":"Kan inte hitta bokf${U}00f6rings${U}00e5ret.","Code":2000424}}`,
    });
  });

  it("writes 2000311 as 403 with capitalised keys, and no (2) in its text", async () => {
    const answer = await wired(CATALOGUE.noToken);
    expect(answer).toEqual({
      status: 403,
      text: String.raw`{"ErrorInformation":{"Error":1,"Message":"Kan inte logga in, access-token eller client-secret saknas.","Code":2000311}}`,
    });
    expect(answer.text).not.toContain("(2)");
  });

  it("writes the 401 as exactly {\"message\":\"unauthorized\"}, 26 bytes, with no code", async () => {
    const answer = await wired(UNAUTHORIZED);
    expect(answer).toEqual({ status: 401, text: '{"message":"unauthorized"}' });
    expect(Buffer.byteLength(answer.text)).toBe(26);
  });

  it.each([
    [2001357, CATALOGUE.tooLarge, `{"ErrorInformation":{"error":1,"message":"V${U}00e4rdet har ett f${U}00f6r stort v${U}00e4rde (9223372036854775807)","code":2001357}}`],
    [2000690, CATALOGUE.yearDateForm, `{"ErrorInformation":{"error":1,"message":"Felaktigt datumformat f${U}00f6r GET-parameter financialyeardate.","code":2000690}}`],
    [1000029, CATALOGUE.internalError, String.raw`{"ErrorInformation":{"error":1,"message":"Internal error","code":1000029}}`],
  ])("writes %i with lower-case keys and its text", async (_code, entry, text) => {
    expect(await wired(entry)).toEqual({ status: 400, text });
  });

  it("fills each placeholder with its value as it is, once, and never a value's own braces", async () => {
    expect(await wired(CATALOGUE.notAnInteger, { value: "{value}" })).toEqual({
      status: 400,
      text: `{"ErrorInformation":{"error":1,"message":"V${U}00e4rdet m${U}00e5ste vara ett heltal ({value}).","code":2002585}}`,
    });
    expect(await wired(CATALOGUE.readOnlyOnCreate, { field: "VoucherNumber" })).toEqual({
      status: 400,
      text: `{"ErrorInformation":{"error":1,"message":"F${U}00e4ltet VoucherNumber ${U}00e4r endast l${U}00e4sbart.","code":2000321}}`,
    });
  });

  it("picks a counted message's words by its count: one for 1, and the other for every other count", async () => {
    const counted: CodedEntry = { code: 2001251, status: 400, shape: "lower", message: { one: "{count} verifikation", other: "{count} verifikationer" } };
    for (const [count, told] of [
      ["0", "0 verifikationer"],
      ["1", "1 verifikation"],
      ["2", "2 verifikationer"],
      ["11", "11 verifikationer"],
      ["21", "21 verifikationer"],
    ] as const) {
      expect((await wired(counted, { count })).text).toBe(`{"ErrorInformation":{"error":1,"message":"${told}","code":2001251}}`);
    }
    expect(() => compatibleError(counted)).toThrow("The message of 2001251 needs the value count, and the call gave none.");
  });

  it("writes code 0 as a number, naming the field that is missing", async () => {
    expect(await wired(CATALOGUE.missingField, { field: "Description" })).toEqual({
      status: 400,
      text: `{"ErrorInformation":{"error":1,"message":"F${U}00e4ltet Description saknas","code":0}}`,
    });
  });

  it("throws when a placeholder has no value: a fault of the server", () => {
    expect(() => compatibleError(CATALOGUE.pageNotFound)).toThrow("The message of 2001889 needs the value page, and the call gave none.");
    // A value that only the object's prototype holds is no value.
    const inherited = Object.assign(Object.create({ path: "3/x" }) as Record<string, string>, { method: "GET" });
    expect(() => compatibleError(CATALOGUE.noSuchRoute, inherited)).toThrow(
      "The message of 2000764 needs the value path, and the call gave none.",
    );
  });
});

describe("the texts in every language (plan D8)", () => {
  it("are the same bytes for a person whose language is en and one whose language is sv: 2000663 and 2000311", async () => {
    const company = "6a1f2b3c-4d5e-4f60-8172-839a4b5c6d7e";
    const [english, swedish] = await Promise.all([
      tokenPrincipalOf(company, { scopes: ["profile"] }).then((principal) => ({ ...principal, language: "en" as const })),
      tokenPrincipalOf(company, { scopes: ["profile"] }),
    ]);
    const { hono } = buildTestApp({ database: untouchedDatabase(), resolve: testResolver({ english, swedish }) });
    const texts = async (headers: Record<string, string>): Promise<string> => {
      const response = await hono.request("/3/companyinformation", { headers });
      return `${String(response.status)} ${await response.text()}`;
    };
    const scope = `400 {"ErrorInformation":{"error":1,"message":"Har inte beh${U}00f6righet f${U}00f6r scope.","code":2000663}}`;
    expect(await texts(bearer("english"))).toBe(scope);
    expect(await texts(bearer("swedish"))).toBe(scope);
    const noToken = String.raw`403 {"ErrorInformation":{"Error":1,"Message":"Kan inte logga in, access-token eller client-secret saknas.","Code":2000311}}`;
    expect(await texts({ "accept-language": "en" })).toBe(noToken);
    expect(await texts({ "accept-language": "sv" })).toBe(noToken);
  });
});
