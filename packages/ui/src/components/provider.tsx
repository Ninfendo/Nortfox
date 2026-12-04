// SPDX-License-Identifier: AGPL-3.0-only

import { CSPProvider } from "@base-ui/react/csp-provider";
import type { ReactNode } from "react";

/**
 * Wraps every screen. Base UI's scroll area and select would put a <style>
 * element of their own on the page, which the CSP refuses (style-src
 * 'self', D23), so they render none here, and theme.css holds the rule
 * they need (plan 2.2).
 */
export function UiProvider({ children }: { readonly children: ReactNode }) {
  return <CSPProvider disableStyleElements>{children}</CSPProvider>;
}
