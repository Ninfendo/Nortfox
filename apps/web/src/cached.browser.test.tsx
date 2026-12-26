// SPDX-License-Identifier: AGPL-3.0-only

// The tests' check that a page puts no token in its data cache (issue #153,
// section 9): seeCaches reads each query's key, data, error and meta, and
// each mutation's key, variables, data, context, error and meta, in every
// cache that the page has mounted. A value planted in any one of them is
// found, and the check fails when it saw no cache at all.

import { ApiError } from "@nortfox/client";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { seeCaches } from "../test/cached.ts";
import { NO_LINKS, NO_METHODS, SESSION, SIGNED_OUT, fakeClient } from "../test/fake-client.ts";
import { renderApp } from "../test/render-app.tsx";
import { renderSession, seenCaches, shownStatus } from "../test/session-probe.tsx";

/** A made-up token, as a page would hold one. */
const TOKEN = "nfb_made-up-token-of-the-cache-test-00000000000000000";

/** A refusal whose problem details name the token. */
const REFUSED = new ApiError(422, "answered 422.", { type: "about:blank", title: "Made up", status: 422, detail: `About ${TOKEN}.`, code: "sign-in-failed" });

afterEach(() => {
  vi.restoreAllMocks();
});

/** A mounted cache with what the test plants in it. */
async function mounted(plant: (cache: QueryClient) => unknown) {
  const caches = seeCaches();
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(<QueryClientProvider client={cache} />);
  await plant(cache);
  return caches;
}

/** Runs a mutation whose parts the test gives, to its end. */
function mutate(cache: QueryClient, options: Parameters<ReturnType<QueryClient["getMutationCache"]>["build"]>[1], variables?: unknown) {
  return cache
    .getMutationCache()
    .build(cache, options)
    .execute(variables)
    .catch(() => undefined);
}

describe("seeCaches", () => {
  it.each<[string, string, (cache: QueryClient) => unknown]>([
    ["a query's key", "query key", (cache) => cache.setQueryData(["made-up", { order: TOKEN }], 1)],
    ["a query's data", "query data", (cache) => cache.setQueryData(["made-up"], { order: { id: TOKEN } })],
    ["a query's error", "query error", (cache) => cache.query({ queryKey: ["made-up"], queryFn: () => Promise.reject(REFUSED) }).catch(() => undefined)],
    ["a query's meta", "query meta", (cache) => cache.query({ queryKey: ["made-up"], queryFn: () => 1, meta: { order: TOKEN } })],
    ["a mutation's key", "mutation key", (cache) => mutate(cache, { mutationKey: [TOKEN], mutationFn: () => Promise.resolve(1) })],
    ["a mutation's variables", "mutation variables", (cache) => mutate(cache, { mutationFn: () => Promise.resolve(1) }, { nonce: TOKEN })],
    ["a mutation's data", "mutation data", (cache) => mutate(cache, { mutationFn: () => Promise.resolve([TOKEN]) })],
    ["a mutation's context", "mutation context", (cache) => mutate(cache, { mutationFn: () => Promise.resolve(1), onMutate: () => ({ before: TOKEN }) })],
    ["a mutation's error", "mutation error", (cache) => mutate(cache, { mutationFn: () => Promise.reject(REFUSED) })],
    ["a mutation's meta", "mutation meta", (cache) => mutate(cache, { mutationFn: () => Promise.resolve(1), meta: { order: TOKEN } })],
  ])("finds a value in %s", async (_what, place, plant) => {
    const caches = await mounted(plant);
    expect(await caches.placesHolding(TOKEN)).toEqual([place]);
    await expect(caches.expectNotCached(TOKEN)).rejects.toThrow(place);
  });

  it("passes when no query and no mutation holds the value", async () => {
    const caches = await mounted(async (cache) => {
      cache.setQueryData(["other"], { order: "a made-up value of another kind" });
      await mutate(cache, { mutationFn: () => Promise.resolve(undefined) }, { count: 7 });
    });
    await caches.expectNotCached(TOKEN);
  });

  it("reads the cache of the app itself", async () => {
    const caches = seeCaches();
    await renderApp(fakeClient({ getSession: () => Promise.reject(SIGNED_OUT()), getLoginMethods: () => Promise.resolve(NO_METHODS), getOperatorLinks: () => Promise.resolve(NO_LINKS) }), "/login");
    await expect.element(page.getByRole("textbox").first()).toBeVisible();
    await caches.expectNotCached(TOKEN);
  });

  it("reads each cache that the page mounts: the one before a sign-in, and the session's own", async () => {
    const caches = seeCaches();
    let session = false;
    let plant = () => undefined as unknown;
    function Plants() {
      const cache = useQueryClient();
      plant = () => cache.setQueryData(["made-up"], TOKEN);
      return null;
    }
    await renderSession(fakeClient({ getSession: () => (session ? Promise.resolve(SESSION) : Promise.reject(SIGNED_OUT())) }), <Plants />);
    await expect.poll(shownStatus).toBe("signed-out");
    await caches.expectNotCached(TOKEN);
    session = true;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(shownStatus).toBe("signed-in");
    expect(seenCaches.length).toBeGreaterThan(1);
    plant();
    expect(await caches.placesHolding(TOKEN)).toEqual(["query data"]);
  });

  it("fails when the page has mounted no cache, so it never passes by itself", async () => {
    await expect(seeCaches().expectNotCached(TOKEN)).rejects.toThrow("no data cache");
  });

  it("refuses to look for an empty value, which every text holds", async () => {
    const caches = await mounted(() => undefined);
    await expect(caches.placesHolding("")).rejects.toThrow("needs a value");
  });
});
