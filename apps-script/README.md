# NSBC Safety Team Site & Schedule Editor (Google Apps Script)

A serverless team site and drag-and-drop schedule editor hosted on Google Apps Script. The Web App runs under the deployer's Google account (`executeAs: "USER_DEPLOYING"`), so team members do **not** need Editor (or Viewer) permissions on the Google Sheets—only the deployer account needs Sheet access, and users sign in via **Sign in with Google** (Google Identity Services) for verified identity.

## Setup & Deployment

1. **Create the App-Data Spreadsheet**
   - Create a new Google Sheet (e.g., *NSBC Safety App Data*) and copy its Spreadsheet ID from the URL.
   - Make sure the **deployer's Google account** has **Editor** access to this Sheet and to the three schedule Sheets (team members do not need Sheet permissions).
   - On first load, the app automatically creates four tabs: `OpenShifts`, `Announcements`, `Roles`, and `Members`.
   - In the `Members` tab, add rows mapping each member's Google `email` (Col A) to their `name` (Col B) so **My Shifts** can match their assignments.

2. **Create a Google Sign-In OAuth Client ID**
   - In [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services → Credentials → Create Credentials → OAuth client ID → Web application**.
   - Under **Authorized JavaScript origins**, add `https://script.google.com` (and if your browser console shows a `https://n-...-script.googleusercontent.com` sandbox origin when rendering the Sign-In button, add that origin as well).
   - Copy the **Client ID** (looks like `...apps.googleusercontent.com`).

3. **Open the Apps Script Project**
   - Go to [script.google.com](https://script.google.com) and open your existing project (or click **New project** if setting up from scratch).

4. **Add the Files**
   - Replace the contents of `Code.gs` with [Code.gs](./Code.gs).
   - Click **+** next to Files → **HTML**, name it `Index`, and paste [Index.html](./Index.html).
   - In **Project Settings**, check **Show "appsscript.json" manifest file in editor**, then open `appsscript.json` and paste [appsscript.json](./appsscript.json).

5. **Set Script Properties**
   - Open **Project Settings → Script Properties → Add script property** and add:
     - `SHEET_ID_PARKING_LOT` — ID from *2027 Parking Lot Assignments*
     - `SHEET_ID_LOCK_UP` — ID from *2027 Lock Up Rotation*
     - `SHEET_ID_PLATFORM` — ID from *2027 Platform Assignments*
     - `SHEET_ID_TEAM_ROSTER` — ID from your *Master Team Roster* Sheet (`Status`, `Name`, `Email`; `Armed` and `Phone` remain on the sheet only and are never displayed on the site)
     - `SHEET_ID_APP_DATA` — ID from your *NSBC Safety App Data* Sheet
     - `ADMIN_EMAILS` — comma-separated list of admin email addresses (for announcements, role descriptions, team roster edits, and drag-and-drop schedule editing)
     - `GOOGLE_CLIENT_ID` — your OAuth 2.0 Web Client ID from step 2
     - `GITHUB_TOKEN` — fine-grained GitHub Personal Access Token scoped to `NSBC-SAFE` with **Issues: Read and write**
     - `GITHUB_REPO` — repository slug in `owner/repo` format (e.g. `your-user/NSBC-SAFE`)
     - *(Do **not** add `DRIVE_ISSUE_FOLDER_ID` manually—on the first screenshot upload, the script creates **`NSBC Safety Issue Screenshots`** in Drive and saves `DRIVE_ISSUE_FOLDER_ID` automatically so it works with `drive.file` scope.)*

6. **Update Existing Web App Deployment**
   - Click **Deploy → Manage deployments**.
   - Select your existing Web App deployment and click **Edit** (pencil icon).
   - Under **Version**, choose **New version** (with **Execute as:** `Me` and **Who has access:** `Anyone with Google account` or your Google Workspace domain).
   - Click **Deploy** so the existing Web App URL stays unchanged for your team.
   - *(If deploying for the first time, use **Deploy → New deployment → Web app** with those same settings.)*

## Validation Checklist
- **Identity & Admin Guard:** Sign in as a non-admin and verify announcement/role edit controls are hidden (and server calls reject non-admins).
- **Single-Shift Release & Claim:** In **My Shifts**, click **Release Shift** on one shift and verify only that shift appears in **Open Shifts**; claim it with another account and verify both `OpenShifts` and the target schedule Sheet update atomically.
- **Calendar Links:** Click **+ Add to Calendar** on a shift card and verify a prefilled all-day Google Calendar event opens.
- **Keyboard & Screen Reader Navigation:** Tab through navigation buttons, status banner (`role="status"`), and roster filter input to confirm visible focus outlines.
- **Report Issue (GitHub):**
  - Confirm **Report Issue** is hidden when signed out.
  - Submit a text-only issue and verify it opens in GitHub with the `user-reported` label and reporter metadata.
  - Submit an issue with a single screenshot/PDF (≤ 10 MB) and verify it uploads to **`NSBC Safety Issue Screenshots`** in Google Drive and links cleanly in the GitHub issue body.
  - Try selecting a file > 10 MB or an unsupported type and verify it is rejected before upload.
  - Verify an invalid/missing `GITHUB_TOKEN` surfaces a clear error inside the modal without clearing your message.
