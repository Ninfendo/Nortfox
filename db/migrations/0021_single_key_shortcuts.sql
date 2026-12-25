-- SPDX-License-Identifier: AGPL-3.0-only
--
-- 0021 the one-key shortcuts switch (slice 2d, part 4b). A person's
-- appearance gains "Kortkommandon med en tangent": whether a shortcut of one
-- character with no modifier, such as ?, works (docs/design/rules.md,
-- section 9; WCAG 2.1.4). It is on by default, so a row that was saved
-- before this migration reads true. The switch is the person's own, like
-- the other values of the row: the table's policies by person and its grant
-- hold it as they hold them, and deleting an identity erases it with the
-- row. See db/README.md, the schema access.

ALTER TABLE access.appearances ADD COLUMN single_key_shortcuts boolean NOT NULL DEFAULT true;
