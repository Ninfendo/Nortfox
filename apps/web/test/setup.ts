// SPDX-License-Identifier: AGPL-3.0-only

// Each browser test of the web app runs with the app's own CSS, as the page
// does: packages/ui's theme and the classes of the web app's sources. The
// root of the app puts the default look on the page when a test renders it.

import "../src/styles.css";
