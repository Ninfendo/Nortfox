// SPDX-License-Identifier: AGPL-3.0-only

import { message, type AnyTextKey, type Message } from "@nortfox/i18n";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import { ME_TEXTS } from "../../../test/profile.ts";
import { renderInLanguage } from "../../../test/texts.tsx";
import { NoticeRegion, NoticesProvider, useNotices } from "./notices.tsx";

const { t } = ME_TEXTS.sv;
const SAVED = message("me.sections.personal");
const REMOVED = message("me.sections.activity");

/** A made-up section's buttons, each of which says a notice. */
function Say() {
  const { say } = useNotices();
  const button = (name: string, notice: Message<AnyTextKey>) => (
    <button
      type="button"
      onClick={() => {
        say(notice);
      }}
    >
      {name}
    </button>
  );
  return (
    <>
      {button(t("me.personal.name"), SAVED)}
      {button(t("me.personal.mobile"), REMOVED)}
    </>
  );
}

/** A made-up /me: its sections, and an address with no region, as the link page has none. */
function Pages() {
  const [at, setAt] = useState<string | undefined>("/me");
  const to = (path: string | undefined, name: string) => (
    <button
      type="button"
      onClick={() => {
        setAt(path);
      }}
    >
      {name}
    </button>
  );
  return (
    <NoticesProvider>
      {at !== undefined && <NoticeRegion section={at} />}
      <Say />
      {to("/me", t("me.sections.personal"))}
      {to("/me/activity", t("me.sections.activity"))}
      {to(undefined, t("me.sections.about"))}
    </NoticesProvider>
  );
}

const press = (name: string) => userEvent.click(page.getByRole("button", { name, exact: true }));
const save = () => press(t("me.personal.name"));
const remove = () => press(t("me.personal.mobile"));
const region = () => page.getByRole("status");

describe("the page's own notices", () => {
  it("one region stands on the page from the start, empty, and says what is told, in the page's language", async () => {
    await renderInLanguage("en", <Pages />);
    await expect.element(region()).toBeEmptyDOMElement();
    const element = region().element();
    await save();
    await expect.element(region()).toHaveTextContent(ME_TEXTS.en.t("me.sections.personal"));
    // The same region, so a screen reader reads the text that comes into it.
    expect(region().element()).toBe(element);
    await remove();
    await expect.element(region()).toHaveTextContent(ME_TEXTS.en.t("me.sections.activity"));
    expect(region().element()).toBe(element);
  });

  it("the same notice said again comes into the region anew", async () => {
    await renderInLanguage("sv", <Pages />);
    await save();
    await expect.element(region()).toHaveTextContent(ME_TEXTS.sv.text(SAVED));
    const first = region().element().firstElementChild;
    expect(first).not.toBeNull();
    await save();
    await expect.poll(() => region().element().firstElementChild).not.toBe(first);
    await expect.element(region()).toHaveTextContent(ME_TEXTS.sv.text(SAVED));
  });

  it("a notice goes when the person moves to another section, and does not come back", async () => {
    await renderInLanguage("sv", <Pages />);
    await save();
    await expect.element(region()).toHaveTextContent(ME_TEXTS.sv.text(SAVED));
    await press(t("me.sections.activity"));
    await expect.element(region()).toBeEmptyDOMElement();
    await press(t("me.sections.personal"));
    await expect.element(region()).toBeEmptyDOMElement();
  });

  it("one that was said where no region stands waits for the section that shows next", async () => {
    await renderInLanguage("sv", <Pages />);
    await press(t("me.sections.about"));
    await expect.element(region()).not.toBeInTheDocument();
    await save();
    await press(t("me.sections.activity"));
    await expect.element(region()).toHaveTextContent(ME_TEXTS.sv.text(SAVED));
    await press(t("me.sections.personal"));
    await expect.element(region()).toBeEmptyDOMElement();
  });

  it("tells who says one whether a page of /me is there for it", async () => {
    const heard: boolean[] = [];
    let says: () => void = () => undefined;
    function Tells() {
      const { say } = useNotices();
      says = () => heard.push(say(SAVED));
      return null;
    }
    const shown = await renderInLanguage(
      "sv",
      <NoticesProvider>
        <NoticeRegion section="/me" />
        <Tells />
      </NoticesProvider>,
    );
    says();
    await expect.element(region()).toHaveTextContent(ME_TEXTS.sv.text(SAVED));
    await shown.unmount();
    says();
    expect(heard).toEqual([true, false]);
  });

  it("needs a NoticesProvider, which keeps them above the sections", async () => {
    function Probe() {
      let error = "";
      try {
        useNotices();
      } catch (thrown) {
        error = String(thrown);
      }
      return <output data-error={error} />;
    }
    const shown = await render(<Probe />);
    expect(shown.container.querySelector("output")?.getAttribute("data-error")).toBe("Error: useNotices needs a NoticesProvider.");
  });
});
