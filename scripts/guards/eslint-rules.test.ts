// SPDX-License-Identifier: AGPL-3.0-only

// The lint rules that guard the architecture fail on a bad input: only the
// client calls the server, the engine stays pure, and each part imports only
// what docs/plan.md, section 3 allows.

import { ESLint } from "eslint";
import { fileURLToPath } from "node:url";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint({
  cwd: fileURLToPath(new URL("../..", import.meta.url)),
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

  const screens = ["apps/web/src/probe.tsx", "packages/ui/src/probe.tsx", "apps/web/src/probe.test.tsx"];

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
        "export function X({ dangerouslySetInnerHTML: html, ...rest }: { dangerouslySetInnerHTML?: unknown; id?: string }) {\n  void html;\n  return <p {...rest} />;\n}",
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
const SCREENS = ["apps/web/src/probe.tsx", "packages/ui/src/probe.tsx", "apps/web/src/probe.test.tsx"];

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
    expect(await messages("packages/ui/src/probe.tsx", 'import { CheckIcon } from "lucide-react";\nexport const x = CheckIcon;')).toEqual([]);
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

describe("no other way to the server from apps/web and packages/ui (issue #13, I2; plan 2.12)", () => {
  const PROBES = ["apps/web/src/probe.tsx", "packages/ui/src/probe.tsx"];
  const GUARDS = new Set(["no-restricted-syntax", "no-restricted-globals", "no-restricted-properties", "no-restricted-imports", "no-console", "nortfox/no-way-to-server"]);

  /** The rules of the guards that `code` breaks in a file at `path`. */
  async function guardsHit(path: string, code: string): Promise<string[]> {
    return (await rulesHit(path, code)).filter((rule) => GUARDS.has(rule));
  }

  it.each([
    ["fetch", 'void fetch("/v1/health");'],
    ["XMLHttpRequest", "export const x = new XMLHttpRequest();"],
    ["WebSocket", 'export const x = new WebSocket("wss://example.org");'],
    ["EventSource", 'export const x = new EventSource("/v1");'],
    ["sendBeacon", 'navigator.sendBeacon("/v1/x");'],
    ["fetchLater", 'void fetchLater("/v1/x");'],
    ["WebTransport", 'export const x = new WebTransport("https://example.org");'],
    ["RTCPeerConnection", "export const x = new RTCPeerConnection();"],
    ["Worker", 'export const x = new Worker("/w.js");'],
    ["SharedWorker", 'export const x = new SharedWorker("/w.js");'],
    ["navigator.serviceWorker", 'void navigator.serviceWorker.register("/sw.js");'],
    ["a service worker through the global object", 'void window.navigator.serviceWorker.register("/sw.js");'],
    ["navigation.navigate", 'navigation.navigate("/v1/me");'],
    ["top?.fetch", 'void top?.fetch("/v1/me");'],
    ["parent.fetch", 'void parent.fetch("/v1/me");'],
    ["frames.fetch", 'void frames.fetch("/v1/me");'],
    ["opener.location", 'export const x = opener.location;'],
    ["a fetch of a frame's window", 'export const go = (frame: HTMLIFrameElement) => frame.contentWindow?.fetch("/v1/me");'],
    ["a fetch of a value", "export const go = (w: Window) => w.fetch('/v1/me');"],
    ["fetch by a computed name", 'export const go = (w: Window) => w["fetch"]("/v1/me");'],
    ["location.assign", 'location.assign("/v1/me");'],
    ["location.replace", 'location.replace("/v1/me");'],
    ["location.reload", "location.reload();"],
    ["location.href =", 'location.href = "/v1/me";'],
    ["location =", 'location = "/v1/me";'],
    ["location.search =", 'location.search = "?x";'],
    ["window.location", 'export const x = window.location;'],
    ["document.location", 'export const x = document.location;'],
    ["window.open", 'window.open("/v1/me");'],
    ["open", 'open("/v1/me");'],
    ['import("/v1/me")', 'export const x = import("/v1/me");'],
    ["import of an address", 'export const x = import("https://example.org/x.js");'],
    ["import(name)", "export const load = (name: string) => import(name);"],
    ["new Image().src", 'new Image().src = "/v1/me";'],
    ["new Audio", 'export const x = new Audio("/x.mp3");'],
    ["document.createElement", 'export const x = document.createElement("img");'],
    ["innerHTML", 'export const set = (element: HTMLElement) => { element.innerHTML = "<img src=/v1/me>"; };'],
    ["outerHTML", 'export const set = (element: HTMLElement) => { element.outerHTML = "<img>"; };'],
    ["insertAdjacentHTML", 'export const set = (element: HTMLElement) => { element.insertAdjacentHTML("beforeend", "<img>"); };'],
    ["document.write", 'document.write("<img>");'],
    ["srcDoc", "export const x = <iframe srcDoc={''} />;"],
    ["url( in a style object", 'export const x = <div style={{ backgroundImage: "url(/v1/me)" }} />;'],
    ["url( in a template of a style object", "export const x = <div style={{ background: `url(${'/x'})` }} />;"],
    ["a JSX src from a variable", "export const show = (address: string) => <img src={address} alt='' />;"],
    ["a JSX src of the server", 'export const x = <img src="/v1/me" alt="" />;'],
    ["a JSX href from a variable", "export const show = (address: string) => <a href={address} />;"],
    ["a JSX srcSet from a variable", "export const show = (address: string) => <img srcSet={address} alt='' />;"],
    ["a JSX formAction from a variable", "export const show = (address: string) => <button formAction={address} />;"],
    ["a JSX poster from a variable", "export const show = (address: string) => <video poster={address} />;"],
    ["a form's action", 'export const x = <form action="/v1/auth/password" />;'],
    ["a form's action from a function", "export const x = <form action={() => undefined} />;"],
    ["React Router's <Form>", 'import { Form } from "react-router";\nexport const x = <Form method="post" />;'],
    ["a /v1 string", 'export const path = "/v1/me";'],
    ["an /mcp string in a call", 'export const go = (f: (path: string) => void) => { f("/mcp"); };'],
    ["a /.well-known template", "export const path = `/.well-known/${'x'}`;"],
    ["console.log", "console.log(1);"],
    ["the console through the global object", "globalThis.console.log(1);"],
    ["an import of the server", 'import { x } from "@nortfox/server";\nexport const y = x;'],
    ["an import of the contract", 'import { x } from "@nortfox/contract";\nexport const y = x;'],
  ])("refuses %s", async (_name, code) => {
    for (const path of PROBES) {
      expect(await guardsHit(path, code), `${path}: ${code}`).not.toEqual([]);
    }
  });

  it("refuses an import of the client in packages/ui, and lets the web app import it", async () => {
    const code = 'import { createClient } from "@nortfox/client";\nexport const x = createClient;';
    expect(await guardsHit("packages/ui/src/probe.tsx", code)).toContain("no-restricted-imports");
    expect(await guardsHit("apps/web/src/probe.tsx", 'import { ApiError } from "@nortfox/client";\nexport const x = ApiError;')).toEqual([]);
  });

  it("lets through what calls nothing: a route's address, a fragment, a literal image, an icon, a read of the address, a navigation inside the app", async () => {
    for (const code of [
      'export const x = <a href="#content" />;',
      'export const x = <img src="/favicon.svg" alt="" />;',
      'import { Link } from "react-router";\nexport const x = <Link to="/companies" />;',
      "export const x = location.pathname;",
      'export const path = "/login";',
      'export const x = import("./other.ts");',
      'export const x = import("react-router");',
      'export const x = <div style={{ color: "red" }} />;',
      "export const open = (dialog: { open: boolean }) => dialog.open;",
    ]) {
      for (const path of PROBES) {
        expect(await guardsHit(path, code), `${path}: ${code}`).toEqual([]);
      }
    }
  });

  it("holds the web app's tests and support to the network rules, as calls of the server", async () => {
    for (const path of ["apps/web/src/probe.browser.test.tsx", "apps/web/test/probe.ts", "packages/ui/src/probe.browser.test.tsx"]) {
      expect(await guardsHit(path, 'void fetch("/v1/me");'), path).not.toEqual([]);
      expect(await guardsHit(path, 'void top.fetch("/v1/me");'), path).not.toEqual([]);
    }
  });
});

describe("the named modules of plan 2.12, each with its one thing", () => {
  const RULE = "nortfox/no-way-to-server";

  /** Whether the browser guard refuses `code` in a file at `path`. */
  async function refused(path: string, code: string): Promise<boolean> {
    return (await rulesHit(path, code)).includes(RULE);
  }

  it.each([
    ["apps/web/src/api/client.ts", 'import { createClient } from "@nortfox/client";\nexport const client = createClient({ baseUrl: "" });'],
    ["apps/web/src/api/navigate.ts", 'export const go = (address: string) => { location.assign(address); };\nexport const to = location.assign.bind(location);'],
    ["apps/web/src/api/navigate.ts", 'import { OPERATION_MAP } from "@nortfox/client/operation-map";\nexport const x = OPERATION_MAP;'],
    ["apps/web/src/frame/menu.ts", 'import { OPERATION_MAP } from "@nortfox/client/operation-map";\nexport const x = OPERATION_MAP;'],
    ["apps/web/src/oauth/consent.tsx", 'import { leaveFor } from "../api/navigate.ts";\nexport const x = leaveFor;'],
    ["apps/web/src/app/chunk-reload.tsx", "export const reload = location.reload.bind(location);\nlocation.reload();"],
    ["packages/ui/src/theme/apply.ts", 'export const x = document.createElement("link");'],
    ["packages/ui/src/brands/logo.tsx", 'const ADDRESSES = { google: "/brand-logos/google.svg" };\nexport const Logo = () => <img src={ADDRESSES.google} alt="" />;'],
  ])("lets %s do its one thing", async (path, code) => {
    expect(await refused(path, code)).toBe(false);
  });

  it.each([
    ["the client", 'import { createClient } from "@nortfox/client";\nexport const client = createClient({ baseUrl: "" });'],
    ["the client under another name", 'import { createClient as make } from "@nortfox/client";\nexport const client = make({ baseUrl: "" });'],
    ["the client through a namespace", 'import * as api from "@nortfox/client";\nexport const client = api.createClient({ baseUrl: "" });'],
    ["a navigation", 'export const to = location.assign.bind(location);'],
    ["the operation map", 'import { OPERATION_MAP } from "@nortfox/client/operation-map";\nexport const x = OPERATION_MAP;'],
    ["the operation map, loaded later", 'export const x = import("@nortfox/client/operation-map");'],
    ["the way back to an MCP client", 'import { leaveFor } from "../api/navigate.ts";\nexport const x = leaveFor;'],
    ["the way back through a namespace", 'import * as navigate from "../api/navigate.ts";\nexport const x = navigate.leaveFor;'],
    ["a reload", "export const reload = location.reload.bind(location);"],
    ["a <link>", 'export const x = document.createElement("link");'],
    ["a src from a map", 'const ADDRESSES = { google: "/brand-logos/google.svg" };\nexport const Logo = () => <img src={ADDRESSES.google} alt="" />;'],
  ])("refuses %s in any other file", async (_name, code) => {
    for (const path of ["apps/web/src/probe.tsx", "apps/web/src/login/login-page.tsx", "packages/ui/src/probe.tsx"]) {
      expect(await refused(path, code), `${path}: ${code}`).toBe(true);
    }
  });

  it("holds each named module to every other rule", async () => {
    for (const path of ["apps/web/src/api/client.ts", "apps/web/src/api/navigate.ts", "apps/web/src/frame/menu.ts", "apps/web/src/oauth/consent.tsx", "apps/web/src/app/chunk-reload.tsx", "packages/ui/src/theme/apply.ts", "packages/ui/src/brands/logo.tsx"]) {
      expect(await refused(path, 'export const x = document.location;'), path).toBe(true);
      expect(await refused(path, 'location.href = "/v1/me";'), path).toBe(true);
      expect(await refused(path, 'export const x = "/v1/me";'), path).toBe(true);
    }
    expect(await refused("apps/web/src/api/navigate.ts", "location.reload();")).toBe(true);
    expect(await refused("apps/web/src/app/chunk-reload.tsx", 'location.assign("/x");')).toBe(true);
    expect(await refused("apps/web/src/api/client.ts", 'import { leaveFor } from "./navigate.ts";\nexport const x = leaveFor;')).toBe(true);
    expect(await refused("packages/ui/src/brands/logo.tsx", 'export const x = document.createElement("link");')).toBe(true);
    expect(await refused("packages/ui/src/brands/logo.tsx", "export const Go = (address: string) => <a href={address} />;")).toBe(true);
    expect(await refused("apps/web/src/api/navigate.ts", "export const Logo = (address: string) => <img src={address} alt='' />;")).toBe(false);
    expect(await refused("apps/web/src/api/navigate.tsx", "export const Logo = (address: string) => <img src={address} alt='' />;")).toBe(true);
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

  it("leaves apps/web/src every rule of its own", async () => {
    expect(await rulesHit("apps/web/src/probe.ts", 'void fetch("/v1/session");')).toContain("no-restricted-globals");
    expect(await rulesHit("apps/web/test/probe.ts", 'void fetch("/v1/session");')).toContain("no-restricted-globals");
  });
});
