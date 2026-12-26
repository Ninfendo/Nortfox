// SPDX-License-Identifier: AGPL-3.0-only

// The link to an address that the operator has set (issue #245;
// docs/design/rules.md, section 7): its words, the icon that no screen
// reader reads, and in its name that it opens in a new tab, in the page's
// language. The new tab gets no opener and no address of this page. An
// address that is not whole https is no link at all, whatever the answer
// holds. The addresses are made up.

import { sv } from "@nortfox/i18n";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { renderInLanguage } from "../../test/texts.tsx";
import { OperatorLink } from "./operator-link.tsx";

const ADDRESS = "https://operator.example/integritet?version=2#mejl";
const WORDS = sv["outside.privacy-notice"];
const BEFORE = sv["outside.skip"];

afterEach(() => {
  document.documentElement.lang = "sv";
});

describe("OperatorLink", () => {
  it.each([
    ["sv", "Integritetsmeddelande", "Integritetsmeddelande öppnas i en ny flik"],
    ["en", "Privacy notice", "Privacy notice opens in a new tab"],
  ] as const)("its name holds its words and that it opens in a new tab, and the icon has no name: in %s", async (language, words, name) => {
    await renderInLanguage(language, <OperatorLink address={ADDRESS}>{words}</OperatorLink>);
    const link = page.getByRole("link");
    await expect.element(link).toHaveAccessibleName(name);
    const icon = link.element().querySelector("svg");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    expect(icon?.getBoundingClientRect().width).toBe(16);
    // The eye sees the words, then the icon, and not that a new tab opens, which the icon says.
    const seen = page.getByText(words, { exact: true }).element().getBoundingClientRect();
    expect(seen.right).toBeLessThanOrEqual(icon?.getBoundingClientRect().left ?? 0);
    const hidden = [...link.element().querySelectorAll("span")].find((one) => one.textContent !== words);
    expect(hidden?.getBoundingClientRect().width).toBeLessThanOrEqual(1);
  });

  it("opens the whole address in a new tab, which gets no opener and no address of this page", async () => {
    await renderInLanguage("sv", <OperatorLink address={ADDRESS}>{WORDS}</OperatorLink>);
    const link = page.getByRole("link");
    await expect.element(link).toHaveAttribute("href", ADDRESS);
    await expect.element(link).toHaveAttribute("target", "_blank");
    await expect.element(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it.each([
    "http://operator.example/integritet",
    "javascript:alert(1)",
    " javascript:alert(1)",
    "data:text/html,x",
    "blob:https://operator.example/4b1d7e2a",
    "//operator.example/integritet",
    "/integritet",
    "operator.example",
    "mailto:drift@example.org",
    "",
  ])("an address that is not https is no link and no text: %s", async (address) => {
    const shown = await renderInLanguage(
      "sv",
      <>
        <p>{BEFORE}</p>
        <OperatorLink address={address}>{WORDS}</OperatorLink>
      </>,
    );
    await expect.element(page.getByText(BEFORE)).toBeVisible();
    expect(shown.container.querySelector("a")).toBeNull();
    expect(shown.container.textContent).toBe(BEFORE);
  });
});
