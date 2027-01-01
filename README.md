# NSBC-SAFE

NSBC-SAFE manages and announces the NSBC Safety Team schedule. It reads parking-lot, lock-up, and platform assignments, posts a concise schedule summary to the team's **GroupMe** chat, and includes a Google Apps Script web editor for team and schedule management.

- **Thursday–Sunday:** uses the upcoming Sunday, or today on Sunday.
- **Monday–Wednesday:** uses the upcoming Wednesday, or today on Wednesday.
- **Automated runs:** GitHub Actions sends notifications at **8:07 AM Central Time** on Sundays and Wednesdays.
- All notifier date calculations use **Central Time** (`America/Chicago`).

## Features

- Reads schedules from local `.xlsx`/`.csv` files or live Google Sheets.
- Sends schedule summaries to a GroupMe bot, or prints them in dry-run mode.
- Provides a web-based schedule editor with roster-verified email sign-in and admin permissions.
- Supports Home and My Shifts, open-shift claiming/releasing, announcements, role descriptions, and a searchable team roster.
- Keeps master roster names synchronized with the schedule editor; phone numbers are not shown in the web interface.
- Blocks schedule interactions behind a loading overlay while Sheet data loads or updates.
- Preserves Lockup assignments in editable rows 1-24 and keeps released Lockup shifts visible for claim/release workflows.
- Lets signed-in users report issues to GitHub, with optional screenshot/PDF attachments uploaded through Google Drive.

## Requirements

- **Node.js 20 or newer**
- **GitHub Actions** for scheduled production notifications, or a local runner
- A **GroupMe bot** for live notifications
- One of the schedule sources below:
  - **Local:** `parking_lot.xlsx`, `lock_up.xlsx`, and `platform.xlsx` (or `.csv` versions) in `data/`
  - **Google Sheets:** a service account with Viewer access plus the IDs for the lock-up, parking-lot, and platform spreadsheets

To post to GroupMe, set `APP_ENV=production`, `DRY_RUN=false`, and provide a valid `GROUPME_BOT_ID`.

## Running Locally

### First-time setup

1. Run `npm install`.
2. Make a copy of `.env.example` and name it `.env`.
3. Fill in the settings in `.env`. Never share or commit `.env`.

### Development / dry-run mode

Dry-run mode prints the message locally and never posts it to GroupMe:

```env
APP_ENV=development
DRY_RUN=true
SCHEDULE_SOURCE=local
TIMEZONE=America/Chicago
DATA_DIR=./data
```

Then run:

```powershell
npm start
```

Generate anonymized sample schedules and run the offline tests:

```powershell
node scripts/generateSampleData.js
npm test
```

### Production mode

Production mode reads live Google Sheets and posts to GroupMe:

```env
APP_ENV=production
DRY_RUN=false
SCHEDULE_SOURCE=sheets
TIMEZONE=America/Chicago
GOOGLE_SERVICE_ACCOUNT_KEY=<contents-or-path-of-your-service-account-json>
SHEET_ID_LOCK_UP=<lock-up-sheet-id>
SHEET_ID_PARKING_LOT=<parking-lot-sheet-id>
SHEET_ID_PLATFORM=<platform-sheet-id>
GROUPME_BOT_ID=<your-groupme-bot-id>
```

`GOOGLE_APPLICATION_CREDENTIALS` is also supported as an alternative to `GOOGLE_SERVICE_ACCOUNT_KEY`.

To read live sheets without posting, set `DRY_RUN=true` and run `npm start`.

Automated notifications use `.github/workflows/workflow-notify.yml` and repository secrets for the Google credentials, sheet IDs, and GroupMe bot ID.

## Notification Output

Example message:

```text
NSBC Safety Team (2027-01-03)

Parking Lot:
- [M] Extra Duty Officer
- [E] Doe, John

Lockup:
- John Doe
- Jane Smith

Platform:
- John Doe
```

- **Header:** the upcoming Sunday or Wednesday date.
- **Parking Lot:** `[M]` is morning, `[E]` is evening, and a Wednesday assignment has no tag.
- **Lockup:** the two members assigned to lock up for the month.
- **Platform:** shown only on Sundays. It says `Platform: None scheduled` when no assignment is found.
- **Dry-run output:** prefixed with `[DRY-RUN GroupMe (...)]`; the message was not sent.

## Schedule Web Editor

The Google Apps Script web app provides a visual schedule interface without running a local server. It includes:

- Schedule tabs for Parking Lot, Lockup, and Platform.
- Home, My Shifts, and Open Shifts views.
- Shift claiming and releasing.
- Announcements and role descriptions.
- A synchronized team roster.
- Admin-only schedule and roster editing.
- Roster-verified email sign-in with a six-digit, 15-minute OTP and a six-hour server-side session.
- Admin-only schedule and roster editing guarded by server-side authorization.

Detailed deployment, OTP sign-in, Script Properties, and issue-report setup are documented in [apps-script/README.md](apps-script/README.md). No server process is required; the web app runs as a Google Apps Script web deployment.
