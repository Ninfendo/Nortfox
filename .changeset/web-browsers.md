---
---

The web app supports Chrome and Edge 111 and later, Safari 16.4 and later, and Firefox 128 and later, the list that Tailwind 4 states for the styles. The build now writes the app for these browsers, and a lint rule refuses a built-in of JavaScript or of the URL API that one of them lacks, such as `URL.parse` or `Object.groupBy`, and a regular expression's v flag, in the code that reaches the browser. It does not check the DOM's late APIs. `deploy/README.md` gives the list under The browsers. A missing brand logo now gets a plain 404 from Caddy, with no SVG type.
