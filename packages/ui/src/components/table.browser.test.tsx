// SPDX-License-Identifier: AGPL-3.0-only

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it } from "vitest";
import { cdp, page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./table.tsx";

// The texts come from the catalogue, as a screen's do. A test needs some
// text, not a particular one, so each is a key whose text suits its part.
const { t } = translator("sv", sv);
const FIRST = t("scope.bookkeeping");
const SECOND = t("scope.companies");
const BOOK = t("permission.vouchers.book");
const ALTER = t("permission.vouchers.alter");

/** A table with two columns and one row, whose cells stand under each other when `stacked`. */
async function shown(stacked = false) {
  const block = stacked ? "block" : undefined;
  await render(
    <Table className={cn("w-96", block)}>
      <TableHeader className={block}>
        <TableRow className={block}>
          <TableHead className={block}>{FIRST}</TableHead>
          <TableHead className={block}>{SECOND}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody className={block}>
        <TableRow className={block}>
          <TableCell className={block}>{BOOK}</TableCell>
          <TableCell className={block}>{ALTER}</TableCell>
        </TableRow>
      </TableBody>
    </Table>,
  );
}

/** Class names in one string, without what is undefined. */
function cn(...names: readonly (string | undefined)[]): string {
  return names.filter((name) => name !== undefined).join(" ");
}

/** A node of Chromium's accessibility tree, as Accessibility.getFullAXTree gives it. */
interface AxNode {
  readonly nodeId: string;
  readonly parentId?: string;
  readonly childIds: readonly string[];
  readonly role: { readonly value: string };
  readonly name?: { readonly value: string };
}

interface FrameTree {
  readonly frame: { readonly id: string };
  readonly childFrames?: readonly FrameTree[];
}

/** The page's frames: the tests run in one of them. */
const framesOf = (tree: FrameTree): string[] => [tree.frame.id, ...(tree.childFrames ?? []).flatMap(framesOf)];

/** The roles of a table's parts in Chromium's accessibility tree, each with its name, in the order of the page. */
async function rolesInTree(): Promise<string[]> {
  const session = cdp() as unknown as { send(method: string, params?: object): Promise<unknown> };
  const { frameTree } = (await session.send("Page.getFrameTree")) as { readonly frameTree: FrameTree };
  const found: string[] = [];
  for (const frameId of framesOf(frameTree)) {
    const { nodes } = (await session.send("Accessibility.getFullAXTree", { frameId })) as { readonly nodes: readonly AxNode[] };
    const walk = (node: AxNode): void => {
      if (["table", "rowgroup", "row", "columnheader", "cell"].includes(node.role.value)) {
        found.push(`${node.role.value} ${node.name?.value ?? ""}`.trim());
      }
      for (const child of nodes.filter((each) => node.childIds.includes(each.nodeId))) {
        walk(child);
      }
    };
    nodes.filter((node) => node.parentId === undefined).forEach(walk);
  }
  return found;
}

describe("Table", () => {
  it("each part carries its role", async () => {
    await shown();
    const roleOf = (slot: string) => document.querySelector(`[data-slot="${slot}"]`)?.getAttribute("role");
    expect(["table", "table-header", "table-body", "table-row", "table-head", "table-cell"].map(roleOf)).toEqual([
      "table",
      "rowgroup",
      "rowgroup",
      "row",
      "columnheader",
      "cell",
    ]);
    await expect.element(page.getByRole("table")).toHaveClass("cn-table", "w-96");
    expect(page.getByRole("columnheader").elements().map((head) => head.textContent)).toEqual([FIRST, SECOND]);
    expect(page.getByRole("cell").elements().map((cell) => cell.textContent)).toEqual([BOOK, ALTER]);
  });

  it("Table, TableHead and TableCell pass through the props they take by name: children, className, scope, colSpan and headers", async () => {
    await render(
      <Table className="w-80">
        <TableHeader>
          <TableRow>
            <TableHead id="first" className="w-20" scope="colgroup" colSpan={2}>
              {FIRST}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell className="w-10" colSpan={2} headers="first">
              {BOOK}
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    await expect.element(page.getByRole("table")).toHaveClass("cn-table", "w-80");
    const head = page.getByRole("columnheader");
    await expect.element(head).toHaveClass("cn-table-head", "w-20");
    await expect.element(head).toHaveAttribute("id", "first");
    await expect.element(head).toHaveAttribute("scope", "colgroup");
    await expect.element(head).toHaveAttribute("colspan", "2");
    await expect.element(head).toHaveTextContent(FIRST);
    const cell = page.getByRole("cell");
    await expect.element(cell).toHaveClass("cn-table-cell", "w-10");
    await expect.element(cell).toHaveAttribute("colspan", "2");
    await expect.element(cell).toHaveAttribute("headers", "first");
    await expect.element(cell).toHaveTextContent(BOOK);
  });

  it("a column's head says that it heads its column, when the caller gives no scope", async () => {
    await shown();
    await expect.element(page.getByRole("columnheader").first()).toHaveAttribute("scope", "col");
  });

  it("the roles hold when CSS stacks the cells", async () => {
    await shown(true);
    expect(getComputedStyle(page.getByRole("cell").first().element()).display).toBe("block");
    expect(await rolesInTree()).toEqual([
      "table",
      "rowgroup",
      "row",
      `columnheader ${FIRST}`,
      `columnheader ${SECOND}`,
      "rowgroup",
      "row",
      `cell ${BOOK}`,
      `cell ${ALTER}`,
    ]);
  });
});
