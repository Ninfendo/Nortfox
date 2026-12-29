// SPDX-License-Identifier: AGPL-3.0-only

// The fields of the pages outside the frame and of the profile pages
// (docs/design/rules.md, section 3; issue #148, Phone width and keyboard):
// each tells the browser what it holds, takes a paste, and has a name only
// when the form gives it one. The password shows and hides, and the code
// keeps six digits whatever is typed or pasted. The values are made up.

import { message, sv, translator } from "@nortfox/i18n";
import { StrictMode, useState, type ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { takeClipboard } from "../../test/clipboard.ts";
import { renderInLanguage } from "../../test/texts.tsx";
import { CodeField, EmailField, PasswordField, TextField } from "./fields.tsx";
import type { Said } from "./said.ts";

// The labels come from the catalogue, as a page's do. A test needs some text for its text area and its hint, not a particular one.
const { t } = translator("sv", sv);
const CLIPBOARD = t("outside.skip");
const TEXT = t("login.identifier");
const PASSWORD = t("login.password");
const CODE = t("login.code");
const EMAIL = t("recovery.email");
const MOBILE = t("recovery.new-mobile");
const HINT = t("recovery.intro");
const WRITTEN = t("recovery.email-missing");
const AGAIN = t("outside.retry");

/** The field that a test shows, with its value kept as a form keeps it, beside a text area that the test copies from. */
function Kept({ children }: { readonly children: (value: string, onChange: (value: string) => void) => ReactNode }) {
  const [value, setValue] = useState("");
  return (
    <>
      <textarea aria-label={CLIPBOARD} />
      {children(value, setValue)}
    </>
  );
}

/** The same field, which each press on a button beside it draws again. */
function DrawnAgain({ children }: { readonly children: (value: string, onChange: (value: string) => void) => ReactNode }) {
  const [, setDrawn] = useState(0);
  return (
    <>
      <Kept>{children}</Kept>
      <button
        type="button"
        onClick={() => {
          setDrawn((drawn) => drawn + 1);
        }}
      >
        {AGAIN}
      </button>
    </>
  );
}

const input = (label: string) => page.getByLabelText(label, { exact: true });

/** Copies `text` from the text area, and pastes it into the field with the browser's own keys. Once in a test (clipboard.ts). */
async function paste(text: string, label: string): Promise<void> {
  const from = input(CLIPBOARD);
  await from.fill(text);
  (from.element() as HTMLTextAreaElement).select();
  await takeClipboard();
  await userEvent.copy();
  await input(label).click();
  await userEvent.paste();
}

const TYPED = "Ett påhittat lösenord, 12+";

afterEach(() => {
  document.documentElement.lang = "sv";
});

describe("the password field", () => {
  const show = () => renderInLanguage("sv", <Kept>{(value, onChange) => <PasswordField label={PASSWORD} autoComplete="current-password" value={value} onChange={onChange} />}</Kept>);

  it("the password's toggle shows and hides with aria-pressed", async () => {
    await show();
    await input(PASSWORD).fill(TYPED);
    const toggle = page.getByRole("button", { name: t("login.show-password"), exact: true });
    await expect.element(input(PASSWORD)).toHaveAttribute("type", "password");
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect.element(input(PASSWORD)).toHaveAttribute("type", "text");
    await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
    await toggle.click();
    await expect.element(input(PASSWORD)).toHaveAttribute("type", "password");
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
    await expect.element(input(PASSWORD)).toHaveValue(TYPED);
  });

  it("paste works in the password and the code field: a password whole, with its spaces", async () => {
    await show();
    await paste(TYPED, PASSWORD);
    await expect.element(input(PASSWORD)).toHaveValue(TYPED);
  });

  it.each(["current-password", "new-password"] as const)("inputmode and autocomplete: %s, with no spell checker, which could send the text to a server", async (autoComplete) => {
    await renderInLanguage("sv", <PasswordField label={PASSWORD} autoComplete={autoComplete} value="" onChange={() => undefined} />);
    await expect.element(input(PASSWORD)).toHaveAttribute("autocomplete", autoComplete);
    await expect.element(input(PASSWORD)).toHaveAttribute("spellcheck", "false");
    await expect.element(input(PASSWORD)).not.toHaveAttribute("inputmode");
  });

  it.each(["current-password", "new-password"] as const)("says autocomplete=off while it shows its password, so the browser writes no copy of it to disk, and %s again once it hides it", async (autoComplete) => {
    await renderInLanguage("sv", <PasswordField label={PASSWORD} autoComplete={autoComplete} value={TYPED} onChange={() => undefined} />);
    const toggle = page.getByRole("button", { name: t("login.show-password"), exact: true });
    const now = () => ["type", "autocomplete"].map((name) => input(PASSWORD).element().getAttribute(name));
    // Each look that the field has, since the browser may write what it holds at any moment.
    const had = [now()];
    const watcher = new MutationObserver(() => {
      had.push(now());
    });
    watcher.observe(input(PASSWORD).element(), { attributeFilter: ["type", "autocomplete"] });
    await toggle.click();
    await expect.element(input(PASSWORD)).toHaveAttribute("type", "text");
    await toggle.click();
    await expect.element(input(PASSWORD)).toHaveAttribute("type", "password");
    watcher.disconnect();
    expect(had).toEqual([["password", autoComplete], ["text", "off"], ["password", autoComplete]]);
  });
});

describe("a phone's keyboard", () => {
  /** What the field tells it, which else begins the text with a capital, and puts words that it knows in the place of others. */
  const told = (label: string) => ["autocapitalize", "autocorrect"].map((name) => input(label).element().getAttribute(name));

  it.each(["current-password", "new-password"] as const)("leaves a password as it is typed, also while the field shows it: %s", async (autoComplete) => {
    await renderInLanguage("sv", <PasswordField label={PASSWORD} autoComplete={autoComplete} value={TYPED} onChange={() => undefined} />);
    expect(told(PASSWORD)).toEqual(["none", "off"]);
    await page.getByRole("button", { name: t("login.show-password"), exact: true }).click();
    await expect.element(input(PASSWORD)).toHaveAttribute("type", "text");
    expect(told(PASSWORD)).toEqual(["none", "off"]);
  });

  it("leaves an address and a secret as they are typed, and helps with any other text", async () => {
    await renderInLanguage(
      "sv",
      <>
        <EmailField label={EMAIL} value="" onChange={() => undefined} />
        <TextField label={CODE} secret spellCheck={false} value="" onChange={() => undefined} />
        <TextField label={TEXT} value="" onChange={() => undefined} />
      </>,
    );
    expect(told(EMAIL)).toEqual(["none", "off"]);
    expect(told(CODE)).toEqual([null, "off"]);
    expect(told(TEXT)).toEqual([null, null]);
  });
});

describe("the code field", () => {
  const show = () => renderInLanguage("sv", <Kept>{(value, onChange) => <CodeField label={CODE} value={value} onChange={onChange} />}</Kept>);

  it.each([
    ["123456", "123456"],
    ["123 456", "123456"],
    ["Koden är 123-456.", "123456"],
    ["1234567", "123456"],
  ])("a pasted whole code: %s", async (text, kept) => {
    await show();
    await paste(text, CODE);
    await expect.element(input(CODE)).toHaveValue(kept);
  });

  it("other characters dropped as typed", async () => {
    await show();
    await input(CODE).click();
    await userEvent.keyboard("1a2 3-4x");
    await expect.element(input(CODE)).toHaveValue("1234");
    await userEvent.keyboard("567");
    await expect.element(input(CODE)).toHaveValue("123456");
  });

  it("inputmode and autocomplete: a one-time code, on the digits' keyboard", async () => {
    await show();
    await expect.element(input(CODE)).toHaveAttribute("autocomplete", "one-time-code");
    await expect.element(input(CODE)).toHaveAttribute("inputmode", "numeric");
    await expect.element(input(CODE)).toHaveAttribute("spellcheck", "false");
  });
});

describe("the text fields", () => {
  it("inputmode and autocomplete: an address in a text field with an address's keyboard, never type=email, and any other as the form says", async () => {
    await renderInLanguage(
      "sv",
      <>
        <EmailField label={EMAIL} value="" onChange={() => undefined} />
        <TextField label={MOBILE} type="tel" autoComplete="tel" inputMode="tel" value="" onChange={() => undefined} />
        <TextField label={TEXT} value="" onChange={() => undefined} />
      </>,
    );
    await expect.element(input(EMAIL)).toHaveAttribute("type", "text");
    await expect.element(input(EMAIL)).toHaveAttribute("autocomplete", "email");
    await expect.element(input(EMAIL)).toHaveAttribute("inputmode", "email");
    await expect.element(input(EMAIL)).toHaveAttribute("autocapitalize", "none");
    await expect.element(input(MOBILE)).toHaveAttribute("type", "tel");
    await expect.element(input(MOBILE)).toHaveAttribute("autocomplete", "tel");
    await expect.element(input(MOBILE)).toHaveAttribute("inputmode", "tel");
    await expect.element(input(TEXT)).not.toHaveAttribute("autocomplete");
  });

  it("an error takes the hint's place, as the field's description, with aria-invalid", async () => {
    const field = (error?: Said | string) => <TextField label={TEXT} value="" onChange={() => undefined} hint={HINT} error={error} />;
    const shown = await renderInLanguage("sv", field());
    await expect.element(input(TEXT)).toHaveAccessibleDescription(HINT);
    await expect.element(input(TEXT)).toHaveAttribute("aria-invalid", "false");
    await shown.unmount();
    const missing = await renderInLanguage("sv", field(message("login.password-missing")));
    await expect.element(input(TEXT)).toHaveAccessibleDescription(t("login.password-missing"));
    await expect.element(input(TEXT)).toHaveAttribute("aria-invalid", "true");
    expect(page.getByText(HINT).elements()).toEqual([]);
    // A page under /me writes it itself, since its words are not the first file's.
    await missing.unmount();
    await renderInLanguage("sv", field(WRITTEN));
    await expect.element(input(TEXT)).toHaveAccessibleDescription(WRITTEN);
    await expect.element(page.getByRole("alert")).toHaveTextContent(WRITTEN);
  });
});

describe("a secret's field", () => {
  const SECRET = "417305";

  it.each<readonly [string, string, (value: string, onChange: (value: string) => void) => ReactNode]>([
    ["a password", PASSWORD, (value, onChange) => <PasswordField label={PASSWORD} autoComplete="new-password" value={value} onChange={onChange} />],
    ["a one-time code", CODE, (value, onChange) => <CodeField label={CODE} value={value} onChange={onChange} />],
    ["a text that its form calls a secret", TEXT, (value, onChange) => <TextField label={TEXT} secret value={value} onChange={onChange} />],
  ])("%s stands in no attribute, so the page's HTML does not hold it: as it is typed, once its field is left, and when the page is drawn again", async (_, label, draws) => {
    await renderInLanguage("sv", <DrawnAgain>{draws}</DrawnAgain>);
    await userEvent.click(input(label));
    for (const digit of SECRET) {
      await userEvent.keyboard(digit);
      expect(document.documentElement.outerHTML).not.toMatch(/value="[^"]*4/u);
    }
    await userEvent.click(page.getByRole("button", { name: AGAIN, exact: true }));
    await expect.element(input(label)).toHaveValue(SECRET);
    expect(input(label).element().getAttribute("value") ?? "").toBe("");
    expect(document.documentElement.outerHTML).not.toContain(SECRET);
    // It can be edited, and emptied, as any other.
    await userEvent.click(input(label));
    await userEvent.keyboard("{End}{Backspace}");
    await expect.element(input(label)).toHaveValue(SECRET.slice(0, -1));
    await userEvent.fill(input(label), "");
    await expect.element(input(label)).toHaveValue("");
  });

  it("one that stands on the page with its value from the start has none in its attribute either", async () => {
    await renderInLanguage("sv", <CodeField label={CODE} value={SECRET} onChange={() => undefined} />);
    await expect.element(input(CODE)).toHaveValue(SECRET);
    expect(document.documentElement.outerHTML).not.toContain(SECRET);
  });

  it("holds nothing more once it has gone from the page, nor leads to what stood around it, such as a key: something may keep the field, as React keeps the last one that had the focus", async () => {
    const shown = await renderInLanguage(
      "sv",
      <>
        <PasswordField label={PASSWORD} autoComplete="current-password" value={SECRET} onChange={() => undefined} />
        <CodeField label={CODE} value={SECRET} onChange={() => undefined} />
        <TextField label={TEXT} value={SECRET} onChange={() => undefined} />
      </>,
    );
    const fields = [PASSWORD, CODE, TEXT].map((label) => input(label).element() as HTMLInputElement);
    const have = () => fields.map(({ value, parentElement }) => [value, parentElement !== null]);
    expect(have()).toEqual([[SECRET, true], [SECRET, true], [SECRET, true]]);
    await shown.unmount();
    // The last one holds no secret, and is left as it was.
    expect(have()).toEqual([["", false], ["", false], [SECRET, true]]);
  });

  it("keeps what it holds while it stays on the page, also in development, where React's StrictMode does once as the field comes what it does as the field goes", async () => {
    await renderInLanguage("sv", <StrictMode><CodeField label={CODE} value={SECRET} onChange={() => undefined} /></StrictMode>);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await expect.element(input(CODE)).toHaveValue(SECRET);
    await expect.element(input(CODE)).toBeVisible();
  });
});

