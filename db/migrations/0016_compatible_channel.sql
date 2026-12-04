-- SPDX-License-Identifier: AGPL-3.0-only
--
-- 0016 the compatible channel (slice 2e).
--
-- The behandlingshistorik records through which client a change came: rest
-- for /v1 and mcp for /mcp since 0005. The compatible API, /3, is a third,
-- compatible: a write through it records that channel on every history row
-- of its transaction. The history's check takes it now, before the first
-- compatible write. A later slice that adds a channel widens the check
-- again. See db/README.md.
ALTER TABLE audit.history DROP CONSTRAINT history_channel_known;
ALTER TABLE audit.history ADD CONSTRAINT history_channel_known CHECK (channel IN ('rest', 'mcp', 'compatible'));
