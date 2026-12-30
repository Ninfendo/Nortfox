// SPDX-License-Identifier: AGPL-3.0-only

// How Data och integritet and the dialog of the deletion look (issue #148,
// X5 and X7; docs/design/screens/profile.md, section 4), in the states that
// the Playwright specs do not see on a server that runs: a read of the
// operator's links that failed, a try with no answer that tells, and the
// refusal that names a company, with a name as long as a company's may be.
// e2e/layout.spec.ts and e2e/a11y.spec.ts ask the same of the section and of
// the dialog as they first show.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { BANKID_SESSION, choosesBankId } from "../../../test/bankid-verification.ts";
import { setColourScheme } from "../../../test/colour-scheme.ts";
import { asksToDelete, confirm, deletes, deletionServer, lastAdministrator, said, showsDeletion, type DeletionServer } from "../../../test/deletion.ts";
import { expectAxeFindsNothing, expectNothingCut } from "../../../test/dialog-look.ts";
import { BOTH_LINKS, COMPANY, companiesPage, refusal } from "../../../test/fake-client.ts";
import { setDefaultFontSize } from "../../../test/font-size.ts";
import { drawn } from "../../../test/privacy-notice.ts";

const LONG_NAME = "Testbolaget Västerbottens Skogsmaskinsreparationer och Entreprenadtjänster i Norra Kustlandet AB";
const serverFailed = () => refusal(500, "internal-error", "Made-up detail.", { errorId: "0f1e2d3c-4b5a-4697-8877-665544332211" });

let server: DeletionServer;

beforeEach(async () => {
  await page.viewport(1280, 800);
  server = deletionServer(BANKID_SESSION);
  server.getOperatorLinks.mockResolvedValue(BOTH_LINKS);
  server.listCompanies.mockResolvedValue(companiesPage([{ ...COMPANY, name: LONG_NAME }]));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await setColourScheme("light");
  await setDefaultFontSize(16);
  await page.viewport(1280, 800);
});

/** The states, how the person comes to each, and the box that shows it. */
const STATES: readonly { readonly name: string; readonly comes: () => Promise<Element | null> }[] = [
  {
    name: "the section with the notice",
    comes: async () => {
      await showsDeletion(server.client());
      return document.querySelector("#content");
    },
  },
  {
    name: "the section whose read failed",
    comes: async () => {
      server.getOperatorLinks.mockRejectedValue(serverFailed());
      await showsDeletion(server.client());
      return document.querySelector("#content");
    },
  },
  {
    name: "the dialog with BankID chosen",
    comes: async () => {
      await showsDeletion(server.client());
      await asksToDelete();
      await choosesBankId();
      return page.getByRole("dialog").element();
    },
  },
  {
    name: "the dialog that does not know whether it is deleted",
    comes: async () => {
      server.deleteMe.mockRejectedValue(serverFailed());
      await refused();
      return page.getByRole("dialog").element();
    },
  },
  {
    name: "the dialog that names the company",
    comes: async () => {
      server.deleteMe.mockRejectedValue(lastAdministrator(COMPANY.id));
      await refused();
      return page.getByRole("dialog").element();
    },
  },
];

/** The deletion is sent with the password, and refused. */
async function refused(): Promise<void> {
  await showsDeletion(server.client());
  await asksToDelete();
  await deletes();
  await expect.element(said()).toBeVisible();
  await expect.element(confirm()).not.toHaveAttribute("aria-busy", "true");
}

describe.each(STATES)("$name", ({ comes }) => {
  it.each([16, 32])("does not scroll sideways and cuts no text off, at 320 px, 599 px, 600 px and 1280 px, with a text of %i px", async (font) => {
    await setDefaultFontSize(font);
    const box = await comes();
    await drawn();
    for (const width of [320, 599, 600, 1280]) {
      await page.viewport(width, 800);
      await expectNothingCut(box ?? document.body, width);
    }
  });

  it("axe finds nothing in light and in dark mode", async () => {
    await comes();
    await drawn();
    await expectAxeFindsNothing();
  });
});

describe("the refusal that names the company", () => {
  it.each([320, 1280])("has its full stop on the name's last line, also when the name takes more lines than one, at %i px", async (width) => {
    await page.viewport(width, 800);
    server.deleteMe.mockRejectedValue(lastAdministrator(COMPANY.id));
    await refused();
    await drawn();
    const words = document.createTreeWalker(said().element(), NodeFilter.SHOW_TEXT);
    const lines = (of: Text, end: number) => {
      const range = document.createRange();
      range.setStart(of, 0);
      range.setEnd(of, end);
      return [...range.getClientRects()].map(({ top }) => Math.round(top));
    };
    const found: { name?: number[]; stop?: number[] } = {};
    while (words.nextNode() !== null) {
      const text = words.currentNode as Text;
      if (text.data === LONG_NAME) {
        found.name = lines(text, text.length);
      } else if (text.data.startsWith(".")) {
        found.stop = lines(text, 1);
      }
    }
    expect(new Set(found.name).size).toBeGreaterThan(1);
    expect(found.stop).toEqual([found.name?.at(-1)]);
  });
});
