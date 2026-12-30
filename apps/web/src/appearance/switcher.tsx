// SPDX-License-Identifier: AGPL-3.0-only

// What the side panel "Utseende" and the page "Mitt utseende" both hold
// (docs/design/theming.md, The switcher): the controls, or what stands in
// their place until the person's values have come (rules.md, section 5: a
// skeleton after 300 ms, "Kräver anslutning" while the first read waits
// for the connection, or its failure with "Försök igen"), and the footer's
// two parts, whose values they are and "Återställ". The footer tells
// nothing until the values have come. The frame reads the values once, and
// both take them from there (app/appearance.ts). When "Försök igen" has
// read the values, the button goes with the failure: the first setting,
// Läge, takes the focus that it had.

import { Button } from "@nortfox/ui";
import { useLayoutEffect, useRef } from "react";
import { useFrameAppearance } from "../app/appearance.ts";
import { Loading } from "../app/loading.tsx";
import { useTexts } from "../app/texts.tsx";
import { RowFailure } from "../companies/row-failure.tsx";
import { AppearanceControls } from "./controls.tsx";

export function Switcher({ level }: { readonly level: 2 | 3 }) {
  const { t } = useTexts();
  const appearance = useFrameAppearance();
  const { values, failure, waits, retry, retrying } = appearance;
  const controls = useRef<HTMLDivElement>(null);
  const retried = useRef(false);
  const shown = values !== undefined;
  useLayoutEffect(() => {
    if (!shown || !retried.current) {
      return;
    }
    retried.current = false;
    // Focus that the person moved on meanwhile stays where it is.
    if (document.activeElement === document.body) {
      controls.current?.querySelector<HTMLElement>("[role=radio][aria-checked=true]")?.focus();
    }
  }, [shown]);
  if (values !== undefined) {
    return <AppearanceControls appearance={appearance} values={values} level={level} ref={controls} />;
  }
  if (failure !== undefined) {
    return (
      <RowFailure
        failure={failure}
        failedText={t("appearance.look-failed")}
        onRetry={() => {
          retried.current = true;
          retry();
        }}
        busy={retrying}
      />
    );
  }
  return waits ? (
    <p role="status" className="text-sm text-muted-foreground">
      {t("outside.needs-connection")}
    </p>
  ) : (
    <div aria-busy>
      <Loading rows={6} />
    </div>
  );
}

/** Whose values show: the company's style, or the person's own. */
export function SourceText() {
  const { t } = useTexts();
  const { source } = useFrameAppearance();
  return source === undefined ? null : <p className="min-w-0 text-sm wrap-anywhere text-muted-foreground">{source === "own" ? t("appearance.source.own") : t("appearance.source.company")}</p>;
}

/** "Återställ": the default look at once, and the person's own values taken away. Where its row is narrow, as with a large font, its words go over its padding. */
export function ResetButton() {
  const { t } = useTexts();
  const { source, reset } = useFrameAppearance();
  return source === undefined ? null : (
    <Button type="button" variant="outline" className="max-w-full" onClick={reset}>
      {t("appearance.reset")}
    </Button>
  );
}
