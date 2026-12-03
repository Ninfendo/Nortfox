// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import { en } from "./catalogue/en.ts";
import { sv } from "./catalogue/sv.ts";
import { fill, message, translator } from "./translate.ts";

describe("a translator", () => {
  it("gives the Swedish text and the English text of a key", () => {
    expect(translator("sv", sv).t("health.checking")).toBe("Kontrollerar servern…");
    expect(translator("en", en).t("health.checking")).toBe("Checking the server…");
  });

  it("names its language", () => {
    expect(translator("en", en).language).toBe("en");
  });

  it("fills each placeholder with its value", () => {
    expect(translator("sv", sv).t("health.up", { version: "1.2.3" })).toBe("Servern är uppe. Version 1.2.3.");
    expect(translator("en", en).t("health.answered", { status: 503 })).toBe("The server answered with status 503.");
  });

  it("throws when a value is missing, and names the key and the placeholder", () => {
    const { t } = translator("sv", sv);
    const unchecked = t as (key: string, values?: Record<string, string | number>) => string;
    expect(() => unchecked("health.up")).toThrow('The text health.up needs the value "version".');
    expect(() => unchecked("health.up", { other: "1" })).toThrow('The text health.up needs the value "version".');
  });

  it("throws on a key that no catalogue has", () => {
    const unchecked = translator("sv", sv).t as (key: string) => string;
    expect(() => unchecked("no.such.key")).toThrow("The catalogue has no text no.such.key.");
  });

  it("chooses the plural form by the language's plural rules", () => {
    const catalogue = { items: { one: "{count} rad", other: "{count} rader" } };
    expect(fill("sv", catalogue.items, { count: 1 }, "items")).toBe("1 rad");
    expect(fill("sv", catalogue.items, { count: 0 }, "items")).toBe("0 rader");
    expect(fill("sv", catalogue.items, { count: 12 }, "items")).toBe("12 rader");
    expect(fill("en", { one: "{count} row", other: "{count} rows" }, { count: 1 }, "items")).toBe("1 row");
    expect(fill("en", { one: "{count} row", other: "{count} rows" }, { count: 2 }, "items")).toBe("2 rows");
  });

  it("refuses a plural text without a whole count", () => {
    const plural = { one: "{count} rad", other: "{count} rader" };
    expect(() => fill("sv", plural, {}, "items")).toThrow('The text items needs the value "count", a number.');
    expect(() => fill("sv", plural, { count: "1" }, "items")).toThrow('The text items needs the value "count", a number.');
  });

  it("leaves a value that holds a placeholder's form as it is", () => {
    expect(translator("sv", sv).t("health.up", { version: "{version}" })).toBe("Servern är uppe. Version {version}.");
  });
});

describe("a message", () => {
  it("is a key and its values, which a translator writes in its language", () => {
    const up = message("health.up", { version: "2.0.0" });
    expect(up).toEqual({ key: "health.up", values: { version: "2.0.0" } });
    expect(translator("sv", sv).text(up)).toBe("Servern är uppe. Version 2.0.0.");
    expect(translator("en", en).text(up)).toBe("The server is up. Version 2.0.0.");
  });

  it("has no values when its text has no placeholder", () => {
    expect(message("health.checking")).toEqual({ key: "health.checking" });
    expect(translator("en", en).text(message("health.unreachable"))).toBe("The server could not be reached.");
  });
});
