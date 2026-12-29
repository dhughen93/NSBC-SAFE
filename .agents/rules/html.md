---
trigger: glob
globs: "*.html, public/**/*.html, gas/**/*.html"
description: "Frontend HTML, inline JS, and Google Apps Script HtmlService rules."
---
# HTML rules
- Keep markup, CSS, and client JS minimal and dependency-free (no build step or framework imports).
- Match the hosting target of the edited file:
  - In Apps Script `HtmlService` files (under `gas/`), call server functions with `google.script.run.withSuccessHandler(...).withFailureHandler(...)` instead of `fetch()` to local paths.
  - In standalone/Node-served HTML files, call HTTP endpoints with `fetch()` and check `res.ok`.
- Escape user-supplied text with `textContent` instead of raw `innerHTML`.
- Keep inputs paired with `<label>` tags and return clear inline error text on failed calls.