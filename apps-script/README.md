# NSBC Safety Team Site & Schedule Editor (Google Apps Script)

A serverless team site and schedule editor hosted on Google Apps Script. The Web App runs under the deployer's Google account (`executeAs: "USER_DEPLOYING"`), so team members do **not** need Editor or Viewer permissions on the Google Sheets—only the deployer account needs Sheet access.

Sign-in uses an emailed six-digit OTP instead of browser OAuth identity. An email is accepted only when it appears in the configured Master Team Roster or App-Data `Members` tab. Codes expire after 15 minutes, are rate-limited for 60 seconds, and successful verification creates a six-hour server-side session.

## Setup & Deployment

1. **Create the App-Data Spreadsheet**
   - Create a Google Sheet (for example, *NSBC Safety App Data*) and copy its Spreadsheet ID from the URL.
   - Make sure the deployer's Google account has Editor access to this Sheet and to the three schedule Sheets. Team members do not need Sheet permissions.
   - On first load, the app automatically creates `OpenShifts`, `Announcements`, `Roles`, and `Members`.
   - The `Members` tab stores optional email-to-name mappings. The Master Team Roster takes precedence when configured.

2. **Open the Apps Script Project**
   - Go to [script.google.com](https://script.google.com) and open an existing project or create a new project.

3. **Add the Files**
   - Replace `Code.gs` with [Code.gs](./Code.gs).
   - Add an HTML file named `Index` and paste [Index.html](./Index.html).
   - In Project Settings, enable **Show "appsscript.json" manifest file in editor**, then replace `appsscript.json` with [appsscript.json](./appsscript.json).

4. **Set Script Properties**
   - Open **Project Settings → Script Properties** and add:
     - `SHEET_ID_PARKING_LOT` — Parking Lot Assignments Sheet ID
     - `SHEET_ID_LOCK_UP` — Lock Up Rotation Sheet ID
     - `SHEET_ID_PLATFORM` — Platform Assignments Sheet ID
     - `SHEET_ID_TEAM_ROSTER` — Master Team Roster Sheet ID (`Status`, `Name`, `Email`; `Armed` and `Phone` remain on the Sheet and are not shown publicly)
     - `SHEET_ID_APP_DATA` — NSBC Safety App Data Sheet ID
     - `ADMIN_EMAILS` — comma-separated admin email addresses
     - `GITHUB_TOKEN` — fine-grained GitHub PAT scoped to this repository with **Issues: Read and write**
     - `GITHUB_REPO` — repository slug in `owner/repo` format
     - Do not set `DRIVE_ISSUE_FOLDER_ID` manually. The script creates `NSBC Safety Issue Screenshots` in Drive on the first attachment upload and stores the folder ID automatically.

5. **Update the Web App Deployment**
   - Click **Deploy → Manage deployments**.
   - Select the existing Web App and click **Edit**.
   - Choose **New version**, set **Execute as** to `Me`, and set **Who has access** to `Anyone`.
   - Deploy to preserve the existing team URL.
   - For a first deployment, use **Deploy → New deployment → Web app** with those same settings.

## Features

- **Email OTP sign-in:** roster users enter their email, receive a six-digit code, and receive a six-hour server-side session after verification.
- **Home and My Shifts:** members see open shifts, upcoming assignments, and Google Calendar links for their shifts.
- **Open-shift workflow:** members release only their own assignments and claim available shifts; script locks keep Sheet and `OpenShifts` updates coordinated.
- **Schedule editor:** admins drag or tap members onto assignments. Non-admin users see read-only schedules.
- **Lockup handling:** Lockup assignments are read across rows 1-24 and remain aligned with monthly schedule data.
- **Master roster:** admins add, edit, and remove roster members. Master-roster names and emails synchronize sign-in, My Shifts, and schedule assignment lookups.
- **Announcements and roles:** admins create, pin, and delete announcements and edit role summaries and checklists.
- **Team roster search:** signed-in users can search the roster by name, status, email, or role.
- **Loading protection:** a full-page overlay blocks interactions while schedules load or while release, claim, save, and roster operations run.
- **Issue reports:** signed-in users submit text issues or one PNG, JPEG, GIF, WebP, or PDF attachment up to 10 MB. Attachments go to Google Drive and reports create a GitHub issue labeled `user-reported`.

## App-Data Tabs

On first load, the script creates these tabs if missing:

- `OpenShifts` — released/claimed shift records and audit fields
- `Announcements` — announcement title, body, pin state, author, and timestamp
- `Roles` — role title, summary, and checklist
- `Members` — optional email-to-name mappings used for sign-in and My Shifts

## Validation Checklist

- **OTP Sign-In:** Confirm a roster email receives a six-digit code, unknown emails receive only the generic response, and invalid or expired codes are rejected.
- **Session & Admin Guard:** Confirm non-admin controls are hidden and server calls reject non-admin edits. Confirm admins are authorized through `ADMIN_EMAILS`.
- **Single-Shift Release & Claim:** Release one My Shift and verify only that shift appears in Open Shifts. Claim it from another account and verify `OpenShifts` and the schedule Sheet update together.
- **Calendar Links:** Verify `+ Add to Calendar` opens a prefilled all-day Google Calendar event.
- **Loading Protection:** Verify the loading overlay appears during fetches and updates and that controls remain unavailable until operations finish.
- **Lockup Bounds:** Verify Lockup reads and edits only rows 1-24 and month assignments remain aligned.
- **Keyboard & Screen Reader:** Tab through navigation, status banners, OTP forms, and roster filters and confirm visible focus indicators.
- **Report Issue:** Confirm Report Issue is hidden while signed out. Submit text and an attachment, verify the Drive upload and GitHub issue metadata, and test the 10 MB and unsupported-file guards.
