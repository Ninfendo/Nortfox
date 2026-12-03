// SPDX-License-Identifier: AGPL-3.0-only

import type { HealthState } from "./health.ts";
import { texts } from "./texts.ts";

export function HealthStatus({ state }: { readonly state: HealthState }) {
  const { t } = texts;
  switch (state.kind) {
    case "checking":
      return <p className="text-neutral-500">{t("health.checking")}</p>;
    case "up":
      return <p>{t("health.up", { version: state.version })}</p>;
    case "down":
      return (
        <p role="alert" className="text-red-700 dark:text-red-400">
          {texts.text(state.reason)}
        </p>
      );
  }
}
