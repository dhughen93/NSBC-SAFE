# NSBC Safety Schedule Editor (Google Apps Script)

A serverless drag-and-drop schedule editor hosted on Google Apps Script. Editors sign in with their own Google account and use their own Google Sheets permissions—keeping the GroupMe notifier's read-only service account separate.

## Setup & Deployment

1. **Create the Apps Script project**
   - Go to [script.google.com](https://script.google.com) and click **New project**.
   - Name it `NSBC Safety Schedule Editor`.

2. **Add the files**
   - Replace the contents of `Code.gs` with [Code.gs](./Code.gs).
   - Click **+** next to Files → **HTML**, name it `Index`, and paste [Index.html](./Index.html).
   - In **Project Settings**, check **Show "appsscript.json" manifest file in editor**, then open `appsscript.json` and paste [appsscript.json](./appsscript.json).

3. **Set Spreadsheet IDs (Script Properties)**
   - Open **Project Settings → Script Properties → Add script property** and add:
     - `SHEET_ID_PARKING_LOT` — ID from your *2027 Parking Lot Assignments* Google Sheet URL
     - `SHEET_ID_LOCK_UP` — ID from your *2027 Lock Up Rotation* Google Sheet URL
     - `SHEET_ID_PLATFORM` — ID from your *2027 Platform Assignments* Google Sheet URL

4. **Deploy as a Web App**
   - Click **Deploy → New deployment → Select type: Web app**.
   - **Execute as:** `User accessing the web app`
   - **Who has access:** `Anyone with Google account` (or your Google Workspace domain)
   - Click **Deploy** and copy the Web App URL for your schedulers.

## Permissions & Calendar Links
- **Editing:** Only users who have **Editor** access on the three Google Sheets can save changes. Users with Viewer-only access will see an error if they try to save.
- **Calendar links:** Each shift card includes a **+ Add to Calendar** link that opens a prefilled all-day Google Calendar event in the user's own browser—no Calendar OAuth or phone verification required.
