import path from 'node:path';
import XLSX from 'xlsx';

const MONTH_ABBRS = [
  'jan', 'feb', 'mar', 'apr', 'may', 'jun',
  'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
];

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

  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);

  return {
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    year,
    month,
    day,
    isSunday: parts.weekday === 'Sun',
  };
}

/**
 * Normalize an Excel cell value (serial number or date string) to `YYYY-MM-DD`
 * without local/UTC timezone conversion.
 *
 * @param {unknown} value - Raw cell value from SheetJS.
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

function readSheetRows(filePath, sheetName = 'Sheet1') {
  const workbook = XLSX.readFile(filePath, { cellDates: false });
  const sheet = workbook.Sheets[sheetName] ?? workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) {
    throw new Error(`Worksheet "${sheetName}" not found in ${filePath}`);
  }
  return XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null });
}

function buildPhoneLookup(rows, startRowIndex, nameCol = 3, phoneCol = 4) {
  const map = new Map();
  for (let i = startRowIndex; i < rows.length; i += 1) {
    const row = rows[i];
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

/**
 * Parse `parking_lot.xlsx` (Sheet1) and return shifts matching `dateStr`.
 *
 * @param {string} dataDir - Directory containing schedule workbooks.
 * @param {string} dateStr - Target date in `YYYY-MM-DD` format.
 * @returns {Array<{ date: string, time: 'M' | 'E' | null, name: string, phone: string | null }>}
 */
export function readParkingLotSchedule(dataDir, dateStr) {
  const rows = readSheetRows(path.join(dataDir, 'parking_lot.xlsx'));
  const shifts = [];

  // Row 1: title, Row 2: headers (Date, Time, Name, Phone Number)
  for (let i = 2; i < rows.length; i += 1) {
    const row = rows[i];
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

/**
 * Parse `lock_up.xlsx` (Sheet1) and return members assigned for `month` (1–12),
 * resolving phone numbers from the Cols D–E reference table.
 *
 * @param {string} dataDir - Directory containing schedule workbooks.
 * @param {number} month - 1-based month number (1 = Jan, 12 = Dec).
 * @returns {Array<{ month: number, name: string, phone: string | null }>}
 */
export function readLockUpSchedule(dataDir, month) {
  const rows = readSheetRows(path.join(dataDir, 'lock_up.xlsx'));
  // D1 has "Phone Numbers" header; entries start at row 2 (index 1)
  const phoneMap = buildPhoneLookup(rows, 1, 3, 4);
  const assignments = [];

  let currentMonth = null;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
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

/**
 * Parse `platform.xlsx` (Sheet1) and return Sunday assignments matching `dateStr`,
 * resolving phone numbers from the Cols D–E reference table.
 *
 * @param {string} dataDir - Directory containing schedule workbooks.
 * @param {string} dateStr - Target date in `YYYY-MM-DD` format.
 * @param {boolean} isSunday - Whether the target date is a Sunday.
 * @returns {Array<{ date: string, name: string, phone: string | null }>}
 */
export function readPlatformSchedule(dataDir, dateStr, isSunday) {
  if (!isSunday) return [];

  const rows = readSheetRows(path.join(dataDir, 'platform.xlsx'));
  // D4:E4 has "Name" | "Phone Number" header; entries start at row 5 (index 4)
  const phoneMap = buildPhoneLookup(rows, 4, 3, 4);
  const assignments = [];

  // Row 1: title, Row 3: headers (Date, Name), Row 4+: data (index 3+)
  for (let i = 3; i < rows.length; i += 1) {
    const row = rows[i];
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
 * Load all church safety team assignments for a given date in the configured timezone.
 *
 * @param {object} [options]
 * @param {string} [options.dataDir='./data'] - Path to the directory containing Excel schedules.
 * @param {Date} [options.date=new Date()] - Target instant to evaluate.
 * @param {string} [options.timeZone='America/Chicago'] - IANA timezone for date normalization.
 * @returns {{
 *   dateStr: string,
 *   month: number,
 *   isSunday: boolean,
 *   parkingLot: Array<{ date: string, time: 'M' | 'E' | null, name: string, phone: string | null }>,
 *   lockUp: Array<{ month: number, name: string, phone: string | null }>,
 *   platform: Array<{ date: string, name: string, phone: string | null }>
 * }}
 */
export function readTodaySchedule({
  dataDir = './data',
  date = new Date(),
  timeZone = 'America/Chicago',
} = {}) {
  const { dateStr, month, isSunday } = getDatePartsInTimeZone(date, timeZone);

  return {
    dateStr,
    month,
    isSunday,
    parkingLot: readParkingLotSchedule(dataDir, dateStr),
    lockUp: readLockUpSchedule(dataDir, month),
    platform: readPlatformSchedule(dataDir, dateStr, isSunday),
  };
}
