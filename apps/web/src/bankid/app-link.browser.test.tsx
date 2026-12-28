// SPDX-License-Identifier: AGPL-3.0-only

// The link to the BankID app on this device (issue #153, section 2, item 6,
// and section 9; docs/design/screens/login.md, section 4): its address for a
// phone or a tablet and for a computer, what goes with it, and that the page
// opens the app once for each order by itself, while the browser holds the
// person's press and the page is in sight, and else only at their press on
// the link. The tokens are made up, and nothing here opens the app: a test
// reads the address that would have (test/bankid-app.ts).

import { sv, translator } from "@nortfox/i18n";
import { withBankIdTexts } from "@nortfox/i18n/bankid";
import { StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { holdPress, takeOpened } from "../../test/bankid-app.ts";
import { ignoreSecondClick } from "../shared/second-click.ts";
import { AppLink } from "./app-link.tsx";

const { t } = withBankIdTexts(translator("sv", sv));

const TOKEN = "made-up-auto-start-token";

const PHONE = `https://app.bankid.com/?autostarttoken=${TOKEN}`;
const COMPUTER = `bankid:///?autostarttoken=${TOKEN}`;

const link = () => page.getByRole("link", { name: t("bankid-view.start-app"), exact: true });

beforeEach(() => {
  takeOpened();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the link's address", () => {
  it("is the app's own on a phone or a tablet, and tells it of this install's origin alone", async () => {
    await render(<AppLink token={TOKEN} phone />);
    await expect.element(link()).toHaveAttribute("href", PHONE);
    await expect.element(link()).toHaveAttribute("referrerpolicy", "origin");
  });

  it("has BankID's own scheme on a computer", async () => {
    await render(<AppLink token={TOKEN} phone={false} />);
    await expect.element(link()).toHaveAttribute("href", COMPUTER);
    await expect.element(link()).not.toHaveAttribute("referrerpolicy");
  });

  it.each([true, false])("holds the token as a value of the address, whatever is in it, and nothing else, such as BankID's old redirect (a phone: %s)", async (phone) => {
    const token = "made up&redirect=https://example.org/#nonce=å";
    await render(<AppLink token={token} phone={phone} />);
    const address = new URL((link().element() as HTMLAnchorElement).href);
    expect([...address.searchParams]).toEqual([["autostarttoken", token]]);
    expect(address.hash).toBe("");
  });

  it("opens in the same tab", async () => {
    await render(<AppLink token={TOKEN} phone />);
    await expect.element(link()).not.toHaveAttribute("target");
  });
});

describe("the BankID app, while the browser holds the person's press", () => {
  beforeEach(() => {
    holdPress(true);
  });

  it.each([
    [true, PHONE],
    [false, COMPUTER],
  ])("opens as the link comes (a phone: %s), once, however often the page draws it", async (phone, address) => {
    const { rerender } = await render(<AppLink token={TOKEN} phone={phone} />);
    expect(takeOpened()).toEqual([address]);
    await rerender(<AppLink token={TOKEN} phone={phone} />);
    expect(takeOpened()).toEqual([]);
  });

  it("opens once in React's development mode too, which runs each effect twice", async () => {
    await render(<StrictMode><AppLink token={TOKEN} phone /></StrictMode>);
    expect(takeOpened()).toEqual([PHONE]);
  });

  it("opens again for another order", async () => {
    const { rerender } = await render(<AppLink token={TOKEN} phone />);
    await rerender(<AppLink token="made-up-next-token" phone />);
    expect(takeOpened()).toEqual([PHONE, "https://app.bankid.com/?autostarttoken=made-up-next-token"]);
  });

  it("opens in the half second after a press too, in which the page takes no click of a person's", async () => {
    ignoreSecondClick();
    await render(<AppLink token={TOKEN} phone />);
    expect(takeOpened()).toEqual([PHONE]);
    (link().element() as HTMLElement).click();
    expect(takeOpened()).toEqual([]);
  });

  it("opens again at the person's press on the link, with the pointer and with Enter", async () => {
    await render(<AppLink token={TOKEN} phone />);
    expect(takeOpened()).toEqual([PHONE]);
    await link().click();
    expect(takeOpened()).toEqual([PHONE]);
    await userEvent.keyboard("{Enter}");
    expect(takeOpened()).toEqual([PHONE]);
  });
});

describe("the BankID app, once the browser has forgotten the person's press", () => {
  it.each([
    [true, PHONE],
    [false, COMPUTER],
  ])("does not open by itself, since the browser would go to a phone's address as to any page, and opens at a press on the link (a phone: %s)", async (phone, address) => {
    holdPress(false);
    const { rerender } = await render(<AppLink token={TOKEN} phone={phone} />);
    expect(takeOpened()).toEqual([]);
    // A later press, on something else of the page, does not open it either.
    holdPress(true);
    await rerender(<AppLink token={TOKEN} phone={phone} />);
    expect(takeOpened()).toEqual([]);
    await link().click();
    expect(takeOpened()).toEqual([address]);
  });

  it("does not open for the next order either, and opens for the one after a new press", async () => {
    holdPress(false);
    const { rerender } = await render(<AppLink token={TOKEN} phone />);
    await rerender(<AppLink token="made-up-next-token" phone />);
    expect(takeOpened()).toEqual([]);
    holdPress(true);
    await rerender(<AppLink token="made-up-third-token" phone />);
    expect(takeOpened()).toEqual(["https://app.bankid.com/?autostarttoken=made-up-third-token"]);
  });
});

describe("the BankID app, while the page is out of the person's sight", () => {
  it.each([
    [true, PHONE],
    [false, COMPUTER],
  ])("does not open by itself, though the browser still holds the press: a browser gives a phone's address to no app from a hidden page, and would go to it (a phone: %s)", async (phone, address) => {
    holdPress(true);
    const sight = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { rerender } = await render(<AppLink token={TOKEN} phone={phone} />);
    expect(takeOpened()).toEqual([]);
    // Nor as the person comes back: they open it by the link.
    sight.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    await rerender(<AppLink token={TOKEN} phone={phone} />);
    expect(takeOpened()).toEqual([]);
    await link().click();
    expect(takeOpened()).toEqual([address]);
  });
});

describe("the person's own press", () => {
  it("is one that the browser itself says that it holds, as the answer that comes soon after it brings the link", async () => {
    /** A button that brings the link a moment after its press. */
    function Starts() {
      const [token, setToken] = useState<string | undefined>(undefined);
      return token === undefined ? (
        <button
          type="button"
          onClick={() => {
            setTimeout(() => {
              setToken(TOKEN);
            }, 100);
          }}
        >
          {t("outside.retry")}
        </button>
      ) : (
        <AppLink token={token} phone />
      );
    }
    await render(<Starts />);
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.element(link()).toBeVisible();
    expect(takeOpened()).toEqual([PHONE]);
  });
});
