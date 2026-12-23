# Shared contract files

Read by the tests of the server, the browser extension and the Android
app, so that a change made on one side only fails the CI.

- `success-page.html`: the page the server renders after a complete
  sequence. After a deliberate change: `npm test -- -u` at the root.
- `instances.json`: instances with the fields each client must refuse and
  the number of warnings.
- `export.json`: an encrypted export written by the extension, and
  `export-expected.json`, what it holds. The password has accents and an
  emoji on purpose: each platform must encode it the same way.

Every value here is made up.
