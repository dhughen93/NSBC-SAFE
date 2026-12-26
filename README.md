# NSBC-SAFE

Automated schedule reminders for the NSBC Safety Team. The app checks who is scheduled for the next church service and posts a summary message to the team's **GroupMe** chat.

- **Thursday–Sunday:** looks up the upcoming **Sunday** (or today if it is Sunday)
- **Monday–Wednesday:** looks up the upcoming **Wednesday** (or today if it is Wednesday)
- All dates are calculated in **Central Time** (`America/Chicago`).

---

## Requirements

### To run the app on a computer
1. **Node.js (v20 or newer)** installed.
2. Run `npm install` once in the project folder to install the spreadsheet reader (`xlsx`).
3. **Schedule data** from one of two sources:
   - **Local files (offline/testing):** `parking_lot.xlsx`, `lock_up.xlsx`, and `platform.xlsx` (or `.csv` versions) placed in the `data/` folder.
   - **Google Sheets (live/production):** A Google service account JSON key (with Viewer access to the sheets) and the Spreadsheet IDs for:
     - *2027 Lock Up Rotation*
     - *2027 Parking Lot Assignments*
     - *2027 Platform Assignments*

### To receive notifications
- You must be in the **NSBC Safety Team GroupMe chat** where the GroupMe bot is added, with GroupMe notifications turned on in the app.
- To actually send a message to GroupMe (instead of previewing it on screen), the app must be running with `APP_ENV=production`, `DRY_RUN=false`, and a valid `GROUPME_BOT_ID`.

---

## Running Locally

### 1. First-time setup
1. Make a copy of `.env.example` and name it `.env`.
2. Open `.env` and fill in your settings (never share or commit `.env` to Git).

### 2. Development / Dry-Run Mode (Safe Testing)
In development or dry-run mode, **nothing is posted to GroupMe**. The message is only printed to your terminal screen.

In `.env`, use:
```env
APP_ENV=development
DRY_RUN=true
SCHEDULE_SOURCE=local
```

Then run:
```powershell
npm start
```

To generate anonymized sample spreadsheets and run the offline tests:
```powershell
node scripts/generateSampleData.js
npm test
```

### 3. Production Mode (Live Google Sheets + GroupMe)
In production mode, the app pulls live schedules from Google Sheets and posts the message to GroupMe.

In `.env`, set:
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

> **Tip:** If you want to test reading your live Google Sheets **without** posting to GroupMe, set `DRY_RUN=true` before running `npm start`.

Then run:
```powershell
npm start
```

*(For automated runs, `.github/workflows/workflow-notify.yml` runs this same production command via GitHub Actions using Repository Secrets.)*

---

## Understanding the Output

When the app runs, it builds a message like this:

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

- **Header (`2027-01-03`):** The date of the upcoming Sunday or Wednesday service.
- **Parking Lot:**
  - `[M]` = Morning service
  - `[E]` = Evening service
  - No tag = Wednesday evening service
- **Lockup:** The two members assigned to lock up the building for that month.
- **Platform:** Shown **only on Sundays** (omitted on Wednesdays). If no one is listed for that Sunday, it displays `Platform: None scheduled` so missing entries are easy to spot.
- **Dry-run prefix (`[DRY-RUN GroupMe (...)]`):** Indicates the message was **only printed to your screen** and was **not** sent to GroupMe.

---

## Editing Schedules (Google Apps Script Web App)
To update schedules via a drag-and-drop web UI without running a server, see [apps-script/README.md](apps-script/README.md).
