// SPDX-License-Identifier: AGPL-3.0-only

// A QR code that the page draws itself (plan D39; docs/design/rules.md,
// section 3; login.md, section 2): uqr's encode gives the matrix of modules,
// and the page draws its dark modules in JSX as one SVG path, a rectangle
// for each run of dark modules in a row. Black on a white tile, with a quiet
// zone of four modules, never inverted, also in dark mode: the exception of
// docs/design/README.md, rule 2. The system's forced colours, such as a
// dark contrast theme, change neither: they would take the tile's white and
// leave the path's black, and no app could read the code. Never an SVG text, a data: or a blob:
// address, so nothing loads and the CSP's img-src 'self' holds. The
// invitation page shows the authenticator app's secret with it, and BankID's
// view its code (bankid/qr-way.tsx, and in full screen bankid/full-screen.tsx),
// in a button that has the name: so the code can be hidden from a screen
// reader, and its tile is a span, since a button may hold no div. Slice 2g's
// profile screens use it too.

import { useMemo } from "react";
import { encode } from "uqr";

/** The quiet zone around the code, in modules. */
const QUIET_ZONE = 4;

/** The path of the matrix's dark modules: one rectangle for each run of them in a row. */
export function qrPath(rows: readonly (readonly boolean[])[]): string {
  const parts: string[] = [];
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (row[x] === true) {
        const start = x;
        while (row[x] === true) {
          x += 1;
        }
        parts.push(`M${String(start)} ${String(y)}h${String(x - start)}v1h-${String(x - start)}z`);
      } else {
        x += 1;
      }
    }
  });
  return parts.join("");
}

export interface QrCodeProps {
  /** What the code holds, such as an otpauth URI. It stays in memory, as the component's props. */
  readonly text: string;
  /** The code's name for a screen reader; with none the code is hidden from it, as in a button that has the name. */
  readonly label?: string | undefined;
  /** Its width and height, in pixels or as a length of CSS, such as one that follows the window; 200 px by default. It is smaller in a place that is narrower. */
  readonly size?: number | string | undefined;
}

export function QrCode({ text, label, size = 200 }: QrCodeProps) {
  const { modules, path } = useMemo(() => {
    const code = encode(text, { border: QUIET_ZONE, ecc: "M" });
    return { modules: code.size, path: qrPath(code.data) };
  }, [text]);
  return (
    <span className="block w-fit bg-white forced-color-adjust-none">
      <svg role={label === undefined ? undefined : "img"} aria-label={label} aria-hidden={label === undefined || undefined} style={{ width: size }} viewBox={`0 0 ${String(modules)} ${String(modules)}`} shapeRendering="crispEdges" className="block h-auto max-w-full">
        <path d={path} fill="#000" />
      </svg>
    </span>
  );
}
