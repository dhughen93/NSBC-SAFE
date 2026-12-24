import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';

const MONTH_ABBRS = [
  'jan', 'feb', 'mar', 'apr', 'may', 'jun',
  'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
];

const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';

/**
 * Return calendar date parts for a given instant in the target IANA timezone
 * without UTC drift.
 *
 * @param {Date} [date=new Date()] - Instant to evaluate.
 * @param {string} [timeZone='America/Chicago'] - IANA timezone identifier.
 * @returns {{ dateStr: string, year: number, month: number, day: number, isSunday: boolean }}
 */
export function getDatePartsInTimeZone(date = new Date(), timeZone = 'America/Chicago') {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  });

  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value]),
  );

  return {
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    isSunday: parts.weekday === 'Sun',
  };
}

const WEEKDAY_TO_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/**
 * Resolve the next church service date (Sunday for Thu–Sun, Wednesday for Mon–Wed)
 * in the target IANA timezone without UTC/DST drift.
 *
 * @param {Date} [date=new Date()] - Reference instant.
 * @param {string} [timeZone='America/Chicago'] - IANA timezone identifier.
 * @returns {{ dateStr: string, year: number, month: number, day: number, isSunday: boolean }}
 */
export function getNextServiceDateParts(date = new Date(), timeZone = 'America/Chicago') {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  });

  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value]),
  );

  const dow = WEEKDAY_TO_INDEX[parts.weekday];
  // Thu(4)-Sun(0) -> upcoming Sunday; Mon(1)-Wed(3) -> upcoming Wednesday
  const offsetDays = dow === 0 ? 0 : dow <= 3 ? 3 - dow : 7 - dow;

  const target = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) + offsetDays));
  const year = target.getUTCFullYear();
  const month = target.getUTCMonth() + 1;
  const day = target.getUTCDate();

  return {
    dateStr: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    year,
    month,
    day,
    isSunday: target.getUTCDay() === 0,
  };
}

/**
 * Normalize an Excel/Sheets cell value (serial number or date string) to `YYYY-MM-DD`
 * without local/UTC timezone conversion.
 *
 * @param {unknown} value - Raw cell value from SheetJS or Google Sheets API.
 * @returns {string | null} Normalized `YYYY-MM-DD` string, or `null` if not a valid date.
 */
export function normalizeExcelDate(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (!parsed || !parsed.y || !parsed.m || !parsed.d) {
      return null;
    }
    const y = String(parsed.y).padStart(4, '0');
    const m = String(parsed.m).padStart(2, '0');
    const d = String(parsed.d).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    const slashMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (slashMatch) {
      const month = Number(slashMatch[1]);
      const day = Number(slashMatch[2]);
      let year = Number(slashMatch[3]);
      if (year < 100) {
        year += year < 70 ? 2000 : 1900;
      }
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }

    const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (isoMatch) {
      return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    }
  }

  return null;
}

function normalizeNameKey(name) {
  return String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizePhone(value) {
  if (value == null) return null;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseMonthIndex(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim().slice(0, 3).toLowerCase();
  const idx = MONTH_ABBRS.indexOf(key);
  return idx >= 0 ? idx + 1 : null;
}

function resolveLocalSchedulePath(dataDir, baseName) {
  const xlsxPath = path.join(dataDir, `${baseName}.xlsx`);
  if (fs.existsSync(xlsxPath)) return xlsxPath;

  const csvPath = path.join(dataDir, `${baseName}.csv`);
  if (fs.existsSync(csvPath)) return csvPath;

  throw new Error(`Schedule file not found for "${baseName}" (checked ${xlsxPath} and ${csvPath})`);
}

function readLocalSheetRows(dataDir, baseName, sheetName = 'Sheet1') {
  const filePath = resolveLocalSchedulePath(dataDir, baseName);
  const workbook = XLSX.readFile(filePath, { cellDates: false });
  const sheet = workbook.Sheets[sheetName] ?? workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) {
    throw new Error(`Worksheet "${sheetName}" not found in ${filePath}`);
  }
  return XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null });
}

