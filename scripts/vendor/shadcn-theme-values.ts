// SPDX-License-Identifier: AGPL-3.0-only

// The logic of the dev script that writes packages/engine/src/appearance/values.ts,
// the token values of shadcn's themes at the commit that docs/design/theming.md
// pins (plan, slice 2d, part 2). It reads apps/v4/registry/themes.ts from a
// local checkout of shadcn-ui/ui at that commit, as text: it never runs the
// file, and it refuses every form but the plain object literals that the file
// holds. It makes no request: the checkout is the person's own.
//
//   node scripts/vendor/write-shadcn-theme-values.ts <checkout>
//
// The script prints the SHA-256 of the file it read and of the file it wrote,
// which packages/engine/src/appearance/SOURCE.md records.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The commit of shadcn-ui/ui that docs/design/theming.md pins, c0d63c339d. */
export const SHADCN_COMMIT = "c0d63c339d6cd2fc26135590a54cf1f362269451";

/** The file of the checkout that holds the themes. */
export const THEMES_PATH = "apps/v4/registry/themes.ts";

/** One theme of shadcn's list: its name, and its token values in light and dark mode. */
export interface ThemeEntry {
  readonly name: string;
  readonly light: Readonly<Record<string, string>>;
  readonly dark: Readonly<Record<string, string>>;
}

/** What a token's value may be: an oklch colour, or for radius a length in rem. */
const OKLCH = /^oklch\((?:\d+(?:\.\d+)?|\.\d+) (?:\d+(?:\.\d+)?|\.\d+) (?:\d+(?:\.\d+)?|\.\d+)(?: \/ \d+(?:\.\d+)?%?)?\)$/u;
const REM = /^\d+(?:\.\d+)?rem$/u;

type Literal = string | Literal[] | { readonly [key: string]: Literal };

/** The tokens of the object literals the file holds: punctuation, a quoted string, or a name. Anything else is refused. */
const TOKEN = /\s*(?:([{}[\]:,])|"((?:[^"\\\n]|\\.)*)"|([A-Za-z_$][\w$-]*))/uy;

/** A reader of the object literal that starts at `start`, by recursive descent. */
function literalAt(source: string, start: number): Literal {
  TOKEN.lastIndex = start;
  const next = (): { readonly punct?: string; readonly text?: string; readonly name?: string } => {
    const at = TOKEN.lastIndex;
    const match = TOKEN.exec(source);
    if (match === null) {
      throw new Error(`themes.ts holds a form that the script does not read, at offset ${String(at)}.`);
    }
    const [, punct, text, name] = match;
    return punct !== undefined ? { punct } : text !== undefined ? { text: JSON.parse(`"${text}"`) as string } : { name: name ?? "" };
  };
  const value = (token: ReturnType<typeof next>): Literal => {
    if (token.text !== undefined) {
      return token.text;
    }
    if (token.punct === "[") {
      const items: Literal[] = [];
      for (let item = next(); item.punct !== "]"; item = next()) {
        items.push(value(item));
        const after = next();
        if (after.punct === "]") {
          break;
        }
        if (after.punct !== ",") {
          throw new Error("themes.ts has a list item that is not followed by a comma.");
        }
      }
      return items;
    }
    if (token.punct === "{") {
      const object: Record<string, Literal> = {};
      for (let key = next(); key.punct !== "}"; key = next()) {
        const name = key.text ?? key.name;
        if (name === undefined || next().punct !== ":") {
          throw new Error("themes.ts has an object entry that is not a name, a colon and a value.");
        }
        object[name] = value(next());
        const after = next();
        if (after.punct === "}") {
          break;
        }
        if (after.punct !== ",") {
          throw new Error("themes.ts has an object entry that is not followed by a comma.");
        }
      }
      return object;
    }
    throw new Error("themes.ts holds a value that is not a string, a list or an object.");
  };
  return value(next());
}

/** The token values of one mode, each a string in the form a token takes. */
function modeOf(name: string, mode: string, values: Literal | undefined): Record<string, string> {
  if (typeof values !== "object" || Array.isArray(values)) {
    throw new Error(`The theme ${name} has no ${mode} values.`);
  }
  const tokens: Record<string, string> = {};
  for (const [token, value] of Object.entries(values)) {
    if (typeof value !== "string" || !(token === "radius" ? REM : OKLCH).test(value)) {
      throw new Error(`The theme ${name} has a ${mode} value of ${token} that is not ${token === "radius" ? "a length in rem" : "an oklch colour"}.`);
    }
    tokens[token] = value;
  }
  return tokens;
}

/** The themes of shadcn's themes.ts, in its order: each name with its light and dark values. */
export function readThemes(source: string): ThemeEntry[] {
  const start = /export const THEMES: RegistryItem\[\] = \[/u.exec(source);
  if (start === null) {
    throw new Error("themes.ts has no THEMES list.");
  }
  const list = literalAt(source, start.index + start[0].length - 1);
  const themes: ThemeEntry[] = [];
  for (const item of list as Literal[]) {
    if (typeof item !== "object" || Array.isArray(item) || typeof item["name"] !== "string") {
      throw new Error("themes.ts has a theme that is not an object with a name.");
    }
    const name = item["name"];
    if (themes.some((theme) => theme.name === name)) {
      throw new Error(`themes.ts names the theme ${name} twice.`);
    }
    const cssVars = item["cssVars"];
    const modes = typeof cssVars === "object" && !Array.isArray(cssVars) ? cssVars : {};
    themes.push({ name, light: modeOf(name, "light", modes["light"]), dark: modeOf(name, "dark", modes["dark"]) });
  }
  return themes;
}

/** A key as the module writes it: bare when it is a name, quoted otherwise. */
function keyOf(token: string): string {
  return /^[A-Za-z_$][\w$]*$/u.test(token) ? token : JSON.stringify(token);
}

/** The engine module of the themes' values, which names its source, the source's SHA-256 and the commit. */
export function renderValues(themes: readonly ThemeEntry[], sourceSha256: string): string {
  const mode = (label: string, tokens: Readonly<Record<string, string>>): string[] => [
    `    ${label}: {`,
    ...Object.entries(tokens).map(([token, value]) => `      ${keyOf(token)}: ${JSON.stringify(value)},`),
    "    },",
  ];
  return [
    "// SPDX-License-Identifier: AGPL-3.0-only",
    "",
    "// The token values of shadcn's themes, as shadcn-ui/ui holds them at",
    `// commit ${SHADCN_COMMIT}, in ${THEMES_PATH}`,
    `// (SHA-256 ${sourceSha256}). MIT licence: see SOURCE.md.`,
    "// scripts/vendor/write-shadcn-theme-values.ts writes this file from a",
    "// checkout of that commit. Never edit it by hand: SOURCE.md pins its SHA-256.",
    "",
    "/** Each theme's token values, by mode, as CSS values. */",
    "export const SHADCN_THEMES = {",
    ...themes.flatMap((theme) => [`  ${keyOf(theme.name)}: {`, ...mode("light", theme.light), ...mode("dark", theme.dark), "  },"]),
    "} as const;",
    "",
  ].join("\n");
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/** Reads themes.ts from the checkout, writes the module at `target`, and gives the SHA-256 of both for SOURCE.md. */
export function writeThemeValues(checkout: string, target: string): { readonly source: string; readonly output: string } {
  const source = readFileSync(join(checkout, THEMES_PATH), "utf8");
  const output = renderValues(readThemes(source), sha256(source));
  writeFileSync(target, output);
  return { source: sha256(source), output: sha256(output) };
}