describe("a field's name", () => {
  it("a field has a name only when it is given one", async () => {
    const nothing = () => undefined;
    await renderInLanguage(
      "sv",
      <>
        <TextField label={TEXT} name="identifier" value="" onChange={nothing} />
        <PasswordField label={PASSWORD} name="password" autoComplete="current-password" value="" onChange={nothing} />
        <CodeField label={CODE} name="code" value="" onChange={nothing} />
        <EmailField label={EMAIL} name="email" value="" onChange={nothing} />
        <TextField label={t("invitation.first-name")} value="" onChange={nothing} />
        <PasswordField label={t("reset.new-password")} autoComplete="new-password" value="" onChange={nothing} />
        <CodeField label={t("recovery.email-code")} value="" onChange={nothing} />
        <EmailField label={t("recovery.new-email")} value="" onChange={nothing} />
      </>,
    );
    await expect.element(input(TEXT)).toBeVisible();
    expect([TEXT, PASSWORD, CODE, EMAIL].map((label) => input(label).element().getAttribute("name"))).toEqual(["identifier", "password", "code", "email"]);
    const without = [t("invitation.first-name"), t("reset.new-password"), t("recovery.email-code"), t("recovery.new-email")];
    expect(without.map((label) => input(label).element().getAttribute("name"))).toEqual([null, null, null, null]);
  });
});
