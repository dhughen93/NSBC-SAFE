---
trigger: glob
globs: "*.gs, gas/**/*.gs, gas/**/*.js, appsscript.json"
description: "Google Apps Script V8 runtime rules, batching, and manifest limits."
---
# Google Apps Script rules
- Target the Apps Script V8 runtime using top-level functions and built-in services (`SpreadsheetApp`, `PropertiesService`, `HtmlService`, `UrlFetchApp`).
- Never use Node-only APIs (`import`/`export`, `require`, `fs`, `process.env`, `Buffer`, or npm packages).
- Batch spreadsheet operations with `getValues()` and `setValues()`; never call `getValue()` or `setValue()` inside loops.
- Keep `doGet(e)`, `doPost(e)`, and `SpreadsheetApp` calls in thin wrapper functions separate from plain data-transform helpers.
- Read secrets and sheet IDs from `PropertiesService.getScriptProperties()`; do not hardcode tokens or add extra OAuth scopes to `appsscript.json` unless requested.