function loadServiceAccountCredentials() {
  const rawKey = process.env.GOOGLE_SERVICE_ACCOUNT_KEY?.trim();
  const keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();

  if (rawKey) {
    return rawKey.startsWith('{')
      ? JSON.parse(rawKey)
      : JSON.parse(fs.readFileSync(rawKey, 'utf8'));
  }

  if (keyPath) {
    return JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  }

  throw new Error(
    'Missing Google service account credentials (set GOOGLE_SERVICE_ACCOUNT_KEY or GOOGLE_APPLICATION_CREDENTIALS).',
  );
}

async function getGoogleAccessToken() {
  const creds = loadServiceAccountCredentials();
  const nowSec = Math.floor(Date.now() / 1000);

  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: creds.client_email,
      scope: SHEETS_SCOPE,
      aud: OAUTH_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  ).toString('base64url');

  const signingInput = `${header}.${payload}`;
  const signature = crypto
    .createSign('RSA-SHA256')
    .update(signingInput)
    .sign(creds.private_key, 'base64url');

  const response = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${signingInput}.${signature}`,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Google OAuth token request failed (${response.status}): ${body || response.statusText}`);
  }

  const data = await response.json();
  if (!data.access_token) {
    throw new Error('Google OAuth token response did not include access_token.');
  }
  return data.access_token;
}

