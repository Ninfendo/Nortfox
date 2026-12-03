// SPDX-License-Identifier: AGPL-3.0-only

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, Input, Label } from "./field.tsx";

// The texts come from the catalogue, as a screen's do. A test needs some
// text, not a particular one, so each is a key whose text suits its part.
const { t } = translator("sv", sv);
const LABEL = t("scope.users");
const HINT = t("problem.last-system-administrator");
const ERROR = t("problem.email-taken");
const LEGEND = t("scope.profile");

describe("Field", () => {
  it("gives its input a label, a description and an error that is read aloud", async () => {
    await render(
      <FieldSet>
        <FieldLegend variant="label">{LEGEND}</FieldLegend>
        <FieldGroup>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="email">{LABEL}</FieldLabel>
              <FieldDescription id="email-hint">{HINT}</FieldDescription>
            </FieldContent>
            <Input id="email" aria-describedby="email-hint" className="max-w-sm" />
            <FieldError>{ERROR}</FieldError>
          </Field>
        </FieldGroup>
      </FieldSet>,
    );
    const input = page.getByLabelText(LABEL);
    await userEvent.type(input, "a@example.com");
    await expect.element(input).toHaveValue("a@example.com");
    await expect.element(input).toHaveAccessibleDescription(HINT);
    await expect.element(input).toHaveClass("cn-input", "max-w-sm");
    await expect.element(page.getByRole("alert")).toHaveTextContent(ERROR);
    await expect.element(page.getByRole("group", { name: LEGEND })).toBeInTheDocument();
    expect(document.querySelector("[data-slot=field]")?.getAttribute("data-orientation")).toBe("horizontal");
    expect(document.querySelector("[data-slot=field-legend]")?.getAttribute("data-variant")).toBe("label");
  });

  it("lays a field out from top to bottom by default", async () => {
    await render(
      <Field>
        <Label htmlFor="name">{LABEL}</Label>
        <Input id="name" />
      </Field>,
    );
    expect(document.querySelector("[data-slot=field]")?.getAttribute("data-orientation")).toBe("vertical");
    await expect.element(page.getByLabelText(LABEL)).toBeInTheDocument();
  });

  it.each([undefined, null, false, ""])("shows no error for %j", async (nothing) => {
    const screen = await render(<FieldError>{nothing}</FieldError>);
    expect(screen.container.querySelector("[role=alert]")).toBeNull();
  });

  it("gives a legend its own look by default", async () => {
    await render(
      <FieldSet>
        <FieldLegend>{LEGEND}</FieldLegend>
      </FieldSet>,
    );
    expect(document.querySelector("[data-slot=field-legend]")?.getAttribute("data-variant")).toBe("legend");
  });
});
