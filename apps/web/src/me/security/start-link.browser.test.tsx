// SPDX-License-Identifier: AGPL-3.0-only

// The start of a link of an account at a provider (issue #148, S8 and its
// halves of X1, O1, O5 and O6; plan 2.13): the one module that sends the
// browser to a provider. No caller gives it an address, and none gets the
// one that the server gives. The rows here are made up, as Kopplade konton
// uses the hook (linked-accounts.tsx). The page never navigates in the test:
// `leaving.to` is replaced. The providers, their addresses at example.org
// and the values in them are made up.

import type { OidcLinkStart, Operations } from "@nortfox/client";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import { SESSION, fakeClient, refusal } from "../../../test/fake-client.ts";
import { held } from "../../../test/held.ts";
import { heldByReact, watched, watchedLater } from "../../../test/in-memory.ts";
import { expectNowhere } from "../../../test/nowhere.ts";
import { dropped } from "../../../test/online.ts";
import { CALL_TIMEOUT_MS } from "../../api/call.ts";
import { ClientContext } from "../../api/client.ts";
import { leaving } from "../../api/navigate.ts";
import { KeptPage } from "../../app/kept-page.tsx";
import { SessionProvider } from "../../app/session.tsx";
import { useSecretView } from "../shared/secret-views.ts";
import * as startLink from "./start-link.ts";

const { useStartLink } = startLink;

const FIRST = "made-up-one";
const SECOND = "made-up-two";
const AGAIN = "made-up-again";
const STATE = "MADE-UP-STATE-OF-THE-LINK";
const LOCATION = `https://provider.example.org/authorize?client_id=made-up&redirect_uri=https%3A%2F%2Fexample.com%2Fme&state=${STATE}`;
const SECRET = "MADE-UP-SECRET-OF-A-VIEW";
const DETAIL = "Made-up detail of the server.";

const shownOnce = () => refusal(409, "answer-shown-once", DETAIL);

/** Where the browser went. A plain list, and the call is no vi.fn's, which would keep more than the test reads. */
let went: string[] = [];
/** What happens as the browser is sent away, in the test's hands. */
let onLeave: () => void = () => undefined;
const to = leaving.to;

/** A made-up view that shows a secret while it is open. */
function View() {
  const [shown, setShown] = useState<string | undefined>(SECRET);
  useSecretView(
    shown === undefined
      ? undefined
      : () => {
          setShown(undefined);
        },
  );
  return <p>{shown}</p>;
}

/** Two rows, each with a button that starts a link, and AGAIN, which tries the first one's again. */
function Rows() {
  const { run, again, provider, busy, waits, failure, lost, online } = useStartLink();
  const says = [provider ?? "none", failure?.kind ?? "no failure", lost && "lost", waits && "waits", !online && "offline"].filter(Boolean).join(" ");
  return (
    <>
      {[FIRST, SECOND, AGAIN].map((id) => (
        <button key={id} type="button" aria-busy={busy && provider === id} onClick={() => void (id === AGAIN ? again(FIRST) : run(id))}>
          {id}
        </button>
      ))}
      <output data-said={says} />
    </>
  );
}

/** The rows on a page with the made-up call; `covered` puts something else in the page's place, as while the session cannot be read. */
async function shown(startOidcLink: Operations["startOidcLink"], withView = false) {
  const client = fakeClient({ getSession: () => Promise.resolve(SESSION), startOidcLink });
  const at = (covered: boolean) => (
    <ClientContext value={client}>
      <SessionProvider>
        <KeptPage over={covered ? <p /> : undefined}>
          {withView && <View />}
          <Rows />
        </KeptPage>
      </SessionProvider>
    </ClientContext>
  );
  const { rerender, unmount } = await render(at(false));
  return { cover: (covered: boolean) => rerender(at(covered)), unmount };
}

