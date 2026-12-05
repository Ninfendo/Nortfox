// SPDX-License-Identifier: AGPL-3.0-only

// The clearing rules of a change (issue #14, The body 6, B4; plan 2.10),
// through a test-only change of a thing: a field left out stays as it is;
// API_BLANK clears a number and a date; an empty string "" changes nothing;
// null clears a text and leaves a number and a date as they are.

import { beforeEach, describe, expect, it } from "vitest";
import { bearer, testResolver, tokenPrincipalOf } from "../../../../test/api.ts";
import { compatibleTestApp, thingStore, type ThingStore } from "../../../../test/compatible.ts";
import type { ServerApp } from "../../../app.ts";

const COMPANY = "3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

/** A thing as the test-only change answers it. */
interface Thing {
  readonly Name: string;
  readonly Amount: number | null;
  readonly AmountText: string;
  readonly Rate: number | null;
  readonly Date: string | null;
}

describe("the clearing rules of a change", () => {
  let app: ServerApp;
  let store: ThingStore;

  beforeEach(async () => {
    store = thingStore();
    app = compatibleTestApp({ resolve: testResolver({ writer: await tokenPrincipalOf(COMPANY, { scopes: ["bookkeeping"] }) }) }, undefined, store);
    const made = await send("POST", "/3/testthings", '{"Name":"Kontorsmaterial","Amount":125.5,"Rate":"1.5","Date":"2090-03-15"}');
    expect(made.status).toBe(201);
  });

  async function send(method: string, path: string, fields: string): Promise<{ status: number; text: string }> {
    const response = await app.hono.request(path, { method, headers: { ...bearer("writer"), "content-type": "application/json" }, body: `{"TestThing":${fields}}` });
    return { status: response.status, text: await response.text() };
  }

  /** Changes thing 1 with `fields`, and gives its fields after the change. */
  async function change(fields: string): Promise<Pick<Thing, "Name" | "AmountText" | "Rate" | "Date">> {
    const { status, text } = await send("PUT", "/3/testthings/1", fields);
    expect(status, text).toBe(200);
    const { Name, AmountText, Rate, Date } = (JSON.parse(text) as { TestThing: Thing }).TestThing;
    return { Name, AmountText, Rate, Date };
  }

  const MADE = { Name: "Kontorsmaterial", AmountText: "125.5", Rate: 1.5, Date: "2090-03-15" };

  it("keeps a field that the change leaves out", async () => {
    expect(await change('{"Name":"Pennor"}')).toEqual({ ...MADE, Name: "Pennor" });
    expect(await change("{}")).toEqual({ ...MADE, Name: "Pennor" });
    expect(store.inputs.at(-1)).toEqual({});
  });

  it("clears a number and a date with API_BLANK", async () => {
    expect(await change('{"Amount":"API_BLANK","Date":"API_BLANK"}')).toEqual({ ...MADE, AmountText: "", Date: null });
    expect(await change('{"Rate":"API_BLANK"}')).toEqual({ ...MADE, AmountText: "", Rate: null, Date: null });
  });

  it("changes nothing for an empty string", async () => {
    expect(await change('{"Name":"","Amount":"","Rate":"","Date":""}')).toEqual(MADE);
    expect(store.inputs.at(-1)).toEqual({});
  });

  it("clears a text with null, and leaves a number and a date as they are", async () => {
    expect(await change('{"Name":null,"Amount":null,"Rate":null,"Date":null}')).toEqual({ ...MADE, Name: "" });
    expect(store.inputs.at(-1)).toEqual({ name: null });
  });

  it("sets each field that the change gives a value", async () => {
    expect(await change('{"Name":"Pennor","Amount":"99.90","Rate":2,"Date":"2090-04-01"}')).toEqual({ Name: "Pennor", AmountText: "99.9", Rate: 2, Date: "2090-04-01" });
  });

  it("refuses a read-only field with 2000320 on a change", async () => {
    expect(await send("PUT", "/3/testthings/1", '{"Number":2}')).toEqual({
      status: 400,
      text: '{"ErrorInformation":{"error":1,"message":"F\\u00e4ltet Number \\u00e4r endast l\\u00e4sbart.","code":2000320}}',
    });
  });

  it("answers a thing that does not exist, and an id past PostgreSQL's integer, with the route's answer for an id that names nothing", async () => {
    const notFound = { status: 404, text: '{"ErrorInformation":{"Error":1,"Message":"Kan inte hitta bokf\\u00f6rings\\u00e5ret.","Code":2000424}}' };
    expect(await send("PUT", "/3/testthings/2", '{"Name":"Pennor"}')).toEqual(notFound);
    const before = store.inputs.length;
    expect(await send("PUT", "/3/testthings/2147483648", '{"Name":"Pennor"}')).toEqual(notFound);
    expect(store.inputs).toHaveLength(before);
  });
});
