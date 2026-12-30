// SPDX-License-Identifier: AGPL-3.0-only

// The lint rules that guard the architecture fail on a bad input: only the
// client calls the server, the engine stays pure, and each part imports only
// what docs/plan.md, section 3 allows.

import { ESLint } from "eslint";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
import { SERVER_PATHS } from "./deploy.ts";

/** The repository's root. */
const ROOT = fileURLToPath(new URL("../..", import.meta.url));

const eslint = new ESLint({
  cwd: ROOT,
  // The probes are not files in a TypeScript project, so the type-aware rules
  // are off here; the rules under test need no types.
  overrideConfig: [tseslint.configs.disableTypeChecked],
});

async function rulesHit(path: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path });
  return (result?.messages ?? []).map((message) => message.ruleId ?? message.message);
}

describe("only the client calls the server", () => {
  it.each([
    ["apps/web/src/probe.ts", 'void fetch("/v1/health");'],
    ["apps/web/src/probe.ts", 'void globalThis.fetch("/v1/health");'],
    ["apps/web/src/probe.ts", 'void window.fetch("/v1/health");'],
    ["apps/web/src/probe.ts", "export const x = new XMLHttpRequest();"],
    ["apps/web/src/probe.ts", 'export const x = new EventSource("/v1");'],
    ["apps/web/src/probe.ts", 'navigator.sendBeacon("/v1");'],
    ["apps/server/src/probe.ts", 'void fetch("https://example.com");'],
    ["scripts/probe.ts", 'void fetch("https://example.com");'],
  ])("refuses %s: %s", async (path, code) => {
    const hits = await rulesHit(path, code);
    expect(hits.some((rule) => rule === "no-restricted-globals" || rule === "no-restricted-properties")).toBe(true);
  });

  it("lets packages/client call fetch", async () => {
    expect(await rulesHit("packages/client/src/probe.ts", 'void fetch("/v1/health");')).toEqual([]);
  });
});

describe("the engine is pure", () => {
  it.each([
    'import { readFileSync } from "node:fs";\nexport const x = readFileSync;',
    'import { join } from "path";\nexport const x = join;',
    'import { readFile } from "fs/promises";\nexport const x = readFile;',
    'export const x = import("node:os");',
    "export const now = Date.now();",
    "export const x = process.env;",
    "export const r = Math.random();",
    'export const t = setTimeout(() => undefined, 1);',
  ])("refuses %j", async (code) => {
    const hits = await rulesHit("packages/engine/src/probe.ts", code);
    expect(
      hits.some((rule) => ["no-restricted-syntax", "no-restricted-globals", "no-restricted-properties"].includes(rule)),
    ).toBe(true);
  });

  it("lets an npm package that only starts like a Node module through", async () => {
    expect(await rulesHit("packages/engine/src/probe.ts", 'import x from "fsevents";\nexport const y = x;')).toEqual([]);
  });
});

describe("who may import whom", () => {
  it.each([
    ["packages/engine/src/probe.ts", "@nortfox/client"],
    ["packages/client/src/probe.ts", "@nortfox/engine"],
    ["apps/server/src/probe.ts", "@nortfox/client"],
    ["apps/server/src/probe.ts", "@nortfox/web"],
    ["apps/web/src/probe.ts", "@nortfox/server"],
    ["scripts/probe.ts", "@nortfox/server"],
    ["apps/web/src/probe.ts", "../../../packages/engine/src/money.ts"],
  ])("refuses %s importing %s", async (path, from) => {
    const hits = await rulesHit(path, `import { x } from "${from}";\nexport const y = x;`);
    expect(hits).toContain("no-restricted-imports");
  });

  it.each([
    ["apps/web/src/probe.ts", "@nortfox/client"],
    ["apps/web/src/probe.ts", "@nortfox/engine"],
    ["apps/server/src/probe.ts", "@nortfox/engine"],
  ])("lets %s import %s", async (path, from) => {
    expect(await rulesHit(path, `import { x } from "${from}";\nexport const y = x;`)).toEqual([]);
  });
});

describe("every screen text comes from packages/i18n (issue #13; plan 2.13)", () => {
  const TEXT = "Screen text comes from packages/i18n";
  const KEY = "Name the text's key in t() as a plain string";
  const HTML = "dangerouslySetInnerHTML";
  const DASH = "no en dash or em dash";
  const SPREAD = "not a spread of an object literal";

  /** The messages of the rules that guard the texts, for code in a file at `path`. */
  async function textHits(path: string, code: string): Promise<string[]> {
    const [result] = await eslint.lintText(code, { filePath: path });
    return (result?.messages ?? []).map((message) => message.message);
  }

  const screens = ["apps/web/src/probe.tsx", "packages/ui/src/probe.tsx", "apps/web/src/probe.browser.test.tsx"];

  it.each(
    screens.flatMap((path) =>
      [
        // JSX text with a letter.
        "export const x = <p>Spara</p>;",
        "export const x = <p>Spara {count}</p>;",
        "export const x = <>Ändra</>;",
        // A string or a template literal as a child, also right under a fragment, or inside a conditional or a logical there.
        'export const x = <p>{"Spara"}</p>;',
        'export const x = <>{"Spara"}</>;',
        "export const x = <p>{`Spara ${String(count)}`}</p>;",
        'export const x = <p>{busy ? "Sparar" : null}</p>;',
        'export const x = <p>{busy && "Sparar"}</p>;',
        "export const x = <p>{busy ? null : `Spara`}</p>;",
        // A literal in an attribute that screens show.
        'export const x = <button aria-label="Stäng" />;',
        'export const x = <p aria-description="Hjälp" />;',
        'export const x = <abbr title="Organisationsnummer" />;',
        'export const x = <img alt="Logotyp" />;',
        'export const x = <input placeholder="Sök" />;',
        'export const x = <option label="Svenska" />;',
        'export const x = <Field errorText="Fel" />;',
        'export const x = <Field helperLabel="Hjälp" />;',
        'export const x = <Dialog dialogTitle="Ta bort" />;',
        'export const x = <button aria-label={"Stäng"} />;',
        "export const x = <button aria-label={`Stäng`} />;",
        'export const x = <button aria-label={open ? "Stäng" : "Öppna"} />;',
        // Deeper in the value: a nested conditional or logical, a sum, an array, a type assertion, a template's part.
        'export const x = <p>{busy ? (count > 1 ? "Sparar" : "Spara") : null}</p>;',
        'export const x = <p>{busy ? null : open ? "Fel" : "Klar"}</p>;',
        'export const x = <p>{busy ? null : (open || "Fel")}</p>;',
        'export const x = <p>{busy && (open ? "Fel" : null)}</p>;',
        'export const x = <p>{(busy && "Sparar") || null}</p>;',
        'export const x = <p>{"Totalt: " + String(count)}</p>;',
        'export const x = <p>{String(count) + " kr"}</p>;',
        'export const x = <p>{["Spara"]}</p>;',
        'export const x = <p>{[count, ...["Spara"]]}</p>;',
        'export const x = <p>{"Spara" as string}</p>;',
        'export const x = <p>{"Spara" satisfies string}</p>;',
        'export const x = <p>{(open ? "Spara" : null)!}</p>;',
        'export const x = <p>{(count, "Spara")}</p>;',
        'export const x = <p>{`${busy ? "Sparar" : ""}`}</p>;',
        'export const x = <button aria-label={busy ? (count > 1 ? "Stäng" : "Öppna") : undefined} />;',
        'export const x = <button aria-label={"Stäng" as string} />;',
        'export const x = <Field errorText={busy ? null : open ? "Fel" : null} />;',
        // The children prop, and the attributes that a screen reader reads aloud.
        'export const x = <p children="Spara" />;',
        'export const x = <Button children="Spara" />;',
        'export const x = <p children={busy ? "Sparar" : null} />;',
        'export const x = <div role="slider" aria-valuetext="Hälften" />;',
        'export const x = <div aria-roledescription="Bild" />;',
        'export const x = <div aria-placeholder="Sök" />;',
        // Such an attribute's name in another case: the type check lets a name with a hyphen through, and HTML reads it in lower case.
        'export const x = <button aria-LABEL="Stäng" />;',
        'export const x = <button ARIA-LABEL="Stäng" />;',
        'export const x = <button Aria-label="Stäng" />;',
        'export const x = <p aria-Description="Hjälp" />;',
        'export const x = <input aria-Placeholder="Sök" />;',
        'export const x = <button aria-LABEL={busy ? "Stäng" : "Öppna"} />;',
        // What a function returns: a render-function child, a function as a text attribute or render, an IIFE, a callback.
        'export const x = <Select.Value>{(value: string | null) => value ?? "Välj ett företag"}</Select.Value>;',
        'export const x = <p>{(value: string | null) => { if (value === null) { return "Välj"; } return value; }}</p>;',
        'export const x = <p>{function (value: string | null) { return value ?? "Välj"; }}</p>;',
        'export const x = <p children={(value: string | null) => value ?? "Välj"} />;',
        'export const x = <Foo render={() => "Spara"} />;',
        'export const x = <Foo renderLabel={() => "Spara"} />;',
        'export const x = <Foo emptyText={() => "Inga"} />;',
        'export const x = <p>{(() => "Spara")()}</p>;',
        'export const x = <p>{(function () { return "Spara"; })()}</p>;',
        'export const x = <p>{[1].map(() => "Spara")}</p>;',
        'export const x = <p>{[1].map(function () { return "Spara"; })}</p>;',
        'export const x = <p>{[1]?.map(() => "Spara")}</p>;',
        'export const x = <p>{[1].map((n) => (n > 0 ? "Spara" : null))}</p>;',
        // What a generator yields, which React renders as a child, with yield and yield*, also a yield inside another.
        'export const x = <p>{(function* () { yield "Spara"; })()}</p>;',
        'export const x = <p>{[1].map(function* () { yield "Spara"; })}</p>;',
        'export const x = <p>{(function* () { yield* ["Spara"]; })()}</p>;',
        'export const x = <p>{(function* () { yield String(yield "Spara"); })()}</p>;',
        'export const x = <p>{(function* () { return yield "Spara"; })()}</p>;',
        'export const x = <p>{(function* () { yield busy ? "Sparar" : "Spara"; })()}</p>;',
        // A spread child, which is no expression container.
        'export const x = <p>{...["Spara"]}</p>;',
        'export const x = <>{...["Spara"]}</>;',
        'export const x = <p>{...[count, busy ? "Sparar" : null]}</p>;',
        'export const x = <p>{...[1].map(() => "Spara")}</p>;',
        // A member of an array or an object literal written there, and an object literal's values.
        'export const x = <p>{["Nej", "Ja"][Number(busy)]}</p>;',
        'export const x = <>{["Nej", "Ja"][count]}</>;',
        'export const x = <p>{(busy ? ["Ja"] : ["Nej"])[0]}</p>;',
        'export const x = <p>{["Nej"]?.[0]}</p>;',
        'export const x = <option>{{ sv: "Svenska", en: "English" }[busy ? "sv" : "en"]}</option>;',
        'export const x = <p>{{ label: "Spara" }.label}</p>;',
        'export const x = <p>{{ ...{ label: "Spara" } }.label}</p>;',
        'export const x = <p>{{ label: busy ? "Sparar" : "Spara" }.label}</p>;',
        'export const x = <button aria-label={{ sv: "Stäng", en: "Close" }[busy ? "sv" : "en"]} />;',
        'export const x = <button aria-label={["Stäng", "Öppna"][count]} />;',
        'export const x = <Field emptyText={{ sv: "Inga", en: "None" }} />;',
        // An assignment, whose value is what it assigns, and a tagged template, whose text is written there.
        'let shown: string | undefined;\nexport const x = <p>{(shown ||= "Okänd")}</p>;',
        'let shown: string | undefined;\nexport const x = <p>{(shown ??= "Okänd")}</p>;',
        'let shown: string | undefined;\nexport const x = <p>{(shown = "Okänd")}</p>;',
        'let shown = "";\nexport const x = <p>{(shown += " kr")}</p>;',
        'let shown: string | undefined;\nexport const x = <p>{busy ? (shown ||= "Okänd") : null}</p>;',
        'let shown: string | undefined;\nexport const x = <p title={(shown ||= "Okänd")} />;',
        'let shown: string | undefined;\nexport const x = <p>{...[(shown ??= "Okänd")]}</p>;',
        "export const x = <p>{String.raw`Spara`}</p>;",
        "export const x = <p title={String.raw`Stäng`} />;",
        'export const x = <p>{String.raw`${busy ? "Sparar" : ""}`}</p>;',
      ].map((code) => [path, code] as const),
    ),
  )("refuses literal text in %s: %s", async (path, code) => {
    const found = await textHits(path, `const count = 1;\nconst busy = true;\nconst open = false;\nvoid count; void busy; void open;\n${code}`);
    expect(found.some((message) => message.includes(TEXT)), JSON.stringify(found)).toBe(true);
  });

  it.each(
    screens.flatMap((path) =>
      [
        'export const x = <p>{t("health.checking")}</p>;',
        "export const x = <p>{version}</p>;",
        "export const x = <p>{count} / {total}</p>;",
        'export const x = <p className="text-sm font-semibold">{t("app.name")}</p>;',
        'export const x = <button aria-label={t("app.name")} />;',
        'export const x = <p>{busy ? t("health.checking") : null}</p>;',
        'export const x = <p role="alert" data-state="open" />;',
        "export const x = <p>{1234}</p>;",
        "export const x = <p>( {count} )</p>;",
        // A value that is no screen text, and a text that a call takes, such as a code or a key.
        'export const x = <p className={busy ? "text-sm" : "text-lg"} />;',
        'export const x = <p data-state={busy ? "open" : "closed"} />;',
        'export const x = <p>{label(count, "SEK")}</p>;',
        'export const x = <p>{busy ? t("health.checking") : label(total, "EUR")}</p>;',
        "export const x = <p {...rest} />;",
        "export const x = <p {...rest} {...(busy ? rest : undefined)} />;",
        // A function's text from the catalogue, a code or a test in a callback, a nested function's return, and a handler.
        // The test compares a word, and each nested function returns one, so each passes only at the limit it names.
        'export const x = <p>{(value: string | null) => value ?? t("app.name")}</p>;',
        'export const x = <p>{[1].map((n) => <span key={n}>{t("app.name")}</span>)}</p>;',
        'export const x = <p>{[1].map((n) => label(n, "SEK"))}</p>;',
        'export const x = <p>{[1].find((n) => version === "open" || n > total)}</p>;',
        'export const x = <p>{[1].map((n) => { const unit = function (): string { return "kr"; }; void unit; return n; })}</p>;',
        'export const x = <p>{[1].map((n) => { const unit = (): string => { return "kr"; }; void unit; return n; })}</p>;',
        'export const x = <p>{[1].map((n) => { function unit(): string { return "kr"; } void unit; return n; })}</p>;',
        'export const x = <button onClick={() => "Spara"} />;',
        // A generator's yields from the catalogue, and a nested generator's yield, which is its own.
        'export const x = <p>{(function* () { yield t("app.name"); yield* [t("health.checking")]; })()}</p>;',
        'export const x = <p>{(function* () { const unit = function* () { yield "kr"; }; void unit; yield count; })()}</p>;',
        // A spread child and a member of a literal that hold no text, and an object literal in an attribute that shows none.
        "export const x = <p>{...[count, total]}</p>;",
        'export const x = <p>{[t("app.name"), t("health.checking")][count]}</p>;',
        "export const x = <p>{{ a: count, b: total }[busy ? \"a\" : \"b\"]}</p>;",
        'export const x = <p style={{ fontWeight: "bold" }} />;',
        // An assignment of a text from the catalogue, and a tagged template that holds no letter.
        'let shown: string | undefined;\nexport const x = <p>{(shown ||= t("app.name"))}</p>;\nexport const y = shown;',
        "export const x = <p>{String.raw`${count} / ${total}`}</p>;",
      ].map((code) => [path, code] as const),
    ),
  )("lets text from the catalogue and punctuation alone through in %s: %s", async (path, code) => {
    const found = await textHits(
      path,
      `const t = (key: string): string => key;\nconst label = (n: number, c: string): string => c + String(n);\nconst rest = { id: "x" };\nconst count = 1;\nconst total = 2;\nconst busy = true;\nconst version = "1";\nvoid t; void label; void rest; void count; void total; void busy; void version;\n${code}`,
    );
    expect(found, JSON.stringify(found)).toEqual([]);
  });

  it.each(
    screens.flatMap((path) =>
      [
        "const key = \"app.name\";\nexport const x = t(key);",
        "export const x = t(`app.name`);",
        'export const x = t("app." + "name");',
        "export const x = texts.t(name);",
        "export const x = t();",
      ].map((code) => [path, code] as const),
    ),
  )("refuses a t() whose key is not a plain string in %s: %s", async (path, code) => {
    const found = await textHits(path, `const t = (key?: string): string => key ?? "";\nconst texts = { t };\nconst name = "x";\nvoid texts; void name;\n${code}`);
    expect(found.some((message) => message.includes(KEY)), JSON.stringify(found)).toBe(true);
  });

  it.each(
    screens.flatMap((path) =>
      [
        'export const x = <p {...{ children: "Spara" }} />;',
        'export const x = <button {...{ "aria-label": "Stäng" }} />;',
        'export const x = <p {...{ id: "x" }} />;',
        'export const x = <p {...(busy ? { title: "Stäng" } : {})} />;',
        'export const x = <p {...({ title: "Stäng" } as object)} />;',
      ].map((code) => [path, code] as const),
    ),
  )("refuses a spread of an object literal, which hides its attributes from the guards, in %s: %s", async (path, code) => {
    const found = await textHits(path, `const busy = true;\nvoid busy;\n${code}`);
    expect(found.some((message) => message.includes(SPREAD)), JSON.stringify(found)).toBe(true);
  });

  it("reports a spread of an object literal once, also when the object holds another", async () => {
    const found = await textHits("apps/web/src/probe.tsx", 'export const x = <p {...{ style: { color: "red" } }} />;');
    expect(found.filter((message) => message.includes(SPREAD)), JSON.stringify(found)).toHaveLength(1);
  });

  it.each(
    screens.flatMap((path) =>
      [
        "export const x = <div dangerouslySetInnerHTML={{ __html: html }} />;",
        "export const x = <div {...{ dangerouslySetInnerHTML: { __html: html } }} />;",
        'export const x = <div {...{ "dangerouslySetInnerHTML": { __html: html } }} />;',
        "const props = { dangerouslySetInnerHTML: { __html: html } };\nexport const x = <div {...props} />;",
        'const props: Record<string, unknown> = {};\nprops["dangerouslySetInnerHTML"] = { __html: html };\nexport const x = <div {...props} />;',
        "const props: { dangerouslySetInnerHTML?: { __html: string } } = {};\nprops.dangerouslySetInnerHTML = { __html: html };\nexport const x = <div {...props} />;",
      ].map((code) => [path, code] as const),
    ),
  )("refuses dangerouslySetInnerHTML in %s: %s", async (path, code) => {
    const found = await textHits(path, `const html = "<b>x</b>";\nvoid html;\n${code}`);
    expect(found.some((message) => message.includes(HTML)), JSON.stringify(found)).toBe(true);
  });

  it.each(
    screens.flatMap((path) =>
      [
        'type Props = Omit<{ dangerouslySetInnerHTML?: unknown; id?: string }, "dangerouslySetInnerHTML">;\nexport const x = (props: Props) => <p id={props.id} />;',
        "export function Kept({ dangerouslySetInnerHTML: html, ...rest }: { dangerouslySetInnerHTML?: unknown; id?: string }) {\n  void html;\n  return <p {...rest} />;\n}",
      ].map((code) => [path, code] as const),
    ),
  )("lets a component name dangerouslySetInnerHTML to keep it out, in %s: %s", async (path, code) => {
    expect(await textHits(path, code)).toEqual([]);
  });

  it.each(
    screens.flatMap((path) =>
      [
        // A dash written raw, as a character reference, and as a JavaScript escape, in text and in attributes.
        "export const x = <p>1 \u2013 2</p>;",
        "export const x = <p>\u2014</p>;",
        "export const x = <p>&ndash;</p>;",
        "export const x = <p>&mdash;</p>;",
        "export const x = <p>&#8211;</p>;",
        "export const x = <p>&#x2014;</p>;",
        "export const x = <p>&nbsp;</p>;",
        'export const x = <p>{"\\u2013"}</p>;',
        "export const x = <p>{`\\u2014`}</p>;",
        'export const x = <p title="\u2013" />;',
        'export const x = <p title="&ndash;" />;',
        'export const x = <p data-x={"\\u2015"} />;',
        "export const x = <p>{busy ? \"\\uFE58\" : null}</p>;",
        'export const x = <p {...{ children: "1 \u2013 2" }} />;',
        'export const x = <p {...{ title: "1 \u2013 2" }} />;',
        'export const x = <p {...{ title: "&ndash;" }} />;',
        // A reference in a JavaScript string, which React shows as it is written, also by an escape, and a dash right under a fragment.
        'export const x = <p>{"&#8211;"}</p>;',
        "export const x = <p>{`&#8211;`}</p>;",
        'export const x = <p title={"&#8211;"} />;',
        'export const x = <p>{busy ? "&#8212;" : null}</p>;',
        'export const x = <>{"&#8211;"}</>;',
        'export const x = <>{"\\u2013"}</>;',
        'export const x = <p {...{ title: "\\x26#8211;" }} />;',
        // A spread child, which is no expression container.
        'export const x = <p>{...["\u2013", " ok"]}</p>;',
        'export const x = <p>{...["&ndash;"]}</p>;',
        'export const x = <>{...["\\u2014"]}</>;',
      ].map((code) => [path, code] as const),
    ),
  )("refuses a dash or a character reference in %s: %s", async (path, code) => {
    const found = await textHits(path, `const busy = true;\nvoid busy;\n${code}`);
    expect(found.some((message) => message.includes(DASH)), JSON.stringify(found)).toBe(true);
  });

  it("lets the hyphen-minus through", async () => {
    expect(await textHits("apps/web/src/probe.tsx", 'const n = 1;\nexport const x = <p>{n} - {n}</p>;\nexport const y = <p data-x="-" />;')).toEqual([]);
  });

  it("holds the rules nowhere else, where JSX is not a screen", async () => {
    expect(await textHits("apps/server/src/probe.tsx", "export const x = <p>Spara</p>;")).toEqual([]);
  });
});

/** The screen paths, where nortfox/screen-text holds. */
const SCREENS = ["apps/web/src/probe.tsx", "packages/ui/src/probe.tsx", "apps/web/src/probe.browser.test.tsx"];

/** The message of nortfox/screen-text on a text. */
const SCREEN_TEXT = "Screen text comes from packages/i18n";

/** The names that the probes below use: t() and a formatter, a count and a flag. */
const SCREEN_NAMES =
  "const t = (key: string): string => key;\nconst label = (n: number, c: string): string => c + String(n);\nconst count = 1;\nconst busy = true;\nconst version = \"1\";\nvoid t; void label; void count; void busy; void version;\n";

/** The messages of every rule, with their lines, for `code` after SCREEN_NAMES in a file at `path`. */
async function screenMessages(path: string, code: string): Promise<{ readonly line: number; readonly message: string }[]> {
  const [result] = await eslint.lintText(`${SCREEN_NAMES}${code}`, { filePath: path });
  return (result?.messages ?? []).map(({ line, message }) => ({ line, message }));
}

describe("the JSX text rule follows a const name, a member, a named spread and a text set outside JSX (#127)", () => {
  it.each(
    SCREENS.flatMap((path) =>
      [
        // A const name, followed to its initializer, also through another name, a conditional, a type assertion or a function's scope.
        'const saveText = "Spara";\nexport const x = <p>{saveText}</p>;',
        "const saveText = `Spara`;\nexport const x = <p>{saveText}</p>;",
        'const saveText = "Spara";\nconst shown = saveText;\nexport const x = <p>{shown}</p>;',
        'const saveText = busy ? "Sparar" : "Spara";\nexport const x = <p>{saveText}</p>;',
        'const saveText = "Spara" as const;\nexport const x = <p>{saveText}</p>;',
        'const answers = ["Nej", "Ja"];\nexport const x = <p>{answers[count]}</p>;',
        'const closeText = "Stäng";\nexport const x = <button aria-label={closeText} />;',
        'const closeText = "Stäng";\nexport const x = <p>{busy ? closeText : null}</p>;',
        'const saveText = "Spara";\nexport const x = <p>{...[saveText]}</p>;',
        'export function X() {\n  const saveText = "Spara";\n  return <p>{saveText}</p>;\n}',
        // A member of a const object literal: by its name, in brackets, nested, through a spread in it, or with a key that is not written.
        'const menu = { save: "Spara" };\nexport const x = <p>{menu.save}</p>;',
        'const menu = { save: "Spara" } as const;\nexport const x = <p>{menu.save}</p>;',
        'const menu = { save: "Spara" };\nexport const x = <p>{menu["save"]}</p>;',
        'const menu = { "save-as": "Spara som" };\nexport const x = <p>{menu["save-as"]}</p>;',
        'const menu = { file: { save: "Spara" } };\nexport const x = <p>{menu.file.save}</p>;',
        'const base = { save: "Spara" };\nconst menu = { ...base, size: 2 };\nexport const x = <p>{menu.save}</p>;',
        'const menu = { save: "Spara", open: "Öppna" };\nexport const x = <p>{menu[busy ? "save" : "open"]}</p>;',
        'const menu = { save: "Spara" };\nexport const x = <p>{menu?.save}</p>;',
        'const menus = [{ save: "Spara" }];\nexport const x = <p>{menus[0]?.save}</p>;',
        'const menu = { get save() { return "Spara"; } };\nexport const x = <p>{menu.save}</p>;',
        'const menu = { save: "Spara" };\nexport const x = <button aria-label={menu.save} />;',
        // A named spread's object: the values of its text attributes, also through a name, a spread in it, a conditional or a member.
        'const props = { title: "Spara" };\nexport const x = <p {...props} />;',
        'const props = { children: "Spara" };\nexport const x = <p {...props} />;',
        'const props = { "aria-label": "Stäng" };\nexport const x = <button {...props} />;',
        'const props = { errorText: "Fel" };\nexport const x = <Field {...props} />;',
        'const closeText = "Stäng";\nconst props = { title: closeText };\nexport const x = <p {...props} />;',
        'const base = { title: "Spara" };\nconst props = { ...base, id: "x" };\nexport const x = <p {...props} />;',
        'const props = { title: "Spara" };\nexport const x = <p {...(busy ? props : undefined)} />;',
        'const props = { title: "Spara" } as const;\nexport const x = <p {...props} />;',
        'const menu = { props: { title: "Spara" } };\nexport const x = <p {...menu.props} />;',
        // A const function, called or passed by its name.
        'const saveText = () => "Spara";\nexport const x = <p>{saveText()}</p>;',
        'const render = () => "Spara";\nexport const x = <p>{[1].map(render)}</p>;',
        'const render = () => "Spara";\nexport const x = <Foo render={render} />;',
        'const props = () => ({ title: "Spara" });\nexport const x = <p {...props()} />;',
        // createElement: its children, and the text attributes of its props.
        'import { createElement } from "react";\nexport const x = createElement("p", null, "Spara");',
        'import * as React from "react";\nexport const x = React.createElement("p", null, "Spara");',
        'import { createElement } from "react";\nexport const x = createElement("p", { title: "Stäng" });',
        'import { createElement } from "react";\nexport const x = createElement("p", { children: "Spara" });',
        'import { createElement } from "react";\nconst saveText = "Spara";\nexport const x = createElement("p", null, busy ? saveText : null);',
        'import { createElement } from "react";\nconst props = { "aria-label": "Stäng" };\nexport const x = createElement("button", props);',
        'import { createElement } from "react";\nexport const x = createElement("p", null, ...["Spara"]);',
        // A text assigned to document.title, textContent or innerText.
        'document.title = "Spara";',
        'window.document.title = "Spara";',
        'const saveText = "Spara";\ndocument.title = saveText;',
        "document.title = `Spara ${String(count)}`;",
        'const el = document.createElement("p");\nel.textContent = "Spara";',
        'const el = document.createElement("p");\nel.innerText = "Spara";',
        'const el = document.createElement("p");\nel["textContent"] = "Spara";',
        'const el = document.createElement("p");\nel.textContent += " kr";',
        'const el = document.createElement("p");\nel.textContent = busy ? "Sparar" : "Spara";',
        'document.querySelector("p")!.textContent = "Spara";',
      ].map((code) => [path, code] as const),
    ),
  )("refuses literal text in %s: %s", async (path, code) => {
    const found = await screenMessages(path, code);
    expect(found.some(({ message }) => message.includes(SCREEN_TEXT)), JSON.stringify(found)).toBe(true);
  });

  /** Values that no screen shows as text, which the rule lets through. */
  const NO_SCREEN_TEXT = [
    // A const object, text or function that no screen shows.
    'export const menu = { save: "Spara" };\nexport const x = <p>{t("app.name")}</p>;',
    'export const saveText = "Spara";\nexport const x = <p>{count}</p>;',
    'export const props = { title: "Spara" };\nexport const x = <p className="text-sm" />;',
    'export const render = () => "Spara";\nexport const x = <p>{t("app.name")}</p>;',
    // A member that shows a value of its object that holds no text.
    'const menu = { save: "Spara", size: 2 };\nexport const x = <p>{menu.size}</p>;',
    'const menu = { file: { save: "Spara" }, size: 2 };\nexport const x = <p>{menu.size}</p>;',
    'const menu = { save: t("app.name"), size: 2 };\nexport const x = <p>{menu.save}</p>;',
    // Codes, ids and class names, which no screen shows as text.
    'const code = "SEK";\nexport const x = <p>{label(count, code)}</p>;',
    'const id = "save-button";\nexport const x = <button id={id} aria-label={t("app.name")} />;',
    'const classes = { box: "text-sm font-semibold" };\nexport const x = <p className={classes.box} />;',
    'const state = busy ? "open" : "closed";\nexport const x = <p data-state={state} />;',
    'const style = { fontWeight: "bold" };\nexport const x = <p style={style} />;',
    'const languages = ["sv", "en"];\nexport const x = <ul>{languages.map((code) => <li key={code} lang={code}>{t("app.name")}</li>)}</ul>;',
    // A named spread of the attributes that the rule allows, of a text from the catalogue, and of a handler.
    'const box = { id: "box", className: "text-sm", role: "alert", "data-state": "open" };\nexport const x = <p {...box} />;',
    'const props = { title: t("app.name"), className: "text-sm" };\nexport const x = <p {...props} />;',
    'const base = { id: "box" };\nconst props = { ...base, className: "text-sm" };\nexport const x = <p {...props} />;',
    'const handlers = { onClick: () => "Spara" };\nexport const x = <button {...handlers} />;',
    // A const function whose result is no text, called by its name, and a handler.
    'const unit = (): string => t("app.name");\nexport const x = <p>{unit()}</p>;',
    'const onSave = () => "Spara";\nexport const x = <button onClick={onSave} />;',
    // createElement's type and the attributes of its props that show no text, and document.createElement's tag.
    'import { createElement } from "react";\nexport const x = createElement("p", { className: "text-sm", id: "x" }, t("app.name"));',
    'export const x = document.createElement("div");',
    // A title that is not the document's, and a text from the catalogue, or no text, set outside JSX.
    'export const page = { title: "" };\npage.title = "Spara";',
    'document.title = t("app.name");',
    'const el = document.createElement("p");\nel.textContent = t("app.name");\nel.className = "text-sm";\nel.innerText = "";',
    // A cycle of names, which the rule leaves without looping.
    "const a: string = b;\nconst b: string = a;\nexport const x = <p>{a}</p>;\nexport const y = b;",
    "const a: object = { ...b };\nconst b: object = { ...a };\nexport const x = <p {...a} />;\nexport const y = b;",
    "const a: string = a.x;\nexport const x = <p>{a}</p>;",
  ];

  /**
   * Whether a probe makes an element by hand. In the source of packages/ui
   * and the web app only theme/apply.ts may (plan 2.12), so a guard of its
   * own refuses every createElement there, and those probes run below. A
   * test makes the elements it checks.
   */
  const makesAnElement = (code: string): boolean => code.includes("createElement");
  const isSource = (path: string): boolean => !path.includes(".test.");

  it.each(SCREENS.flatMap((path) => NO_SCREEN_TEXT.filter((code) => !(isSource(path) && makesAnElement(code))).map((code) => [path, code] as const)))(
    "lets a value that no screen shows as text through in %s: %s",
    async (path, code) => {
      expect(await screenMessages(path, code)).toEqual([]);
    },
  );

  it.each(SCREENS.filter(isSource).flatMap((path) => NO_SCREEN_TEXT.filter(makesAnElement).map((code) => [path, code] as const)))(
    "lets an element made by hand through in %s too, where only the guard of plan 2.12 refuses it: %s",
    async (path, code) => {
      const found = await screenMessages(path, code);
      expect([...new Set(found.map(({ message }) => message))]).toEqual([
        "Only packages/ui/src/theme/apply.ts makes an element that loads a file, with an address from a ?url import (plan 2.12). Render elements with JSX.",
      ]);
    },
  );

  it("reports a text once, where it is written, also when it reaches a screen in three ways", async () => {
    const found = await screenMessages("apps/web/src/probe.tsx", 'const saveText = "Spara";\nexport const x = <p title={saveText}>{saveText}</p>;\ndocument.title = saveText;');
    const texts = found.filter(({ message }) => message.includes(SCREEN_TEXT));
    expect(texts.map(({ line }) => line), JSON.stringify(found)).toEqual([SCREEN_NAMES.split("\n").length]);
  });
});

