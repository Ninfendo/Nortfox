// SPDX-License-Identifier: AGPL-3.0-only

// The check that no test leans on a failure it did not ask for (#209):
// fakeClient notes each call of a method that the test did not give, and
// test/setup.ts fails the test in an afterEach. These probes make such a
// call, as a page does that swallows the throw and shows a failure, and show
// that the check finds it. Without them the list could stay empty for ever,
// and the check would pass.

import { describe, expect, it } from "vitest";
import { SESSION, fakeClient, takeMissingCalls } from "../test/fake-client.ts";

const options = { signal: new AbortController().signal };

describe("a call that the test's client lacks", () => {
  it("throws, and is noted by its name until the list is taken", async () => {
    const client = fakeClient({ getSession: () => Promise.resolve(SESSION) });
    await expect(client.getSession(options)).resolves.toBe(SESSION);
    expect(takeMissingCalls()).toEqual([]);
    expect(() => client.getMe(options)).toThrow("The test's client has no getMe.");
    expect(() => client.getLoginMethods(options)).toThrow("The test's client has no getLoginMethods.");
    expect(takeMissingCalls()).toEqual(["getMe", "getLoginMethods"]);
    expect(takeMissingCalls()).toEqual([]);
  });

  it.fails("fails the test once it ends, though the page swallowed the throw", () => {
    try {
      void fakeClient({}).getMe(options);
    } catch {
      // The page would show the failure of the call here.
    }
  });
});
