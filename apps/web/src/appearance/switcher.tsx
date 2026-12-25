// SPDX-License-Identifier: AGPL-3.0-only

// What the side panel "Utseende" and the page "Mitt utseende" both hold
// (docs/design/theming.md, The switcher): the controls, or what stands in
// their place until the person's values have come (rules.md, section 5: a
// skeleton after 300 ms, "Kräver anslutning" while the first read waits
// for the connection, or its failure with "Försök igen"), and the footer's
// two parts, whose values they are and "Återställ". The footer tells
// nothing until the values have come. The frame reads the values once, and
// both take them from there (app/appearance.ts).

import { Button } from "@nortfox/ui";
import { useFrameAppearance } from "../app/appearance.ts";
import { Loading } from "../app/loading.tsx";
import { useTexts } from "../app/texts.tsx";
import { RowFailure } from "../companies/row-failure.tsx";
import { AppearanceControls } from "./controls.tsx";

export function Switcher({ level }: { readonly level: 2 | 3 }) {
  const { t } = useTexts();
  const appearance = useFrameAppearance();
  const { values, failure, waits, retry, retrying } = appearance;
  if (values !== undefined) {
    return <AppearanceControls appearance={appearance} values={values} level={level} />;
  }
  if (failure !== undefined) {
    return <RowFailure failure={failure} failedText={t("appearance.look-failed")} onRetry={retry} busy={retrying} />;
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
  return source === undefined ? null : <p className="text-sm text-muted-foreground">{source === "own" ? t("appearance.source.own") : t("appearance.source.company")}</p>;
}

/** "Återställ": the default look at once, and the person's own values taken away. */
export function ResetButton() {
  const { t } = useTexts();
  const { source, reset } = useFrameAppearance();
  return source === undefined ? null : (
    <Button type="button" variant="outline" onClick={reset}>
      {t("appearance.reset")}
    </Button>
  );
}
