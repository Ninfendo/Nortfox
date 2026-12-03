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
