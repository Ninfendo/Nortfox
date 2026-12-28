// SPDX-License-Identifier: AGPL-3.0-only

// The login page's BankID view asks nothing of another site (issue #153,
// section 9, W13; docs/design/screens/login.md, section 1): the page draws
// the QR code itself, and BankID is asked by the server alone. So through
// each state of the view, the browser sends no request to another origin than
// the page's, and the page holds no address of one but the operator's privacy
// notice, which the operator set, and with the app on this device the link
// that opens it, which loads nothing by itself. The browser's own record
// tells of each request, also of one that failed.

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { VIEW_STATES } from "../../test/bankid-states.ts";
import { bankId, openBankId } from "../../test/bankid-view.ts";
import { bankIdServer, type BankIdServer } from "../../test/bankid.ts";
import { BOTH_LINKS } from "../../test/fake-client.ts";
import type { HeldClock } from "../../test/held-clock.ts";
import { holdOrderClock } from "../../test/order-clock.ts";

let clock: HeldClock;
let server: BankIdServer;

beforeEach(() => {
  clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
  server = bankIdServer();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
});

/** The requests to other origins that the browser records from now on. */
function requestsElsewhere(): string[] {
  const elsewhere: string[] = [];
  const observer = new PerformanceObserver((list) => {
    elsewhere.push(...list.getEntries().map(({ name }) => name).filter((address) => new URL(address, location.href).origin !== location.origin));
  });
  observer.observe({ entryTypes: ["resource"] });
  onTestFinished(() => {
    observer.disconnect();
  });
  return elsewhere;
}

/** The addresses of other origins that the page's elements hold. */
const addressesElsewhere = () =>
  [...document.querySelectorAll("[src], [href], [srcset], [data], [action], [poster]")]
    .flatMap((element) => ["src", "href", "srcset", "data", "action", "poster"].map((name) => element.getAttribute(name)))
    .filter((address) => address !== null)
    .filter((address) => new URL(address, location.href).origin !== location.origin);

/** Waits until the browser has told of what it had asked for by now: of a request of the page's own that comes last. */
async function told(): Promise<void> {
  const last = `${location.origin}/made-up-last-request-${String(Math.random()).slice(2)}`;
  const heard = new Promise<void>((resolve) => {
    const observer = new PerformanceObserver((list) => {
      if (list.getEntriesByName(last).length > 0) {
        observer.disconnect();
        resolve();
      }
    });
    observer.observe({ entryTypes: ["resource"] });
  });
  const image = new Image();
  image.src = last;
  await heard;
}

describe("the BankID view", () => {
  it.each(VIEW_STATES)("sends no request to another origin, and holds no address of one but the operator's and the app's, in $name", async ({ show, appLink }) => {
    const elsewhere = requestsElsewhere();
    await show(server, clock);
    await told();
    expect(elsewhere).toEqual([]);
    expect(addressesElsewhere()).toEqual([...(appLink === undefined ? [] : [appLink]), BOTH_LINKS.privacyNotice]);
  });

  it("would show one here, had it sent it", async () => {
    const elsewhere = requestsElsewhere();
    await openBankId(server);
    // Another origin: this computer's, at a port that nothing answers.
    const address = "http://127.0.0.1:59999/made-up.svg";
    const image = new Image();
    image.src = address;
    bankId.code().element().append(image);
    await expect.poll(() => elsewhere).toEqual([address]);
    expect(addressesElsewhere()).toEqual([address]);
    image.remove();
  });
});