const row = (name: string) => page.getByRole("button", { name, exact: true, includeHidden: true });
const press = (name: string) => userEvent.click(row(name));
const said = () => document.querySelector("output")?.dataset["said"];
const busyRows = () => [...document.querySelectorAll("[aria-busy=true]")].map((one) => one.textContent);
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 100));
/** React has drawn what changed: two frames of the browser's, which no made-up clock moves. */
const drawn = () => new Promise<unknown>((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

beforeEach(() => {
  went = [];
  onLeave = () => undefined;
  leaving.to = (address) => {
    went.push(address);
    onLeave();
  };
});

afterEach(() => {
  leaving.to = to;
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
});

describe("the module", () => {
  it("has the one export useStartLink, whose run takes the provider id alone (X1)", async () => {
    expect(Object.keys(startLink)).toEqual(["useStartLink"]);
    expectTypeOf<Parameters<ReturnType<typeof useStartLink>["run"]>>().toEqualTypeOf<[provider: string]>();
    expectTypeOf<Parameters<ReturnType<typeof useStartLink>["again"]>>().toEqualTypeOf<[provider: string]>();
    expectTypeOf<ReturnType<ReturnType<typeof useStartLink>["run"]>>().toEqualTypeOf<Promise<void>>();
    const start = vi.fn<Operations["startOidcLink"]>(() => Promise.resolve({ location: LOCATION }));
    await shown(start);
    await press(FIRST);
    expect(start.mock.calls.map(([input]) => input)).toEqual([{ provider: FIRST }]);
  });
});

describe("a start", () => {
  it("sends the browser only to the location that startOidcLink answered: leaving.to gets exactly it (X1, S8)", async () => {
    await shown(() => Promise.resolve({ location: LOCATION }));
    expect(went).toEqual([]);
    await press(FIRST);
    await expect.poll(() => went).toEqual([LOCATION]);
    expect(said()).toBe(`${FIRST} no failure`);
  });

  it("closes every secret view before the browser leaves (O5)", async () => {
    let atLeave: string | undefined;
    onLeave = () => {
      atLeave = document.documentElement.outerHTML;
    };
    await shown(() => Promise.resolve({ location: LOCATION }), true);
    await expect.element(page.getByText(SECRET, { exact: true })).toBeVisible();
    await press(FIRST);
    await expect.poll(() => went).toHaveLength(1);
    expect(atLeave).toContain(FIRST);
    expect(atLeave).not.toContain(SECRET);
  });

  it("leaves nothing of the location in the page: no storage, no history, no attribute, no text, nothing that React keeps and no answer in memory (O1)", async () => {
    const answer = watched<OidcLinkStart>(() => ({ location: LOCATION }));
    await shown(answer.call);
    await press(FIRST);
    await expect.poll(() => went).toEqual([LOCATION]);
    await expect.poll(answer.alive).toBe(0);
    await expectNowhere(STATE);
    expect(document.documentElement.outerHTML).not.toContain(STATE);
    expect(heldByReact(STATE)).toEqual([]);
  });

  it("that gets an address which is not https, or has a user in it, leaves for nothing, and nothing says the address", async () => {
    for (const location of [`http://127.0.0.1:8123/authorize?state=${STATE}`, `https://elin@provider.example.org/authorize?state=${STATE}`, `javascript:alert("${STATE}")`]) {
      const { unmount } = await shown(() => Promise.resolve({ location }));
      await press(FIRST);
      await expect.poll(said).toBe(`${FIRST} server-failed`);
      expect(document.documentElement.outerHTML).not.toContain(STATE);
      expect(heldByReact(STATE)).toEqual([]);
      expect(busyRows()).toEqual([]);
      await unmount();
    }
    expect(went).toEqual([]);
  });

  it("whose address the server will not give again leaves for nothing and says so with no failure to show, and the next one sends a new key (O6)", async () => {
    const answers = [dropped(), shownOnce()];
    const keys: string[] = [];
    await shown((_, { idempotencyKey }) => {
      keys.push(idempotencyKey);
      const failure = answers.shift();
      return failure === undefined ? Promise.resolve({ location: LOCATION }) : Promise.reject(failure);
    });
    await press(FIRST);
    await expect.poll(said).toBe(`${FIRST} server-failed`);
    await press(AGAIN);
    await expect.poll(said).toBe(`${FIRST} no failure lost`);
    expect(went).toEqual([]);
    expect(busyRows()).toEqual([]);
    await press(FIRST);
    await expect.poll(() => went).toEqual([LOCATION]);
    expect(said()).toBe(`${FIRST} no failure`);
    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it("of another provider takes the failure of the first one away, and sends a key of its own", async () => {
    const keys: string[] = [];
    await shown(({ provider }, { idempotencyKey }) => {
      keys.push(idempotencyKey);
      return provider === FIRST ? Promise.reject(refusal(422, "oidc-not-configured", DETAIL)) : Promise.resolve({ location: LOCATION });
    });
    await press(FIRST);
    await expect.poll(said).toBe(`${FIRST} refused`);
    await press(SECOND);
    await expect.poll(() => went).toEqual([LOCATION]);
    expect(said()).toBe(`${SECOND} no failure`);
    expect(new Set(keys).size).toBe(2);
  });

  it("says that it waits while the server works on an earlier try", async () => {
    const start = vi.fn<Operations["startOidcLink"]>(() => Promise.resolve({ location: LOCATION }));
    start.mockRejectedValueOnce(refusal(409, "idempotency-key-in-use", DETAIL));
    await shown(start);
    await press(FIRST);
    await expect.poll(said).toBe(`${FIRST} no failure waits`);
    expect(busyRows()).toEqual([FIRST]);
    await expect.poll(() => went, { timeout: 5000 }).toEqual([LOCATION]);
  });
});

describe("while a start runs, and while the browser leaves", () => {
  it("the pressed row is busy, and no press of any row sends another: one request and one navigation", async () => {
    const start = held<OidcLinkStart>();
    await shown((_, options) => start.call(options));
    await press(FIRST);
    await expect.poll(busyRows).toEqual([FIRST]);
    for (const name of [FIRST, SECOND, AGAIN]) {
      await press(name);
    }
    expect(start.keys).toHaveLength(1);
    expect(busyRows()).toEqual([FIRST]);
    start.answer().resolve({ location: LOCATION });
    await expect.poll(() => went).toEqual([LOCATION]);
    // The provider's page is on its way.
    for (const name of [FIRST, SECOND, AGAIN]) {
      await press(name);
    }
    await aWhile();
    expect(start.keys).toHaveLength(1);
    expect(went).toHaveLength(1);
    expect(busyRows()).toEqual([FIRST]);
    expect(said()).toBe(`${FIRST} no failure`);
  });

  it("two presses in the same moment send one, of the first row", async () => {
    const providers: string[] = [];
    await shown(({ provider }) => {
      providers.push(provider);
      return Promise.resolve({ location: LOCATION });
    });
    (row(FIRST).element() as HTMLElement).click();
    (row(SECOND).element() as HTMLElement).click();
    await expect.poll(() => went).toHaveLength(1);
    await aWhile();
    expect(providers).toEqual([FIRST]);
    expect(busyRows()).toEqual([FIRST]);
  });

  it("the row is free again once the person comes back to the page that the browser kept, and not at a page that the browser shows anew", async () => {
    const start = vi.fn<Operations["startOidcLink"]>(() => Promise.resolve({ location: LOCATION }));
    await shown(start);
    await press(FIRST);
    await expect.poll(() => went).toHaveLength(1);
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    await aWhile();
    expect(busyRows()).toEqual([FIRST]);
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await expect.poll(busyRows).toEqual([]);
    await press(SECOND);
    await expect.poll(() => went).toHaveLength(2);
    expect(start.mock.calls.map(([{ provider }]) => provider)).toEqual([FIRST, SECOND]);
    expect(new Set(start.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey)).size).toBe(2);
  });

  it("the row is free again once a call's time has gone, and not before, for a person who stopped the browser on its way", async () => {
    await shown(() => Promise.resolve({ location: LOCATION }));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    (row(FIRST).element() as HTMLElement).click();
    // expect.poll and vi.waitFor move the made-up clock at each look that fails. So each wait here is for the page to be drawn, until the timer runs.
    do {
      await drawn();
    } while (vi.getTimerCount() === 0);
    expect(went).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(CALL_TIMEOUT_MS - 1);
    await drawn();
    expect(busyRows()).toEqual([FIRST]);
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();
    await expect.poll(busyRows).toEqual([]);
    await press(FIRST);
    await expect.poll(() => went).toHaveLength(2);
  });
});

describe("a late answer", () => {
  it("sends nobody away once the rows have gone from the page, and its location is gone from memory", async () => {
    const start = watchedLater<OidcLinkStart>(() => ({ location: LOCATION }));
    const { unmount } = await shown(start.call);
    await press(FIRST);
    await expect.poll(busyRows).toEqual([FIRST]);
    await unmount();
    start.answer();
    await expect.poll(start.alive).toBe(0);
    await aWhile();
    expect(went).toEqual([]);
  });

  it("sends nobody away while the page is covered, closes no view, and says nothing: the row is free once the page shows again, and the next press sends a new key", async () => {
    const start = held<OidcLinkStart>();
    const { cover } = await shown((_, options) => start.call(options), true);
    await press(FIRST);
    await expect.poll(busyRows).toEqual([FIRST]);
    await cover(true);
    start.answer().resolve({ location: LOCATION });
    await expect.poll(busyRows).toEqual([]);
    expect(document.documentElement.outerHTML).toContain(SECRET);
    await cover(false);
    expect(said()).toBe(`${FIRST} no failure`);
    expect(went).toEqual([]);
    await press(FIRST);
    start.answer().resolve({ location: LOCATION });
    await expect.poll(() => went).toEqual([LOCATION]);
    expect(new Set(start.keys).size).toBe(2);
  });
});