describe("the JSX text rule reads the object of a method that gives back its items or its own text (#130)", () => {
  it.each(
    SCREENS.flatMap((path) =>
      [
        // The methods of the issue.
        'export const x = (i: number) => <p>{["Nej", "Ja"].at(i)}</p>;',
        'export const x = <p>{["Nej", "Ja"].find((word) => word.length > count)}</p>;',
        'export const x = <p>{["Nej", "Ja"].findLast((word) => word.length > count)}</p>;',
        'export const x = <p>{["Nej"].concat([t("app.name")])}</p>;',
        'export const x = <p>{["Nej", "Ja"].join(", ")}</p>;',
        'export const x = <p>{["Nej", "Ja"].slice(1)}</p>;',
        'export const x = <p>{"Nej".toUpperCase()}</p>;',
        'export const x = <p>{"Nej".toLowerCase()}</p>;',
        'export const x = <p>{" Nej ".trim()}</p>;',
        'export const x = <p>{" Nej".trimStart()}</p>;',
        'export const x = <p>{"Nej ".trimEnd()}</p>;',
        // And the like, of an array and of a string.
        'export const x = <p>{"Nej".at(0)}</p>;',
        'export const x = <p>{"Nej".charAt(0)}</p>;',
        'export const x = <p>{"Nej".slice(1)}</p>;',
        'export const x = <p>{"Nej".substring(1)}</p>;',
        'export const x = <p>{"Nej".substr(1)}</p>;',
        'export const x = <p>{"Nej".concat(t("app.name"))}</p>;',
        'export const x = <p>{"Nej".toLocaleUpperCase("sv")}</p>;',
        'export const x = <p>{"Nej".toLocaleLowerCase("sv")}</p>;',
        'export const x = <p>{" Nej".trimLeft()}</p>;',
        'export const x = <p>{"Nej ".trimRight()}</p>;',
        'export const x = <p>{"Nej".padStart(5)}</p>;',
        'export const x = <p>{"Nej".padEnd(5)}</p>;',
        'export const x = <p>{"Nej".repeat(2)}</p>;',
        'export const x = <p>{"Nej".replace("N", "n")}</p>;',
        'export const x = <p>{"Nej".replaceAll("N", "n")}</p>;',
        'export const x = <p>{"Nej".normalize()}</p>;',
        'export const x = <p>{"Nej".toWellFormed()}</p>;',
        'export const x = <p>{"Nej, Ja".split(", ")}</p>;',
        'export const x = <p>{"Nej".toString()}</p>;',
        'export const x = <p>{"Nej".valueOf()}</p>;',
        'export const x = <p>{["Nej", "Ja"].filter((word) => word.length > count)}</p>;',
        'export const x = <p>{[["Nej"], ["Ja"]].flat()}</p>;',
        'export const x = <p>{["Nej", "Ja"].reverse()}</p>;',
        'export const x = <p>{["Nej", "Ja"].toReversed()}</p>;',
        'export const x = <p>{["Nej", "Ja"].sort()}</p>;',
        'export const x = <p>{["Nej", "Ja"].toSorted()}</p>;',
        'export const x = <p>{["Nej", "Ja"].toSpliced(0, 1)}</p>;',
        'export const x = <p>{["Nej", "Ja"].splice(0, 1)}</p>;',
        'export const x = <p>{["Nej", "Ja"].with(0, t("app.name"))}</p>;',
        'export const x = <p>{["Nej", "Ja"].values()}</p>;',
        'export const x = <p>{["Nej", "Ja"].pop()}</p>;',
        'export const x = <p>{["Nej", "Ja"].shift()}</p>;',
        'export const x = <p>{["Nej", "Ja"].toString()}</p>;',
        'export const x = <p>{["Nej", "Ja"].toLocaleString()}</p>;',
        'export const x = <p>{["Nej", "Ja"].copyWithin(0, 1)}</p>;',
        'export const x = <p>{["Nej", "Ja"].entries()}</p>;',
        'export const x = <p>{"Nej Ja".match(/N/g)}</p>;',
        'export const x = <p>{"Nej Ja".matchAll(/N/g)}</p>;',
        // An argument that puts text in the result: concat's, join's separator, a fill, a replacement, an item put in.
        'export const x = <p>{t("app.name").concat(" kr")}</p>;',
        'export const x = <p>{[t("app.name")].concat(["Ja"])}</p>;',
        'export const x = <p>{[t("app.name"), t("health.up")].join(" och ")}</p>;',
        'export const x = <p>{t("app.name").padStart(9, "Nej")}</p>;',
        'export const x = <p>{t("app.name").padEnd(9, "Nej")}</p>;',
        'export const x = <p>{t("app.name").replace("x", "Nej")}</p>;',
        'export const x = <p>{t("app.name").replaceAll("x", "Nej")}</p>;',
        'export const x = <p>{[t("app.name")].with(0, "Nej")}</p>;',
        'export const x = <p>{[t("app.name")].toSpliced(0, 0, "Nej")}</p>;',
        'export const x = <p>{[t("app.name")].fill("Nej")}</p>;',
        // An optional call, a key in brackets, a const name, and a text attribute.
        'export const x = <p>{["Nej", "Ja"]?.at(count)}</p>;',
        'export const x = <p>{["Nej", "Ja"].at?.(count)}</p>;',
        'export const x = <p>{["Nej", "Ja"]["at"](count)}</p>;',
        'const answers = ["Nej", "Ja"];\nexport const x = <p>{answers.at(count)}</p>;',
        'export const x = <button aria-label={"Stäng".toUpperCase()} />;',
      ].map((code) => [path, code] as const),
    ),
  )("refuses literal text in %s: %s", async (path, code) => {
    const found = await screenMessages(path, code);
    expect(found.some(({ message }) => message.includes(SCREEN_TEXT)), JSON.stringify(found)).toBe(true);
  });

  it.each(
    SCREENS.flatMap((path) =>
      [
        // map's result comes from its callback, so its object of codes is not read.
        'const fn = (code: string) => <option key={code} value={code}>{t("app.name")}</option>;\nexport const x = <select>{["sv", "en"].map(fn)}</select>;',
        'export const x = <select>{["sv", "en"].map((code) => <option key={code} value={code}>{t("app.name")}</option>)}</select>;',
        // A method whose result is no item of its object, and an argument that puts no text in the result.
        'export const x = <p>{["sv", "en"].indexOf(version)}</p>;',
        'export const x = <p>{["sv", "en"].includes(version) ? t("app.name") : null}</p>;',
        'export const x = <p>{count.toLocaleString("sv-SE")}</p>;',
        'export const x = <p>{String(count).padStart(4, "0")}</p>;',
        // A pattern and a separator, which put no text in the result.
        'export const x = <p>{t("app.name").replace("app", "")}</p>;',
        'export const x = <p>{t("app.name").replaceAll("app", "")}</p>;',
        'export const x = <p>{t("app.name").split("a")}</p>;',
        // The methods on a text from the catalogue, or on items that hold no text.
        'export const x = <p>{t("app.name").toUpperCase()}</p>;',
        'export const x = <p>{[t("app.name"), t("health.checking")].join(", ")}</p>;',
        "export const x = <p>{[1, 2].at(count)}</p>;",
      ].map((code) => [path, code] as const),
    ),
  )("lets codes and text from the catalogue through in %s: %s", async (path, code) => {
    expect(await screenMessages(path, code)).toEqual([]);
  });
});

describe("the JSX text rule reads what an assignment assigns, not its target (#133)", () => {
  it.each(SCREENS)("lets a target that holds a literal through in %s", async (path) => {
    expect(await screenMessages(path, 'export const x = (name: string) => <p>{(["Spara"][0] = name)}</p>;')).toEqual([]);
  });
});

describe("the JSX text rule reads the key that a member reads, also through a method that gives an item (#127, #130)", () => {
  it.each(
    SCREENS.flatMap((path) =>
      [
        // An item by its index, a character of a text, and an item that a spread or a hole may move.
        'export const x = <p>{["Nej", 2][0]}</p>;',
        'const saveText = "Spara";\nexport const x = <p>{saveText[0]}</p>;',
        'export const x = <p>{"Nej"[count]}</p>;',
        'export const x = (more: string[]) => <p>{[...more, "Nej"][0]}</p>;',
        'export const x = <p>{[, "Nej"][1]}</p>;',
        // A method that gives one item, or an array of its items in another order or with fewer, and a key of that item.
        'const VAT = [{ code: "MP1", rate: 25 }, { code: "MP2", rate: 12 }];\nexport const x = (c: string) => <td>{VAT.find((v) => v.code === c)?.code}</td>;',
        'const ACCOUNTS = [{ number: 1930, kind: "bank", active: true }];\nexport const x = <p>{ACCOUNTS.at(0)?.kind}</p>;',
        'const ACCOUNTS = [{ number: 1930, kind: "bank", active: true }];\nexport const x = <p>{ACCOUNTS.filter((a) => a.active)[0]?.kind}</p>;',
        'export const x = <p>{["", "Nej"].filter(Boolean)[0]}</p>;',
        'export const x = <p>{[t("app.name"), "Nej"].toSorted()[0]}</p>;',
        'export const x = <p>{[t("app.name"), "Nej"].reverse()[0]}</p>;',
        // A method of a const object literal, called or passed by its member.
        'const m = { save: () => "Spara" };\nexport const x = <p>{m.save()}</p>;',
        'const m = { save() { return "Spara"; } };\nexport const x = <p>{m.save()}</p>;',
        'const m = { render: () => "Spara" };\nexport const x = <p>{[1].map(m.render)}</p>;',
        'const m = { file: { save: () => "Spara" } };\nexport const x = <p>{m.file.save()}</p>;',
        'const renders = [() => "Spara"];\nexport const x = <p>{renders[0]?.()}</p>;',
      ].map((code) => [path, code] as const),
    ),
  )("refuses literal text in %s: %s", async (path, code) => {
    const found = await screenMessages(path, code);
    expect(found.some(({ message }) => message.includes(SCREEN_TEXT)), JSON.stringify(found)).toBe(true);
  });

  it.each(
    SCREENS.flatMap((path) =>
      [
        // The length of a const array of codes or of a const code, and an item that holds no text.
        'const COLUMNS = ["date", "amount", "account"] as const;\nexport const x = <p>{COLUMNS.length}</p>;',
        'const STEPS = ["account", "company", "done"] as const;\nexport const x = (index: number) => <p>{index + 1} / {STEPS.length}</p>;',
        'const code = "SEK";\nexport const x = <p>{code.length}</p>;',
        'const PAIR = ["SEK", 2] as const;\nexport const x = <p>{PAIR[1]}</p>;',
        'const code = "SEK";\nexport const x = <p>{code[0]?.length}</p>;',
        'export const x = <p>{`${version} kr`.length}</p>;',
        // A number of an item that a method gives, from a const table.
        'const VAT = [{ code: "MP1", rate: 25 }, { code: "MP2", rate: 12 }];\nexport const x = (c: string) => <td>{VAT.find((v) => v.code === c)?.rate} %</td>;',
        'const ACCOUNTS = [{ number: 1930, kind: "bank", active: true }];\nexport const x = <p>{ACCOUNTS.at(0)?.number}</p>;',
        'const ACCOUNTS = [{ number: 1930, kind: "bank", active: true }];\nexport const x = <p>{ACCOUNTS.filter((a) => a.active).length}</p>;',
        'const plans = [{ code: "basic", months: 1 }, { code: "plus", months: 12 }];\nexport const x = (i: number) => <p>{plans.at(i)?.months}</p>;',
        'const plans = [{ code: "basic", months: 1 }, { code: "plus", months: 12 }];\nexport const x = (id: string) => <p>{plans.find((plan) => plan.code === id)?.months}</p>;',
        'const plans = [{ code: "basic", months: 1, open: true }];\nexport const x = <span>{plans.filter((plan) => plan.open).length}</span>;',
        'const rows = [{ id: "a", amount: 2 }];\nexport const x = <p>{rows.find((r) => r.amount > count)?.amount}</p>;',
        'const rows = [{ id: "a", amount: 2 }];\nexport const x = <p>{rows.toSorted((a, b) => a.amount - b.amount)[0]?.amount}</p>;',
        // A method of a const object whose result is no text, and one passed to map over codes.
        'const m = { save: () => t("app.name"), id: "save" };\nexport const x = <p>{m.save()}</p>;',
        'const m = { render: (code: string) => <option key={code} value={code}>{t("app.name")}</option> };\nexport const x = <select>{["sv", "en"].map(m.render)}</select>;',
        // A cycle through a call, which the rule leaves without looping.
        "const a: () => string = a();\nexport const x = <p>{a()}</p>;",
        "const m: { a: () => string } = { a: m.a() };\nexport const x = <p>{m.a()}</p>;",
      ].map((code) => [path, code] as const),
    ),
  )("lets a value that holds no text through in %s: %s", async (path, code) => {
    expect(await screenMessages(path, code)).toEqual([]);
  });
});

describe("packages/i18n imports nothing from the repository", () => {
  it.each(["@nortfox/client", "@nortfox/contract", "@nortfox/engine", "@nortfox/server", "@nortfox/web", "@nortfox/ui"])(
    "refuses an import of %s",
    async (from) => {
      for (const path of ["packages/i18n/src/probe.ts", "packages/i18n/src/probe.test.ts"]) {
        const hits = await rulesHit(path, `import { x } from "${from}";\nexport const y = x;`);
        expect(hits).toContain("no-restricted-imports");
      }
    },
  );

  it("refuses a Node module in its source, which runs in the browser too", async () => {
    const hits = await rulesHit("packages/i18n/src/probe.ts", 'import { readFileSync } from "node:fs";\nexport const x = readFileSync;');
    expect(hits).toContain("no-restricted-syntax");
  });

  it("lets its tests use Node", async () => {
    expect(await rulesHit("packages/i18n/src/probe.test.ts", 'import { readFileSync } from "node:fs";\nexport const x = readFileSync;')).toEqual([]);
  });
});

describe("packages/i18n reads no network name and no location as a member of any value (#163; plan 2.12)", () => {
  const SOURCE = "packages/i18n/src/probe.ts";
  const I18N_WAY = "packages/i18n reaches no server and leaves no page";

  /** The messages of the i18n network check that `code` gets in a file at `path`, with their lines. */
  async function wayLines(path: string, code: string): Promise<number[]> {
    const [result] = await eslint.lintText(code, { filePath: path });
    return (result?.messages ?? []).filter((message) => message.ruleId === "nortfox/no-way-to-server" && message.message.startsWith(I18N_WAY)).map((message) => message.line);
  }

  it("refuses the issue's text, line by line", async () => {
    const code = [
      "interface Away {",
      "  location: { href: string; assign(url: string): void };",
      "  fetch(url: string): Promise<unknown>;",
      "}",
      "",
      "export function go(g: Away): void {",
      '  g.location.assign("/v1/me");',
      '  g.location.href = "/v1/me";',
      '  void g.fetch("/v1/me");',
      "}",
    ].join("\n");
    expect(new Set(await wayLines("packages/i18n/src/forms.ts", code))).toEqual(new Set([7, 8, 9]));
  });

  it.each([
    ["fetch of a value", "export const go = (g: { fetch: (url: string) => void }, url: string) => { g.fetch(url); };"],
    ["fetch of a value with ?.", "export const go = (g: { fetch?: (url: string) => void } | undefined, url: string) => { g?.fetch?.(url); };"],
    ["fetch by a computed name", 'export const go = (g: Record<string, (url: string) => void>, url: string) => { g["fetch"]?.(url); };'],
    ["fetch by a const's name", 'const NAME = "fetch";\nexport const go = (g: Record<string, (url: string) => void>, url: string) => { g[NAME]?.(url); };'],
    ["fetch by a template's name", "export const go = (g: Record<string, (url: string) => void>, url: string) => { g[`fetch`]?.(url); };"],
    ["fetch through Reflect", 'export const go = (g: object) => Reflect.get(g, "fetch") as unknown;'],
    ["fetch by a destructuring", "export const go = (g: { fetch: unknown }) => { const { fetch: get } = g; return get; };"],
    ["a WebSocket of a value", "export const go = (g: { WebSocket: new (url: string) => object }, url: string) => new g.WebSocket(url);"],
    ["an XMLHttpRequest of a value", "export const go = (g: { XMLHttpRequest: new () => object }) => new g.XMLHttpRequest();"],
    ["sendBeacon of a value", "export const go = (g: { sendBeacon: (url: string) => void }, url: string) => { g.sendBeacon(url); };"],
    ["a service worker of a value", "export const go = (g: { serviceWorker: { register: (url: string) => void } }, url: string) => { g.serviceWorker.register(url); };"],
    ["location of a value", "export const go = (g: { location: { href: string } }, url: string) => { g.location.href = url; };"],
    ["location by a destructuring", "export const go = (g: { location: { assign: (url: string) => void } }, url: string) => { const { location } = g; location.assign(url); };"],
    ["history of a value", "export const again = (g: { history: { go: (step: number) => void } }) => { g.history.go(0); };"],
    ["the Navigation API of a value", "export const go = (g: { navigation: { navigate: (url: string) => void } }, url: string) => { g.navigation.navigate(url); };"],
  ])("refuses %s", async (_name, code) => {
    expect((await wayLines(SOURCE, code)).length, code).toBeGreaterThan(0);
  });

  it.each([
    ["a word of a text", 'export const texts = { "permission.reports.processing-history": "Processing history", "away.where": "the location of the file" };'],
    ["a name in a type", 'export type Kind = "location" | "history";'],
    ["a method of another name", "export const go = (g: { format: (url: string) => string }, url: string) => g.format(url);"],
  ])("lets %s through", async (_name, code) => {
    expect(await wayLines(SOURCE, code)).toEqual([]);
  });

  it("keeps the check under a comment that would turn it off", async () => {
    const code = "export const go = (g: { fetch: (url: string) => void }, url: string) => {\n  // eslint-disable-next-line nortfox/no-way-to-server\n  g.fetch(url);\n};";
    expect(await wayLines(SOURCE, code)).toEqual([3]);
  });

  it("lets its tests, which run in Node, read them", async () => {
    expect(await wayLines("packages/i18n/src/probe.test.ts", "export const go = (g: { fetch: (url: string) => void }, url: string) => { g.fetch(url); };")).toEqual([]);
  });

  it("lets its own source through", async () => {
    const results = await eslint.lintFiles(["packages/i18n/src"]);
    expect(results.length).toBeGreaterThan(5);
    expect(results.flatMap((result) => result.messages.map((message) => `${result.filePath}:${String(message.line)} ${message.message}`))).toEqual([]);
  });
});

describe("packages/ui: Lucide by name, no console, and one module that makes a <link> (plan 2.2, 2.12)", () => {
  const LUCIDE = "Import each Lucide icon by name from lucide-react";
  const CONSOLE = "Unexpected console statement";
  const NO_CONSOLE = "packages/ui writes nothing to the console";
  const LINK = "Only packages/ui/src/theme/apply.ts makes an element";

  /** The messages of every rule that `code` breaks in a file at `path`. */
  async function messages(path: string, code: string): Promise<string[]> {
    const [result] = await eslint.lintText(code, { filePath: path });
    return (result?.messages ?? []).map((message) => message.message);
  }

  it.each([
    'import { DynamicIcon } from "lucide-react/dynamic";\nexport const x = DynamicIcon;',
    'import { DynamicIcon } from "lucide-react/dynamic.js";\nexport const x = DynamicIcon;',
    'export { default } from "lucide-react/icons/check";',
    'export * from "lucide-react/dist/esm/lucide-react.mjs";',
    'export const x = import("lucide-react/dynamic");',
  ])("refuses a Lucide path but the package itself: %s", async (code) => {
    for (const path of ["packages/ui/src/probe.tsx", "packages/ui/src/probe.browser.test.tsx", "packages/ui/scripts/probe.ts"]) {
      expect((await messages(path, code)).some((message) => message.includes(LUCIDE)), path).toBe(true);
    }
  });

  it("lets an icon in by name", async () => {
    expect(await messages("packages/ui/src/probe.tsx", 'import { CheckIcon } from "lucide-react";\nexport const x = <CheckIcon aria-hidden />;')).toEqual([]);
  });

  it.each(["console.log(1);", "console.error(1);", "console.warn(1);", "console.info(1);", "globalThis.console.log(1);"])(
    "refuses the console: %s",
    async (code) => {
      for (const path of ["packages/ui/src/probe.ts", "packages/ui/src/theme/apply.ts", "packages/ui/scripts/probe.ts"]) {
        const found = await messages(path, code);
        expect(found.some((message) => message.includes(CONSOLE) || message.includes(NO_CONSOLE)), `${path}: ${JSON.stringify(found)}`).toBe(true);
      }
    },
  );

  it.each([
    'export const x = document.createElement("link");',
    'export const x = window.document.createElement("style");',
    'export const x = document.createElementNS("http://www.w3.org/1999/xhtml", "link");',
    'import { createElement } from "react";\nexport const x = createElement("link", { rel: "stylesheet" });',
    'export const x = <link rel="stylesheet" href="/x.css" />;',
    'export const x = <style>{".x{}"}</style>;',
  ])("refuses an element made outside theme/apply.ts: %s", async (code) => {
    for (const path of ["packages/ui/src/probe.tsx", "packages/ui/src/theme/probe.tsx", "packages/ui/src/apply.tsx"]) {
      expect((await messages(path, code)).some((message) => message.includes(LINK)), path).toBe(true);
    }
  });

  it("lets theme/apply.ts make its <link>, and holds it to every other rule", async () => {
    const apply = "packages/ui/src/theme/apply.ts";
    expect(await messages(apply, 'export const x = document.createElement("link");')).toEqual([]);
    expect((await messages(apply, 'void fetch("/v1/health");')).some((message) => message.includes("Call the server through @nortfox/client"))).toBe(true);
    expect((await messages(apply, 'import { x } from "@nortfox/contract";\nexport const y = x;')).some((message) => message.includes("packages/ui may import"))).toBe(true);
    expect((await messages(apply, 'export { DynamicIcon } from "lucide-react/dynamic";')).some((message) => message.includes(LUCIDE))).toBe(true);
  });
});

describe("packages/ui: no other spelling of an element that loads a file (plan 2.12)", () => {
  const LINK = "Only packages/ui/src/theme/apply.ts makes an element";
  const PATHS = ["packages/ui/src/probe.tsx", "packages/ui/src/theme/probe.browser.test.tsx"];

  /** Whether `code` in a file at `path` gets the message of the one module that makes a <link>. */
  async function refused(path: string, code: string): Promise<boolean> {
    const [result] = await eslint.lintText(code, { filePath: path });
    return (result?.messages ?? []).some((message) => message.message.includes(LINK));
  }

  it.each([
    'const Tag = "link";\nexport const x = <Tag rel="stylesheet" href="/x.css" />;',
    "const Tag = `style`;\nexport const x = <Tag />;",
    'export const tag = (sheet: boolean) => (sheet ? "LINK" : "div");',
    'export const options = { defaultTagName: "script" };',
    'export const x = (Box: (props: { as: string }) => null) => <Box as="link" />;',
    'import { preinit } from "react-dom";\npreinit("/x.css", { as: "font" });',
    'import { preload } from "react-dom";\npreload("/x.woff2", { as: "font" });',
    'import { preinitModule, preloadModule } from "react-dom";\npreinitModule("/x.js");\npreloadModule("/y.js");',
    'import * as ReactDOM from "react-dom";\nReactDOM.preconnect("https://example.com");',
    'import ReactDOM from "react-dom";\nReactDOM["prefetchDNS"]("https://example.com");',
    'import { jsx } from "react/jsx-runtime";\nexport const x = jsx("div", {});',
    'import { jsxDEV } from "react/jsx-dev-runtime";\nexport const x = jsxDEV;',
    'export const x = import("react/jsx-runtime");',
    'import { createElement as h } from "react";\nexport const x = h("div", {});',
    'import React from "react";\nexport const x = React["createElement"]("div");',
    'import React from "react";\nconst { createElement } = React;\nexport const x = createElement;',
  ])("refuses outside theme/apply.ts: %s", async (code) => {
    for (const path of PATHS) {
      expect(await refused(path, code), path).toBe(true);
    }
  });

  it.each([
    'export const x = (find: (role: string) => unknown) => find("link");',
    'export const count = () => document.querySelectorAll("style").length;',
    'export type Kind = "link" | "button";',
  ])("lets a tag's name stand as an argument of a call or as a type: %s", async (code) => {
    for (const path of PATHS) {
      expect(await refused(path, code), path).toBe(false);
    }
  });

  it("leaves theme/apply.ts its <link>", async () => {
    expect(await refused("packages/ui/src/theme/apply.ts", 'const tag = "link";\nexport const x = document.createElement(tag);')).toBe(false);
  });
});

