const TIME_ZONE = 'America/Chicago';
const MONTH_ABBRS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const PROP_KEYS = {
  parkingLot: 'SHEET_ID_PARKING_LOT',
  lockUp: 'SHEET_ID_LOCK_UP',
  platform: 'SHEET_ID_PLATFORM',
};

/**
 * Serve the drag-and-drop schedule editor HTML UI.
 * Runs as the accessing Google user so Sheets permissions are enforced per editor.
 */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('NSBC Safety Schedule Editor')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function getSheet_(sheetType) {
  const propKey = PROP_KEYS[sheetType];
  if (!propKey) {
    throw new Error('Unknown schedule type: ' + sheetType);
  }
  const sheetId = PropertiesService.getScriptProperties().getProperty(propKey);
  if (!sheetId) {
    throw new Error('Missing Script Property: ' + propKey);
  }
  const ss = SpreadsheetApp.openById(sheetId.trim());
  return ss.getSheetByName('Sheet1') || ss.getSheets()[0];
}

function normalizeDateCell_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, TIME_ZONE, 'yyyy-MM-dd');
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const slash = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (slash) {
      let year = Number(slash[3]);
      if (year < 100) year += year < 70 ? 2000 : 1900;
      return (
        String(year).padStart(4, '0') + '-' +
        String(Number(slash[1])).padStart(2, '0') + '-' +
        String(Number(slash[2])).padStart(2, '0')
      );
    }
    const iso = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (iso) {
      return iso[1] + '-' + iso[2].padStart(2, '0') + '-' + iso[3].padStart(2, '0');
    }
  }
  return null;
}