async function fetchGoogleSheetRows(spreadsheetId, accessToken, range = 'Sheet1') {
  if (!spreadsheetId) {
    throw new Error('Missing Google Spreadsheet ID.');
  }

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Google Sheets API error for ${spreadsheetId} (${response.status}): ${body || response.statusText}`);
  }

  const data = await response.json();
  return data.values ?? [];
}

function buildPhoneLookup(rows, startRowIndex, nameCol = 3, phoneCol = 4) {
  const map = new Map();
  for (let i = startRowIndex; i < rows.length; i += 1) {
    const row = rows[i] ?? [];
    const rawName = row[nameCol];
    if (rawName == null) continue;

    const nameKey = normalizeNameKey(rawName);
    if (nameKey === 'notes' || nameKey === 'notes:') break;

    const phone = normalizePhone(row[phoneCol]);
    if (nameKey && phone) {
      map.set(nameKey, phone);
    }
  }
  return map;
}

function parseParkingLotRows(rows, dateStr) {
  const shifts = [];
  // Row 1: title, Row 2: headers (Date, Time, Name, Phone Number)
  for (let i = 2; i < rows.length; i += 1) {
    const row = rows[i] ?? [];
    const rowDate = normalizeExcelDate(row[0]);
    if (rowDate !== dateStr) continue;

    const name = row[2] != null ? String(row[2]).trim() : '';
    if (!name) continue;

    const rawTime = row[1] != null ? String(row[1]).trim().toUpperCase() : '';
    const time = rawTime === 'M' || rawTime === 'E' ? rawTime : null;

    shifts.push({
      date: rowDate,
      time,
      name,
      phone: normalizePhone(row[3]),
    });
  }
  return shifts;
}

function parseLockUpRows(rows, month) {
  // D1 has "Phone Numbers" header; entries start at row 2 (index 1)
  const phoneMap = buildPhoneLookup(rows, 1, 3, 4);
  const assignments = [];

  let currentMonth = null;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i] ?? [];
    const parsedMonth = parseMonthIndex(row[0]);
    if (parsedMonth !== null) {
      currentMonth = parsedMonth;
    }

    if (currentMonth !== month) continue;

    const name = row[1] != null ? String(row[1]).trim() : '';
    if (!name) continue;

    assignments.push({
      month: currentMonth,
      name,
      phone: phoneMap.get(normalizeNameKey(name)) ?? null,
    });
  }
  return assignments;
}

function parsePlatformRows(rows, dateStr, isSunday) {
  if (!isSunday) return [];

  // D4:E4 has "Name" | "Phone Number" header; entries start at row 5 (index 4)
  const phoneMap = buildPhoneLookup(rows, 4, 3, 4);
  const assignments = [];

  // Row 1: title, Row 3: headers (Date, Name), Row 4+: data (index 3+)
  for (let i = 3; i < rows.length; i += 1) {
    const row = rows[i] ?? [];
    const rowDate = normalizeExcelDate(row[0]);
    if (rowDate !== dateStr) continue;

    const name = row[1] != null ? String(row[1]).trim() : '';
    if (!name) continue;

    assignments.push({
      date: rowDate,
      name,
      phone: phoneMap.get(normalizeNameKey(name)) ?? null,
    });
  }
  return assignments;
}

/**
 * Parse local `parking_lot.xlsx` or `parking_lot.csv` and return shifts matching `dateStr`.
 *
 * @param {string} dataDir - Directory containing schedule workbooks.
 * @param {string} dateStr - Target date in `YYYY-MM-DD` format.
 * @returns {Array<{ date: string, time: 'M' | 'E' | null, name: string, phone: string | null }>}
 */
export function readParkingLotSchedule(dataDir, dateStr) {
  return parseParkingLotRows(readLocalSheetRows(dataDir, 'parking_lot'), dateStr);
}

/**
 * Parse local `lock_up.xlsx` or `lock_up.csv` and return members assigned for `month` (1–12).
 *
 * @param {string} dataDir - Directory containing schedule workbooks.
 * @param {number} month - 1-based month number (1 = Jan, 12 = Dec).
 * @returns {Array<{ month: number, name: string, phone: string | null }>}
 */
export function readLockUpSchedule(dataDir, month) {
  return parseLockUpRows(readLocalSheetRows(dataDir, 'lock_up'), month);
}

/**
 * Parse local `platform.xlsx` or `platform.csv` and return Sunday assignments matching `dateStr`.
 *
 * @param {string} dataDir - Directory containing schedule workbooks.
 * @param {string} dateStr - Target date in `YYYY-MM-DD` format.
 * @param {boolean} isSunday - Whether the target date is a Sunday.
 * @returns {Array<{ date: string, name: string, phone: string | null }>}
 */
export function readPlatformSchedule(dataDir, dateStr, isSunday) {
  if (!isSunday) return [];
  return parsePlatformRows(readLocalSheetRows(dataDir, 'platform'), dateStr, isSunday);
}

/**
 * Load all church safety team assignments for a given date in the configured timezone,
 * from either local `.xlsx`/`.csv` files (`SCHEDULE_SOURCE=local`) or Google Sheets API v4
 * (`SCHEDULE_SOURCE=sheets`).
 *
 * @param {object} [options]
 * @param {string} [options.dataDir='./data'] - Path to the directory containing local schedules.
 * @param {Date} [options.date=new Date()] - Target instant to evaluate.
 * @param {string} [options.timeZone='America/Chicago'] - IANA timezone for date normalization.
 * @param {'local' | 'sheets'} [options.source] - Override `SCHEDULE_SOURCE` env var.
 * @returns {Promise<{
 *   dateStr: string,
 *   month: number,
 *   isSunday: boolean,
 *   parkingLot: Array<{ date: string, time: 'M' | 'E' | null, name: string, phone: string | null }>,
 *   lockUp: Array<{ month: number, name: string, phone: string | null }>,
 *   platform: Array<{ date: string, name: string, phone: string | null }>
 * }>}
 */
export async function readTodaySchedule({
  dataDir = './data',
  date = new Date(),
  timeZone = 'America/Chicago',
  source = (process.env.SCHEDULE_SOURCE || 'local').toLowerCase(),
} = {}) {
  const { dateStr, month, isSunday } = getNextServiceDateParts(date, timeZone);

  if (source === 'sheets') {
    const accessToken = await getGoogleAccessToken();
    const [parkingLotRows, lockUpRows, platformRows] = await Promise.all([
      fetchGoogleSheetRows(process.env.SHEET_ID_PARKING_LOT, accessToken),
      fetchGoogleSheetRows(process.env.SHEET_ID_LOCK_UP, accessToken),
      isSunday ? fetchGoogleSheetRows(process.env.SHEET_ID_PLATFORM, accessToken) : Promise.resolve([]),
    ]);

    return {
      dateStr,
      month,
      isSunday,
      parkingLot: parseParkingLotRows(parkingLotRows, dateStr),
      lockUp: parseLockUpRows(lockUpRows, month),
      platform: parsePlatformRows(platformRows, dateStr, isSunday),
    };
  }

  return {
    dateStr,
    month,
    isSunday,
    parkingLot: readParkingLotSchedule(dataDir, dateStr),
    lockUp: readLockUpSchedule(dataDir, month),
    platform: readPlatformSchedule(dataDir, dateStr, isSunday),
  };
}