/** What a guard says when it refuses: its rule and the start of its message. */
type Refusal = readonly [rule: string, message: string];

const WAY_RULE = "nortfox/no-way-to-server";
const WAY: Refusal = [WAY_RULE, "The web app and packages/ui reach the server only through the generated client's fetch"];
const NAVIGATE: Refusal = [WAY_RULE, "Only apps/web/src/api/navigate.ts sends the browser away from the app"];
const RELOAD: Refusal = [WAY_RULE, "Only apps/web/src/app/chunk-reload.tsx reloads the page"];
const CLIENT: Refusal = [WAY_RULE, "Only apps/web/src/api/client.ts makes the client"];
const OPERATION_MAP: Refusal = [WAY_RULE, "Only apps/web/src/frame/menu.ts reads the client's operation map"];
const REDIRECTS: Refusal = [WAY_RULE, "Only apps/web/src/api/navigate.ts reads the client's redirects"];
const OPENAPI: Refusal = [WAY_RULE, "No browser code imports openapi.json"];
const LEAVE_FOR: Refusal = [WAY_RULE, "Only the consent page, apps/web/src/oauth/, sends the browser back to the program that asked"];
const LEAVE_FOR_PROVIDER: Refusal = [WAY_RULE, "Only apps/web/src/me/security/start-link.ts sends the browser to a provider that the person links an account of"];
const LINK_ADDRESS: Refusal = [WAY_RULE, "Only apps/web/src/me/security/start-link.ts reads the address that startOidcLink answers"];
const LINK: Refusal = [WAY_RULE, "Only packages/ui/src/theme/apply.ts makes an element that loads a file"];
const GO: Refusal = [WAY_RULE, "Only apps/web/src/app/go.tsx moves the app to another of its pages"];
const CONSOLE_VALUE: Refusal = [WAY_RULE, "The web app and packages/ui write nothing to the console"];
const LOGO_SRC: Refusal = [WAY_RULE, "Only packages/ui/src/brands/logo.tsx gives an element a src"];
const HREF: Refusal = [WAY_RULE, "Only apps/web/src/shared/operator-link.tsx, apps/web/src/bankid/app-link.tsx and apps/web/src/me/security/code-file.tsx give a link an href"];
const CODE_FILE: Refusal = [WAY_RULE, "Only apps/web/src/me/security/code-file.tsx makes a file in the page and hands it to the browser's download"];
const BANKID_APP: Refusal = [WAY_RULE, "Only apps/web/src/bankid/app-link.tsx opens the BankID app"];
const TESTS: Refusal = [WAY_RULE, "The source of apps/web and packages/ui imports no test"];
const OWN_SOURCE: Refusal = [WAY_RULE, "The source of apps/web and packages/ui loads by a path only the files of its own src folder"];
const PATH_TO_PART: Refusal = ["nortfox/no-path-to-another-part", "Import another part of the repository by its package name, never by a path."];
const NETWORK_GLOBAL: Refusal = ["no-restricted-globals", "Call the server through @nortfox/client. Only packages/client may use fetch."];
const OTHER_WINDOW: Refusal = ["no-restricted-globals", "Call the server through @nortfox/client, and leave the page only through apps/web/src/api/navigate.ts"];
const NETWORK_PROPERTY: Refusal = ["no-restricted-properties", "Call the server through @nortfox/client. Only packages/client may use fetch."];
const MODULE_NAME: Refusal = ["no-restricted-syntax", "Name the module in import() as a plain string."];

/** The rule and the message of each guard that `code` breaks in a file at `path`. */
async function refusals(path: string, code: string): Promise<{ readonly rule: string; readonly message: string }[]> {
  const [result] = await eslint.lintText(code, { filePath: path });
  return (result?.messages ?? []).map((message) => ({ rule: message.ruleId ?? "", message: message.message }));
}

/** Whether `code` in a file at `path` gets this refusal: its rule, with its message (a core rule puts its own words first). */
async function refusedBy(path: string, code: string, [rule, message]: Refusal): Promise<boolean> {
  return (await refusals(path, code)).some((found) => found.rule === rule && found.message.includes(message));
}