function normalizeNameKey_(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function parseMonthIndex_(value) {
  if (typeof value !== 'string') return null;
  const idx = MONTH_ABBRS.indexOf(value.trim().slice(0, 3).toLowerCase());
  return idx >= 0 ? idx + 1 : null;
}

function extractPhoneRoster_(rows, startRowIndex) {
  const roster = [];
  const phoneMap = {};
  for (let i = startRowIndex; i < rows.length; i += 1) {
    const rawName = rows[i][3];
    if (rawName === '' || rawName == null) continue;
    const key = normalizeNameKey_(rawName);
    if (key === 'notes' || key === 'notes:') break;

    const name = String(rawName).trim();
    const phone = rows[i][4] != null ? String(rows[i][4]).trim() : '';
    if (name && phone) {
      phoneMap[key] = phone;
      roster.push({ name: name, phone: phone });
    }
  }
  return { roster: roster, phoneMap: phoneMap };
}

/**
 * Load all three schedules and their rosters for the UI.
 */
function getScheduleData() {
  const parkingSheet = getSheet_('parkingLot');
  const parkingRows = parkingSheet.getRange(1, 1, parkingSheet.getLastRow(), 4).getValues();
  const parkingLot = [];
  const parkingRosterMap = {};
  let scheduleYear = null;

  for (let i = 2; i < parkingRows.length; i += 1) {
    const dateStr = normalizeDateCell_(parkingRows[i][0]);
    if (!dateStr) continue;
    if (scheduleYear === null) scheduleYear = Number(dateStr.slice(0, 4));
    const rawTime = parkingRows[i][1] != null ? String(parkingRows[i][1]).trim().toUpperCase() : '';
    const time = rawTime === 'M' || rawTime === 'E' ? rawTime : '';
    const name = parkingRows[i][2] != null ? String(parkingRows[i][2]).trim() : '';
    const phone = parkingRows[i][3] != null ? String(parkingRows[i][3]).trim() : '';

    if (name) {
      const key = normalizeNameKey_(name);
      if (!parkingRosterMap[key] || (!parkingRosterMap[key].phone && phone)) {
        parkingRosterMap[key] = { name: name, phone: phone };
      }
    }

    parkingLot.push({
      row: i + 1,
      date: dateStr,
      time: time,
      name: name,
      phone: phone,
    });
  }

  const lockUpSheet = getSheet_('lockUp');
  const lockUpRows = lockUpSheet.getRange(1, 1, lockUpSheet.getLastRow(), 5).getValues();
  const lockUpRef = extractPhoneRoster_(lockUpRows, 1);
  const lockUp = [];
  let currentMonth = null;

  for (let i = 0; i < lockUpRows.length; i += 1) {
    const parsedMonth = parseMonthIndex_(lockUpRows[i][0]);
    if (parsedMonth !== null) currentMonth = parsedMonth;
    if (currentMonth === null) continue;

    const name = lockUpRows[i][1] != null ? String(lockUpRows[i][1]).trim() : '';
    if (!name) continue;

    lockUp.push({
      row: i + 1,
      month: currentMonth,
      year: scheduleYear,
      name: name,
      phone: lockUpRef.phoneMap[normalizeNameKey_(name)] || '',
    });
  }

  const platformSheet = getSheet_('platform');
  const platformRows = platformSheet.getRange(1, 1, platformSheet.getLastRow(), 5).getValues();
  const platformRef = extractPhoneRoster_(platformRows, 4);
  const platform = [];

  for (let i = 3; i < platformRows.length; i += 1) {
    const dateStr = normalizeDateCell_(platformRows[i][0]);
    if (!dateStr) continue;
    if (scheduleYear === null) scheduleYear = Number(dateStr.slice(0, 4));
    const name = platformRows[i][1] != null ? String(platformRows[i][1]).trim() : '';
    platform.push({
      row: i + 1,
      date: dateStr,
      name: name,
      phone: platformRef.phoneMap[normalizeNameKey_(name)] || '',
    });
  }

  if (scheduleYear !== null) {
    for (let i = 0; i < lockUp.length; i += 1) {
      lockUp[i].year = scheduleYear;
    }
  }

  return {
    parkingLot: parkingLot,
    lockUp: lockUp,
    platform: platform,
    rosters: {
      parkingLot: Object.values(parkingRosterMap).sort(function (a, b) {
        return a.name.localeCompare(b.name);
      }),
      lockUp: lockUpRef.roster,
      platform: platformRef.roster,
    },
  };
}

/**
 * Save a single assignment change to the confirmed editable cell range.
 *
 * @param {{ sheetType: 'parkingLot' | 'lockUp' | 'platform', row: number, name: string, phone?: string }} change
 */
function saveAssignment(change) {
  if (!change || !change.sheetType || !change.row) {
    throw new Error('Invalid assignment payload.');
  }

  const rowNum = Number(change.row);
  const name = String(change.name || '').trim();
  if (!name) {
    throw new Error('Assignee name cannot be empty.');
  }

  const sheet = getSheet_(change.sheetType);

  if (change.sheetType === 'parkingLot') {
    if (!Number.isInteger(rowNum) || rowNum < 3 || rowNum > sheet.getLastRow() ||
        !normalizeDateCell_(sheet.getRange(rowNum, 1).getValue())) {
      throw new Error('Row ' + rowNum + ' is not an editable Parking Lot shift.');
    }
    sheet.getRange(rowNum, 3).setValue(name);
    if (change.phone !== undefined) {
      sheet.getRange(rowNum, 4).setValue(String(change.phone || '').trim());
    }
    return { ok: true, row: rowNum, name: name };
  }

  if (change.sheetType === 'lockUp') {
    if (!Number.isInteger(rowNum) || rowNum < 1 || rowNum > sheet.getLastRow()) {
      throw new Error('Row ' + rowNum + ' is outside the Lockup sheet.');
    }

    let lastLockUpRow = sheet.getLastRow();
    for (let i = 1; i <= sheet.getLastRow(); i += 1) {
      const sectionMarker = normalizeNameKey_(sheet.getRange(i, 4).getValue());
      if (sectionMarker === 'notes' || sectionMarker === 'notes:') {
        lastLockUpRow = i - 1;
        break;
      }
    }
    if (rowNum > lastLockUpRow) {
      throw new Error('Row ' + rowNum + ' is outside the Lockup assignment range.');
    }

    let lockUpMonth = null;
    for (let monthRow = rowNum; monthRow >= 1; monthRow -= 1) {
      const parsedMonth = parseMonthIndex_(sheet.getRange(monthRow, 1).getValue());
      if (parsedMonth !== null) {
        lockUpMonth = parsedMonth;
        break;
      }
    }

    if (lockUpMonth === null) {
      throw new Error('Row ' + rowNum + ' is not an editable Lockup assignment.');
    }
    sheet.getRange(rowNum, 2).setValue(name);
    return { ok: true, row: rowNum, name: name };
  }

  if (change.sheetType === 'platform') {
    if (!Number.isInteger(rowNum) || rowNum < 4 || rowNum > sheet.getLastRow() ||
        !normalizeDateCell_(sheet.getRange(rowNum, 1).getValue())) {
      throw new Error('Row ' + rowNum + ' is not an editable Platform shift.');
    }
    sheet.getRange(rowNum, 2).setValue(name);
    return { ok: true, row: rowNum, name: name };
  }

  throw new Error('Unsupported sheetType: ' + change.sheetType);
}
