// SPDX-License-Identifier: AGPL-3.0-only

// The fields of the pages outside the frame and of the profile pages
// (docs/design/rules.md, section 3; issue #148, Phone width and keyboard):
// each tells the browser what it holds, takes a paste, and has a name only
// when the form gives it one. The password shows and hides, and the code
// keeps six digits whatever is typed or pasted. The values are made up.

import { afterEach, describe, expect, it } from "vitest";
import { sv, translator, message } from "@nortfox/i18n";
import { useState, type ReactNode } from "react";
import { page, userEvent } from "vitest/browser";
import { renderInLanguage } from "../../test/texts.tsx";
import { CodeField, EmailField, PasswordField, TextField } from "./fields.tsx";

const { t } = translator("sv", sv);

/** The field that a test shows, with its value kept as a form keeps it, beside a text area that the test copies from. */
function Kept({ children }: { readonly children: (value: string, onChange: (value: string) => void) => ReactNode }) {
  const [value, setValue] = useState("");
  return (
    <>
      <textarea aria-label="Utklipp" />
      {children(value, setValue)}
    </>
  );
}

const input = (label: string) => page.getByLabelText(label, { exact: true });

/** Copies `text` from the text area, and pastes it into the field with the browser's own keys. */
async function paste(text: string, label: string): Promise<void> {
  const from = input("Utklipp");
  await from.fill(text);
  (from.element() as HTMLTextAreaElement).select();
  await userEvent.copy();
  await input(label).click();
  await userEvent.paste();
}

const PASSWORD = "Ett påhittat lösenord, 12+";

afterEach(() => {
  document.documentElement.lang = "sv";
});

describe("the password field", () => {
  const show = () => renderInLanguage("sv", <Kept>{(value, onChange) => <PasswordField label="Lösenord" autoComplete="current-password" value={value} onChange={onChange} />}</Kept>);

  it("the password's toggle shows and hides with aria-pressed", async () => {
    await show();
    await input("Lösenord").fill(PASSWORD);
    const toggle = page.getByRole("button", { name: t("login.show-password"), exact: true });
    await expect.element(input("Lösenord")).toHaveAttribute("type", "password");
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect.element(input("Lösenord")).toHaveAttribute("type", "text");
    await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
    await toggle.click();
    await expect.element(input("Lösenord")).toHaveAttribute("type", "password");
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
    await expect.element(input("Lösenord")).toHaveValue(PASSWORD);
  });

  it("paste works in the password and the code field: a password whole, with its spaces", async () => {
    await show();
    await paste(PASSWORD, "Lösenord");
    await expect.element(input("Lösenord")).toHaveValue(PASSWORD);
  });

  it.each(["current-password", "new-password"] as const)("inputmode and autocomplete: %s, with no spell checker, which could send the text to a server", async (autoComplete) => {
    await renderInLanguage("sv", <PasswordField label="Lösenord" autoComplete={autoComplete} value="" onChange={() => undefined} />);
    await expect.element(input("Lösenord")).toHaveAttribute("autocomplete", autoComplete);
    await expect.element(input("Lösenord")).toHaveAttribute("spellcheck", "false");
    await expect.element(input("Lösenord")).not.toHaveAttribute("inputmode");
  });
});

describe("the code field", () => {
  const show = () => renderInLanguage("sv", <Kept>{(value, onChange) => <CodeField label="Kod" value={value} onChange={onChange} />}</Kept>);

  it.each([
    ["123456", "123456"],
    ["123 456", "123456"],
    ["Koden är 123-456.", "123456"],
    ["1234567", "123456"],
  ])("a pasted whole code: %s", async (text, kept) => {
    await show();
    await paste(text, "Kod");
    await expect.element(input("Kod")).toHaveValue(kept);
  });

  it("other characters dropped as typed", async () => {
    await show();
    await input("Kod").click();
    await userEvent.keyboard("1a2 3-4x");
    await expect.element(input("Kod")).toHaveValue("1234");
    await userEvent.keyboard("567");
    await expect.element(input("Kod")).toHaveValue("123456");
  });

  it("inputmode and autocomplete: a one-time code, on the digits' keyboard", async () => {
    await show();
    await expect.element(input("Kod")).toHaveAttribute("autocomplete", "one-time-code");
    await expect.element(input("Kod")).toHaveAttribute("inputmode", "numeric");
    await expect.element(input("Kod")).toHaveAttribute("spellcheck", "false");
  });
});

describe("the text fields", () => {
  it("inputmode and autocomplete: an address in a text field with an address's keyboard, never type=email, and any other as the form says", async () => {
    await renderInLanguage(
      "sv",
      <>
        <EmailField label="E-post" value="" onChange={() => undefined} />
        <TextField label="Mobil" type="tel" autoComplete="tel" inputMode="tel" value="" onChange={() => undefined} />
        <TextField label="Fritext" value="" onChange={() => undefined} />
      </>,
    );
    await expect.element(input("E-post")).toHaveAttribute("type", "text");
    await expect.element(input("E-post")).toHaveAttribute("autocomplete", "email");
    await expect.element(input("E-post")).toHaveAttribute("inputmode", "email");
    await expect.element(input("E-post")).toHaveAttribute("autocapitalize", "none");
    await expect.element(input("Mobil")).toHaveAttribute("type", "tel");
    await expect.element(input("Mobil")).toHaveAttribute("autocomplete", "tel");
    await expect.element(input("Mobil")).toHaveAttribute("inputmode", "tel");
    await expect.element(input("Fritext")).not.toHaveAttribute("autocomplete");
  });

  it("an error takes the hint's place, as the field's description, with aria-invalid", async () => {
    const field = (error?: ReturnType<typeof message>) => <TextField label="Fritext" value="" onChange={() => undefined} hint="Högst 100 tecken." error={error} />;
    const shown = await renderInLanguage("sv", field());
    await expect.element(input("Fritext")).toHaveAccessibleDescription("Högst 100 tecken.");
    await expect.element(input("Fritext")).toHaveAttribute("aria-invalid", "false");
    await shown.unmount();
    await renderInLanguage("sv", field(message("login.password-missing")));
    await expect.element(input("Fritext")).toHaveAccessibleDescription(t("login.password-missing"));
    await expect.element(input("Fritext")).toHaveAttribute("aria-invalid", "true");
    expect(page.getByText("Högst 100 tecken.").elements()).toEqual([]);
  });
});

describe("a field's name", () => {
  it("a field has a name only when it is given one", async () => {
    const nothing = () => undefined;
    await renderInLanguage(
      "sv",
      <>
        <TextField label="Text" name="identifier" value="" onChange={nothing} />
        <PasswordField label="Lösenord" name="password" autoComplete="current-password" value="" onChange={nothing} />
        <CodeField label="Kod" name="code" value="" onChange={nothing} />
        <EmailField label="E-post" name="email" value="" onChange={nothing} />
        <TextField label="Text utan" value="" onChange={nothing} />
        <PasswordField label="Lösenord utan" autoComplete="new-password" value="" onChange={nothing} />
        <CodeField label="Kod utan" value="" onChange={nothing} />
        <EmailField label="E-post utan" value="" onChange={nothing} />
      </>,
    );
    await expect.element(input("Text")).toBeVisible();
    for (const [label, name] of [
      ["Text", "identifier"],
      ["Lösenord", "password"],
      ["Kod", "code"],
      ["E-post", "email"],
    ] as const) {
      expect(input(label).element().getAttribute("name"), label).toBe(name);
      expect(input(`${label} utan`).element().hasAttribute("name"), `${label} utan`).toBe(false);
    }
  });
});
