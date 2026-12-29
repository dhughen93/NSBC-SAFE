---
trigger: glob
globs: "src/**/*.js, scripts/**/*.js, package.json"
description: "Node.js ES module conventions, local checks, and boundaries."
---
# Node.js rules
- Use ES modules (`import` / `export` matching `"type": "module"` in `package.json`); do not write `require()` or `module.exports`.
- Use Node built-in APIs (`fs`, `path`, `process.env`) only in Node files, never inside `.gs` or browser HTML files.
- Keep data-parsing helpers pure (plain arrays/objects in and out) so logic stays easy to test without side effects.
- Do not add new npm dependencies unless asked.
- Verify changes with `node --check <file>` and `npm start` (or `npm test` if defined).