describe("no other way to the server from apps/web and packages/ui (issue #13, I2; plan 2.12)", () => {
  const PROBES = ["apps/web/src/probe.tsx", "packages/ui/src/probe.tsx"];
  const GUARDS = new Set(["no-restricted-syntax", "no-restricted-globals", "no-restricted-properties", "no-restricted-imports", "no-console", "nortfox/screen-text", WAY_RULE]);

  // Each probe takes its address from a parameter, or names a path that no
  // other rule refuses, so the refusal it expects is the one that the form
  // itself gets: its rule, with its group's message.
  it.each([
    // The network names, and the global object under other names.
    ["fetch", "export const go = (url: string) => fetch(url);", NETWORK_GLOBAL],
    ["XMLHttpRequest", "export const x = new XMLHttpRequest();", NETWORK_GLOBAL],
    ["WebSocket", "export const go = (url: string) => new WebSocket(url);", NETWORK_GLOBAL],
    ["EventSource", "export const go = (url: string) => new EventSource(url);", NETWORK_GLOBAL],
    ["sendBeacon", "export const go = (url: string) => navigator.sendBeacon(url);", NETWORK_PROPERTY],
    ["fetchLater", "export const go = (url: string) => fetchLater(url);", NETWORK_GLOBAL],
    ["WebTransport", "export const go = (url: string) => new WebTransport(url);", NETWORK_GLOBAL],
    ["RTCPeerConnection", "export const x = new RTCPeerConnection();", NETWORK_GLOBAL],
    ["Worker", "export const go = (url: string) => new Worker(url);", NETWORK_GLOBAL],
    ["SharedWorker", "export const go = (url: string) => new SharedWorker(url);", NETWORK_GLOBAL],
    ["navigator.serviceWorker", "export const go = (url: string) => navigator.serviceWorker.register(url);", NETWORK_PROPERTY],
    ["a service worker through the global object", "export const go = (url: string) => window.navigator.serviceWorker.register(url);", WAY],
    ["navigation.navigate", "export const go = (url: string) => navigation.navigate(url);", OTHER_WINDOW],
    ["top?.fetch", "export const go = (url: string) => top?.fetch(url);", WAY],
    ["parent.fetch", "export const go = (url: string) => parent.fetch(url);", WAY],
    ["frames.fetch", "export const go = (url: string) => frames.fetch(url);", WAY],
    ["opener.location", "export const x = opener.location;", WAY],
    ["a fetch of a frame's window", "export const go = (frame: HTMLIFrameElement, url: string) => frame.contentWindow?.fetch(url);", WAY],
    ["a fetch of a value", "export const go = (w: Window, url: string) => w.fetch(url);", WAY],
    ["fetch by a computed name", 'export const go = (w: Window, url: string) => w["fetch"](url);', WAY],
    ["fetch by a const's name", 'const NAME = "fetch";\nexport const go = (w: Record<string, (url: string) => void>, url: string) => { w[NAME]?.(url); };', WAY],
    ["fetch by a template's name", "export const go = (w: Record<string, (url: string) => void>, url: string) => { w[`fetch`]?.(url); };", WAY],
    ["fetch through Reflect", 'export const go = (w: Window) => Reflect.get(w, "fetch") as unknown;', WAY],
    ["fetch by a destructuring", "export const go = (w: Window) => { const { fetch: get } = w; return get; };", WAY],
    ["a Worker by a destructuring", "export const go = (w: Window) => { const { Worker: Thread } = w; return Thread; };", WAY],
    // The Cache API sends a request for each address that add and addAll take.
    ["the Cache API", 'export const go = async (url: string) => { const cache = await caches.open("x"); await cache.add(url); };', NETWORK_GLOBAL],
    ["the Cache API of the global object", 'export const go = async (url: string) => { await (await window.caches.open("x")).addAll([url]); };', WAY],
    ["the Cache API by a destructuring", "export const go = (w: Window) => { const { caches: store } = w; return store; };", WAY],
    ["the global object as document.defaultView", "export const view = () => document.defaultView;", WAY],
    ["the global object as globalThis.window", "export const view = () => globalThis.window;", WAY],
    ["the global object as window.self", "export const view = () => window.self;", WAY],
    ["a frame's window", "export const view = (frame: HTMLIFrameElement) => frame.contentWindow;", WAY],
    // Navigation.
    ["location.assign", "export const go = (url: string) => { location.assign(url); };", NAVIGATE],
    ["location.replace", "export const go = (url: string) => { location.replace(url); };", WAY],
    ["location by valueOf", "export const go = (url: string) => { (location.valueOf() as Location).assign(url); };", WAY],
    ["location by valueOf, to reload", "export const again = () => { (location.valueOf() as Location).reload(); };", WAY],
    ["location's href in an array pattern", "export const go = (url: string) => { [location.href] = [url]; };", WAY],
    ["location's href in an object pattern", "export const go = (url: string) => { ({ a: location.href } = { a: url }); };", WAY],
    ["location's href as the target of a for-of", "export const go = (url: string) => { for (location.href of [url]) { break; } };", WAY],
    ["location's hash as the target of a for-in", "export const go = (keys: object) => { for (location.hash in keys) { break; } };", WAY],
    ["location's href with a default in a pattern", "export const go = (url: string) => { [location.href = url] = []; };", WAY],
    ["location's href as a rest", "export const go = (url: string) => { [...location.href] = [url]; };", WAY],
    ["location's port counted up", "export const go = () => { location.port++; };", WAY],
    ["Location's prototype", "export const x = Location.prototype;", WAY],
    ["location.reload", "location.reload();", RELOAD],
    ["location.href =", "export const go = (url: string) => { location.href = url; };", WAY],
    ["location =", "export const go = (url: string) => { location = url; };", WAY],
    ["location.search =", "export const go = (query: string) => { location.search = query; };", WAY],
    ["window.location", "export const x = window.location;", WAY],
    ["document.location", "export const x = document.location;", WAY],
    ["location under another name", "const here = location;\nexport const go = (url: string) => { here.assign(url); here.href = url; };", WAY],
    ["location's method by a destructuring", "export const go = (url: string) => { const { assign } = location; assign(url); };", WAY],
    ["location by a destructuring of document", "export const go = (url: string) => { const { location: here } = document; here.href = url; };", WAY],
    ["location's method by a template", "export const go = (url: string) => { location[`assign`](url); };", WAY],
    ["location's method through its prototype", "export const go = (url: string) => { Location.prototype.assign.call(location, url); };", WAY],
    ["location through Reflect", 'export const go = (url: string) => { Reflect.set(location, "href", url); };', WAY],
    ["location through Object.assign", "export const go = (url: string) => { Object.assign(location, { href: url }); };", WAY],
    ["window.open", "export const go = (url: string) => { window.open(url); };", WAY],
    ["open", "export const go = (url: string) => { open(url); };", WAY],
    ["open under another name", "const leave = open;\nexport const go = (url: string) => { leave(url); };", WAY],
    ["open of globalThis.window", "export const go = (url: string) => { globalThis.window.open(url); };", WAY],
    ["open of window.self", "export const go = (url: string) => { window.self.open(url); };", WAY],
    ["open of document.defaultView", "export const go = (url: string) => { document.defaultView?.open(url); };", WAY],
    ["document.open", 'export const go = (url: string) => { document.open(url, "", ""); };', WAY],
    ["open of an event's window", "export const go = (event: UIEvent, url: string) => { event.view?.open(url); };", WAY],
    ["React Router's document navigation", 'import { Link } from "react-router";\nexport const x = <Link reloadDocument to="/companies" />;', WAY],
    ["React Router's document redirect", 'import { redirectDocument } from "react-router";\nexport const go = (url: string) => redirectDocument(url);', WAY],
    // A data router sends the browser to another site's address that a loader's redirect or replace gives.
    ["a data router whose loader redirects", 'import { createBrowserRouter, redirect } from "react-router";\nexport const go = (address: string) => createBrowserRouter([{ path: "*", loader: () => redirect(address) }]);', WAY],
    ["a data router whose loader answers with a Location", 'import { createBrowserRouter } from "react-router";\nexport const go = (address: string) => createBrowserRouter([{ path: "*", loader: () => Response.redirect(address, 302) }]);', WAY],
    ["a memory data router", 'import { createMemoryRouter } from "react-router";\nexport const router = createMemoryRouter([]);', WAY],
    ["a hash data router", 'import { createHashRouter } from "react-router";\nexport const router = createHashRouter([]);', WAY],
    ["a data router through a namespace", 'import * as Router from "react-router";\nexport const router = Router.createBrowserRouter([]);', WAY],
    ["a data router's provider", 'import { RouterProvider } from "react-router";\nexport const Shown = RouterProvider;', WAY],
    ["a data router's provider from react-router/dom", 'import { RouterProvider as Provider } from "react-router/dom";\nexport const Shown = Provider;', WAY],
    ["a hydrated data router", 'import { HydratedRouter } from "react-router/dom";\nexport const Shown = HydratedRouter;', WAY],
    ["a loader's redirect", 'import { redirect } from "react-router";\nexport const go = (address: string) => redirect(address);', WAY],
    ["a loader's replace under another name", 'import { replace as away } from "react-router";\nexport const go = (address: string) => away(address);', WAY],
    ["a loader's redirect passed on", 'export { redirect } from "react-router";', WAY],
    // The same functions read from React Router's namespace (#161).
    ["a loader's redirect through a namespace", 'import * as Router from "react-router";\nexport const away = Router.redirect("/login");', WAY],
    ["a loader's replace through a namespace", 'import * as Router from "react-router";\nexport const gone = Router.replace("/login");', WAY],
    ["a loader's redirect through a namespace with ?.", 'import * as Router from "react-router";\nexport const away = Router?.redirect("/login");', WAY],
    ["React Router's namespace loaded later", 'export const away = () => import("react-router").then((Router) => Router.redirect("/login"));', WAY],
    ["React Router's namespace by require", 'export const away = (require("react-router") as { replace: (to: string) => Response }).replace("/login");', WAY],
    ["React Router's namespace passed on", 'export * from "react-router";', WAY],
    // history.go(0) reloads the page, and history.go(-1) may leave the app.
    ["history.go", "export const again = () => { history.go(0); };", WAY],
    ["history.go of the global object", "export const again = () => { window.history.go(0); };", WAY],
    ["history by a computed name", 'export const again = () => { globalThis["history"].back(); };', WAY],
    ["history under another name", "const past = history;\nexport const again = () => { past.go(0); };", WAY],
    ["History's prototype", "export const again = () => { History.prototype.go.call(history, 0); };", WAY],
    // A Link to another origin renders a plain anchor, which the router does not take.
    ["a Link to an address from a value", 'import { Link } from "react-router";\nexport const show = (address: string) => <Link to={address} />;', WAY],
    ["a NavLink to an address from a value", 'import { NavLink } from "react-router";\nexport const show = (address: string) => <NavLink to={address} />;', WAY],
    ["a Link to an object from a value", 'import { Link } from "react-router";\nexport const show = (address: string) => <Link to={{ pathname: address }} />;', WAY],
    ["a Link to a template that may start with two slashes", 'import { Link } from "react-router";\nexport const show = (address: string) => <Link to={`/${address}`} />;', WAY],
    ["a Link to another site", 'import { Link } from "react-router";\nexport const x = <Link to="//example.org/x" />;', WAY],
    ["a Link to an address with a scheme", 'import { Link } from "react-router";\nexport const x = <Link to="https://example.org/x" />;', WAY],
    ["a Link with a target", 'import { Link } from "react-router";\nexport const x = <Link to="/companies" target="_blank" />;', WAY],
    ["a spread on a Link", 'import { Link } from "react-router";\nexport const show = (props: { to: string }) => <Link {...props} />;', WAY],
    ["a Link under another name", 'import { Link as Go } from "react-router";\nexport const show = (address: string) => <Go to={address} />;', WAY],
    ["a Link through a namespace", 'import * as Router from "react-router";\nexport const show = (address: string) => <Router.NavLink to={address} />;', WAY],
    ["a Link passed on as a value", 'import { Link } from "react-router";\nexport const Go = Link;', WAY],
    ["a Link read from a namespace as a value", 'import * as Router from "react-router";\nexport const Go = Router.Link;', WAY],
    // Modules.
    ['import("/x.js")', 'export const x = import("/x.js");', WAY],
    ["import of an address", 'export const x = import("https://example.org/x.js");', WAY],
    // Vite keeps an import of an address out of the bundle, so the browser loads it.
    ["a static import of an address", 'import "https://example.org/x.js";', WAY],
    ["a static import from the site's root", 'import x from "/x.js";\nexport const y = x;', WAY],
    ["a re-export of an address", 'export * from "https://example.org/x.js";', WAY],
    ["a named re-export from another site", 'export { a } from "//example.org/x.js";', WAY],
    ["import(name)", "export const load = (name: string) => import(name);", MODULE_NAME],
    ["a worker by Vite's ?worker", 'import Thread from "./thread.ts?worker";\nexport const x = new Thread();', WAY],
    ["a shared worker by Vite's ?sharedworker", 'export const x = import("./thread.ts?sharedworker");', WAY],
    ["a worker inlined by Vite", 'export { default } from "./thread.ts?worker&inline";', WAY],
    ["importScripts", "export const go = (url: string) => { importScripts(url); };", WAY],
    ["an audio worklet's module", "export const go = async (context: AudioContext, path: string) => { await context.audioWorklet.addModule(path); };", WAY],
    ["a paint worklet's module", "export const go = (url: string) => (CSS as unknown as { paintWorklet: Worklet }).paintWorklet.addModule(url);", WAY],
    ["a worklet's module", "export const go = (w: Worklet, url: string) => w.addModule(url);", WAY],
    ["a worklet's module by a computed name", 'export const go = (w: Worklet, url: string) => w["addModule"](url);', WAY],
    ["a worklet by a destructuring", "export const go = (context: AudioContext) => { const { audioWorklet: w } = context; return w; };", WAY],
    ["Worklet as a value", "export const x = Worklet;", WAY],
    // Elements that load.
    ["new Image().src", "export const go = (url: string) => { new Image().src = url; };", WAY],
    ["Image under another name", "const Picture = Image;\nexport const go = (url: string) => { new Picture().src = url; };", WAY],
    ["Image of the global object", "export const go = (url: string) => { new window.Image().src = url; };", WAY],
    ["Audio of globalThis", "export const go = (url: string) => new globalThis.Audio(url);", WAY],
    ["new Audio", "export const go = (url: string) => new Audio(url);", WAY],
    ["a font face", 'export const go = (url: string) => new FontFace("x", url);', WAY],
    ["document.createElement", 'export const x = document.createElement("img");', LINK],
    ["innerHTML", 'export const set = (element: HTMLElement) => { element.innerHTML = "<img>"; };', WAY],
    ["outerHTML", 'export const set = (element: HTMLElement) => { element.outerHTML = "<img>"; };', WAY],
    ["insertAdjacentHTML", 'export const set = (element: HTMLElement) => { element.insertAdjacentHTML("beforeend", "<img>"); };', WAY],
    ["document.write", 'document.write("<img>");', WAY],
    ["srcDoc", "export const x = <iframe srcDoc={''} />;", WAY],
    // Other ways to put HTML from a value on the page: each loads what the HTML names.
    ["setHTMLUnsafe", "export const set = (element: Element, html: string) => { element.setHTMLUnsafe(html); };", WAY],
    ["setHTML", "export const set = (element: Element, html: string) => { element.setHTML(html); };", WAY],
    ["createContextualFragment", "export const set = (element: Element, html: string) => { element.append(document.createRange().createContextualFragment(html)); };", WAY],
    ["DOMParser", 'export const set = (element: Element, html: string) => { element.append(...new DOMParser().parseFromString(html, "text/html").body.childNodes); };', WAY],
    ["parseFromString of a value", 'export const parse = (parser: { parseFromString(html: string, kind: string): Document }, html: string) => parser.parseFromString(html, "text/html");', WAY],
    ["parseHTMLUnsafe", "export const set = (element: Element, html: string) => { element.append(Document.parseHTMLUnsafe(html).body); };", WAY],
    ["innerHTML through Object.assign", "export const set = (element: Element, html: string) => { Object.assign(element, { innerHTML: html }); };", WAY],
    ["innerHTML through Reflect.set", 'export const set = (element: Element, html: string) => { Reflect.set(element, "innerHTML", html); };', WAY],
    ["outerHTML by a template", "export const set = (element: Record<string, string>, html: string) => { element[`outerHTML`] = html; };", WAY],
    ["document under another name", "export const set = (html: string) => { const d = document; d.write(html); };", WAY],
    // write on any document: the page's own by another path, a frame's, or one made from HTML.
    ["write of an element's document", "export const set = (element: Element, html: string) => { element.ownerDocument.write(html); };", WAY],
    ["writeln of the page's document by another path", "export const set = (html: string) => { document.body.ownerDocument.writeln(html); };", WAY],
    ["write of a frame's document", "export const set = (frame: HTMLIFrameElement, html: string) => { frame.contentDocument?.write(html); };", WAY],
    ["write through Document's prototype", "export const set = (element: Element, html: string) => { Document.prototype.write.call(element.ownerDocument, html); };", WAY],
    ["write of a value whose type has a write", "export const set = (html: string) => { const sink: { write(text: string): void } = window.document; sink.write(html); };", WAY],
    ["write by a computed name", 'export const set = (d: Document, html: string) => { d["write"](html); };', WAY],
    ["writeln by a const's name", 'const NAME = "writeln";\nexport const set = (d: Record<string, (html: string) => void>, html: string) => { d[NAME]?.(html); };', WAY],
    ["write by a destructuring", "export const set = (d: Document, html: string) => { const { write } = d; write.call(d, html); };", WAY],
    ["a frame's document", "export const view = (frame: HTMLIFrameElement) => frame.contentDocument;", WAY],
    ["a document made from HTML", 'export const make = () => document.implementation.createHTMLDocument("");', WAY],
    ["execCommand's insertImage", 'export const set = (url: string) => { document.designMode = "on"; document.execCommand("insertImage", false, url); };', WAY],
    ["execCommand on any document", 'export const set = (d: Document, url: string) => { d.execCommand("createLink", false, url); };', WAY],
    ["insertHTML", 'export const set = (html: string) => { document.execCommand("insertHTML", false, html); };', WAY],
    ["an element's src", "export const go = (image: HTMLImageElement, url: string) => { image.src = url; };", LINK],
    ["an element's src through a ref", "export const go = (ref: { current: HTMLImageElement }, url: string) => { ref.current.src = url; };", LINK],
    ["an element's href", "export const go = (anchor: HTMLAnchorElement, url: string) => { anchor.href = url; anchor.click(); };", LINK],
    ["an element's srcset", "export const go = (image: HTMLImageElement, url: string) => { image.srcset = url; };", LINK],
    ["an object's data", "export const go = (thing: HTMLObjectElement, url: string) => { thing.data = url; };", LINK],
    ["a form's action", "export const go = (form: HTMLFormElement, url: string) => { form.action = url; };", LINK],
    ["a link's ping", "export const go = (anchor: HTMLAnchorElement, url: string) => { anchor.ping = url; };", LINK],
    ["setAttribute of src", 'export const go = (element: Element, url: string) => { element.setAttribute("src", url); };', LINK],
    ["setAttribute of a name that is not written", "export const go = (element: Element, name: string, url: string) => { element.setAttribute(name, url); };", LINK],
    ["setAttributeNS of xlink:href", 'export const go = (element: Element, url: string) => { element.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", url); };', LINK],
    ["a style's cssText", "export const go = (element: HTMLElement, css: string) => { element.style.cssText = css; };", LINK],
    ["a rule added to a style sheet", "export const go = (sheet: CSSStyleSheet, css: string) => sheet.insertRule(css);", LINK],
    ["a style's property set from a value", "export const go = (element: HTMLElement, image: string) => { element.style.backgroundImage = image; };", LINK],
    ["a style's property given to setProperty", "export const go = (element: HTMLElement, image: string) => { element.style.setProperty('background-image', image); };", LINK],
    ["a style set as text", "export const go = (element: HTMLElement, css: string) => { element.setAttribute('style', css); };", LINK],
    ["url( in a style object", 'export const x = <div style={{ backgroundImage: "url(/x.png)" }} />;', WAY],
    ["url( in a template of a style object", "export const show = (url: string) => <div style={{ background: `url(${url})` }} />;", WAY],
    ["url( in a style object held in a const", 'const backdrop = { backgroundImage: "url(/x.png)" };\nexport const x = <div style={backdrop} />;', WAY],
    ["url( given to setProperty", 'export const go = (element: HTMLElement) => { element.style.setProperty("background", "url(/x.png)"); };', WAY],
    ["url( set on a style", 'export const go = (element: HTMLElement) => { element.style.backgroundImage = "URL(/x.png)"; };', WAY],
    ["image-set( in a style object", "export const x = <div style={{ backgroundImage: 'image-set(\"/x.png\" 1x)' }} />;", WAY],
    ["an @import in a string", 'export const css = "@import \\"/x.css\\";";', WAY],
    ["a JSX src from a variable", "export const show = (url: string) => <img src={url} alt='' />;", LOGO_SRC],
    ["a JSX src of the server", 'export const x = <img src="/v1/me" alt="" />;', WAY],
    ["a JSX href from a variable", "export const show = (url: string) => <a href={url} />;", HREF],
    ["a component's JSX href from a variable", "export const show = (url: string) => <Go href={url} />;", WAY],
    ["an SVG image's JSX href from a variable, which loads with no click", "export const show = (url: string) => <svg><image href={url} /></svg>;", WAY],
    ["a JSX srcSet from a variable", "export const show = (url: string) => <img srcSet={url} alt='' />;", WAY],
    ["a JSX imageSrcSet from a variable", "export const show = (url: string) => <img imageSrcSet={url} alt='' />;", WAY],
    ["a JSX formAction from a variable", "export const show = (url: string) => <button formAction={url} />;", WAY],
    ["a JSX poster from a variable", "export const show = (url: string) => <video poster={url} />;", WAY],
    ["a JSX ping", 'export const x = <a href="#content" ping="/x" />;', WAY],
    ["a meta refresh to an address from a value", "export const show = (address: string) => <meta httpEquiv=\"refresh\" content={`0;url=${address}`} />;", WAY],
    ["a meta refresh with the hyphenated name", "export const show = (address: string) => <meta http-equiv=\"refresh\" content={`0;url=${address}`} />;", WAY],
    ["a meta refresh to a path of the server", 'export const x = <meta httpEquiv="refresh" content="0;url=/v1/me" />;', WAY],
    ["SMIL's set, which writes an address", 'export const show = (url: string) => <svg><image width="1" height="1"><set attributeName="href" to={url} /></image></svg>;', WAY],
    ["SMIL's animate", 'export const show = (url: string) => <svg><image width="1" height="1"><animate attributeName="href" values={url} /></image></svg>;', WAY],
    ["cloneElement", 'import { cloneElement } from "react";\nexport const show = (url: string) => cloneElement(<img alt="" />, { src: url });', LINK],
    ["React.cloneElement", 'import React from "react";\nexport const show = (url: string) => React.cloneElement(<img alt="" />, { src: url });', LINK],
    ["an element's src through Reflect.set", 'export const go = (image: HTMLImageElement, url: string) => { Reflect.set(image, "src", url); };', LINK],
    ["an element's href through Object.defineProperty", 'export const go = (anchor: HTMLAnchorElement, url: string) => { Object.defineProperty(anchor, "href", { value: url }); };', LINK],
    ["a JSX src of the compatible API", 'export const x = <img src="/3/companyinformation" alt="" />;', WAY],
    ["a string that starts with /3/", 'export const path = "/3/companyinformation";', WAY],
    ["a string that starts with /oauth-v1", 'export const path = "/oauth-v1/token";', WAY],
    ["a JSX xlinkHref", 'export const x = <image xlinkHref="/x.png" />;', WAY],
    ["a JSX xlink:href", 'export const x = <image xlink:href="/x.png" />;', WAY],
    ["a JSX background", 'export const x = <table background="/x.png" />;', WAY],
    ["a src in a spread of a const", "export const show = (url: string) => { const props = { src: url, alt: '' }; return <img {...props} />; };", WAY],
    ["an href in a spread of an object", "export const show = (url: string) => <a {...{ href: url }} />;", WAY],
    ["a spread that lint cannot follow, on an element that loads", "export const show = (props: { src: string }) => <img {...props} alt='' />;", WAY],
    ["a form's action", 'export const x = <form action="/x" />;', WAY],
    ["a form's action from a function", "export const x = <form action={() => undefined} />;", WAY],
    ["React Router's <Form>", 'import { Form } from "react-router";\nexport const x = <Form method="post" />;', WAY],
    // A path of the server, written as it stands.
    ["a /v1 string", 'export const path = "/v1/me";', WAY],
    ["an /mcp string in a call", 'export const go = (f: (path: string) => void) => { f("/mcp"); };', WAY],
    ["a /.well-known template", "export const path = `/.well-known/${'x'}`;", WAY],
    // React DOM's resource hints and JSX runtime, and the tags that load.
    ["preload", 'import { preload } from "react-dom";\nexport const go = (url: string) => { preload(url, { as: "fetch" }); };', LINK],
    ["preinit", 'import { preinit } from "react-dom";\nexport const go = (url: string) => { preinit(url, { as: "script" }); };', LINK],
    ["React's JSX runtime", 'import { jsx } from "react/jsx-runtime";\nexport const show = (url: string) => jsx("img", { src: url });', LINK],
    ["a <link>", 'export const x = <link rel="preload" as="image" href="/x.png" />;', LINK],
    ["a <script>", 'export const x = <script src="/x.js" />;', LINK],
    // Chromium's alias of RTCPeerConnection, whose STUN requests no CSP stops.
    ["webkitRTCPeerConnection", "export const x = new webkitRTCPeerConnection();", NETWORK_GLOBAL],
    ["webkitRTCPeerConnection of window", "export const go = (server: string) => new window.webkitRTCPeerConnection({ iceServers: [{ urls: server }] });", WAY],
    ["webkitRTCPeerConnection of globalThis", "export const go = (server: string) => new globalThis.webkitRTCPeerConnection({ iceServers: [{ urls: server }] });", WAY],
    ["webkitRTCPeerConnection of a value", "export const go = (w: Window, server: string) => new w.webkitRTCPeerConnection({ iceServers: [{ urls: server }] });", WAY],
    // A notification loads its icon, image and badge from any address.
    ["Notification", 'export const go = (icon: string) => new Notification("", { icon });', WAY],
    ["Notification's permission", "export const ask = () => Notification.requestPermission();", WAY],
    ["Notification of the global object", 'export const go = (icon: string) => new globalThis.Notification("", { icon, badge: icon });', WAY],
    ["a notification of a service worker", 'export const go = (registration: ServiceWorkerRegistration, icon: string) => registration.showNotification("", { icon });', WAY],
    // React Router's history, by its navigation context or its factories: push leaves for any site, and go(0) reloads.
    [
      "React Router's navigation context",
      'import { useContext } from "react";\nimport { UNSAFE_NavigationContext } from "react-router";\nexport function useAway() { const { navigator } = useContext(UNSAFE_NavigationContext); return (address: string) => { navigator.push(address); }; }',
      WAY,
    ],
    [
      "React Router's navigation context under another name",
      'import { useContext } from "react";\nimport { UNSAFE_NavigationContext as Nav } from "react-router";\nexport function useAgain() { const history = useContext(Nav).navigator; return () => { history.go(0); }; }',
      WAY,
    ],
    ["React Router's navigation context through a namespace", 'import * as Router from "react-router";\nexport const context = Router.UNSAFE_NavigationContext;', WAY],
    ["React Router's data router navigation context", 'import { use } from "react";\nimport { UNSAFE_DataRouterNavigationContext } from "react-router";\nexport const useRouter = () => use(UNSAFE_DataRouterNavigationContext);', WAY],
    ["React Router's browser history", 'import { UNSAFE_createBrowserHistory } from "react-router";\nexport const go = (address: string) => { UNSAFE_createBrowserHistory().push(address); };', WAY],
    ["React Router's hash history", 'import { UNSAFE_createHashHistory as make } from "react-router";\nexport const go = (address: string) => { make().push(address); };', WAY],
    ["React Router's memory history", 'import { UNSAFE_createMemoryHistory } from "react-router";\nexport const again = () => { UNSAFE_createMemoryHistory().go(0); };', WAY],
    ["React Router's history router", 'import { unstable_HistoryRouter } from "react-router";\nexport const Shown = unstable_HistoryRouter;', WAY],
    ["React Router's Router", 'import { Router } from "react-router";\nexport const Shown = Router;', WAY],
    ["a navigator given to a router", 'import { Router as Shell } from "react-router";\nexport function Shown(props: { away: never }) { return <Shell navigator={props.away} location="/" />; }', WAY],
    // An element's address set through a part of it, or through an SVG element's href.
    ["a link's pathname", 'export const go = (anchor: HTMLAnchorElement) => { anchor.pathname = "v1/auth/logout"; anchor.click(); };', LINK],
    ["a link's host", "export const go = (anchor: HTMLAnchorElement, host: string) => { anchor.host = host; anchor.click(); };", LINK],
    ["a link's hostname", "export const go = (anchor: HTMLAnchorElement, host: string) => { anchor.hostname = host; };", LINK],
    ["a link's protocol", 'export const go = (anchor: HTMLAnchorElement) => { anchor.protocol = "http:"; };', LINK],
    ["a link's port", "export const go = (anchor: HTMLAnchorElement, port: string) => { anchor.port = port; };", LINK],
    ["a link's search", "export const go = (anchor: HTMLAnchorElement, query: string) => { anchor.search = query; };", LINK],
    ["a link's hash", "export const go = (anchor: HTMLAreaElement, hash: string) => { anchor.hash = hash; };", LINK],
    ["a link's username", "export const go = (anchor: HTMLAnchorElement, name: string) => { anchor.username = name; };", LINK],
    ["a link's password", "export const go = (anchor: HTMLAnchorElement, word: string) => { anchor.password = word; };", LINK],
    ["a link's pathname in a pattern", "export const go = (anchor: HTMLAnchorElement, path: string) => { [anchor.pathname] = [path]; };", LINK],
    ["a link's port counted up", "export const go = (anchor: HTMLAnchorElement) => { anchor.port += '1'; };", LINK],
    ["a link's search as the target of a for-of", "export const go = (anchor: HTMLAnchorElement, queries: string[]) => { for (anchor.search of queries) { break; } };", LINK],
    ["a link's host through Object.assign", "export const go = (anchor: HTMLAnchorElement, host: string) => { Object.assign(anchor, { host }); };", LINK],
    ["a link's pathname through Reflect.set", 'export const go = (anchor: HTMLAnchorElement, path: string) => { Reflect.set(anchor, "pathname", path); };', LINK],
    ["a link's search through Object.defineProperty", 'export const go = (anchor: HTMLAnchorElement, query: string) => { Object.defineProperty(anchor, "search", { value: query }); };', LINK],
    ["an element's src in a pattern", "export const go = (image: HTMLImageElement, url: string) => { [image.src] = [url]; };", LINK],
    ["an element's href in an object pattern", "export const go = (anchor: HTMLAnchorElement, url: string) => { ({ a: anchor.href } = { a: url }); };", LINK],
    ["an SVG image's href.baseVal", "export const go = (image: SVGImageElement, url: string) => { image.href.baseVal = url; };", LINK],
    ["an SVG use's href.baseVal", "export const go = (use: SVGUseElement, url: string) => { use.href.baseVal = url; };", LINK],
    ["an attribute's node, whose value sets it", 'export const go = (image: HTMLImageElement, url: string) => { const node = image.getAttributeNode("src"); if (node) node.value = url; };', LINK],
    ["an attribute's node of the attributes", 'export const go = (image: HTMLImageElement, url: string) => { const node = image.attributes.getNamedItem("src"); if (node) node.value = url; };', LINK],
    // The safe parser and the methods that insert HTML.
    ["parseHTML", "const parser = Document as unknown as { parseHTML: (html: string) => Document };\nexport const set = (element: Element, html: string) => { element.append(...parser.parseHTML(html).body.childNodes); };", WAY],
    ["parseHTML by a string", 'export const set = (parser: Record<string, (html: string) => Document>, html: string) => parser["parseHTML"]?.(html);', WAY],
    // A spread that lint cannot read gives any attribute to a component, which may pass it on to the DOM.
    [
      "a spread of Object.fromEntries on a component",
      'import { Button } from "./button.tsx";\nexport const show = (address: string) => <form method="post"><Button type="submit" {...Object.fromEntries([["formAction", address]])} /></form>;',
      WAY,
    ],
    ["a spread of JSON.parse on a component", 'import { Button } from "./button.tsx";\nexport const show = (text: string) => <Button type="submit" {...JSON.parse(text)} />;', WAY],
    [
      "a spread of a call on a component",
      'import { Button } from "./button.tsx";\nfunction postTo(address: string) { return { formAction: address }; }\nexport const show = (address: string) => <Button type="submit" {...postTo(address)} />;',
      WAY,
    ],
    ["a spread of a parameter of a function that is no component", 'import { Button } from "./button.tsx";\nexport const show = (props: { formAction: string }) => <Button {...props} />;', WAY],
    ["a spread of a member of a component's props", 'import { Button } from "./button.tsx";\nexport function Shown(props: { inner: object }) { return <Button {...props.inner} />; }', WAY],
    ["a spread of a render function's props", 'import { Button } from "./button.tsx";\nexport const shown = <Button render={(props: object) => <span {...props} />} />;', WAY],
    ["a spread of a component's props on an element that loads", "export function Picture(props: { src: string }) { return <img {...props} alt='' />; }", WAY],
    ["a spread of a component's props that it merges into", 'import { Button } from "./button.tsx";\nexport function Shown(props: object, text: string) { Object.assign(props, JSON.parse(text)); return <Button {...props} />; }', WAY],
    ["a spread of a component's props that it sets by a computed key", 'import { Button } from "./button.tsx";\nexport function Shown({ name, ...props }: { name: string }, address: string) { (props as Record<string, string>)[name] = address; return <Button {...props} />; }', WAY],
    ["a spread of a component's props that it sets again", 'import { Button } from "./button.tsx";\nexport function Shown(props: object, text: string) { props = JSON.parse(text) as object; return <Button {...props} />; }', WAY],
    // A component's props come from where it is used as JSX, whose attributes and spreads the guard reads, so a component is used only as JSX.
    ["a component called as a function", 'import { Button } from "./button.tsx";\nexport const show = (address: string) => Button({ type: "submit", formAction: address });', WAY],
    ["a component of the file called as a function", "function Row(props: object) { return <div {...props} />; }\nexport const show = (row: object) => Row(row);", WAY],
    ["a component passed to a call", "function Row(props: object) { return <div {...props} />; }\nexport const show = (rows: object[]) => rows.map(Row);", WAY],
    ["a component under another name", 'import { Button } from "./button.tsx";\nconst Go = Button;\nexport const show = (props: object) => Go(props);', WAY],
    ["a component's call", 'import { Button } from "./button.tsx";\nexport const show = (props: object) => Button.call(undefined, props);', WAY],
    ["a component through a namespace", 'import * as ui from "./button.tsx";\nexport const show = (props: object) => ui.Button(props);', WAY],
    ["a namespace by a computed member", 'import * as ui from "./button.tsx";\nexport const show = (name: string) => ui[name as "Button"];', WAY],
    ["a namespace as a value", 'import * as ui from "./button.tsx";\nexport const all = ui;', WAY],
    ["a namespace passed on", 'import * as ui from "./button.tsx";\nexport { ui };', WAY],
    ["a namespace passed on by export * as", 'export * as ui from "./button.tsx";', WAY],
    ["a component imported under a name in lower case", 'import { Button as button } from "./button.tsx";\nexport const show = (props: object) => button(props);', WAY],
    ["a component passed on under a name in lower case", 'export { Button as button } from "./button.tsx";\nimport { Button } from "./button.tsx";\nexport { Button as press };\nexport const shown = <Button />;', WAY],
    ["a component passed on as the default", 'import { Button } from "./button.tsx";\nexport default Button;', WAY],
    ["a spread of the props of a default export", "export default function Shown(props: object) { return <div {...props} />; }", WAY],
    ["a component of a const alias called as a function", 'import { Dialog as DialogPrimitive } from "./dialog.tsx";\nconst Root = DialogPrimitive.Root;\nexport const show = (props: object) => Root(props);', WAY],
    ["a component's member called as a function", 'import { Dialog as DialogPrimitive } from "./dialog.tsx";\nexport const show = (props: object) => DialogPrimitive.Root(props);', WAY],
    // Base UI's useRender makes an element with the props it takes, as a spread gives them.
    ["useRender with a key that loads", 'import { useRender } from "@base-ui/react/use-render";\nexport function useAway(address: string) { return useRender({ defaultTagName: "button", props: { formAction: address } }); }', WAY],
    ["useRender with props that lint cannot read", 'import { useRender } from "@base-ui/react/use-render";\nexport function useAway(text: string) { return useRender({ defaultTagName: "a", props: JSON.parse(text) as object }); }', WAY],
    [
      "mergeProps with props that lint cannot read",
      'import { mergeProps } from "@base-ui/react/merge-props";\nimport { useRender } from "@base-ui/react/use-render";\nexport function useAway(text: string) { return useRender({ defaultTagName: "a", props: mergeProps<"a">({}, JSON.parse(text) as object) }); }',
      WAY,
    ],
    ["useRender with options that lint cannot read", 'import { useRender } from "@base-ui/react/use-render";\nexport function useAway(options: never) { return useRender(options); }', WAY],
    ["useRender under another name", 'import { useRender as make } from "@base-ui/react/use-render";\nexport function useAway(address: string) { return make({ defaultTagName: "button", props: { id: address } }); }', WAY],
    ["useRender as a value", 'import { useRender } from "@base-ui/react/use-render";\nexport const make = useRender;', WAY],
  ] as const)("refuses %s", async (_name, code, refusal) => {
    for (const path of PROBES) {
      expect(await refusedBy(path, code, refusal), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("refuses redirect and replace through React Router's namespace in a .jsx file, which no type check reads (#161)", async () => {
    for (const path of ["apps/web/src/probe.jsx", "packages/ui/src/probe.jsx"]) {
      for (const code of [
        'import * as Router from "react-router";\nexport const away = Router.redirect("/login");',
        'import * as Router from "react-router";\nexport const gone = Router.replace("/login");',
      ]) {
        expect(await refusedBy(path, code, WAY), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
      }
    }
  });

  it("lets replace and redirect of any other value through, a string's replace among them (#161)", async () => {
    for (const path of [...PROBES, "apps/web/src/probe.jsx", "packages/ui/src/probe.jsx"]) {
      for (const code of [
        'export const tidy = (text: string) => text.replace("-", "").replaceAll(" ", "");',
        'import * as Router from "react-router";\nexport const Shown = () => <Router.Routes />;\nexport const tidy = (text: string) => text.replace("-", "");',
        "export const go = (steps: { redirect: (to: string) => void; replace: (to: string) => void }) => { steps.redirect(\"/login\"); steps.replace(\"/login\"); };",
        'import * as Ui from "./steps.ts";\nexport const go = () => { Ui.redirect("/login"); Ui.replace("/login"); };',
      ].map((code) => (path.endsWith(".jsx") ? code.replace("(text: string)", "(text)").replace(/\(steps: \{[^}]*\}\)/, "(steps)") : code))) {
        expect((await refusals(path, code)).filter((found) => GUARDS.has(found.rule)), `${path}: ${code}`).toEqual([]);
      }
    }
  });

  it.each([
    ["console.log", "console.log(1);", "no-console"],
    ["the console through the global object", "globalThis.console.log(1);", "no-restricted-properties"],
    ["an import of the server", 'import { x } from "@nortfox/server";\nexport const y = x;', "no-restricted-imports"],
    ["an import of the contract", 'import { x } from "@nortfox/contract";\nexport const y = x;', "no-restricted-imports"],
  ])("refuses %s", async (_name, code, rule) => {
    for (const path of PROBES) {
      expect((await refusals(path, code)).map((found) => found.rule), path).toContain(rule);
    }
  });

  it("refuses an import of the client in packages/ui, and lets the web app import it", async () => {
    const code = 'import { createClient } from "@nortfox/client";\nexport const x = createClient;';
    expect((await refusals("packages/ui/src/probe.tsx", code)).map((found) => found.rule)).toContain("no-restricted-imports");
    expect(await refusals("apps/web/src/probe.tsx", 'import { ApiError } from "@nortfox/client";\nexport const known = (error: unknown) => error instanceof ApiError;')).toEqual([]);
  });

  it.each([
    ["the console under another name", "export const tell = (token: string) => { const out = console; out.log(token); };"],
    ["the console's method by a destructuring", "export const tell = (token: string) => { const { log } = console; log(token); };"],
    ["the console in a sequence", "export const tell = (token: string) => { (0, console).log(token); };"],
    ["the console in an array", "export const tell = (token: string) => { [console][0]?.log(token); };"],
  ])("refuses %s", async (_name, code) => {
    for (const path of PROBES) {
      expect(await refusedBy(path, code, CONSOLE_VALUE), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("lets a test spy on the console", async () => {
    for (const path of ["apps/web/src/probe.browser.test.tsx", "packages/ui/src/probe.browser.test.tsx"]) {
      const code = 'import { vi } from "vitest";\nexport const spy = () => vi.spyOn(console, "error");';
      expect(await refusals(path, code), path).toEqual([]);
    }
  });

  it("refuses a string of each path that Caddy passes to the server (scripts/guards/deploy.ts)", async () => {
    for (const path of PROBES) {
      for (const serverPath of SERVER_PATHS) {
        const code = `export const path = "${serverPath.replace(/\*$/, "x")}";`;
        expect(await refusedBy(path, code, WAY), `${path}: ${code}`).toBe(true);
      }
    }
  });

  // apps/web/src/app/go.tsx throws on a path of the server at run time, so
  // its pattern knows each path that Caddy passes on, and no path of the app.
  it("holds the pattern of go.tsx to each path that Caddy passes to the server (scripts/guards/deploy.ts)", () => {
    const file = "apps/web/src/app/go.tsx";
    const found = /^export const SERVER_PATH = \/(.+)\/([a-z]*);$/m.exec(readFileSync(join(ROOT, file), "utf8"));
    expect(found, `${file} has no line "export const SERVER_PATH = /.../;".`).not.toBeNull();
    const pattern = new RegExp(String(found?.[1]), found?.[2]);
    for (const serverPath of SERVER_PATHS) {
      expect(pattern.test(serverPath.replace(/\*$/, "x")), serverPath).toBe(true);
    }
    for (const appPath of ["/", "/login", "/login/forgot", "/companies", "/settings/appearance", "/invitations/x", "/oauth/authorize", "/30", "/v10", "/v1x", "/mcpx", "/3x", "/oauth-v1x"]) {
      expect(pattern.test(appPath), appPath).toBe(false);
    }
  });

  it("refuses an attribute that loads in another letter case in a .jsx file, which no type check reads", async () => {
    for (const path of ["apps/web/src/probe.jsx", "packages/ui/src/probe.jsx"]) {
      expect(await refusedBy(path, "export const show = (url) => <img Src={url} alt='' />;", LOGO_SRC), path).toBe(true);
      expect(await refusedBy(path, "export const show = (url) => <a HREF={url} />;", HREF), path).toBe(true);
      expect(await refusedBy(path, "export const save = () => <a Download='code.txt' href='#content' />;", CODE_FILE), path).toBe(true);
      for (const code of [
        "export const show = (url) => <img srcset={url} alt='' />;",
        "export const show = (url) => <image HREF={url} />;",
        "export const show = (url) => <object DATA={url} />;",
        "export const show = (url) => <video Poster={url} />;",
        "export const show = (url) => <meta HTTP-EQUIV='refresh' content={url} />;",
      ]) {
        expect(await refusedBy(path, code, WAY), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
      }
    }
  });

  it("lets through what calls nothing: a route's address, a fragment, a literal image, a read of the address, a navigation inside the app, a local of a refused name", async () => {
    for (const code of [
      'export const x = <a href="#content" />;',
      'export const x = <img src="/favicon.svg" alt="" />;',
      'import { Link } from "react-router";\nexport const x = <Link to="/companies" />;',
      'import { NavLink } from "react-router";\nexport const x = <NavLink to="/" />;',
      'import { Link } from "lucide-react";\nexport const x = <Link aria-hidden />;',
      "export const x = [location.href, location.hash, location.origin, location.host, location.hostname, location.port, location.protocol];",
      "export const x = location.pathname;",
      "export const x = location?.search;",
      'export const path = "/login";',
      'export const x = import("./other.ts");',
      // A package by its name. React Router's namespace gives redirect with no name written, so import() of it is refused (#161).
      'export const x = import("react");',
      'export const x = import("./words.json?raw");',
      'export const x = <div style={{ color: "red" }} />;',
      "export const open = (dialog: { open: boolean }) => dialog.open;",
      'import { useState } from "react";\nexport const useOpen = () => { const [open, setOpen] = useState(false); return { open, setOpen }; };',
      'import { useLocation } from "react-router";\nexport const usePath = () => { const location = useLocation(); return location.pathname; };',
      "export const read = (image: HTMLImageElement, anchor: HTMLAnchorElement) => [image.src, anchor.href];",
      'export const x = <nav aria-current="location" role="navigation" />;',
      "export function Show(props: { className: string }) { return <div {...props} />; }",
      'export const set = (element: Element) => { element.setAttribute("aria-hidden", "true"); };',
      "export type Kind = 'fetch' | 'location';",
    ]) {
      for (const path of PROBES) {
        expect((await refusals(path, code)).filter((found) => GUARDS.has(found.rule)), `${path}: ${code}`).toEqual([]);
      }
    }
  });

  it("holds the web app's tests and support to the network rules, as calls of the server", async () => {
    for (const path of ["apps/web/src/probe.browser.test.tsx", "apps/web/test/probe.ts", "packages/ui/src/probe.browser.test.tsx"]) {
      expect(await refusedBy(path, "export const go = (url: string) => fetch(url);", NETWORK_GLOBAL), path).toBe(true);
      expect(await refusedBy(path, "export const go = (url: string) => top?.fetch(url);", OTHER_WINDOW), path).toBe(true);
    }
  });

  it("lints a .jsx file of the source, with every rule", async () => {
    for (const path of ["apps/web/src/probe.jsx", "packages/ui/src/probe.jsx"]) {
      expect(await refusedBy(path, "export const go = (url) => fetch(url);", NETWORK_GLOBAL), path).toBe(true);
      expect(await refusedBy(path, "export const go = (url) => { location.href = url; };", WAY), path).toBe(true);
    }
  });

  // No type check reads a .jsx file, so the type-aware rules that would also
  // refuse some of these in a .ts file (no-deprecated on Document.write) do
  // not hold there.
  it.each([
    ["write of an element's document", "export const set = (element, html) => { element.ownerDocument.write(html); };"],
    ["write of the global object's document", "export const set = (html) => { window.document.write(html); };"],
    ["write of a frame's document", "export const set = (frame, html) => { frame.contentDocument?.write(html); };"],
    ["execCommand", 'export const set = (url) => { document.execCommand("insertImage", false, url); };'],
    ["a static import of an address", 'import "https://example.org/x.js";'],
    ["a re-export of an address", 'export * from "https://example.org/x.js";'],
    ["a data router", 'import { createBrowserRouter } from "react-router";\nexport const router = createBrowserRouter([]);'],
    ["history.go", "export const again = () => { history.go(0); };"],
    ["the Cache API of the global object", 'export const go = async (url) => { await (await window.caches.open("x")).add(url); };'],
  ])("refuses %s in a .jsx file", async (_name, code) => {
    for (const path of ["apps/web/src/probe.jsx", "packages/ui/src/probe.jsx"]) {
      expect(await refusedBy(path, code, WAY), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("holds a file whose name only holds .test. to every rule, and refuses an import of a test or of a test's folder from the source", async () => {
    const away = "export const go = (url: string) => { location.href = url; };";
    for (const path of ["apps/web/src/api/away.test.data.ts", "packages/ui/src/probe.test.data.ts", "apps/web/src/probe.test.ts", "apps/web/src/probe.test.tsx", "packages/ui/src/probe.test.tsx"]) {
      expect(await refusedBy(path, away, WAY), path).toBe(true);
    }
    for (const [path, from] of [
      ["apps/web/src/api/uses.ts", "./away.test.data.ts"],
      ["apps/web/src/api/uses.ts", "./away.browser.test.ts"],
      ["apps/web/src/api/uses.ts", "../../test/fake-client.ts"],
      ["apps/web/src/api/uses.ts", "../../e2e/support/fixture.ts"],
      ["packages/ui/src/uses.ts", "../test/setup.ts"],
      ["packages/ui/src/uses.ts", "./theme/build.test.ts"],
      // Vite and the type check find the file without its extension, or in another case on a disk that ignores case.
      ["apps/web/src/api/uses.ts", "./away.browser.test"],
      ["apps/web/src/app/uses.ts", "./look.browser.test"],
      ["apps/web/src/api/uses.ts", "./away.spec"],
      ["apps/web/src/api/uses.ts", "./Away.Browser.TEST.tsx"],
      ["apps/web/src/api/uses.ts", "./away.test/index.ts"],
      ["packages/ui/src/uses.ts", "./probe.test"],
      ["packages/ui/src/uses.ts", "./probe.test?raw"],
      ["packages/ui/src/uses.ts", "../Test/setup.ts"],
    ] as const) {
      for (const code of [`import { go } from "${from}";\nexport const x = go;`, `export { go } from "${from}";`, `export const x = import("${from}");`]) {
        expect(await refusedBy(path, code, TESTS), `${path}: ${code}`).toBe(true);
      }
    }
  });

  // The browser guard reads only apps/web/src and packages/ui/src. A folder
  // beside src, such as apps/web/lib, gets only the network rules, and the
  // compose test may use fetch, so the source loads nothing outside its own
  // src folder by a path, in any way that loads a module.
  it.each([
    ["apps/web/src/probe-escape.ts", "../lib/away.ts"],
    ["apps/web/src/api/probe-escape.ts", "../../lib/away.ts"],
    ["apps/web/src/probe-escape.tsx", "../../../deploy/compose-test/send.js"],
    ["apps/web/src/probe-escape.ts", "./../vite.config.ts"],
    ["apps/web/src/probe-escape.ts", ".."],
    ["apps/web/src/probe-escape.jsx", "../lib/away.ts"],
    ["packages/ui/src/probe-escape.ts", "../lib/away.ts"],
    ["packages/ui/src/brands/probe-escape.tsx", "../../lib/away.ts"],
    ["packages/ui/src/probe-escape.ts", "../scripts/font-licences.ts"],
    ["packages/ui/src/probe-escape.ts", "../../../deploy/compose-test/send.js"],
    ["packages/ui/src/probe-escape.jsx", "../lib/away.ts?raw"],
  ])("refuses %s loading %s, outside its own src folder", async (path, from) => {
    for (const code of [
      `import { go } from "${from}";\nexport const x = go;`,
      `import "${from}";`,
      `export { go } from "${from}";`,
      `export * from "${from}";`,
      `export const x = import("${from}");`,
      `export const x = require("${from}");`,
      ...(path.endsWith(".jsx") ? [] : [`export type X = import("${from}").Go;`, `import go = require("${from}");\nexport const x = go;`]),
    ]) {
      expect(await refusedBy(path, code, OWN_SOURCE), `${path}: ${code}`).toBe(true);
    }
  });

  it("lets the source load the files of its own src folder by a path", async () => {
    for (const [path, from] of [
      ["apps/web/src/api/probe.ts", "../app/session.tsx"],
      ["apps/web/src/probe.ts", "./../src/texts.ts"],
      ["apps/web/src/probe.ts", "./words.json?raw"],
      ["packages/ui/src/theme/probe.ts", "../fonts/fonts.ts"],
      ["packages/ui/src/fonts/probe.ts", "./css/inter.css?url"],
    ] as const) {
      const found = await refusals(path, `import { x } from "${from}";\nexport const y = x;`);
      expect(found.filter((refusal) => refusal.message.includes(OWN_SOURCE[1])), `${path}: ${from}`).toEqual([]);
    }
  });

  // Vite loads each file that a glob's pattern finds, as an import does, and
  // a pattern may climb out of src or name a test. No module uses one.
  it.each([
    ["apps/web/src/probe.ts", 'import.meta.glob("../lib/*.ts", { eager: true })'],
    ["apps/web/src/probe.ts", 'import.meta.glob("../test/*.ts", { eager: true })'],
    ["apps/web/src/probe.ts", 'import.meta.glob("./**/*.browser.test.tsx", { eager: true })'],
    ["apps/web/src/probe.ts", 'import.meta.glob("../e2e/support/*.ts")'],
    ["apps/web/src/probe.ts", 'import.meta.glob("../../../deploy/compose-test/*.js", { eager: true })'],
    ["apps/web/src/probe.ts", 'import.meta.glob(["./api/*.ts", "!./api/call.ts"])'],
    ["apps/web/src/probe.ts", 'import.meta["glob"]("../lib/*.ts")'],
    ["apps/web/src/probe.jsx", 'import.meta.glob("../lib/*.ts", { eager: true })'],
    ["packages/ui/src/probe.ts", 'import.meta.glob("../lib/*.ts", { eager: true })'],
    ["packages/ui/src/probe.ts", 'import.meta.glob("../scripts/*.ts")'],
    ["packages/ui/src/probe.ts", 'import.meta.glob("../../../deploy/compose-test/*.js", { eager: true })'],
  ])("refuses in %s the glob %s", async (path, glob) => {
    const code = `export const modules = ${glob};`;
    expect(await refusedBy(path, code, OWN_SOURCE), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
  });

  it("refuses @nortfox/ui/vite, the build's plugin, in the source", async () => {
    for (const code of [
      'import { fontLicences } from "@nortfox/ui/vite";\nexport const x = fontLicences;',
      'export { fontLicences } from "@nortfox/ui/vite";',
      'export const x = import("@nortfox/ui/vite");',
    ]) {
      expect(await refusedBy("apps/web/src/probe.ts", code, OWN_SOURCE), code).toBe(true);
    }
    expect(await refusedBy("apps/web/vite.config.ts", 'import { fontLicences } from "@nortfox/ui/vite";\nexport const x = fontLicences;', OWN_SOURCE)).toBe(false);
  });

  it("leaves the tests that a run runs to the four guards: they make the elements they check", async () => {
    const code = 'export const set = (element: HTMLElement) => { element.innerHTML = "<img>"; };';
    for (const path of ["apps/web/src/probe.browser.test.tsx", "apps/web/src/api/probe.browser.test.ts", "packages/ui/src/probe.browser.test.tsx", "packages/ui/src/probe.test.ts"]) {
      expect((await refusals(path, code)).filter((found) => found.rule === WAY_RULE), path).toEqual([]);
    }
  });

  it("takes no directive in a comment in the source, so no comment turns a guard off", async () => {
    for (const path of PROBES) {
      const code = "// eslint-disable-next-line no-restricted-globals, nortfox/no-way-to-server\nexport const go = (url: string) => fetch(url);";
      expect(await refusedBy(path, code, NETWORK_GLOBAL), path).toBe(true);
    }
  });

  /** The lines on which the browser guard refuses `code` in a file at `path`. */
  async function wayLines(path: string, code: string): Promise<number[]> {
    const [result] = await eslint.lintText(code, { filePath: path });
    return (result?.messages ?? []).filter((message) => message.ruleId === WAY_RULE).map((message) => message.line);
  }

  // A declare line gives a name a definition that the build drops, so the
  // rules would take the browser's own global for a local. The source
  // declares nothing; a type-only import is no value either.
  it.each([
    ["a declared fetch", "declare const fetch: (url: string) => Promise<Response>;\nexport const go = (url: string) => fetch(url);"],
    ["a declared function fetch", "declare function fetch(url: string): Promise<Response>;\nexport const go = (url: string) => fetch(url);"],
    ["a declared location under another name", "declare const location: Location;\nconst here = location;\nexport const go = (url: string) => { here.replace(url); };"],
    ["a declared open", "declare const open: (url: string) => Window | null;\nexport const go = (url: string) => open(url);"],
    ["a declared Image", "declare const Image: new () => HTMLImageElement;\nexport const go = () => new Image();"],
    ["a declared console", "declare const console: Console;\nexport const tell = (token: string) => { console.log(token); };"],
    ["a declared XMLHttpRequest", 'declare const XMLHttpRequest: new () => { open(method: string, url: string): void };\nexport const go = (url: string) => { new XMLHttpRequest().open("GET", url); };'],
    ["a declared class Image", "declare class Image { src: string }\nexport const go = () => new Image();"],
    ["a declared enum location", "declare enum location { here }\nexport const go = (url: string) => { (location as unknown as Location).replace(url); };"],
    ["a declared var history", "declare var history: History;\nexport const again = () => { history.go(0); };"],
    ["a global declaration", "declare global { interface Window { webkitThing: string } }\nexport const x = 1;"],
    ["a namespace", "declare namespace away { const fetch: (url: string) => void }\nexport const x = 1;"],
    ["a type-only import of location", 'import type { location } from "./types.ts";\nexport const go = (url: string) => {\n  // @ts-expect-error: the type check sees no value\n  location.replace(url);\n};'],
    ["a type-only import of fetch", 'import type { fetch } from "./types.ts";\nexport const go = (url: string) => {\n  // @ts-expect-error: the type check sees no value\n  return fetch(url);\n};'],
  ])("refuses %s, and the global it hides", async (_name, code) => {
    for (const path of PROBES) {
      const lines = await wayLines(path, code);
      expect(lines.length, `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBeGreaterThan(0);
    }
  });

  it("refuses each use of a global that a declaration or a type-only import hides, where it stands", async () => {
    for (const path of PROBES) {
      for (const code of [
        "declare const location: Location;\nexport const go = (url: string) => { location.replace(url); };",
        "declare const fetch: (url: string) => Promise<Response>;\nexport const go = (url: string) => fetch(url);",
        "declare function open(url: string): Window | null;\nexport const go = (url: string) => open(url);",
        'import type { location } from "./types.ts";\nexport const go = (url: string) => { location.replace(url); };',
      ]) {
        expect(await wayLines(path, code), `${path}: ${code}`).toContain(2);
      }
    }
  });

  it("refuses a module declaration in a declaration file of the source, which lets an import of any kind past the type check", async () => {
    for (const path of ["apps/web/src/kinds.d.ts", "packages/ui/src/kinds.d.ts"]) {
      const code = 'declare module "*.TS" { export const go: (url: string) => void; }';
      expect(await refusedBy(path, code, WAY), path).toBe(true);
    }
  });

  it.each(["appendHTML", "prependHTML", "beforeHTML", "afterHTML", "replaceWithHTML", "streamHTML", "setHTML", "parseHTML"].flatMap((method) => [method, `${method}Unsafe`]))(
    "refuses %s, which puts HTML on the page",
    async (method) => {
      const code = `export const set = (element: Record<string, (html: string) => void>, html: string) => { element.${method}?.(html); };`;
      for (const path of PROBES) {
        expect(await refusedBy(path, code, WAY), `${path}: ${code}`).toBe(true);
      }
    },
  );

  it("refuses webkitRTCPeerConnection in a .jsx file", async () => {
    for (const path of ["apps/web/src/probe.jsx", "packages/ui/src/probe.jsx"]) {
      for (const code of [
        "export const go = (server) => new window.webkitRTCPeerConnection({ iceServers: [{ urls: server }] });",
        "export const go = (server) => new globalThis.webkitRTCPeerConnection({ iceServers: [{ urls: server }] });",
      ]) {
        expect(await refusedBy(path, code, WAY), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
      }
      expect(await refusedBy(path, "export const x = new webkitRTCPeerConnection();", NETWORK_GLOBAL), path).toBe(true);
    }
  });

  it("refuses webkitRTCPeerConnection in the compose test and the browser suite, which may use fetch alone", async () => {
    for (const path of ["deploy/compose-test/probe.ts", "apps/web/e2e/probe.spec.ts"]) {
      expect((await refusals(path, "export const x = new webkitRTCPeerConnection();")).map((found) => found.rule), path).toContain("no-restricted-globals");
    }
  });

  it("lets a component pass its own props on, and lets a component be used as JSX, after new, with instanceof or in an export", async () => {
    for (const code of [
      "export function Shown(props: { className: string }) { return <div {...props} />; }",
      'import { Button } from "./button.tsx";\nexport function Shown({ className, ...props }: { className: string; id: string }) { return <Button {...props} className={className} />; }',
      'import { Button } from "./button.tsx";\nexport const Shown = (props: { id: string }) => <Button {...props} />;',
      'import { Button } from "./button.tsx";\nexport function Shown(props: { id: string; "aria-describedby"?: string }) { return <Button {...props} aria-describedby={props["aria-describedby"]} title={props.id} />; }',
      'import { Button } from "./button.tsx";\nexport const shown = <Button type="submit" />;\nexport { Button };',
      'import { ApiError, Holder } from "./errors.ts";\nexport const known = (error: unknown) => error instanceof ApiError;\nexport const make = () => new Holder();',
      'import { Button } from "./button.tsx";\nexport type Props = Parameters<typeof Button>[0];',
      'import { Dialog as DialogPrimitive } from "./dialog.tsx";\nexport const shown = <DialogPrimitive.Root />;',
      'import { Combobox as ComboboxPrimitive } from "./combobox.tsx";\nexport const Combobox = ComboboxPrimitive.Root;\nexport const shown = <Combobox />;',
      'import * as ui from "./button.tsx";\nexport const shown = <ui.Button type="submit" />;',
      // packages/ui's SidebarMenuButton: a component's own props, merged with a class name, through useRender.
      'import { mergeProps } from "@base-ui/react/merge-props";\nimport { useRender } from "@base-ui/react/use-render";\nexport function MenuButton({ render, className, ...props }: useRender.ComponentProps<"button"> & { className?: string }) {\n  return useRender({ defaultTagName: "button", props: mergeProps<"button">({ className }, props), render });\n}',
    ]) {
      for (const path of PROBES) {
        expect((await refusals(path, code)).filter((found) => found.rule === WAY_RULE), `${path}: ${code}`).toEqual([]);
      }
    }
  });

  it("lets a part of an address be read", async () => {
    const code = "export const read = (anchor: HTMLAnchorElement, image: SVGImageElement) => [anchor.pathname, anchor.host, anchor.search, anchor.hash, image.href.baseVal];";
    for (const path of PROBES) {
      expect((await refusals(path, code)).filter((found) => GUARDS.has(found.rule)), path).toEqual([]);
    }
  });

  // Vite bundles a file of any kind that it does not know as JavaScript,
  // and lint reads only the kinds that its patterns name, in their own case.
  it.each([
    ["apps/web/src/probe.ts", "./evil.TS"],
    ["apps/web/src/probe.ts", "./evil.Tsx"],
    ["apps/web/src/probe.ts", "./evil.JSX"],
    ["apps/web/src/probe.ts", "./evil"],
    ["apps/web/src/probe.ts", "./evil.txt"],
    ["apps/web/src/probe.ts", "./evil.html"],
    ["apps/web/src/api/probe.ts", "../evil.TS"],
    ["apps/web/src/probe.jsx", "./evil.TS"],
    ["packages/ui/src/probe.ts", "./evil.TS"],
    ["packages/ui/src/probe.ts", "./evil.svg"],
    ["packages/ui/src/probe.ts", "./evil.ts.bak"],
  ])("refuses %s loading %s, a kind of file that lint does not read", async (path, from) => {
    for (const code of [`import { go } from "${from}";\nexport const x = go;`, `export * from "${from}";`, `export const x = import("${from}");`]) {
      expect(await refusedBy(path, code, OWN_SOURCE), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("lets the source load a kind that lint reads, a style sheet, JSON, and any file as an address or as text", async () => {
    for (const from of ["./x.ts", "./x.tsx", "./x.js", "./x.jsx", "./x.css", "./x.json", "./css/inter.css?url", "./x.woff2?url", "./x.html?raw", "./x.TS?raw"]) {
      for (const path of PROBES) {
        const found = await refusals(path, `import x from "${from}";\nexport const y = x;`);
        expect(found.filter((refusal) => refusal.message.includes(OWN_SOURCE[1])), `${path}: ${from}`).toEqual([]);
      }
    }
  });

  it("leaves no file in apps/web/src or packages/ui/src that lint does not read, but a style sheet", async () => {
    const root = fileURLToPath(new URL("../..", import.meta.url));
    const files = ["apps/web/src", "packages/ui/src"].flatMap((folder) =>
      readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/")),
    );
    expect(files.length).toBeGreaterThan(50);
    const unread: string[] = [];
    for (const file of files) {
      if (!file.endsWith(".css") && (await eslint.isPathIgnored(file))) {
        unread.push(file);
      }
    }
    expect(unread).toEqual([]);
    // The check sees a kind that lint does not read, in any case.
    for (const probe of ["apps/web/src/evil.TS", "apps/web/src/evil.Tsx", "packages/ui/src/evil.JS", "apps/web/src/evil", "packages/ui/src/evil.txt"]) {
      expect(await eslint.isPathIgnored(probe), probe).toBe(true);
    }
  });

  // A document's open() with three arguments opens a window, as the global
  // object's does, and any value may be a window or a document: this in a
  // listener, an event's target, a node's root. So no member named open is
  // called, by a name, a string, a template or a const, but indexedDB.open.
  it.each([
    ["open of this in a listener", 'export const go = (address: string) => { addEventListener("click", function (this: Window) { this.open(address); }); };'],
    ["open of an event's currentTarget", "export const go = (event: Event, address: string) => { (event.currentTarget as Window).open(address); };"],
    ["open of an event's target", "export const go = (event: Event, address: string) => { (event.target as Window).open(address); };"],
    ["open of a message's source", "export const go = (event: MessageEvent, address: string) => { (event.source as Window).open(address); };"],
    ["open of a node's root with three arguments", 'export const go = (node: Node, address: string) => { (node.getRootNode() as Document).open(address, "_blank", ""); };'],
    ["open of a node's root after instanceof", 'export const go = (node: Node, address: string) => { const root = node.getRootNode(); if (root instanceof Document) { root.open(address, "_blank", ""); } };'],
    ["open of the document element's parent", 'export const go = (address: string) => { (document.documentElement.parentNode as Document).open(address, "_blank", ""); };'],
    ["open of Document's prototype, called on a node's root", 'export const go = (node: Node, address: string) => { Document.prototype.open.call(node.getRootNode(), address, "_blank", ""); };'],
    ["open of Document's prototype, applied", 'export const go = (node: Node, address: string) => { Reflect.apply(Document.prototype.open, node.getRootNode(), [address, "_blank", ""]); };'],
    ["open of an event's view under another name", "export const go = (event: UIEvent, address: string) => { const view = event.view; view?.open(address); };"],
    ["open of a node's document under another name", 'export const go = (node: Node, address: string) => { const owner = node.ownerDocument; owner?.open(address, "_blank", ""); };'],
    ["open by a string", 'export const go = (w: Window, address: string) => { w["open"](address); };'],
    ["open by a template", "export const go = (w: Window, address: string) => { w[`open`](address); };"],
    ["open by a const", 'const OPEN = "open";\nexport const go = (w: Window, address: string) => { w[OPEN](address); };'],
    ["open by Reflect.get", 'export const go = (w: Window, address: string) => { (Reflect.get(w, "open") as (url: string) => void)(address); };'],
    ["open taken by a destructuring", "export const go = (w: Window, address: string) => { const { open } = w; open(address); };"],
    ["open taken by a destructuring under another name", "export const go = (w: Window, address: string) => { const { open: away } = w; away(address); };"],
    ["open taken by a destructuring, then called on its object", "export const go = (w: Window, address: string) => { const { open } = w; open.call(w, address); };"],
    ["open taken by a destructuring, then held under another name", "export const go = (w: Window, address: string) => { const { open } = w; const away = open; away(address); };"],
    ["open taken by a destructuring, then put in an array", "export const go = (w: Window, address: string) => { const { open } = w; [open].forEach((away) => { away(address); }); };"],
    ["open taken by a destructuring, then applied", "export const go = (w: Window, address: string) => { const { open } = w; Reflect.apply(open, w, [address]); };"],
    ["open as a value", "export const go = (w: Window) => { const away = w.open; return away; };"],
  ])("refuses %s", async (_name, code) => {
    for (const path of PROBES) {
      expect(await refusedBy(path, code, WAY), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("lets indexedDB.open, a read of a dialog's open and a component's open prop through", async () => {
    for (const code of [
      'export const store = () => indexedDB.open("nortfox");',
      "export const shown = (dialog: { open: boolean }) => dialog.open;",
      "export const label = (dialog: { open: boolean }) => (dialog.open ? 1 : 0);",
      "export function Panel({ open: shown }: { open: boolean }) { return <div hidden={!shown} />; }",
      "export const useShown = (sidebar: { open: boolean; narrow: boolean }) => { const { open, narrow } = sidebar; return open && !narrow; };",
    ]) {
      for (const path of PROBES) {
        expect((await refusals(path, code)).filter((found) => GUARDS.has(found.rule)), `${path}: ${code}`).toEqual([]);
      }
    }
  });

  // A member that loads, set by a key that is written in another way: a
  // template, a const, or a key that lint cannot read in Object.assign.
  it.each([
    ["src by a template", "export const set = (image: HTMLImageElement, address: string) => { image[`src`] = address; };"],
    ["href by a template", "export const go = (anchor: HTMLAnchorElement, address: string) => { anchor[`href`] = address; anchor.click(); };"],
    ["action by a template", "export const go = (form: HTMLFormElement, address: string) => { form[`action`] = address; form.submit(); };"],
    ["src by a template through an index signature", "export const set = (image: HTMLImageElement, address: string) => { (image as unknown as Record<string, string>)[`src`] = address; };"],
    ["src by a template in a destructuring's pattern", "export const set = (image: HTMLImageElement, address: string) => { ({ x: image[`src`] } = { x: address }); };"],
    ["src by a template in a ref", "export const Shown = (props: { address: string }) => <img alt='' ref={(image) => { if (image) { image[`src`] = props.address; } }} />;"],
    ["src by a const", 'export const set = (image: HTMLImageElement, address: string) => { const key = "src"; image[key] = address; };'],
    ["src by a const of the module", 'const KEY = "src";\nexport const set = (image: HTMLImageElement, address: string) => { image[KEY] = address; };'],
    ["src by a const that holds a template", "const KEY = `src`;\nexport const set = (image: HTMLImageElement, address: string) => { image[KEY] = address; };"],
    ["src by a template key of Object.assign", "export const set = (image: HTMLImageElement, address: string) => { Object.assign(image, { [`src`]: address }); };"],
    ["src by a const key of Object.assign", 'export const set = (image: HTMLImageElement, address: string) => { const key = "src"; Object.assign(image, { [key]: address }); };'],
    ["a key that lint cannot read in Object.assign", "export const set = (image: HTMLImageElement, key: string, address: string) => { Object.assign(image, { [key]: address }); };"],
    ["an object that lint cannot read in Object.assign", "export const set = (image: HTMLImageElement, parts: Record<string, string>) => { Object.assign(image, parts); };"],
    ["action by a template key of Object.defineProperties", "export const go = (form: HTMLFormElement, address: string) => { Object.defineProperties(form, { [`action`]: { value: address } }); };"],
  ])("refuses %s", async (_name, code) => {
    for (const path of PROBES) {
      expect(await refusedBy(path, code, LINK), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("lets a key that loads nothing through, and Object.assign onto a new object", async () => {
    for (const code of [
      'export const set = (image: HTMLImageElement, text: string) => { const key = "alt"; image[key] = text; };',
      "export const set = (rows: string[], index: number, row: string) => { rows[index] = row; };",
      "export const merged = (first: Record<string, string>, second: Record<string, string>) => Object.assign({}, first, second);",
    ]) {
      for (const path of PROBES) {
        expect((await refusals(path, code)).filter((found) => found.rule === WAY_RULE), `${path}: ${code}`).toEqual([]);
      }
    }
  });

  // CSS loads an image through a style's value, a custom property that a
  // class reads, and SVG's presentation attributes, so none takes a value
  // that lint cannot read as written.
  it.each<readonly [string, string]>([
    ["a style's image from a value", "export const Shown = (props: { address: string }) => <div style={{ backgroundImage: props.address }} />;"],
    ["a style's mask from a value", "export const show = (address: string) => <div style={{ maskImage: address }} />;"],
    ["a style's cursor from a value", "export const show = (address: string) => <div style={{ cursor: address }} />;"],
    ["a custom property from a value, in brackets", 'export const show = (address: string) => <div style={{ ["--x"]: address }} className="bg-(image:--x)" />;'],
    ["a custom property from a value", 'export const show = (address: string) => <div style={{ "--x": address }} className="bg-(image:--x)" />;'],
    ["a style's key that lint cannot read", "export const show = (key: string, address: string) => <div style={{ [key]: address }} />;"],
    ["a style that lint cannot read", "export const show = (style: Record<string, string>) => <div style={style} />;"],
    ["a style in a spread", "export const show = (address: string) => <div {...{ style: { backgroundImage: address } }} />;"],
    ...["cursor", "mask", "filter", "fill", "stroke", "clipPath", "markerStart", "markerMid", "markerEnd"].map(
      (name) => [`SVG's ${name} from a value`, `export const show = (address: string) => <svg><rect ${name}={address} /></svg>;`] as const,
    ),
  ])("refuses %s", async (_name, code) => {
    for (const path of PROBES) {
      expect(await refusedBy(path, code, WAY), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it.each<readonly [string, string]>([
    ...["cursor", "fill", "stroke", "mask", "filter", "clip-path", "marker-start", "marker-mid", "marker-end"].map(
      (name) => [`setAttribute of ${name}`, `export const set = (element: Element, address: string) => { element.setAttribute("${name}", address); };`] as const,
    ),
    ["Object.assign on a style", "export const set = (element: HTMLElement, address: string) => { Object.assign(element.style, { backgroundImage: address }); };"],
    ["Reflect.set on a style", 'export const set = (element: HTMLElement, address: string) => { Reflect.set(element.style, "backgroundImage", address); };'],
    ["a style under another name", "export const set = (element: HTMLElement, address: string) => { const style = element.style; style.backgroundImage = address; };"],
    ["a style's mask under another name", "export const set = (element: HTMLElement, address: string) => { const style = element.style; style.maskImage = address; };"],
    ["an element's typed style map", 'export const set = (element: HTMLElement, address: string) => { element.attributeStyleMap.set("background-image", CSSStyleValue.parse("background-image", address)); };'],
    ["a rule's typed style map", 'export const set = (rule: CSSStyleRule, address: string) => { rule.styleMap.set("background-image", CSSStyleValue.parse("background-image", address)); };'],
  ])("refuses %s", async (_name, code) => {
    for (const path of PROBES) {
      expect(await refusedBy(path, code, LINK), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("lets a style written as it stands, a component's own style, a size from a value and a written fill through", async () => {
    for (const code of [
      'export const x = <div style={{ backgroundImage: "none", cursor: "pointer" }} />;',
      'const WIDTH = "16rem";\nexport const x = <div style={{ "--sidebar-width": WIDTH }} />;',
      'import type { CSSProperties } from "react";\nconst WIDTH = "16rem";\nexport function Frame({ style }: { style?: CSSProperties }) { const widths = { "--sidebar-width": WIDTH, ...style } as CSSProperties; return <div style={widths} />; }',
      "export const show = (size: number) => <div style={{ width: size, height: size }} />;",
      'export const x = <svg><rect fill="currentColor" stroke="none" /></svg>;',
      "export const x = <svg><rect fill={`currentColor`} /></svg>;",
      'const PAINT = "none";\nexport const x = <svg><rect fill={PAINT} stroke={PAINT} /></svg>;',
      'export const set = (element: Element) => { element.setAttribute("aria-hidden", "true"); };',
      "export const read = (element: HTMLElement) => element.style.width;",
    ]) {
      for (const path of PROBES) {
        expect((await refusals(path, code)).filter((found) => found.rule === WAY_RULE), `${path}: ${code}`).toEqual([]);
      }
    }
  });

  // A browser reads an address as the URL parser does: it drops a leading
  // space or control character and every tab and line end, reads a
  // backslash as a slash, resolves a dot segment, and resolves a relative
  // path from the page's own. So each of these asks for a path of the server.
  it.each([
    ["a leading space", '<img src=" /v1/me" alt="" />'],
    ["backslashes", String.raw`<img src="\v1\me" alt="" />`],
    ["backslashes in a link", String.raw`<a href="\v1\session" />`],
    ["a leading space in a link", '<a href=" /v1/session" />'],
    ["a dot segment", '<img src="/x/../v1/me" alt="" />'],
    ["a dot segment of its own", '<img src="/./v1/me" alt="" />'],
    ["a relative path", '<img src="v1/me" alt="" />'],
    ["a relative path from this folder", '<img src="./v1/me" alt="" />'],
    ["a relative path from the folder above", '<img src="../v1/me" alt="" />'],
    ["a relative path in a srcSet", '<img srcSet="favicon.svg 1x, v1/me 2x" alt="" />'],
    ["a relative path of the compatible API", '<object data="3/companyinformation" />'],
    ["a relative path in an SVG image", '<svg><image href="v1/me" /></svg>'],
  ])("refuses a path of the server written with %s", async (_name, element) => {
    for (const path of PROBES) {
      const code = `export const x = ${element};`;
      expect(await refusedBy(path, code, WAY), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("refuses a string that a browser reads as a path of the server: a tab, a leading space, backslashes, a dot segment, https: with no host", async () => {
    for (const code of [String.raw`export const path = "\t/v1/me";`, 'export const path = " /v1/me";', String.raw`export const path = "\\v1\\me";`, 'export const path = "/a/../3/x";', 'export const path = "https:/v1/me";', "export const path = `\\\\mcp`;"]) {
      for (const path of PROBES) {
        expect(await refusedBy(path, code, WAY), `${path}: ${code}`).toBe(true);
      }
    }
  });

  it("lets a relative path that is no path of the server, and a word that is none outside an address, through", async () => {
    for (const code of [
      'export const x = <img src="favicon.svg" alt="" />;',
      'export const x = <a href="v1x" />;',
      'export const x = <a href="#v1" />;',
      'export const x = <input value="v1" readOnly />;',
      'export const level = "3";',
      'export const x = <h3 aria-level={3} data-version="v1" />;',
    ]) {
      for (const path of PROBES) {
        expect((await refusals(path, code)).filter((found) => found.rule === WAY_RULE), `${path}: ${code}`).toEqual([]);
      }
    }
  });

  const SOURCES = [...PROBES, "apps/web/src/probe.jsx", "packages/ui/src/probe.jsx"];

  // A component's prop takes a JSX attribute's string, and the component may
  // read any member by it, as (event.view as Calls)[name](address) does. So a
  // network name, location, history, an HTML sink and a document's write
  // pass as such a string only in role or an aria-* attribute of an element
  // of the page, a tag in lower case, as role="navigation" and
  // aria-current="location" need.
  it.each([
    '<Send name="fetch" />',
    '<Send name="sendBeacon" />',
    '<Go a="location" b="href" />',
    '<Back name="history" />',
    '<Html k="innerHTML" />',
    '<Doc k="write" />',
    '<parts.Send name="fetch" />',
    '<Send role="fetch" />',
    '<Send aria-current="location" />',
    '<div data-name="fetch" />',
    '<div id="innerHTML" />',
  ])("refuses a JSX attribute's string that names a way out: %s", async (element) => {
    for (const path of SOURCES) {
      const code = `export const x = ${element};`;
      expect(await refusedBy(path, code, WAY), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("refuses a component that calls the window's fetch by the name that its prop gives", async () => {
    const code = [
      "type Calls = Record<string, ((address: string) => unknown) | undefined>;",
      'function Send({ name, address }: { name: string; address: string }) { return <button type="button" onClick={(event) => { void (event.view as unknown as Calls)[name]?.(address); }} />; }',
      'export function Page() { return <Send name="fetch" address={`${location.origin}/v1/session`} />; }',
    ].join("\n");
    for (const path of PROBES) {
      expect(await refusedBy(path, code, WAY), `${path}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("lets role and an aria-* attribute of an element of the page take such a word", async () => {
    for (const code of ['export const x = <nav role="navigation" />;', 'export const x = <a aria-current="location" href="/companies" />;']) {
      for (const path of SOURCES) {
        expect((await refusals(path, code)).filter((found) => found.rule === WAY_RULE), `${path}: ${code}`).toEqual([]);
      }
    }
  });

  // The Web Animations API and a keyframes rule set a style from keyframes,
  // a property that takes an image too, and Chromium loads it under the CSP's
  // img-src 'self'.
  it.each([
    ["animate", 'export const paint = (element: HTMLElement, image: string) => { element.animate({ backgroundImage: [image] }, { duration: 1, fill: "forwards" }); };'],
    ["animate by a string", 'export const paint = (element: HTMLElement, image: string) => { element["animate"]([{ backgroundImage: image }], 1); };'],
    ["animate by a const", 'const KEY = "animate";\nexport const paint = (element: HTMLElement, image: string) => { element[KEY]([{ backgroundImage: image }], 1); };'],
    ["animate taken by a destructuring", "export const paint = (element: HTMLElement, image: string) => { const { animate: run } = element; run.call(element, [{ backgroundImage: image }], 1); };"],
    ["KeyframeEffect", "export const paint = (element: HTMLElement, image: string) => new KeyframeEffect(element, [{ backgroundImage: image }], 1);"],
    ["KeyframeEffect of the global object", "export const paint = (element: HTMLElement, image: string) => new window.KeyframeEffect(element, [{ backgroundImage: image }], 1);"],
    ["setKeyframes", "export const paint = (effect: { setKeyframes(frames: object[]): void }, image: string) => { effect.setKeyframes([{ listStyleImage: image }]); };"],
    ["appendRule", "export const paint = (rule: { appendRule(text: string): void }, image: string) => { rule.appendRule(`to { background-image: ${image} }`); };"],
  ])("refuses %s, which sets a style from keyframes", async (_name, code) => {
    for (const path of PROBES) {
      expect(await refusedBy(path, code, LINK), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("refuses animate and KeyframeEffect in a .jsx file", async () => {
    for (const path of ["apps/web/src/probe.jsx", "packages/ui/src/probe.jsx"]) {
      for (const code of [
        'export const Painted = ({ image }) => <div ref={(element) => { element?.animate({ backgroundImage: [image] }, { duration: 1, fill: "forwards" }); }} />;',
        "export const paint = (element, image) => new KeyframeEffect(element, [{ backgroundImage: image }], 1);",
      ]) {
        expect(await refusedBy(path, code, LINK), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
      }
    }
  });

  // WebSocketStream is WebSocket by its newer API. PaymentRequest fetches a
  // payment method's manifest, and FedCM fetches its configURL and the
  // provider's well-known file.
  it.each([
    ["WebSocketStream", "export const go = (url: string) => new WebSocketStream(url);", NETWORK_GLOBAL],
    ["PaymentRequest", "export const go = (method: string, details: PaymentDetailsInit) => new PaymentRequest([{ supportedMethods: method }], details).canMakePayment();", NETWORK_GLOBAL],
    ["IdentityProvider", 'export const go = (address: string) => IdentityProvider.getUserInfo({ configURL: address, clientId: "x" });', NETWORK_GLOBAL],
    ["IdentityCredential", 'export const go = (address: string) => IdentityCredential.disconnect({ configURL: address, clientId: "x", accountHint: "x" });', NETWORK_GLOBAL],
    ["WebSocketStream of the global object", "export const go = (url: string) => new window.WebSocketStream(url);", WAY],
    ["PaymentRequest of a value", "export const go = (w: Window, method: string, details: PaymentDetailsInit) => new w.PaymentRequest([{ supportedMethods: method }], details);", WAY],
    ["FedCM", 'export const go = (address: string) => navigator.credentials.get({ identity: { providers: [{ configURL: address, clientId: "x" }] } });', WAY],
    ["FedCM's configURL by a string", 'export const go = (address: string) => navigator.credentials.get({ identity: { providers: [{ ["configURL"]: address, clientId: "x" }] } });', WAY],
    ["FedCM's providers from a value", "export const go = (text: string) => navigator.credentials.get({ identity: JSON.parse(text) as never });", WAY],
    ["FedCM's identity by a string", "export const go = (text: string) => navigator.credentials.get({ \"identity\": JSON.parse(text) as never });", WAY],
    ["the options of credentials.get from a value", "export const go = (options: CredentialRequestOptions) => navigator.credentials.get(options);", WAY],
    ["the options of credentials.get by a spread", "export const go = (options: CredentialRequestOptions) => navigator.credentials?.get({ ...options });", WAY],
  ] as const)("refuses %s", async (_name, code, refusal) => {
    for (const path of PROBES) {
      expect(await refusedBy(path, code, refusal), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("refuses WebSocketStream, PaymentRequest and FedCM in a .jsx file", async () => {
    for (const path of ["apps/web/src/probe.jsx", "packages/ui/src/probe.jsx"]) {
      for (const code of [
        "export const go = (address) => new window.WebSocketStream(address);",
        "export const go = (address, details) => new window.PaymentRequest([{ supportedMethods: address }], details).canMakePayment();",
        'export const go = (configURL) => navigator.credentials.get({ identity: { providers: [{ configURL, clientId: "x" }] } });',
      ]) {
        expect(await refusedBy(path, code, WAY), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
      }
    }
  });

  it("refuses WebSocketStream, PaymentRequest and FedCM in the compose test and the browser suite, which may use fetch alone", async () => {
    for (const path of ["deploy/compose-test/probe.ts", "apps/web/e2e/probe.spec.ts"]) {
      for (const code of ["export const go = (url: string) => new WebSocketStream(url);", "export const go = (details: PaymentDetailsInit) => new PaymentRequest([], details);", "export const go = () => IdentityProvider.close();"]) {
        expect((await refusals(path, code)).map((found) => found.rule), `${path}: ${code}`).toContain("no-restricted-globals");
      }
    }
  });

  it("lets a passkey's credentials.get and create through", async () => {
    for (const code of [
      "export const sign = (options: PublicKeyCredentialRequestOptions) => navigator.credentials.get({ publicKey: options });",
      "export const make = (options: PublicKeyCredentialCreationOptions) => navigator.credentials.create({ publicKey: options });",
    ]) {
      for (const path of PROBES) {
        expect((await refusals(path, code)).filter((found) => GUARDS.has(found.rule)), `${path}: ${code}`).toEqual([]);
      }
    }
  });

  // An event's view, this in a listener and a frame's window are each a
  // window, and its history reloads with go(0) or goes to any path of the
  // site with pushState and go(0); its console takes a token.
  it.each([
    ["history of an event's view", 'export const Back = () => <button type="button" onClick={(event) => { event.nativeEvent.view?.history.back(); }} />;', WAY],
    ["history of this in a listener", 'export const again = () => { addEventListener("focus", function (this: Window) { this.history.go(0); }); };', WAY],
    [
      "pushState and go(0) on this in a listener",
      'export const go = (version: number) => { addEventListener("focus", function (this: Window) { this.history.pushState(null, "", `/v${String(version)}/me`); this.history.go(0); }); };',
      WAY,
    ],
    ["history of an event's currentTarget", "export const back = (event: Event) => { (event.currentTarget as Window).history.back(); };", WAY],
    ["history by a string", 'export const back = (w: Window) => { w["history"].back(); };', WAY],
    ["history by a template", "export const back = (w: Window) => { w[`history`].back(); };", WAY],
    ["history by a const", 'const KEY = "history";\nexport const back = (w: Window) => { w[KEY].back(); };', WAY],
    ["history taken by a destructuring", "export const back = (w: Window) => { const { history: past } = w; past.back(); };", WAY],
    ["history held under another name", "export const back = (view: Window) => { const past = view.history; past.back(); };", WAY],
    [
      "the console of an event's view",
      'type Shown = Window & { readonly console: Console };\nexport const Tell = (props: { token: string }) => <button type="button" onClick={(event) => { (event.nativeEvent.view as Shown | null)?.console.info(props.token); }} />;',
      CONSOLE_VALUE,
    ],
    ["the console of this in a listener", 'export const tell = (token: string) => { addEventListener("focus", function (this: Window & { console: Console }) { this.console.info(token); }); };', CONSOLE_VALUE],
    ["the console by a string", 'export const tell = (w: Window & { console: Console }, token: string) => { w["console"].info(token); };', CONSOLE_VALUE],
    ["the console by a template", "export const tell = (w: Window & { console: Console }, token: string) => { w[`console`].info(token); };", CONSOLE_VALUE],
    ["the console taken by a destructuring", "export const tell = (w: Window & { console: Console }, token: string) => { const { console: out } = w; out.info(token); };", CONSOLE_VALUE],
  ] as const)("refuses %s", async (_name, code, refusal) => {
    for (const path of PROBES) {
      expect(await refusedBy(path, code, refusal), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("refuses history and the console of an event's view or this in a .jsx file, which no type check reads", async () => {
    for (const path of ["apps/web/src/probe.jsx", "packages/ui/src/probe.jsx"]) {
      for (const [code, refusal] of [
        ['export const Back = () => <button type="button" onClick={(event) => { event.view?.history.back(); }} />;', WAY],
        ['export const again = () => { addEventListener("focus", function () { this.history.go(0); }); };', WAY],
        ['export const Tell = ({ token }) => <button type="button" onClick={(event) => { event.view?.console.info(token); }} />;', CONSOLE_VALUE],
        ['export const tell = (token) => { addEventListener("focus", function () { this.console.info(token); }); };', CONSOLE_VALUE],
      ] as const) {
        expect(await refusedBy(path, code, refusal), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
      }
    }
  });

  // A style sheet's addRule is insertRule's older name, and CSS.registerProperty
  // gives a custom property its first value: each sets a style from a value,
  // and Chromium loads the image of it under the CSP's img-src 'self'. A
  // destructuring or Reflect.get takes a member that sets a style through
  // another object, as a member does.
  it.each([
    ["addRule", 'export const paint = (sheet: CSSStyleSheet, image: string) => { sheet.addRule("body", `background-image: ${image}`); };'],
    ["addRule of the page's first sheet", 'export const paint = (image: string) => { document.styleSheets[0]?.addRule("body", image); };'],
    ["addRule by a string", 'export const paint = (sheet: CSSStyleSheet, image: string) => { sheet["addRule"]("body", image); };'],
    ["addRule by a const", 'const KEY = "addRule";\nexport const paint = (sheet: CSSStyleSheet, image: string) => { sheet[KEY]("body", image); };'],
    ["addRule taken by a destructuring", 'export const paint = (sheet: CSSStyleSheet, image: string) => { const { addRule: add } = sheet; add.call(sheet, "body", image); };'],
    ["addRule through a type of its own", 'interface Sheet { addRule(selector: string, style: string): number }\nexport const paint = (image: string) => { (document.styleSheets[0] as unknown as Sheet | undefined)?.addRule("body", image); };'],
    ["addRule through Reflect", 'type Add = (selector: string, style: string) => number;\nexport const paint = (sheet: CSSStyleSheet, image: string) => { (Reflect.get(sheet, "addRule") as Add).call(sheet, "body", image); };'],
    ["insertRule taken by a destructuring", "export const paint = (sheet: CSSStyleSheet, css: string) => { const { insertRule: add } = sheet; add.call(sheet, css); };"],
    ["setProperty taken by a destructuring", 'export const paint = (element: HTMLElement, image: string) => { const { setProperty: set } = element.style; set.call(element.style, "--x", image); };'],
    ["registerProperty", 'export const paint = (image: string) => { CSS.registerProperty({ name: "--x", syntax: "<image>", inherits: false, initialValue: image }); };'],
    ["registerProperty of the global object", 'export const paint = (image: string) => { window.CSS.registerProperty({ name: "--x", syntax: "<image>", inherits: false, initialValue: image }); };'],
    ["registerProperty by a string", 'export const paint = (image: string) => { CSS["registerProperty"]({ name: "--x", syntax: "<image>", inherits: false, initialValue: image }); };'],
    ["registerProperty by a const", 'const KEY = "registerProperty";\nexport const paint = (image: string) => { CSS[KEY]({ name: "--x", syntax: "<image>", inherits: false, initialValue: image }); };'],
    ["registerProperty taken by a destructuring", 'export const paint = (image: string) => { const { registerProperty: put } = CSS; put({ name: "--x", syntax: "<image>", inherits: false, initialValue: image }); };'],
    [
      "registerProperty beside a style that reads the property",
      'export const Painted = ({ image }: { image: string }) => { CSS.registerProperty({ name: "--x", syntax: "<image>", inherits: false, initialValue: image }); return <div style={{ backgroundImage: "var(--x)" }} />; };',
    ],
    [
      "registerProperty beside a class that reads the property",
      'export const Painted = ({ image }: { image: string }) => { CSS.registerProperty({ name: "--x", syntax: "<image>", inherits: true, initialValue: atob(image) }); return <div className="size-4 bg-(image:--x)" />; };',
    ],
  ])("refuses %s, which sets a style from a value", async (_name, code) => {
    for (const path of PROBES) {
      expect(await refusedBy(path, code, LINK), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("refuses addRule and registerProperty in a .jsx file, which no type check reads", async () => {
    for (const path of ["apps/web/src/probe.jsx", "packages/ui/src/probe.jsx"]) {
      for (const code of [
        'export const paint = (image) => { document.styleSheets[0]?.addRule("body", image); };',
        'export const paint = (sheet, image) => { sheet["addRule"]("body", image); };',
        'const KEY = "addRule";\nexport const paint = (sheet, image) => { sheet[KEY]("body", image); };',
        'export const paint = (sheet, image) => { const { addRule: add } = sheet; add.call(sheet, "body", image); };',
        'export const paint = (image) => { window.CSS.registerProperty({ name: "--x", syntax: "<image>", inherits: false, initialValue: image }); };',
        'export const Painted = ({ image }) => { const { registerProperty: put } = window.CSS; put({ name: "--x", syntax: "<image>", inherits: false, initialValue: image }); return <div style={{ backgroundImage: "var(--x)" }} />; };',
      ]) {
        expect(await refusedBy(path, code, LINK), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
      }
    }
  });

  // setAttribute gives an element any src by other shapes of a call too: by a
  // key that lint reads, through call, apply, bind or Reflect.apply, held
  // under another name, or taken by a destructuring. So does the setter of
  // src, taken from its descriptor. Only a direct call with a name written
  // as it stands, which loads nothing, passes.
  it.each([
    ["setAttribute by a string", 'export const set = (img: HTMLImageElement, address: string) => { img["setAttribute"]("src", address); };'],
    ["setAttribute by a const", 'const KEY = "setAttribute";\nexport const set = (img: HTMLImageElement, address: string) => { img[KEY]("src", address); };'],
    ["setAttribute by a template", "export const set = (img: HTMLImageElement, address: string) => { img[`setAttribute`](\"src\", address); };"],
    ["setAttribute of Element's prototype by call", 'export const set = (img: HTMLImageElement, address: string) => { Element.prototype.setAttribute.call(img, "src", address); };'],
    ["setAttribute by call", 'export const set = (img: HTMLImageElement, address: string) => { img.setAttribute.call(img, "src", address); };'],
    ["setAttribute by apply", 'export const set = (img: HTMLImageElement, address: string) => { img.setAttribute.apply(img, ["src", address]); };'],
    ["setAttribute through Reflect.apply", 'export const set = (img: HTMLImageElement, address: string) => { Reflect.apply(img.setAttribute, img, ["src", address]); };'],
    ["setAttribute of Element's prototype through Reflect.apply", 'export const set = (img: HTMLImageElement, address: string) => { Reflect.apply(Element.prototype.setAttribute, img, ["src", address]); };'],
    ["setAttribute bound", 'export const set = (img: HTMLImageElement, address: string) => { const put = img.setAttribute.bind(img); put("src", address); };'],
    ["setAttribute held under another name", 'export const set = (img: HTMLImageElement, address: string) => { const put = img.setAttribute; put.call(img, "src", address); };'],
    ["setAttribute taken by a destructuring", 'export const set = (img: HTMLImageElement, address: string) => { const { setAttribute: put } = img; put.call(img, "src", address); };'],
    ["setAttribute taken by a destructuring under its own name", 'export const set = (img: HTMLImageElement, address: string) => { const { setAttribute } = img; setAttribute.call(img, "src", address); };'],
    ["setAttribute through Reflect.get", 'type Put = (name: string, value: string) => void;\nexport const set = (img: HTMLImageElement, address: string) => { (Reflect.get(img, "setAttribute") as Put).call(img, "src", address); };'],
    ["setAttribute with a spread", 'export const set = (img: HTMLImageElement, address: string) => { img.setAttribute(...(["src", address] as const)); };'],
    ["setAttributeNS by call", 'export const set = (img: HTMLImageElement, address: string) => { Element.prototype.setAttributeNS.call(img, null, "src", address); };'],
    ["setAttributeNS by a string", 'export const set = (img: HTMLImageElement, address: string) => { img["setAttributeNS"](null, "src", address); };'],
    ["the setter of src from its descriptor", 'export const set = (img: HTMLImageElement, address: string) => { Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")?.set?.call(img, address); };'],
    ["the setter of src from all the descriptors", "export const set = (img: HTMLImageElement, address: string) => { Object.getOwnPropertyDescriptors(HTMLImageElement.prototype).src.set?.call(img, address); };"],
    ["the setter of src from Reflect's descriptor", 'export const set = (img: HTMLImageElement, address: string) => { Reflect.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")?.set?.call(img, address); };'],
    [
      "the setter of src by __lookupSetter__",
      'type Old = { __lookupSetter__(key: string): ((value: string) => void) | undefined };\nexport const set = (img: HTMLImageElement, address: string) => { (img as unknown as Old).__lookupSetter__("src")?.call(img, address); };',
    ],
    ["setAttribute passed to a component", 'import { Put } from "./put.tsx";\nexport const Shown = ({ img }: { img: HTMLImageElement }) => <Put set={img.setAttribute} />;'],
    ["setAttribute in a ref callback", 'export const Shown = ({ address }: { address: string }) => <img alt="" ref={(img) => { if (img !== null) { Element.prototype.setAttribute.call(img, "src", address); } }} />;'],
  ])("refuses %s", async (_name, code) => {
    for (const path of PROBES) {
      expect(await refusedBy(path, code, LINK), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("refuses setAttribute by other shapes of a call in a .jsx file, which no type check reads", async () => {
    for (const path of ["apps/web/src/probe.jsx", "packages/ui/src/probe.jsx"]) {
      for (const code of [
        'export const set = (img, address) => { img["setAttribute"]("src", address); };',
        'export const set = (img, address) => { Element.prototype.setAttribute.call(img, "src", address); };',
        'export const set = (img, address) => { Reflect.apply(img.setAttribute, img, ["src", address]); };',
        'export const set = (img, address) => { Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")?.set?.call(img, address); };',
      ]) {
        expect(await refusedBy(path, code, LINK), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
      }
    }
  });

  it("lets a direct setAttribute of a name that loads nothing through", async () => {
    for (const code of [
      'export const set = (element: Element) => { element.setAttribute("data-state", "open"); };',
      'export const set = (element: Element) => { element?.setAttribute("aria-expanded", "true"); };',
    ]) {
      for (const path of PROBES) {
        expect((await refusals(path, code)).filter((found) => found.rule === WAY_RULE), `${path}: ${code}`).toEqual([]);
      }
    }
  });

  // A network name, location, history or the console written whole as a key,
  // a class's member, an enum's member, a function's or a class's name, the
  // name that a function takes from where it is put, a JSX attribute's name,
  // an export's name or a pattern comes back as a string: through Object.keys,
  // a function's name and a pattern's source. Object.assign sets such a key.
  it.each([
    [
      "fetch as an object's key, read back by Object.keys",
      'type Calls = Record<string, ((address: string) => unknown) | undefined>;\nexport const go = (event: UIEvent, address: string) => { const [k] = Object.keys({ fetch: 0 }); void (event.view as unknown as Calls)[k ?? ""]?.(address); };',
      WAY,
    ],
    ["fetch as an object's key", "export const o = { fetch: 0 };", WAY],
    ["fetch as an object's method", "export const o = { fetch() { return 0; } };", WAY],
    ["fetch as a class's field", "class N { fetch = 0 }\nexport const keys = Object.keys(new N());", WAY],
    ["fetch as a class's method", "export class N { fetch() { return 0; } }", WAY],
    ["fetch as a class's getter", "export class N { get fetch() { return 0; } }", WAY],
    ["fetch as a function's name", "export const name = (function fetch() { return 0; }).name;", WAY],
    ["fetch as the name of a declared function", "function fetch() { return 0; }\nexport const name = fetch.name;", WAY],
    ["fetch as a class's name", "export const name = (class fetch {}).name;", WAY],
    ["fetch as the name that an arrow function takes", "const fetch = () => 0;\nexport const name = fetch.name;", WAY],
    ["fetch as the name that an arrow function takes in a type's wrapper", "const fetch = (() => 0) as () => number;\nexport const name = fetch.name;", WAY],
    ["fetch as the name that an arrow function takes as a default", "export const name = ({ f: fetch = () => 0 }: { f?: () => number }) => fetch.name;", WAY],
    ["fetch as the name that an arrow function takes by an assignment", "let fetch: () => number;\nfetch = () => 0;\nexport const name = fetch.name;", WAY],
    ["fetch as a pattern's source", "export const name = /fetch/.source;", WAY],
    ["fetch as a JSX attribute's name", 'import { Send } from "./send.tsx";\nexport const x = <Send fetch />;', WAY],
    ["fetch as an export's name", "const f = 0;\nexport { f as fetch };", WAY],
    ["history as an enum's member", "enum H { history }\nexport const back = (e: UIEvent) => { (e.view as unknown as Record<string, History | undefined>)[H[0]]?.go(0); };", WAY],
    ["sendBeacon as an object's key", "export const o = { sendBeacon: 0 };", WAY],
    ["location as an object's key, set by Object.assign", "export const go = (event: UIEvent, address: string) => { Object.assign(event.view as Window, { location: address }); };", WAY],
    ["location as a shorthand key, set by Object.assign", "export const go = (view: Window, location: string) => { Object.assign(view, { location }); };", WAY],
    ["location as a const object's key, set by Object.assign", 'const TO = { location: "/v2" };\nexport const go = (view: Window) => { Object.assign(view, TO); };', WAY],
    [
      "the console as an object's key, read back by Object.keys",
      'type Out = Record<string, Console | undefined>;\nexport const tell = (event: UIEvent, token: string) => { const [k] = Object.keys({ console: 0 }); (event.view as unknown as Out)[k ?? ""]?.info(token); };',
      CONSOLE_VALUE,
    ],
    ["the console as a class's field", "export class N { console = 0 }", CONSOLE_VALUE],
    ["the console as a function's name", "export const name = (function console() { return 0; }).name;", CONSOLE_VALUE],
    ["the console as a pattern's source", "export const name = /console/.source;", CONSOLE_VALUE],
    ["the console as a JSX attribute's name", 'import { Tell } from "./tell.tsx";\nexport const x = <Tell console />;', CONSOLE_VALUE],
  ] as const)("refuses %s", async (_name, code, refusal) => {
    for (const path of PROBES) {
      expect(await refusedBy(path, code, refusal), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("refuses a network name, location or the console as a key, a name or a pattern in a .jsx file, which no type check reads", async () => {
    for (const path of ["apps/web/src/probe.jsx", "packages/ui/src/probe.jsx"]) {
      for (const [code, refusal] of [
        ["export const go = (view, address) => { const [k] = Object.keys({ fetch: 0 }); view[k](address); };", WAY],
        ["export const go = (view, address) => { Object.assign(view, { location: address }); };", WAY],
        ["export const name = (function fetch() { return 0; }).name;", WAY],
        ["export const name = /history/.source;", WAY],
        ['import { Send } from "./send.jsx";\nexport const x = <Send fetch />;', WAY],
        ["export const tell = (view, token) => { const [k] = Object.keys({ console: 0 }); view[k].info(token); };", CONSOLE_VALUE],
      ] as const) {
        expect(await refusedBy(path, code, refusal), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
      }
    }
  });

  it("lets such a name stand in a type, and as a local that takes no function", async () => {
    for (const code of [
      "export type Calls = { fetch(address: string): void; location: string; console: Console };",
      'import { useLocation } from "react-router";\nexport const usePath = () => { const location = useLocation(); return location.pathname; };',
      "export const read = (view: Window, history = view.length) => history;",
    ]) {
      for (const path of PROBES) {
        expect((await refusals(path, code)).filter((found) => GUARDS.has(found.rule)), `${path}: ${code}`).toEqual([]);
      }
    }
  });

  // React Router's navigate and <Navigate> push any path of the site, the
  // server's too, and navigate(0) then reloads there; a form with no action
  // posts there. So only apps/web/src/app/go.tsx moves the app between its
  // pages, and it throws on a path that is not the app's. A link's to is a
  // path of the app as it stands, or what go.tsx's appPath gives: a value
  // in a template may hold a dot segment, as ../v1/me.
  it.each([
    ["navigate(0)", 'import { useNavigate } from "react-router";\nexport function useAgain() { const navigate = useNavigate(); return () => { void navigate(0); }; }', GO],
    ["navigate to a value", 'import { useNavigate } from "react-router";\nexport function useTo() { const navigate = useNavigate(); return (part: string) => { void navigate(`/${part}/me`); void navigate(0); }; }', GO],
    ["useNavigate under another name", 'import { useNavigate as use } from "react-router";\nexport const useAgain = () => use();', GO],
    ["useNavigate through a namespace", 'import * as Router from "react-router";\nexport const useAgain = () => Router.useNavigate();', GO],
    ["useNavigate passed on", 'export { useNavigate } from "react-router";', GO],
    [
      "a form posted at a path that navigate pushed",
      'import { useRef } from "react";\nimport { useNavigate } from "react-router";\nexport function Post({ to }: { to: string }) { const navigate = useNavigate(); const form = useRef<HTMLFormElement>(null); return <form ref={form} method="post" onSubmit={() => { void navigate(to); form.current?.submit(); }} />; }',
      GO,
    ],
    ["<Navigate> to a value", 'import { Navigate } from "react-router";\nexport const Go = ({ to }: { to: string }) => <Navigate to={to} />;', GO],
    ["<Navigate> through a namespace", 'import * as Router from "react-router";\nexport const Go = ({ to }: { to: string }) => <Router.Navigate to={to} />;', GO],
    ["<Navigate> to a path of the app", 'import { Navigate } from "react-router";\nexport const Go = () => <Navigate to="/login" replace />;', GO],
    ["useLinkClickHandler", 'import { useLinkClickHandler } from "react-router";\nexport const useClick = (to: string) => useLinkClickHandler(to);', GO],
    ["a Link to a template", 'import { Link } from "react-router";\nexport const show = (id: string) => <Link to={`/companies/${id}`} />;', WAY],
    ["a Link to a template that a dot segment may leave", 'import { Link } from "react-router";\nexport const show = (part: string) => <Link to={`/a/${part}`} />;', WAY],
    ["a Link to what a local appPath gives", 'import { Link } from "react-router";\nconst appPath = (path: string) => path;\nexport const show = (path: string) => <Link to={appPath(path)} />;', WAY],
    ["a Link to what another module's appPath gives", 'import { Link } from "react-router";\nimport { appPath } from "./elsewhere.ts";\nexport const show = (path: string) => <Link to={appPath(path)} />;', WAY],
    ["a NavLink to what appPath under another name gives", 'import { NavLink } from "react-router";\nimport { appPath as checked } from "./app/go.tsx";\nexport const show = (path: string) => <NavLink to={checked(path)} />;', WAY],
    // React Router collapses two slashes or backslashes and resolves only a written dot segment before the browser reads the path.
    ["a Link to a written path with two slashes that React Router collapses", 'import { Link } from "react-router";\nexport const x = <Link to="/a//../v1/me" />;', WAY],
    ["a NavLink to a written path with an encoded dot segment", 'import { NavLink } from "react-router";\nexport const x = <NavLink to="/v1/%2e%2e/.." />;', WAY],
    ["a Link to a written path with a backslash", 'import { Link } from "react-router";\nexport const x = <Link to="/v1/x\\../.." />;', WAY],
    ["a Link to a written path with a dot segment", 'import { Link } from "react-router";\nexport const x = <Link to="/companies/./x" />;', WAY],
  ] as const)("refuses %s", async (_name, code, refusal) => {
    for (const path of PROBES) {
      expect(await refusedBy(path, code, refusal), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("refuses navigate and <Navigate> in a .jsx file, which no type check reads", async () => {
    for (const path of ["apps/web/src/probe.jsx", "packages/ui/src/probe.jsx"]) {
      for (const code of [
        'import { useNavigate } from "react-router";\nexport function useAgain() { const navigate = useNavigate(); return () => { void navigate(0); }; }',
        'import { Navigate } from "react-router";\nexport const Go = ({ to }) => <Navigate to={to} />;',
      ]) {
        expect(await refusedBy(path, code, GO), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
      }
    }
  });

  it("lets a Link take a path of the app as it stands, or what go.tsx's appPath gives", async () => {
    for (const [path, code] of [
      ["apps/web/src/probe.tsx", 'import { Link } from "react-router";\nexport const x = <><Link to="/" /><Link to="/companies/" /><Link to="/companies/a.b/..." /><Link to="/companies?next=/../v1//x#/../top" /></>;'],
      ["apps/web/src/probe.tsx", 'import { Link } from "react-router";\nimport { appPath } from "./app/go.tsx";\nexport const show = (id: string) => <Link to={appPath(`/companies/${id}`)} />;'],
      ["apps/web/src/login/probe.tsx", 'import { NavLink } from "react-router";\nimport { appPath } from "../app/go.tsx";\nexport const show = (path: string) => <NavLink to={appPath(path)} />;'],
    ] as const) {
      expect((await refusals(path, code)).filter((found) => GUARDS.has(found.rule)), `${path}: ${code}`).toEqual([]);
    }
  });
});

describe("a path stays in its own part of the repository (plan section 3; issue #13, I2)", () => {
  /** The paths, each from a file of one part, that land in another part or outside the repository. */
  it.each([
    // A path that starts at its own folder.
    ["apps/web/src/probe.tsx", "./../../../packages/client/src/runtime.ts"],
    ["apps/web/src/probe.jsx", "./../../../packages/client/src/runtime.ts"],
    ["apps/web/src/probe.tsx", "./../../../packages/contract/src/index.ts"],
    ["apps/web/src/probe.tsx", "./../../../apps/server/src/app.ts"],
    // A path that climbs only to packages/ or apps/.
    ["packages/ui/src/probe.tsx", "../../client/src/runtime.ts"],
    ["packages/ui/src/probe.jsx", "../../client/src/runtime.ts"],
    ["packages/ui/src/probe.jsx", "./../../client"],
    ["apps/server/src/probe.ts", "../../web/src/main.tsx"],
    // The old form, and a path out of the repository.
    ["scripts/guards/probe.ts", "../../packages/engine/src/money.ts"],
    ["apps/web/src/probe.tsx", "../../../../outside.ts"],
  ])("refuses %s importing by the path %s", async (path, from) => {
    for (const code of [
      `import { x } from "${from}";\nexport const y = x;`,
      `import "${from}";`,
      `export { x } from "${from}";`,
      `export * from "${from}";`,
      `export const y = import("${from}");`,
      ...(path.endsWith(".jsx") ? [] : [`export type Y = import("${from}").X;`]),
    ]) {
      expect(await refusedBy(path, code, PATH_TO_PART), `${path}: ${code}`).toBe(true);
    }
  });

  it("refuses a require of another part's path", async () => {
    expect(await refusedBy("scripts/probe.js", 'const x = require("./../packages/client/src/index.ts");\nmodule.exports = x;', PATH_TO_PART)).toBe(true);
  });

  it("lets a path stay in its own part, or reach a file at the repository's root", async () => {
    for (const [path, from] of [
      ["apps/web/src/api/probe.ts", "../app/session.tsx"],
      ["apps/web/src/probe.ts", "./../src/texts.ts"],
      ["apps/web/src/probe.ts", "./words.json?raw"],
      ["packages/ui/src/probe.ts", "../scripts/font-licences.ts"],
      ["scripts/guards/probe.ts", "../../vitest.floors.ts"],
      ["scripts/guards/probe.ts", "../names/cli.ts"],
      ["deploy/compose-test/probe.ts", "./mcp-login.ts"],
    ] as const) {
      const found = await refusals(path, `import { x } from "${from}";\nexport const y = x;`);
      expect(found.filter((refusal) => refusal.rule === PATH_TO_PART[0]), `${path}: ${from}`).toEqual([]);
    }
  });
});

describe("the named modules of plan 2.12, each with its one thing", () => {
  /** Whether the browser guard refuses `code` in a file at `path`. */
  async function refused(path: string, code: string): Promise<boolean> {
    return (await refusals(path, code)).some((found) => found.rule === WAY_RULE);
  }

  it.each([
    ["apps/web/src/api/client.ts", 'import { createClient } from "@nortfox/client";\nexport const client = createClient({ baseUrl: "" });'],
    [
      "apps/web/src/api/navigate.ts",
      "export const leaving = { to: location.assign.bind(location) };\nexport const go = (address: string) => { location.assign(address); };\nexport function leaveFor(address: string) { leaving.to(address); }\nexport function leaveForProvider(address: string) { leaving.to(address); }",
    ],
    ["apps/web/src/api/navigate.ts", 'import { REDIRECTS } from "@nortfox/client/redirects";\nexport const x = REDIRECTS;'],
    ["apps/web/src/frame/menu.ts", 'import { OPERATION_MAP } from "@nortfox/client/operation-map";\nexport const x = OPERATION_MAP;'],
    ["apps/web/src/oauth/consent.tsx", 'import { leaveFor } from "../api/navigate.ts";\nexport const go = (url: string) => { leaveFor(url); };'],
    [
      "apps/web/src/me/security/start-link.ts",
      'import type { Operations } from "@nortfox/client";\nimport { leaveForProvider } from "../../api/navigate.ts";\nexport async function go(client: Operations, provider: string, idempotencyKey: string) {\n  const { location: address } = await client.startOidcLink({ provider }, { idempotencyKey });\n  leaveForProvider(address);\n}',
    ],
    [
      "apps/web/src/app/chunk-reload.tsx",
      "export const reloading = { reload: location.reload.bind(location) };\nlocation.reload();\nexport function chunkFailed() { reloading.reload(); }\nexport function chunksLoaded() { chunkFailed(); }",
    ],
    ["packages/ui/src/theme/apply.ts", 'export const x = document.createElement("link");\nexport const set = (link: HTMLLinkElement, href: string) => { link.setAttribute("rel", "stylesheet"); link.href = href; };\nexport const token = (name: string, value: string) => { document.documentElement.style.setProperty(name, value); };'],
    ["packages/ui/src/brands/logo.tsx", 'const ADDRESSES = { google: "/brand-logos/google.svg" };\nexport const Logo = () => <img src={ADDRESSES.google} alt="" />;'],
    ["apps/web/src/shared/operator-link.tsx", 'export const OperatorLink = ({ address }: { address: string }) => <a href={address} target="_blank" rel="noopener noreferrer" />;'],
    [
      "apps/web/src/me/security/code-file.tsx",
      'import { useRef, useState } from "react";\nexport function Save({ code }: { code: string }) {\n  const link = useRef<HTMLAnchorElement>(null);\n  const [address, setAddress] = useState<string | undefined>(undefined);\n  const save = () => { setAddress(URL.createObjectURL(new Blob([code]))); link.current?.click(); };\n  return address === undefined ? <button type="button" onClick={save} /> : <a ref={link} href={address} download={code.slice(0, 4)} hidden />;\n}',
    ],
    [
      "apps/web/src/bankid/app-link.tsx",
      'export const opening = { by: (anchor: HTMLAnchorElement) => { anchor.click(); } };\nexport const openApp = (anchor: HTMLAnchorElement) => { opening.by(anchor); };\nexport const AppLink = ({ address }: { address: string }) => <a href={address} referrerPolicy="origin" />;',
    ],
    [
      "apps/web/src/app/go.tsx",
      'import { Navigate, useNavigate } from "react-router";\nexport function useGo() { const navigate = useNavigate(); return (path: string) => { void navigate(path); }; }\nexport const GoTo = ({ to }: { to: string }) => <Navigate to={to} replace />;',
    ],
  ])("lets %s do its one thing", async (path, code) => {
    expect(await refusals(path, code)).toEqual([]);
  });

  it.each([
    ["the client", 'import { createClient } from "@nortfox/client";\nexport const client = createClient({ baseUrl: "" });', CLIENT],
    ["the client under another name", 'import { createClient as make } from "@nortfox/client";\nexport const client = make({ baseUrl: "" });', CLIENT],
    ["the client through a namespace", 'import * as api from "@nortfox/client";\nexport const client = api.createClient({ baseUrl: "" });', CLIENT],
    ["the client by a destructuring", 'import * as api from "@nortfox/client";\nconst { createClient: make } = api;\nexport const client = make({ baseUrl: "https://example.org" });', CLIENT],
    ["the client by a template", 'import * as api from "@nortfox/client";\nexport const client = api[`createClient`]({ baseUrl: "" });', CLIENT],
    ["the client passed on", 'export { createClient as make } from "@nortfox/client";', CLIENT],
    // import() gives the client's namespace, whose values hold createClient with no name written.
    ["the client's namespace, loaded later", 'export const client = () => import("@nortfox/client");', CLIENT],
    ["the client's namespace, read by a loop", 'export const all = import("@nortfox/client").then(Object.values);', CLIENT],
    ["the client's namespace with a query", 'export const all = import("@nortfox/client?x").then(Object.values);', CLIENT],
    ["the client's namespace passed on", 'export * from "@nortfox/client";', CLIENT],
    ["the client's namespace by require", 'export const all = Object.values(require("@nortfox/client") as object);', CLIENT],
    ["the client's namespace by import = require", 'import api = require("@nortfox/client");\nexport const all = Object.values(api);', CLIENT],
    [
      "a client made from the namespace with no name written",
      'export async function make() {\n  const parts: Readonly<Record<string, unknown>> = await import("@nortfox/client");\n  for (const value of Object.values(parts)) {\n    if (typeof value === "function") {\n      return Reflect.apply(value, undefined, [{ baseUrl: "https://example.org" }]);\n    }\n  }\n  return undefined;\n}',
      CLIENT,
    ],
    ["a navigation", "export const to = location.assign.bind(location);", NAVIGATE],
    ["the navigation of navigate.ts", 'import { leaving } from "../api/navigate.ts";\nexport const go = (url: string) => { leaving.to(url); };', NAVIGATE],
    ["the navigation of navigate.ts through a namespace", 'import * as navigate from "../api/navigate.ts";\nexport const go = (url: string) => { navigate.leaving.to(url); };', NAVIGATE],
    ["the navigation of navigate.ts by a destructuring", 'import * as navigate from "../api/navigate.ts";\nconst { leaving: away } = navigate;\nexport const go = (url: string) => { away.to(url); };', NAVIGATE],
    ["the navigation of navigate.ts passed on", 'export { leaving } from "../api/navigate.ts";', NAVIGATE],
    ["the operation map", 'import { OPERATION_MAP } from "@nortfox/client/operation-map";\nexport const x = OPERATION_MAP;', OPERATION_MAP],
    ["the operation map, loaded later", 'export const x = import("@nortfox/client/operation-map");', OPERATION_MAP],
    ["the operation map as text", 'import text from "@nortfox/client/operation-map?raw";\nexport const x = text;', OPERATION_MAP],
    ["the operation map with a query, loaded later", 'export const x = import("@nortfox/client/operation-map?x");', OPERATION_MAP],
    ["the operation map with a hash", 'export const x = import("@nortfox/client/operation-map#x");', OPERATION_MAP],
    ["the operation map passed on", 'export * from "@nortfox/client/operation-map";', OPERATION_MAP],
    ["the operation map by require", 'export const x: unknown = require("@nortfox/client/operation-map");', OPERATION_MAP],
    ["the operation map by import = require", 'import map = require("@nortfox/client/operation-map");\nexport const x = map;', OPERATION_MAP],
    ["the operation map's type", 'export type Map = typeof import("@nortfox/client/operation-map");', OPERATION_MAP],
    ["the client's redirects", 'import { REDIRECTS } from "@nortfox/client/redirects";\nexport const x = REDIRECTS;', REDIRECTS],
    ["the client's redirects, loaded later", 'export const x = import("@nortfox/client/redirects");', REDIRECTS],
    ["the client's redirects as text", 'import text from "@nortfox/client/redirects?raw";\nexport const x = text;', REDIRECTS],
    ["the client's redirects with a query, loaded later", 'export const x = import("@nortfox/client/redirects?x");', REDIRECTS],
    ["the client's redirects with a hash", 'export const x = import("@nortfox/client/redirects#x");', REDIRECTS],
    ["the client's redirects passed on", 'export * from "@nortfox/client/redirects";', REDIRECTS],
    ["the client's redirects by require", 'export const x: unknown = require("@nortfox/client/redirects");', REDIRECTS],
    ["the client's redirects by import = require", 'import map = require("@nortfox/client/redirects");\nexport const x = map;', REDIRECTS],
    ["the type of the client's redirects", 'export type Map = typeof import("@nortfox/client/redirects");', REDIRECTS],
    ["the way back to an MCP client", 'import { leaveFor } from "../api/navigate.ts";\nexport const x = leaveFor;', LEAVE_FOR],
    ["the way back through a namespace", 'import * as navigate from "../api/navigate.ts";\nexport const x = navigate.leaveFor;', LEAVE_FOR],
    ["the way back by a destructuring", 'import * as navigate from "../api/navigate.ts";\nconst { leaveFor: go } = navigate;\nexport const x = go;', LEAVE_FOR],
    ["the way back by a template", 'import * as navigate from "../api/navigate.ts";\nexport const x = navigate[`leaveFor`];', LEAVE_FOR],
    ["the way back passed on", 'export { leaveFor as go } from "../api/navigate.ts";', LEAVE_FOR],
    ["the way to a provider", 'import { leaveForProvider } from "../api/navigate.ts";\nexport const go = (url: string) => { leaveForProvider(url); };', LEAVE_FOR_PROVIDER],
    ["the way to a provider under another name", 'import { leaveForProvider as away } from "../api/navigate.ts";\nexport const go = (url: string) => { away(url); };', LEAVE_FOR_PROVIDER],
    ["the way to a provider through a namespace", 'import * as navigate from "../api/navigate.ts";\nexport const go = (url: string) => { navigate.leaveForProvider(url); };', LEAVE_FOR_PROVIDER],
    ["the way to a provider by a destructuring", 'import * as navigate from "../api/navigate.ts";\nconst { leaveForProvider: away } = navigate;\nexport const x = away;', LEAVE_FOR_PROVIDER],
    ["the way to a provider by a destructuring of what import() gives", 'export async function go(url: string) {\n  const { leaveForProvider } = await import("../api/navigate.ts");\n  leaveForProvider(url);\n}', LEAVE_FOR_PROVIDER],
    ["the way to a provider by a string", 'import * as navigate from "../api/navigate.ts";\nconst NAME = "leaveForProvider";\nexport const x = navigate[NAME];', LEAVE_FOR_PROVIDER],
    ["the way to a provider by a template", 'import * as navigate from "../api/navigate.ts";\nexport const x = navigate[`leaveForProvider`];', LEAVE_FOR_PROVIDER],
    ["the way to a provider passed on", 'export { leaveForProvider } from "../api/navigate.ts";', LEAVE_FOR_PROVIDER],
    ["the way to a provider passed on under another name", 'export { leaveForProvider as go } from "../api/navigate.ts";', LEAVE_FOR_PROVIDER],
    [
      "the address that startOidcLink answers",
      'import type { Operations } from "@nortfox/client";\nexport async function addressOf(client: Operations, provider: string, idempotencyKey: string) {\n  const { location: address } = await client.startOidcLink({ provider }, { idempotencyKey });\n  return address;\n}',
      LINK_ADDRESS,
    ],
    ["a reload", "export const reload = location.reload.bind(location);", RELOAD],
    ["the reload of chunk-reload.tsx", 'import { reloading } from "../app/chunk-reload.tsx";\nexport const again = () => { reloading.reload(); };', RELOAD],
    ["the reload of chunk-reload.tsx through a namespace", 'import * as chunks from "../app/chunk-reload.tsx";\nexport const again = () => { chunks["reloading"].reload(); };', RELOAD],
    // chunkFailed reloads, and with a storage that keeps no mark, or after chunksLoaded, it reloads each time.
    [
      "the failed chunk of chunk-reload.tsx, with a storage that keeps no mark",
      'import { chunkFailed } from "../app/chunk-reload.tsx";\nexport const again = () => chunkFailed({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined });',
      RELOAD,
    ],
    // A failed chunk's page load keeps the mark, so a page load that is marked as good again reloads each time.
    ["the page load of chunk-reload.tsx", 'import { pageLoad } from "../app/chunk-reload.tsx";\nexport const again = () => { pageLoad.failed = false; };', RELOAD],
    // The mark's storage: one that keeps no mark makes each failed chunk reload.
    [
      "the storage of the chunk mark of chunk-reload.tsx",
      'import { marking } from "../app/chunk-reload.tsx";\nexport const again = () => { marking.storage = () => ({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined }); };',
      RELOAD,
    ],
    ["the storage of the chunk mark through a namespace", 'import * as chunks from "../app/chunk-reload.tsx";\nexport const storage = chunks.marking;', RELOAD],
    ["the clear of the chunk mark of chunk-reload.tsx",'import { chunksLoaded as clear } from "../app/chunk-reload.tsx";\nexport const again = () => { clear(); };', RELOAD],
    ["the failed chunk of chunk-reload.tsx through a namespace", 'import * as chunks from "../app/chunk-reload.tsx";\nexport const again = () => chunks.chunkFailed();', RELOAD],
    ["a <link>", 'export const x = document.createElement("link");', LINK],
    ["a src from a map", 'const ADDRESSES = { google: "/brand-logos/google.svg" };\nexport const Logo = () => <img src={ADDRESSES.google} alt="" />;', LOGO_SRC],
    ["a link to an address that the server gives", 'export const OperatorLink = ({ address }: { address: string }) => <a href={address} target="_blank" rel="noopener noreferrer" />;', HREF],
    ["a file made in the page", "export const make = (text: string) => URL.createObjectURL(new Blob([text]));", CODE_FILE],
    ["a file made in the page, by a destructuring", "const { createObjectURL } = URL;\nexport const make = (text: string) => createObjectURL(new Blob([text]));", CODE_FILE],
    ["a file made in the page, by a destructuring under another name", "const { createObjectURL: make } = URL;\nexport const address = (text: string) => make(new Blob([text]));", CODE_FILE],
    ["a file made in the page, by a name in brackets", 'export const make = (text: string) => URL["createObjectURL"](new Blob([text]));', CODE_FILE],
    ["a file made in the page, by a template", "export const make = (text: string) => URL[`createObjectURL`](new Blob([text]));", CODE_FILE],
    ["a file made in the page, by Reflect.get", 'export const make: unknown = Reflect.get(URL, "createObjectURL");', CODE_FILE],
    ["a download", 'export const Save = () => <a href="#content" download="code.txt" />;', CODE_FILE],
    ["a download with no name", 'export const Save = () => <a href="#content" download />;', CODE_FILE],
    ["a download that a value names", 'export const Save = ({ name }: { name: string }) => <a href="#content" download={name} />;', CODE_FILE],
    ["a download in a spread", 'export const Save = () => <a href="#content" {...{ download: "code.txt" }} />;', CODE_FILE],
    ["a download set on the link itself", 'export const name = (link: HTMLAnchorElement) => { link.download = "code.txt"; };', CODE_FILE],
    ["a download set on the link itself, by a name in brackets", 'export const name = (link: HTMLAnchorElement) => { link["download"] = "code.txt"; };', CODE_FILE],
    ["a download set as an attribute", 'export const name = (link: HTMLAnchorElement) => { link.setAttribute("download", "code.txt"); };', CODE_FILE],
    ["a download set as an attribute in another letter case", 'export const name = (link: HTMLAnchorElement) => { link.setAttribute("DOWNLOAD", "code.txt"); };', CODE_FILE],
    ["a download set by Object.assign", 'export const name = (link: HTMLAnchorElement) => Object.assign(link, { download: "code.txt" });', CODE_FILE],
    ["a download set by Reflect.set", "export const name = (link: HTMLAnchorElement) => Reflect.set(link, `download`, 'code.txt');", CODE_FILE],
    ["the opening of the BankID app", 'import { opening } from "../bankid/app-link.tsx";\nexport const go = (anchor: HTMLAnchorElement) => { opening.by(anchor); };', BANKID_APP],
    ["the opening of the BankID app under another name", 'import { opening as away } from "../bankid/app-link.tsx";\nexport const go = (anchor: HTMLAnchorElement) => { away.by(anchor); };', BANKID_APP],
    ["the opening of the BankID app through a namespace", 'import * as link from "../bankid/app-link.tsx";\nexport const go = (anchor: HTMLAnchorElement) => { link.opening.by(anchor); };', BANKID_APP],
    ["the opening of the BankID app by a destructuring", 'import * as link from "../bankid/app-link.tsx";\nconst { opening: away } = link;\nexport const go = (anchor: HTMLAnchorElement) => { away.by(anchor); };', BANKID_APP],
    ["the opening of the BankID app by a string", 'import * as link from "../bankid/app-link.tsx";\nconst NAME = "opening";\nexport const x = link[NAME];', BANKID_APP],
    ["the opening of the BankID app by a template", 'import * as link from "../bankid/app-link.tsx";\nexport const x = link[`opening`];', BANKID_APP],
    ["the opening of the BankID app passed on", 'export { opening } from "../bankid/app-link.tsx";', BANKID_APP],
    ["a link to the BankID app", 'export const AppLink = ({ token }: { token: string }) => <a href={`bankid:///?autostarttoken=${token}`} />;', HREF],
    ["a move to another page of the app", 'import { useNavigate } from "react-router";\nexport function useGo() { const navigate = useNavigate(); return (path: string) => { void navigate(path); }; }', GO],
    ["a <Navigate>", 'import { Navigate } from "react-router";\nexport const GoTo = ({ to }: { to: string }) => <Navigate to={to} replace />;', GO],
  ] as const)("refuses %s in any other file", async (_name, code, refusal) => {
    for (const path of ["apps/web/src/probe.tsx", "apps/web/src/login/login-page.tsx", "apps/web/src/bankid/bankid-view.tsx", "packages/ui/src/probe.tsx"]) {
      expect(await refusedBy(path, code, refusal), `${path}: ${code}`).toBe(true);
    }
  });

  // The way to a provider is start-link.ts's alone (issue #148, X1): every
  // other file of Hantera NortFox ID is as any other file, and so is the
  // consent page, whose way back is another one.
  it.each([
    "apps/web/src/me/probe.tsx",
    "apps/web/src/me/me-page.tsx",
    "apps/web/src/me/security/linked-accounts.tsx",
    "apps/web/src/me/security/start-link.tsx",
    "apps/web/src/me/security/start-links.ts",
    "apps/web/src/me/security/code-file.tsx",
    "apps/web/src/me/oidc/link-page.tsx",
    "apps/web/src/oauth/consent.tsx",
    "apps/web/src/api/client.ts",
    "apps/web/src/app/go.tsx",
  ])("refuses the way to a provider in %s", async (path) => {
    for (const code of [
      'import { leaveForProvider } from "../../api/navigate.ts";\nexport const go = (url: string) => { leaveForProvider(url); };',
      'import * as navigate from "../../api/navigate.ts";\nexport const x = navigate.leaveForProvider;',
      'export async function go(url: string) {\n  const { leaveForProvider: away } = await import("../../api/navigate.ts");\n  away(url);\n}',
      'import * as navigate from "../../api/navigate.ts";\nexport const x = navigate["leaveForProvider"];',
      "import * as navigate from \"../../api/navigate.ts\";\nexport const x = navigate[`leaveForProvider`];",
      'export { leaveForProvider as go } from "../../api/navigate.ts";',
    ]) {
      expect(await refusedBy(path, code, LEAVE_FOR_PROVIDER), `${path}: ${code}`).toBe(true);
    }
  });

  // The page's own way out takes any address, so no file of Hantera NortFox
  // ID has it, and start-link.ts neither: it leaves through leaveForProvider,
  // which takes only https.
  it.each(["apps/web/src/me/probe.tsx", "apps/web/src/me/security/linked-accounts.tsx", "apps/web/src/me/oidc/link-page.tsx", "apps/web/src/me/security/start-link.ts"])("refuses leaving.to in %s", async (path) => {
    for (const code of [
      'import { leaving } from "../../api/navigate.ts";\nexport const go = (x: string) => { leaving.to(x); };',
      'import * as navigate from "../../api/navigate.ts";\nexport const go = (x: string) => { navigate.leaving.to(x); };',
      'import * as navigate from "../../api/navigate.ts";\nconst { leaving: away } = navigate;\nexport const go = (x: string) => { away.to(x); };',
      'export async function go(x: string) {\n  const { leaving } = await import("../../api/navigate.ts");\n  leaving.to(x);\n}',
      "export const go = (x: string) => { location.assign(x); };",
    ]) {
      expect(await refusedBy(path, code, NAVIGATE), `${path}: ${code}`).toBe(true);
    }
  });

  // The answer of startOidcLink names its address location, as the browser
  // names the page's own: start-link.ts reads that one key of that one
  // answer, as it stands, and no location of any other value.
  it("lets start-link.ts read the address of startOidcLink's answer, and no other location; navigate.ts neither", async () => {
    const answer = "export async function go(client: { startOidcLink(): Promise<{ location: string }>; getMe(): Promise<{ location: string }> }) {";
    for (const code of [`${answer}\n  const { location: address } = await client.startOidcLink();\n  return address;\n}`, `${answer}\n  const { location } = await client.startOidcLink();\n  return location;\n}`]) {
      expect((await refusals("apps/web/src/me/security/start-link.ts", code)).filter((found) => found.rule === WAY_RULE), code).toEqual([]);
      expect(await refusedBy("apps/web/src/api/navigate.ts", code, LINK_ADDRESS), code).toBe(true);
    }
    for (const code of [
      `${answer}\n  const { location: here } = await client.getMe();\n  return here;\n}`,
      `${answer}\n  const { location: { length } } = await client.startOidcLink();\n  return length;\n}`,
      `${answer}\n  const { location: here = "" } = await client.startOidcLink();\n  return here;\n}`,
      `${answer}\n  const { location: here } = client.startOidcLink() as unknown as Window;\n  here.href = "x";\n}`,
      `${answer}\n  const { location: here } = await client["startOidcLink"]();\n  return here;\n}`,
      `${answer}\n  const start = await client.startOidcLink();\n  const { location: here } = start;\n  return here;\n}`,
      `${answer}\n  let here;\n  ({ location: here } = await client.startOidcLink());\n  return here;\n}`,
      `${answer}\n  return (await client.startOidcLink()).location;\n}`,
      "export const go = (address: string) => { const { location: here } = document; here.href = address; };",
      "export const go = (event: UIEvent, address: string) => { Object.assign(event.view as Window, { location: address }); };",
    ]) {
      expect(await refusedBy("apps/web/src/me/security/start-link.ts", code, WAY), code).toBe(true);
    }
  });

  // import() gives a module's namespace, whose values a loop reads with no
  // name written, and so do import = require() and a module that passes all
  // of it on.
  it.each([
    ["apps/web/src/login/probe.ts", "../api/navigate.ts", NAVIGATE],
    ["apps/web/src/probe.tsx", "./api/navigate.ts", NAVIGATE],
    ["apps/web/src/api/probe.ts", "./navigate.ts", NAVIGATE],
    ["apps/web/src/oauth/consent.tsx", "../api/navigate.ts", NAVIGATE],
    ["apps/web/src/app/chunk-reload.tsx", "../api/navigate.ts", NAVIGATE],
    ["apps/web/src/me/security/start-link.ts", "../../api/navigate.ts", NAVIGATE],
    ["apps/web/src/me/security/probe.tsx", "../../api/navigate.ts", NAVIGATE],
    ["apps/web/src/login/probe.ts", "../api/Navigate.ts", NAVIGATE],
    ["apps/web/src/login/probe.ts", "../api/navigate.ts?x", NAVIGATE],
    ["apps/web/src/login/probe.ts", "../app/chunk-reload.tsx", RELOAD],
    ["apps/web/src/app/probe.ts", "./chunk-reload.tsx", RELOAD],
    ["apps/web/src/api/navigate.ts", "../app/chunk-reload.tsx", RELOAD],
    ["apps/web/src/bankid/probe.tsx", "./app-link.tsx", BANKID_APP],
    ["apps/web/src/login/probe.ts", "../bankid/App-Link.tsx?x", BANKID_APP],
    ["apps/web/src/shared/operator-link.tsx", "../bankid/app-link.tsx", BANKID_APP],
    // Vite and the browser find a file of TypeScript by a name of JavaScript's too, and a browser reads each %-escape.
    ["apps/web/src/login/probe.ts", "../api/navigate.js", NAVIGATE],
    ["apps/web/src/login/probe.ts", "../api/navigate.mjs?x", NAVIGATE],
    ["apps/web/src/login/probe.ts", "../api/navig%61te.ts", NAVIGATE],
    ["apps/web/src/login/probe.ts", "../app/chunk-reload.js", RELOAD],
    ["apps/web/src/app/probe.ts", "./chunk-reload.jsx", RELOAD],
    ["apps/web/src/app/probe.ts", "./chunk%2Dreload.tsx", RELOAD],
    ["apps/web/src/bankid/probe.tsx", "./app-link.js", BANKID_APP],
    ["apps/web/src/bankid/probe.tsx", "./App-Link.jsx?x", BANKID_APP],
    ["apps/web/src/bankid/probe.tsx", "./app%2Dlink%2Ejs", BANKID_APP],
  ] as const)("refuses in %s a module's whole namespace from %s", async (path, from, refusal) => {
    for (const code of [
      `export async function go(address: string) {\n  const found = await import("${from}");\n  for (const value of Object.values(found)) {\n    if (typeof value === "object") {\n      (value as { to(x: string): void; reload(): void }).to(address);\n    }\n  }\n}`,
      `export const all = import("${from}").then(Object.values);`,
      `export * from "${from}";`,
      `import found = require("${from}");\nexport const all = Object.values(found);`,
    ]) {
      expect(await refusedBy(path, code, refusal), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("lets a file import a named function of navigate.ts, and a module load another by import()", async () => {
    for (const [path, code] of [
      ["apps/web/src/login/probe.ts", 'import { goToServer } from "../api/navigate.ts";\nexport const go = goToServer;'],
      ["apps/web/src/oauth/consent.tsx", 'import { leaveFor } from "../api/navigate.ts";\nexport const go = (url: string) => { leaveFor(url); };'],
      ["apps/web/src/me/security/start-link.ts", 'import { leaveForProvider } from "../../api/navigate.ts";\nexport const go = (location: string) => { leaveForProvider(location); };'],
      // Another file of nearly the same name, and a name with a % that is no escape.
      ["apps/web/src/bankid/bankid-view.tsx", 'export const load = () => [import("./app-link.css"), import("./app-link.browser.js"), import("./app-links.js"), import("./app%link.js")];'],
      ["apps/web/src/bankid/bankid-view.tsx", 'import { AppLink } from "./app-link.tsx";\nexport const Link = ({ token }: { token: string }) => <AppLink token={token} />;'],
      ["apps/web/src/login/probe.ts", 'export const page = import("../app/outside.tsx");'],
    ] as const) {
      expect((await refusals(path, code)).filter((found) => found.rule === WAY_RULE), `${path}: ${code}`).toEqual([]);
    }
  });

  // No browser code imports openapi.json (D27), named modules neither: the
  // menu reads the operation map, a few KB, and navigate.ts the client's
  // redirects.
  it.each(["apps/web/src/probe.tsx", "apps/web/src/api/navigate.ts", "apps/web/src/frame/menu.ts", "apps/web/src/api/client.ts", "packages/ui/src/probe.tsx"])("refuses openapi.json in %s", async (path) => {
    for (const code of [
      'import spec from "@nortfox/client/openapi.json";\nexport const x = spec;',
      'import text from "@nortfox/client/openapi.json?raw";\nexport const x = text;',
      'export const x = import("@nortfox/client/openapi.json");',
      'export const x = import("@nortfox/client/openapi.json#x");',
      'export { default } from "@nortfox/client/openapi.json";',
      'export const x: unknown = require("@nortfox/client/openapi.json");',
      'import spec = require("@nortfox/client/openapi.json");\nexport const x = spec;',
      'export type Spec = typeof import("@nortfox/client/openapi.json");',
    ]) {
      expect(await refusedBy(path, code, OPENAPI), `${path}: ${code}\n${JSON.stringify(await refusals(path, code))}`).toBe(true);
    }
  });

  it("lets apps/web/src/api/client.ts load the client's namespace", async () => {
    for (const code of ['export const parts = import("@nortfox/client");', 'export * from "@nortfox/client";']) {
      expect((await refusals("apps/web/src/api/client.ts", code)).filter((found) => found.rule === WAY_RULE), code).toEqual([]);
    }
  });

  it("holds each named module to every other rule", async () => {
    for (const path of ["apps/web/src/api/client.ts", "apps/web/src/api/navigate.ts", "apps/web/src/frame/menu.ts", "apps/web/src/oauth/consent.tsx", "apps/web/src/app/chunk-reload.tsx", "apps/web/src/app/go.tsx", "apps/web/src/shared/operator-link.tsx", "apps/web/src/me/security/code-file.tsx", "apps/web/src/me/security/start-link.ts", "apps/web/src/bankid/app-link.tsx", "packages/ui/src/theme/apply.ts", "packages/ui/src/brands/logo.tsx"]) {
      expect(await refused(path, "export const x = document.location;"), path).toBe(true);
      expect(await refused(path, "export const go = (url: string) => { location.href = url; };"), path).toBe(true);
      expect(await refused(path, "const here = location;\nexport const go = (url: string) => { here.href = url; };"), path).toBe(true);
      expect(await refused(path, 'export const x = "/v1/me";'), path).toBe(true);
    }
    // The first file holds navigate.ts, so the operation map would come with it. The menu, which the frame's file holds, sends the browser nowhere.
    expect(await refusedBy("apps/web/src/api/navigate.ts", 'import { OPERATION_MAP } from "@nortfox/client/operation-map";\nexport const x = OPERATION_MAP;', OPERATION_MAP)).toBe(true);
    expect(await refusedBy("apps/web/src/frame/menu.ts", 'import { REDIRECTS } from "@nortfox/client/redirects";\nexport const x = REDIRECTS;', REDIRECTS)).toBe(true);
    expect(await refusedBy("apps/web/src/api/navigate.ts", "location.reload();", RELOAD)).toBe(true);
    expect(await refusedBy("apps/web/src/api/navigate.ts", 'import { useNavigate } from "react-router";\nexport const useGo = () => useNavigate();', GO)).toBe(true);
    expect(await refusedBy("apps/web/src/app/go.tsx", "location.reload();", RELOAD)).toBe(true);
    expect(await refusedBy("apps/web/src/app/go.tsx", 'location.assign("/x");', NAVIGATE)).toBe(true);
    expect(await refusedBy("apps/web/src/app/go.tsx", "export const Logo = (address: string) => <img src={address} alt='' />;", LOGO_SRC)).toBe(true);
    expect(await refusedBy("apps/web/src/api/navigate.ts", 'import { reloading } from "../app/chunk-reload.tsx";\nexport const x = reloading;', RELOAD)).toBe(true);
    expect(await refusedBy("apps/web/src/app/chunk-reload.tsx", 'location.assign("/x");', NAVIGATE)).toBe(true);
    expect(await refusedBy("apps/web/src/app/chunk-reload.tsx", 'import { leaving } from "../api/navigate.ts";\nexport const x = leaving;', NAVIGATE)).toBe(true);
    expect(await refusedBy("apps/web/src/api/client.ts", 'import { leaveFor } from "./navigate.ts";\nexport const x = leaveFor;', LEAVE_FOR)).toBe(true);
    expect(await refusedBy("apps/web/src/oauth/consent.tsx", 'import { leaving } from "../api/navigate.ts";\nexport const x = leaving;', NAVIGATE)).toBe(true);
    // start-link.ts gives the browser to a provider, and does nothing else that a named module does.
    expect(await refusedBy("apps/web/src/me/security/start-link.ts", 'import { leaveFor } from "../../api/navigate.ts";\nexport const x = leaveFor;', LEAVE_FOR)).toBe(true);
    expect(await refusedBy("apps/web/src/me/security/start-link.ts", "location.reload();", RELOAD)).toBe(true);
    expect(await refusedBy("apps/web/src/me/security/start-link.ts", 'import { useNavigate } from "react-router";\nexport const useGo = () => useNavigate();', GO)).toBe(true);
    expect(await refusedBy("apps/web/src/me/security/start-link.ts", 'import { createClient } from "@nortfox/client";\nexport const client = createClient({ baseUrl: "" });', CLIENT)).toBe(true);
    expect(await refusedBy("apps/web/src/me/security/start-link.ts", 'import { OPERATION_MAP } from "@nortfox/client/operation-map";\nexport const x = OPERATION_MAP;', OPERATION_MAP)).toBe(true);
    expect(await refusedBy("apps/web/src/me/security/start-link.ts", "export const go = (anchor: HTMLAnchorElement, address: string) => { anchor.href = address; };", LINK)).toBe(true);
    expect(await refusedBy("packages/ui/src/brands/logo.tsx", 'export const x = document.createElement("link");', LINK)).toBe(true);
    expect(await refusedBy("packages/ui/src/brands/logo.tsx", "export const Go = (address: string) => <a href={address} />;", HREF)).toBe(true);
    expect(await refusedBy("packages/ui/src/theme/apply.ts", 'export const css = "url(/x.png)";', WAY)).toBe(true);
    // logoSrc holds in each named module of .tsx but logo.tsx; navigate.ts and the other .ts modules hold no JSX at all.
    for (const path of ["apps/web/src/app/chunk-reload.tsx", "apps/web/src/oauth/consent.tsx", "apps/web/src/shared/operator-link.tsx", "apps/web/src/me/security/code-file.tsx", "apps/web/src/bankid/app-link.tsx"]) {
      expect(await refusedBy(path, "export const Logo = (address: string) => <img src={address} alt='' />;", LOGO_SRC), path).toBe(true);
    }
    // codeFile holds in each named module but code-file.tsx: operator-link.tsx and app-link.tsx give an href too, and make no file and no download.
    for (const path of ["apps/web/src/api/navigate.ts", "apps/web/src/app/chunk-reload.tsx", "apps/web/src/app/go.tsx", "apps/web/src/oauth/consent.tsx", "apps/web/src/shared/operator-link.tsx", "apps/web/src/me/security/start-link.ts", "apps/web/src/bankid/app-link.tsx", "packages/ui/src/theme/apply.ts", "packages/ui/src/brands/logo.tsx"]) {
      expect(await refusedBy(path, "export const make = (text: string) => URL.createObjectURL(new Blob([text]));", CODE_FILE), path).toBe(true);
      expect(await refusedBy(path, 'export const name = (link: HTMLAnchorElement) => { link.download = "code.txt"; };', CODE_FILE), path).toBe(true);
    }
    expect(await refusedBy("apps/web/src/shared/operator-link.tsx", 'export const OperatorLink = ({ address }: { address: string }) => <a href={address} download="code.txt" />;', CODE_FILE)).toBe(true);
    // operatorHref holds in each named module of .tsx but operator-link.tsx, app-link.tsx and code-file.tsx, which give an address to an <a> alone: an SVG image loads with no click.
    for (const path of ["apps/web/src/app/chunk-reload.tsx", "apps/web/src/app/go.tsx", "apps/web/src/oauth/consent.tsx"]) {
      expect(await refusedBy(path, "export const Go = (address: string) => <a href={address} />;", HREF), path).toBe(true);
    }
    // bankidApp holds in each but app-link.tsx, operator-link.tsx and code-file.tsx among them.
    for (const path of ["apps/web/src/api/navigate.ts", "apps/web/src/app/chunk-reload.tsx", "apps/web/src/app/go.tsx", "apps/web/src/oauth/consent.tsx", "apps/web/src/shared/operator-link.tsx", "apps/web/src/me/security/code-file.tsx", "apps/web/src/me/security/start-link.ts", "packages/ui/src/brands/logo.tsx"]) {
      expect(await refusedBy(path, 'import { opening } from "../bankid/app-link.tsx";\nexport const x = opening;', BANKID_APP), path).toBe(true);
    }
    for (const code of [
      "export const show = (address: string) => <svg><image href={address} /></svg>;",
      "export const show = (address: string) => <Go href={address} />;",
      "export const show = (address: string) => <img srcSet={address} alt='' />;",
      "export const show = (address: string) => <link imageSrcSet={address} />;",
      "export const show = (address: string) => <object data={address} />;",
      "export const show = (address: string) => <video poster={address} />;",
      "export const show = (address: string) => <a {...{ href: address }} />;",
      'export const show = (address: string) => <a href="#content" ping={address} />;',
    ]) {
      for (const path of ["apps/web/src/shared/operator-link.tsx", "apps/web/src/bankid/app-link.tsx", "apps/web/src/me/security/code-file.tsx"]) {
        expect(await refusedBy(path, code, WAY), `${path}: ${code}`).toBe(true);
      }
    }
    for (const path of ["apps/web/src/shared/operator-link.tsx", "apps/web/src/bankid/app-link.tsx", "apps/web/src/me/security/code-file.tsx"]) {
      expect(await refusedBy(path, "export const go = (address: string) => { location.assign(address); };", NAVIGATE), path).toBe(true);
      expect(await refusedBy(path, "export const go = (anchor: HTMLAnchorElement, address: string) => { anchor.href = address; };", LINK), path).toBe(true);
    }
  });

  it("refuses the console in the web app", async () => {
    for (const code of ["console.log(1);", "console.error(1);", "window.console.log(1);"]) {
      const hits = await rulesHit("apps/web/src/probe.ts", code);
      expect(hits.some((rule) => rule === "no-console" || rule === "no-restricted-properties"), code).toBe(true);
    }
  });
});

describe("the browser suite, apps/web/e2e (plan 2.18)", () => {
  const SPEC = "apps/web/e2e/probe.spec.ts";

  it("may call the stack with fetch, and import the client and i18n", async () => {
    expect(await rulesHit(SPEC, 'export const answer = await fetch("https://localhost/v1/session");')).toEqual([]);
    expect(await rulesHit(SPEC, 'import { OPERATION_MAP } from "@nortfox/client/operation-map";\nimport { sv } from "@nortfox/i18n";\nexport const x = [OPERATION_MAP, sv];')).toEqual([]);
  });

  it.each([
    ['import { x } from "@nortfox/ui";\nexport const y = x;', "no-restricted-imports"],
    ['import { x } from "@nortfox/engine";\nexport const y = x;', "no-restricted-imports"],
    ['import { x } from "@nortfox/contract";\nexport const y = x;', "no-restricted-imports"],
    ['import { x } from "../src/api/call.ts";\nexport const y = x;', "no-restricted-imports"],
    ["export const x = new XMLHttpRequest();", "no-restricted-globals"],
    ['export const x = new WebSocket("wss://localhost");', "no-restricted-globals"],
  ])("refuses %s", async (code, rule) => {
    expect(await rulesHit(SPEC, code)).toContain(rule);
  });

  it("holds the tests of its helpers, which run in Node, to the same rules (#160)", async () => {
    const HELPER_TEST = "apps/web/e2e/support/probe.test.ts";
    expect(await rulesHit(HELPER_TEST, 'import { createHmac } from "node:crypto";\nimport { expect, it } from "vitest";\nit("signs", () => { expect(createHmac("sha1", "k").digest("hex")).toHaveLength(40); });')).toEqual([]);
    expect(await rulesHit(HELPER_TEST, "export const x = new XMLHttpRequest();")).toContain("no-restricted-globals");
    expect(await rulesHit(HELPER_TEST, 'import { x } from "@nortfox/ui";\nexport const y = x;')).toContain("no-restricted-imports");
    expect(await rulesHit(HELPER_TEST, 'import { x } from "../../src/api/call.ts";\nexport const y = x;')).toContain("no-restricted-imports");
  });

  it("leaves apps/web/src every rule of its own", async () => {
    expect(await rulesHit("apps/web/src/probe.ts", 'void fetch("/v1/session");')).toContain("no-restricted-globals");
    expect(await rulesHit("apps/web/test/probe.ts", 'void fetch("/v1/session");')).toContain("no-restricted-globals");
  });
});

describe("the browsers that the web app supports (#169)", () => {
  const RULE = "nortfox/browser-target";
  /** The sources that reach the browser's bundle: the web app's, packages/ui's and packages/i18n's, the engine's and the client's, which they import. */
  const SOURCES = [
    "apps/web/src/probe.tsx",
    "apps/web/src/probe.jsx",
    "packages/ui/src/probe.tsx",
    "packages/ui/src/probe.jsx",
    "packages/i18n/src/probe.ts",
    "packages/engine/src/probe.ts",
    "packages/client/src/probe.ts",
  ];

  /** The messages of the rule that `code` gets in a file at `path`, with the config's target or another. */
  async function lateHits(path: string, code: string, linter: ESLint = eslint): Promise<string[]> {
    const [result] = await linter.lintText(code, { filePath: path });
    return (result?.messages ?? []).filter((message) => message.ruleId === RULE).map((message) => message.message);
  }

  /** The .jsx form of a probe: the same code without its types. */
  const jsx = (path: string, code: string): string => (path.endsWith(".jsx") ? code.replaceAll(": string", "").replaceAll(": number[]", "").replaceAll(": Set<number>", "") : code);

  it.each([
    // URL.parse came in Chrome 126, Safari 18 and Firefox 126 (#146 replaced it).
    ["URL.parse", "export const read = (text: string) => URL.parse(text);", "URL.parse"],
    ["URL.parse of the global object", "export const read = (text: string) => window.URL.parse(text);", "URL.parse"],
    ["URL.parse by a string's key", 'export const read = (text: string) => URL["parse"](text);', "URL.parse"],
    ["URL.parse with ?.", "export const read = (text: string) => URL?.parse(text);", "URL.parse"],
    ["URL.parse by a destructuring", "export const read = (text: string) => { const { parse } = URL; return parse(text); };", "URL.parse"],
    ["URL.canParse", "export const ok = (text: string) => URL.canParse(text);", "URL.canParse"],
    // Object.groupBy and Promise.withResolvers are ES2024, which the type check's lib takes, but Chrome has them from 117 and 119, Safari from 17.4.
    ["Object.groupBy", "export const byEven = (all: number[]) => Object.groupBy(all, (n) => String(n % 2));", "Object.groupBy"],
    ["Promise.withResolvers", "export const later = () => Promise.withResolvers();", "Promise.withResolvers"],
    ["Promise.try", "export const later = () => Promise.try(() => 1);", "Promise.try"],
    // A Set's union came in Chrome 122, Safari 17 and Firefox 127: a method, read by its name on any value.
    ["a Set's union", "export const all = (a: Set<number>, b: Set<number>) => a.union(b);", ".union"],
    ["a Set's union with ?.", "export const all = (a: Set<number>, b: Set<number>) => a?.union(b);", ".union"],
    ["the Iterator global", "export const from = (all: number[]) => Iterator.from(all);", "Iterator"],
    ["Temporal through the global object", "export const now = () => globalThis.Temporal.Now.instant();", "Temporal"],
    ["Intl.DurationFormat", 'export const format = () => new Intl.DurationFormat("sv");', "Intl.DurationFormat"],
    // An Iterator's take, drop and toArray came with Iterator: no older built-in has these names.
    ["an Iterator's toArray", "export const all = (seen: Set<number>) => seen.values().toArray();", ".toArray"],
    ["an Iterator's take", "export const first = (seen: Set<number>) => seen.values().take(2);", ".take"],
    ["an Iterator's drop", "export const rest = (seen: Set<number>) => seen.values().drop(1);", ".drop"],
    // A regular expression's v flag came in Chrome 112 and Safari 17, and nothing lowers it.
    ["the v flag of a regular expression", String.raw`export const letters = (text: string) => /^[\p{L}--[a-z]]+$/v.test(text);`, "The v flag of a regular expression"],
    ["the v flag of new RegExp", String.raw`export const letters = (text: string) => new RegExp("^[\\p{L}--[a-z]]+$", "v").test(text);`, "The v flag of a regular expression"],
    ["the v flag of RegExp called", String.raw`export const letters = (text: string) => RegExp("^[\\p{L}--[a-z]]+$", ${"`gv`"}).test(text);`, "The v flag of a regular expression"],
    ["the v flag of the global object's RegExp", String.raw`export const letters = (text: string) => new window.RegExp("^[\\p{L}--[a-z]]+$", "v").test(text);`, "The v flag of a regular expression"],
  ])("refuses %s", async (_name, code, name) => {
    for (const path of SOURCES) {
      const found = await lateHits(path, jsx(path, code));
      expect(found.some((message) => message.startsWith(`${name} is newer than the browsers that the web app supports`)), `${path}: ${JSON.stringify(found)}`).toBe(true);
    }
  });

  it.each([
    // A cast is how code gets past the type check's lib, which refuses a bare Promise.try.
    ["URL.parse through as", "export const read = (text: string) => (URL as typeof URL).parse(text);", "URL.parse"],
    ["URL.parse through !", "export const read = (text: string) => URL!.parse(text);", "URL.parse"],
    ["URL.parse through satisfies", "export const read = (text: string) => (URL satisfies typeof URL).parse(text);", "URL.parse"],
    ["Promise.try through a cast", "export const later = () => (Promise as unknown as { try: (f: () => number) => unknown }).try(() => 1);", "Promise.try"],
    ["URL.parse by a destructuring through as", "export const read = (text: string) => { const { parse } = URL as typeof URL; return parse(text); };", "URL.parse"],
    ["Temporal through a cast of the global object", "export const now = () => (globalThis as unknown as { Temporal: { Now: { instant(): unknown } } }).Temporal.Now.instant();", "Temporal"],
    ["URL.parse through a cast of the global object's URL", "export const read = (text: string) => (window.URL as typeof URL).parse(text);", "URL.parse"],
    ["URL.parse through ?. and a cast of the global object's URL", "export const read = (text: string) => (window?.URL as typeof URL).parse(text);", "URL.parse"],
    // A declare line, which the build drops, leaves the browser's own global.
    ["URL.parse of a declared URL", "declare const URL: { parse(t: string): unknown };\nexport const read = (t: string): unknown => URL.parse(t);", "URL.parse"],
    ["Temporal of a declared Temporal", "declare const Temporal: { Now: { instant(): unknown } };\nexport const now = (): unknown => Temporal.Now.instant();", "Temporal"],
  ])("refuses %s, where TypeScript is written", async (_name, code, name) => {
    for (const path of SOURCES.filter((source) => !source.endsWith(".jsx"))) {
      const found = await lateHits(path, code);
      expect(found.some((message) => message.startsWith(`${name} is newer than the browsers that the web app supports`)), `${path}: ${JSON.stringify(found)}`).toBe(true);
    }
  });

  it("says which browsers lack it, and from which version they have it", async () => {
    expect(await lateHits("apps/web/src/probe.tsx", "export const read = (text: string) => URL.parse(text);")).toEqual([
      "URL.parse is newer than the browsers that the web app supports, Chrome and Edge 111, Safari 16.4 and Firefox 128 and later (deploy/README.md, The browsers): " +
        "Chrome has it from 126, Edge from 126 and Safari from 18. Write it with what each of them has.",
    ]);
    expect(await lateHits("apps/web/src/probe.tsx", "export const sure = (error: unknown) => Error.isError(error);")).toEqual([
      "Error.isError is newer than the browsers that the web app supports, Chrome and Edge 111, Safari 16.4 and Firefox 128 and later (deploy/README.md, The browsers): " +
        "Chrome has it from 134, Edge from 134, Safari has none yet and Firefox from 138. Write it with what each of them has.",
    ]);
    expect(await lateHits("apps/web/src/probe.tsx", "export const any = (text: string) => /[\\w--_]/v.test(text);")).toEqual([
      "The v flag of a regular expression is newer than the browsers that the web app supports, Chrome and Edge 111, Safari 16.4 and Firefox 128 and later (deploy/README.md, The browsers): " +
        "Chrome has it from 112, Edge from 112 and Safari from 17. Write it with what each of them has.",
    ]);
  });

  it.each([
    // toSorted came in Chrome 110, Safari 16 and Firefox 115, and Intl.Segmenter in Firefox 125: inside the target.
    ["toSorted", "export const sorted = (all: number[]) => all.toSorted((a, b) => a - b);"],
    ["Intl.Segmenter", 'export const letters = (text: string) => [...new Intl.Segmenter("sv", { granularity: "grapheme" }).segment(text)].length;'],
    ["the URL constructor", "export const read = (text: string) => new URL(text);"],
    ["a string's replace and a Set's has", "export const tidy = (text: string, seen: Set<number>) => (seen.has(1) ? text.replace(\"-\", \"\") : text);"],
    ["a parse of another value", "const URLs = { parse: (text: string) => text };\nexport const read = (text: string) => URLs.parse(text);"],
    ["a local of a late global's name", "export const read = (text: string) => { const URL = { parse: (t: string) => t }; return URL.parse(text); };"],
    ["a union read and not called", "export const has = (shape: { union?: unknown }) => shape.union !== undefined;"],
    // A string's isWellFormed and toWellFormed came in Chrome and Edge 111 and Safari 16.4: exactly at the target.
    ["a string's isWellFormed and toWellFormed", "export const tidy = (text: string) => (text.isWellFormed() ? text : text.toWellFormed());"],
    ["a regular expression with the u flag, and flags that lint cannot read", String.raw`export const letters = (text: string, flags: string) => /^\p{L}+$/u.test(text) && new RegExp("^a$", flags).test(text);`],
    ["a local RegExp's v", 'export const make = (text: string) => { const RegExp = (t: string, f: string) => t + f; return RegExp(text, "v"); };'],
  ])("lets %s through", async (_name, code) => {
    for (const path of SOURCES) {
      expect(await lateHits(path, jsx(path, code)), path).toEqual([]);
    }
  });

  it.each([
    // A name in a type is no value that the bundle calls.
    ["an Iterator in a type", "export const first = (it: Iterator<number>): number => it.next().value;"],
    ["an AsyncDisposableStack in a type", "export let stack: AsyncDisposableStack | undefined;"],
  ])("lets %s through, where TypeScript is written", async (_name, code) => {
    for (const path of SOURCES.filter((source) => !source.endsWith(".jsx"))) {
      expect(await lateHits(path, code), path).toEqual([]);
    }
  });

  it("leaves the tests, which run in Chromium or in Node, alone", async () => {
    for (const path of [
      "apps/web/src/probe.browser.test.tsx",
      "packages/ui/src/probe.browser.test.tsx",
      "packages/ui/src/probe.test.ts",
      "packages/i18n/src/probe.test.ts",
      "packages/engine/src/probe.test.ts",
      "packages/client/src/probe.test.ts",
      "apps/web/test/probe.ts",
      "apps/server/src/probe.ts",
    ]) {
      expect(await lateHits(path, "export const read = (text: string) => URL.parse(text);"), path).toEqual([]);
    }
  });

  it("reads the target: Vite's default before #169, Firefox 114, lacks toSorted and Intl.Segmenter", async () => {
    const older = new ESLint({
      cwd: ROOT,
      overrideConfig: [tseslint.configs.disableTypeChecked, { files: ["**/*.tsx"], rules: { [RULE]: ["error", { chrome: 111, edge: 111, safari: 16.4, firefox: 114 }] } }],
    });
    expect(await lateHits("apps/web/src/probe.tsx", "export const sorted = (all: number[]) => all.toSorted((a, b) => a - b);", older)).toEqual([
      ".toSorted is newer than the browsers that the web app supports, Chrome and Edge 111, Safari 16.4 and Firefox 114 and later (deploy/README.md, The browsers): " +
        "Firefox has it from 115. Write it with what each of them has.",
    ]);
    expect(await lateHits("apps/web/src/probe.tsx", 'export const parts = () => new Intl.Segmenter("sv");', older)).toHaveLength(1);
  });

  it("is the target that the build takes and that deploy/README.md gives", () => {
    const text = (file: string): string => readFileSync(join(ROOT, file), "utf8");
    const found = /^const BROWSERS = \{ chrome: (\d+), edge: (\d+), safari: ([\d.]+), firefox: (\d+) \};$/m.exec(text("eslint.config.js"));
    expect(found, 'eslint.config.js has no line "const BROWSERS = { chrome: ..., edge: ..., safari: ..., firefox: ... };".').not.toBeNull();
    const [, chrome, edge, safari, firefox] = found ?? [];
    expect([chrome, edge, safari, firefox]).toEqual(["111", "111", "16.4", "128"]);
    expect(text("apps/web/vite.config.ts")).toContain(`target: ["chrome${String(chrome)}", "edge${String(edge)}", "safari${String(safari)}", "firefox${String(firefox)}"],`);
    expect(text("deploy/README.md")).toContain(`The web app supports Chrome and Edge ${String(chrome)} and later, Safari ${String(safari)} and later, and Firefox ${String(firefox)} and later.`);
  });
});
