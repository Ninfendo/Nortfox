// SPDX-License-Identifier: AGPL-3.0-only

import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SHADCN_COMMIT, THEMES_PATH, readThemes, renderValues, writeThemeValues } from "./shadcn-theme-values.ts";

/** A made-up themes.ts in the form shadcn's file takes: a base colour with every mode, and a hue with a few tokens. */
const THEMES = `import { type RegistryItem } from "shadcn/schema"

export const THEMES: RegistryItem[] = [
  {
    name: "plain",
    title: "Plain",
    type: "registry:theme",
    cssVars: {
      light: {
        background: "oklch(1 0 0)",
        "card-foreground": "oklch(0.145 0 0)",
        radius: "0.625rem",
      },
      dark: {
        background: "oklch(0.145 0 0)",
        border: "oklch(1 0 0 / 10%)",
      },
    },
  },
  {
    name: "hue",
    title: "Hue",
    type: "registry:theme",
    cssVars: {
      light: {
        primary: "oklch(0.555 0.163 48.998)",
      },
      dark: {
        primary: "oklch(0.473 0.137 46.201)",
      },
    },
  },
] as const satisfies RegistryItem[]

export type Theme = (typeof THEMES)[number]
`;

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

describe("readThemes", () => {
  it("gives each theme's name and its token values in light and dark, in the file's order", () => {
    expect(readThemes(THEMES)).toEqual([
      {
        name: "plain",
        light: { background: "oklch(1 0 0)", "card-foreground": "oklch(0.145 0 0)", radius: "0.625rem" },
        dark: { background: "oklch(0.145 0 0)", border: "oklch(1 0 0 / 10%)" },
      },
      { name: "hue", light: { primary: "oklch(0.555 0.163 48.998)" }, dark: { primary: "oklch(0.473 0.137 46.201)" } },
    ]);
  });

  it("reads an escape in a quoted string as JSON does", () => {
    const [plain] = readThemes(THEMES.replace('"card-foreground"', '"card-\\u0066oreground"'));
    expect(Object.keys(plain?.light ?? {})).toContain("card-foreground");
  });

  it.each([
    ["no THEMES list", THEMES.replace("export const THEMES", "export const OTHER")],
    ["a theme without a mode", THEMES.replace(/dark: \{\n\s+primary: "oklch\(0\.473 0\.137 46\.201\)",\n\s+\},/u, "")],
    ["a name twice", THEMES.replace('name: "hue"', 'name: "plain"')],
    ["a value that is not a string", THEMES.replace('"oklch(1 0 0)"', "white")],
    ["a value that is no oklch colour", THEMES.replace('"oklch(1 0 0)"', '"#ffffff"')],
    ["a radius that is no length", THEMES.replace('"0.625rem"', '"url(x)"')],
    ["a call in the list", THEMES.replace('title: "Hue",', 'title: makeTitle("Hue"),')],
    ["a spread in the list", THEMES.replace('title: "Hue",', "...extra,")],
    ["a template literal", THEMES.replace('"Hue"', "`Hue`")],
    ["a list that never ends", THEMES.slice(0, THEMES.indexOf("] as const"))],
    ["a theme that is a string", THEMES.replace("  {\n    name: \"hue\"", '  "hue",\n  {\n    name: "hue"')],
    ["a theme without a name", THEMES.replace('name: "hue",', "")],
    ["a theme without values", THEMES.replace(/cssVars: \{\n\s+light: \{\n\s+primary[^]*?\n {4}\},\n/u, "")],
    ["two entries with no comma", THEMES.replace('title: "Hue",', 'title: "Hue"')],
    ["two items with no comma", THEMES.replace("  },\n  {\n    name: \"hue\"", "  }\n  {\n    name: \"hue\"")],
    ["an entry with no colon", THEMES.replace('title: "Hue",', 'title "Hue",')],
    ["a list as a theme's values", THEMES.replace(/light: \{\n\s+primary: "oklch\(0\.555 0\.163 48\.998\)",\n\s+\}/u, 'light: ["oklch(0.555 0.163 48.998)"]')],
  ])("refuses %s", (_case, text) => {
    expect(() => readThemes(text)).toThrow();
  });
});

describe("renderValues", () => {
  it("writes the values as an engine module that names its source and its commit", () => {
    const text = renderValues(readThemes(THEMES), sha256(THEMES));
    expect(text).toBe(
      [
        "// SPDX-License-Identifier: AGPL-3.0-only",
        "",
        "// The token values of shadcn's themes, as shadcn-ui/ui holds them at",
        `// commit ${SHADCN_COMMIT}, in ${THEMES_PATH}`,
        `// (SHA-256 ${sha256(THEMES)}). MIT licence: see SOURCE.md.`,
        "// scripts/vendor/write-shadcn-theme-values.ts writes this file from a",
        "// checkout of that commit. Never edit it by hand: SOURCE.md pins its SHA-256.",
        "",
        "/** Each theme's token values, by mode, as CSS values. */",
        "export const SHADCN_THEMES = {",
        "  plain: {",
        "    light: {",
        '      background: "oklch(1 0 0)",',
        '      "card-foreground": "oklch(0.145 0 0)",',
        '      radius: "0.625rem",',
        "    },",
        "    dark: {",
        '      background: "oklch(0.145 0 0)",',
        '      border: "oklch(1 0 0 / 10%)",',
        "    },",
        "  },",
        "  hue: {",
        "    light: {",
        '      primary: "oklch(0.555 0.163 48.998)",',
        "    },",
        "    dark: {",
        '      primary: "oklch(0.473 0.137 46.201)",',
        "    },",
        "  },",
        "} as const;",
        "",
      ].join("\n"),
    );
  });
});

describe("writeThemeValues", () => {
  const made: string[] = [];
  afterEach(() => {
    for (const folder of made.splice(0)) {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("reads themes.ts from a checkout, writes the module, and gives both SHA-256 values for SOURCE.md", () => {
    const checkout = mkdtempSync(join(tmpdir(), "shadcn-checkout-"));
    const out = mkdtempSync(join(tmpdir(), "shadcn-values-"));
    made.push(checkout, out);
    mkdirSync(join(checkout, "apps/v4/registry"), { recursive: true });
    writeFileSync(join(checkout, THEMES_PATH), THEMES);
    const target = join(out, "values.ts");
    const hashes = writeThemeValues(checkout, target);
    const written = readFileSync(target, "utf8");
    expect(written).toBe(renderValues(readThemes(THEMES), sha256(THEMES)));
    expect(hashes).toEqual({ source: sha256(THEMES), output: sha256(written) });
  });
});
