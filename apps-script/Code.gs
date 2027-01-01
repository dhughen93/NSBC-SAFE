const TIME_ZONE = 'America/Chicago';
const MONTH_ABBRS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const PROP_KEYS = {
  parkingLot: 'SHEET_ID_PARKING_LOT',
  lockUp: 'SHEET_ID_LOCK_UP',
  platform: 'SHEET_ID_PLATFORM',
  teamRoster: 'SHEET_ID_TEAM_ROSTER',
  appData: 'SHEET_ID_APP_DATA',
  adminEmails: 'ADMIN_EMAILS',
  githubToken: 'GITHUB_TOKEN',
  githubRepo: 'GITHUB_REPO',
  issueFolderId: 'DRIVE_ISSUE_FOLDER_ID',
};

const APP_DATA_TABS = {
  OpenShifts: [
    'shiftId', 'sheetType', 'row', 'dateOrMonth', 'time',
    'originalName', 'releasedByEmail', 'releasedAt',
    'status', 'claimedByName', 'claimedByEmail', 'claimedAt',
  ],
  Announcements: ['id', 'title', 'body', 'pinned', 'authorEmail', 'createdAt'],
  Roles: ['roleKey', 'title', 'summary', 'checklist'],
  Members: ['email', 'name'],
};

/**
 * Serve the NorthStone Safety Team site and schedule editor HTML UI.
 * Runs as the deploying Google account (`USER_DEPLOYING`); visitors authenticate via email OTP.
 */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('NSBC Safety Schedule Editor')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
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

function normalizeDateCell_(value, timeZone) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, timeZone || TIME_ZONE, 'yyyy-MM-dd');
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

function canonicalPersonKey_(name) {
  const cleaned = normalizeNameKey_(name);
  if (cleaned.indexOf(',') !== -1) {
    const parts = cleaned.split(',').map(function (p) { return p.trim(); }).filter(Boolean);
    if (parts.length >= 2) {
      return parts.slice(1).join(' ') + ' ' + parts[0];
    }
  }
  return cleaned;
}

function namesMatch_(a, b) {
  if (!a || !b) return false;
  return canonicalPersonKey_(a) === canonicalPersonKey_(b);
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

const OTP_TTL_SECONDS = 900;
const OTP_COOLDOWN_SECONDS = 60;
const SESSION_TTL_SECONDS = 21600;
const OTP_GENERIC_MESSAGE = 'If that email is on the roster, a code was sent.';

function normalizeEmail_(email) {
  return String(email || '').trim().toLowerCase();
}

function getAdminAllowlist_() {
  const raw = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.adminEmails) || '';
  return raw
    .split(',')
    .map(function (s) { return s.trim().toLowerCase(); })
    .filter(Boolean);
}

function isUserAdmin_(email) {
  if (!email) return false;
  return getAdminAllowlist_().indexOf(email.toLowerCase()) !== -1;
}

function lookupAllowlistUser_(email) {
  const normalized = normalizeEmail_(email);
  if (!normalized || normalized.indexOf('@') === -1) return null;

  if (isUserAdmin_(normalized)) {
    return { email: normalized, role: 'admin' };
  }

  const appDataId = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.appData);
  if (appDataId && appDataId.trim()) {
    const members = readTabObjects_('Members');
    const match = members.find(function (m) {
      return normalizeEmail_(m.email) === normalized;
    });
    if (match) {
      return { email: normalized, role: 'member' };
    }
  }

  const master = readMasterRosterInternal_();
  if (master.configured) {
    const rosterMatch = master.members.find(function (m) {
      return m.email && normalizeEmail_(m.email) === normalized;
    });
    if (rosterMatch) {
      return { email: normalized, role: 'member' };
    }
  }

  return null;
}

/**
 * Request a 6-digit email OTP sign-in code.
 * Always returns a generic message so valid roster emails are not leaked.
 *
 * @param {string} email
 */
function requestCode(email) {
  const normalized = normalizeEmail_(email);
  if (!normalized || normalized.indexOf('@') === -1) {
    return { ok: true, message: OTP_GENERIC_MESSAGE };
  }

  const cache = CacheService.getScriptCache();
  const rateKey = 'otp_rl_' + normalized;
  if (cache.get(rateKey)) {
    return { ok: true, message: OTP_GENERIC_MESSAGE };
  }

  const user = lookupAllowlistUser_(normalized);
  if (!user) {
    return { ok: true, message: OTP_GENERIC_MESSAGE };
  }

  const code = String(Math.floor(100000 + Math.random() * 900000));
  cache.put(rateKey, '1', OTP_COOLDOWN_SECONDS);
  cache.put(
    'otp_' + normalized,
    JSON.stringify({ email: user.email, role: user.role, code: code }),
    OTP_TTL_SECONDS,
  );

  MailApp.sendEmail(
    user.email,
    'NSBC Safety Team Sign-In Code',
    'Your 6-digit sign-in code is: ' + code + '\n\nThis code expires in 15 minutes.',
  );

  return { ok: true, message: OTP_GENERIC_MESSAGE };
}

/**
 * Verify a 6-digit email OTP code and create a 6-hour server-side session.
 *
 * @param {string} email
 * @param {string} code
 */
function verifyCode(email, code) {
  const normalized = normalizeEmail_(email);
  const submitted = String(code || '').trim();
  if (!normalized || !/^\d{6}$/.test(submitted)) {
    return { ok: false, error: 'Invalid or expired code.' };
  }

  const cache = CacheService.getScriptCache();
  const otpKey = 'otp_' + normalized;
  const raw = cache.get(otpKey);
  if (!raw) {
    return { ok: false, error: 'Invalid or expired code.' };
  }

  let entry;
  try {
    entry = JSON.parse(raw);
  } catch (err) {
    cache.remove(otpKey);
    return { ok: false, error: 'Invalid or expired code.' };
  }

  if (!entry || entry.code !== submitted) {
    return { ok: false, error: 'Invalid or expired code.' };
  }

  cache.remove(otpKey);
  const token = Utilities.getUuid();
  cache.put(
    'session:' + token,
    JSON.stringify({ email: entry.email, role: entry.role }),
    SESSION_TTL_SECONDS,
  );

  return { ok: true, token: token, email: entry.email, role: entry.role };
}

/**
 * Validate a session token from ScriptCache and optionally enforce a required role.
 *
 * @param {string} token
 * @param {string} [requiredRole]
 */
function requireSession(token, requiredRole) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    throw new Error('SESSION_EXPIRED: Please sign in to continue.');
  }

  const raw = CacheService.getScriptCache().get('session:' + cleanToken);
  if (!raw) {
    throw new Error('SESSION_EXPIRED: Your session has expired. Please sign in again.');
  }

  let session;
  try {
    session = JSON.parse(raw);
  } catch (err) {
    throw new Error('SESSION_EXPIRED: Invalid session. Please sign in again.');
  }

  if (!session || !session.email || !session.role) {
    throw new Error('SESSION_EXPIRED: Invalid session. Please sign in again.');
  }

  if (requiredRole && session.role !== requiredRole) {
    throw new Error(requiredRole === 'admin' ? 'Admin access required.' : 'Insufficient permissions.');
  }

  return { email: session.email, role: session.role };
}

function withScriptLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function getAppDataSpreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.appData);
  if (!id || !id.trim()) {
    throw new Error('Missing Script Property: ' + PROP_KEYS.appData);
  }
  return SpreadsheetApp.openById(id.trim());
}

function ensureAppDataTab_(ss, tabName) {
  const headers = APP_DATA_TABS[tabName];
  if (!headers) throw new Error('Unknown app-data tab: ' + tabName);

  let sheet = ss.getSheetByName(tabName);
  if (!sheet) {
    sheet = ss.insertSheet(tabName);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  return sheet;
}

function ensureAppDataTabs_() {
  return withScriptLock_(function () {
    const ss = getAppDataSpreadsheet_();
    Object.keys(APP_DATA_TABS).forEach(function (tabName) {
      ensureAppDataTab_(ss, tabName);
    });
    return ss;
  });
}

function readTabObjects_(tabName) {
  const ss = getAppDataSpreadsheet_();
  const ssTimeZone = ss.getSpreadsheetTimeZone();
  const sheet = ensureAppDataTab_(ss, tabName);
  const lastRow = sheet.getLastRow();
  const headers = APP_DATA_TABS[tabName];
  if (lastRow < 2) return [];

  const range = sheet.getRange(2, 1, lastRow - 1, headers.length);
  const values = range.getValues();
  const displayValues = range.getDisplayValues();
  return values.map(function (row, idx) {
    const obj = { rowNumber: idx + 2 };
    headers.forEach(function (header, colIdx) {
      let val = row[colIdx];
      if (header === 'dateOrMonth') {
        const displayDate = normalizeDateCell_(displayValues[idx][colIdx], ssTimeZone);
        if (displayDate) {
          val = displayDate;
        } else if (val instanceof Date && !isNaN(val.getTime())) {
          val = normalizeDateCell_(val, ssTimeZone);
        }
      } else if (val instanceof Date && !isNaN(val.getTime())) {
        val = val.toISOString();
      }
      obj[header] = val;
    });
    return obj;
  });
}

function appendTabObject_(tabName, record) {
  return withScriptLock_(function () {
    const ss = getAppDataSpreadsheet_();
    const sheet = ensureAppDataTab_(ss, tabName);
    const headers = APP_DATA_TABS[tabName];
    const row = headers.map(function (header) {
      return record[header] !== undefined ? record[header] : '';
    });
    sheet.appendRow(row);
    return sheet.getLastRow();
  });
}

function updateTabRow_(tabName, rowNumber, patch) {
  if (Number(rowNumber) < 2) {
    throw new Error('Cannot modify header row in ' + tabName);
  }
  return withScriptLock_(function () {
    const ss = getAppDataSpreadsheet_();
    const sheet = ensureAppDataTab_(ss, tabName);
    const headers = APP_DATA_TABS[tabName];
    const current = sheet.getRange(rowNumber, 1, 1, headers.length).getValues()[0];
    const updated = headers.map(function (header, colIdx) {
      return patch[header] !== undefined ? patch[header] : current[colIdx];
    });
    sheet.getRange(rowNumber, 1, 1, headers.length).setValues([updated]);
    return true;
  });
}

function deleteTabRow_(tabName, rowNumber) {
  if (Number(rowNumber) < 2) {
    throw new Error('Cannot delete header row in ' + tabName);
  }
  return withScriptLock_(function () {
    const ss = getAppDataSpreadsheet_();
    const sheet = ensureAppDataTab_(ss, tabName);
    sheet.deleteRow(Number(rowNumber));
    return true;
  });
}

/**
 * Return the signed-in user's session identity, role, and mapped member name.
 *
 * @param {string} token
 */
function getAppContext(token) {
  const session = requireSession(token);
  const email = session.email;
  const isAdmin = session.role === 'admin';
  const appDataId = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.appData);
  let memberName = '';
  let appDataReady = false;

  if (appDataId && appDataId.trim()) {
    ensureAppDataTabs_();
    appDataReady = true;
    const members = readTabObjects_('Members');
    const match = members.find(function (m) {
      return normalizeEmail_(m.email) === email;
    });
    if (match && match.name) {
      memberName = String(match.name).trim();
    }
  }

  if (!memberName) {
    const master = readMasterRosterInternal_();
    if (master.configured) {
      const rosterMatch = master.members.find(function (m) {
        return m.email && normalizeEmail_(m.email) === email;
      });
      if (rosterMatch) memberName = rosterMatch.name;
    }
  }

  return {
    email: email,
    role: session.role,
    isAdmin: isAdmin,
    memberName: memberName,
    appDataReady: appDataReady,
  };
}

function buildShiftId_(sheetType, row, dateOrMonth, time) {
  return [sheetType, row, dateOrMonth, time || ''].join('|');
}

function detectRosterColumns_(headerRow) {
  const cols = { status: -1, name: -1, armed: -1, phone: -1, email: -1, roles: -1 };
  (headerRow || []).forEach(function (cell, idx) {
    const key = normalizeNameKey_(cell);
    if (key === 'status') cols.status = idx;
    else if (key === 'name' || key === 'member' || key === 'full name') cols.name = idx;
    else if (key === 'armed') cols.armed = idx;
    else if (key === 'phone' || key === 'phone number') cols.phone = idx;
    else if (key === 'email' || key === 'e-mail') cols.email = idx;
    else if (key === 'roles' || key === 'role') cols.roles = idx;
  });
  return cols;
}

function findRosterHeaderRow_(rows) {
  for (let r = 0; r < Math.min(rows.length, 3); r += 1) {
    const cols = detectRosterColumns_(rows[r]);
    if (cols.name !== -1) {
      return { headerIdx: r, cols: cols };
    }
  }
  return { headerIdx: 0, cols: { status: 0, name: 1, armed: 2, phone: 3, email: 4, roles: -1 } };
}

function readMasterRosterInternal_() {
  const id = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.teamRoster);
  if (!id || !id.trim()) {
    return { configured: false, members: [], phoneMap: {} };
  }

  const ss = SpreadsheetApp.openById(id.trim());
  const sheet = ss.getSheetByName('Sheet1') || ss.getSheets()[0];
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), 5);
  if (lastRow < 1) {
    return { configured: true, members: [], phoneMap: {}, sheet: sheet, cols: { status: 0, name: 1, armed: 2, phone: 3, email: 4, roles: -1 } };
  }

  const rows = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const found = findRosterHeaderRow_(rows);
  const cols = found.cols;
  const members = [];
  const phoneMap = {};

  for (let i = found.headerIdx + 1; i < rows.length; i += 1) {
    const row = rows[i];
    const name = cols.name >= 0 && row[cols.name] != null ? String(row[cols.name]).trim() : '';
    if (!name) continue;

    const status = cols.status >= 0 && row[cols.status] != null ? String(row[cols.status]).trim() : '';
    const armed = cols.armed >= 0 && row[cols.armed] != null ? String(row[cols.armed]).trim() : '';
    const email = cols.email >= 0 && row[cols.email] != null ? String(row[cols.email]).trim().toLowerCase() : '';
    const rawRoles = cols.roles >= 0 && row[cols.roles] != null ? String(row[cols.roles]) : '';
    const roles = rawRoles
      .split(',')
      .map(function (r) { return r.trim(); })
      .filter(Boolean);
    const phone = cols.phone >= 0 && row[cols.phone] != null ? String(row[cols.phone]).trim() : '';

    if (phone) {
      phoneMap[canonicalPersonKey_(name)] = phone;
    }

    members.push({
      row: i + 1,
      status: status,
      name: name,
      armed: armed,
      email: email,
      roles: roles,
    });
  }

  members.sort(function (a, b) { return a.name.localeCompare(b.name); });
  return { configured: true, members: members, phoneMap: phoneMap, sheet: sheet, cols: cols };
}

function buildTeamRoster_(schedules, membersRows) {
  const master = readMasterRosterInternal_();
  if (master.configured) {
    return { configured: true, members: master.members };
  }

  const emailByPerson = {};
  (membersRows || []).forEach(function (m) {
    if (m.name && m.email) {
      emailByPerson[canonicalPersonKey_(m.name)] = String(m.email).trim().toLowerCase();
    }
  });

  const byPerson = {};
  function addEntries(list, roleLabel) {
    (list || []).forEach(function (item) {
      if (!item.name) return;
      const key = canonicalPersonKey_(item.name);
      if (!byPerson[key]) {
        byPerson[key] = {
          row: null,
          name: item.name,
          email: emailByPerson[key] || '',
          roles: [],
        };
      }
      if (byPerson[key].roles.indexOf(roleLabel) === -1) {
        byPerson[key].roles.push(roleLabel);
      }
    });
  }

  addEntries(schedules.rosters.lockUp, 'Lockup');
  addEntries(schedules.rosters.platform, 'Platform');
  addEntries(schedules.rosters.parkingLot, 'Parking Lot');

  return {
    configured: false,
    members: Object.keys(byPerson)
      .map(function (k) { return byPerson[k]; })
      .sort(function (a, b) { return a.name.localeCompare(b.name); }),
  };
}

function getDefaultRoles_() {
  return [
    { roleKey: 'parkingLot', title: 'Parking Lot', summary: 'Monitor parking lot and exterior entrances before and during services.', checklist: 'Carry two-way radio; coordinate coverage if absent.' },
    { roleKey: 'lockUp', title: 'Lockup', summary: 'Secure all exterior doors and check building interiors after services.', checklist: 'Check bathrooms/lights/water; verify coffee maker off; nursery trash to dumpster.' },
    { roleKey: 'platform', title: 'Platform', summary: 'Provide platform security during Sunday services.', checklist: 'Jackets and ties required; coordinate backups if absent.' },
  ];
}

/**
 * Return open shifts, member shifts, announcements, role descriptions, and team roster.
 *
 * @param {string} token
 */
function getTeamHomeData(token) {
  const ctx = getAppContext(token);
  const schedules = getScheduleDataInternal_();
  const openShifts = ctx.appDataReady
    ? readTabObjects_('OpenShifts').filter(function (s) { return s.status === 'open'; })
    : [];

  const announcements = ctx.appDataReady
    ? readTabObjects_('Announcements').sort(function (a, b) {
      const pinDiff = (b.pinned === true || b.pinned === 'true' ? 1 : 0) - (a.pinned === true || a.pinned === 'true' ? 1 : 0);
      if (pinDiff !== 0) return pinDiff;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    })
    : [];

  const storedRoles = ctx.appDataReady ? readTabObjects_('Roles') : [];
  const roles = storedRoles.length ? storedRoles : getDefaultRoles_();
  const membersRows = ctx.appDataReady ? readTabObjects_('Members') : [];
  const rosterData = buildTeamRoster_(schedules, membersRows);

  const openIds = {};
  openShifts.forEach(function (s) { openIds[s.shiftId] = true; });

  const myShifts = [];
  if (ctx.memberName) {
    schedules.parkingLot.forEach(function (item) {
      if (namesMatch_(item.name, ctx.memberName)) {
        const shiftId = buildShiftId_('parkingLot', item.row, item.date, item.time);
        myShifts.push({
          shiftId: shiftId,
          sheetType: 'parkingLot',
          row: item.row,
          dateOrMonth: item.date,
          time: item.time,
          name: item.name,
          isOpen: Boolean(openIds[shiftId]),
        });
      }
    });
    schedules.lockUp.forEach(function (item) {
      if (namesMatch_(item.name, ctx.memberName)) {
        const shiftId = buildShiftId_('lockUp', item.row, item.month, '');
        myShifts.push({
          shiftId: shiftId,
          sheetType: 'lockUp',
          row: item.row,
          dateOrMonth: String(item.month),
          time: '',
          name: item.name,
          isOpen: Boolean(openIds[shiftId]),
        });
      }
    });
    schedules.platform.forEach(function (item) {
      if (namesMatch_(item.name, ctx.memberName)) {
        const shiftId = buildShiftId_('platform', item.row, item.date, '');
        myShifts.push({
          shiftId: shiftId,
          sheetType: 'platform',
          row: item.row,
          dateOrMonth: item.date,
          time: '',
          name: item.name,
          isOpen: Boolean(openIds[shiftId]),
        });
      }
    });
  }

  openShifts.forEach(function (s) {
    if (ctx.email && String(s.releasedByEmail || '').toLowerCase() === ctx.email) {
      const alreadyListed = myShifts.some(function (m) { return m.shiftId === s.shiftId; });
      if (!alreadyListed) {
        myShifts.push({
          shiftId: s.shiftId,
          sheetType: s.sheetType,
          row: Number(s.row),
          dateOrMonth: s.dateOrMonth,
          time: s.time || '',
          name: '',
          isOpen: true,
        });
      }
    }
  });

  return JSON.parse(JSON.stringify({
    context: ctx,
    openShifts: openShifts,
    myShifts: myShifts,
    announcements: announcements,
    roles: roles,
    teamRoster: rosterData.members,
    masterRosterConfigured: rosterData.configured,
  }));
}

/**
 * Add or update a member in the Master Team Roster Sheet (admin only).
 *
 * @param {string} token
 * @param {{ row?: number | null, status?: string, name: string, armed?: string, email?: string }} input
 */
function saveRosterMember(token, input) {
  requireSession(token, 'admin');
  const name = String((input && input.name) || '').trim();
  if (!name) {
    throw new Error('Member name is required.');
  }
  const status = String((input && input.status) || '').trim();
  const armed = String((input && input.armed) || '').trim();
  const email = String((input && input.email) || '').trim().toLowerCase();

  return withScriptLock_(function () {
    const master = readMasterRosterInternal_();
    if (!master.configured) {
      throw new Error('Master Roster spreadsheet (SHEET_ID_TEAM_ROSTER) is not configured.');
    }
    const sheet = master.sheet;
    const cols = master.cols;

    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, 5).setValues([['Status', 'Name', 'Armed', 'Phone', 'Email']]);
    }

    const rowNum = input && input.row ? Number(input.row) : null;
    if (rowNum && rowNum >= 2 && rowNum <= sheet.getLastRow()) {
      if (cols.status >= 0) sheet.getRange(rowNum, cols.status + 1).setValue(status);
      if (cols.name >= 0) sheet.getRange(rowNum, cols.name + 1).setValue(name);
      if (input.armed !== undefined && cols.armed >= 0) sheet.getRange(rowNum, cols.armed + 1).setValue(armed);
      if (cols.email >= 0) sheet.getRange(rowNum, cols.email + 1).setValue(email);
      return { ok: true, row: rowNum };
    }

    const width = Math.max(sheet.getLastColumn(), 5);
    const newRow = new Array(width).fill('');
    if (cols.status >= 0) newRow[cols.status] = status;
    if (cols.name >= 0) newRow[cols.name] = name;
    if (cols.armed >= 0) newRow[cols.armed] = armed;
    if (cols.email >= 0) newRow[cols.email] = email;
    sheet.appendRow(newRow);
    return { ok: true, row: sheet.getLastRow() };
  });
}

/**
 * Remove a member row from the Master Team Roster Sheet (admin only).
 *
 * @param {string} token
 * @param {number} rowNum
 */
function deleteRosterMember(token, rowNum) {
  requireSession(token, 'admin');
  const row = Number(rowNum);
  if (!Number.isInteger(row) || row < 2) {
    throw new Error('Invalid roster row.');
  }
  return withScriptLock_(function () {
    const master = readMasterRosterInternal_();
    if (!master.configured) {
      throw new Error('Master Roster spreadsheet (SHEET_ID_TEAM_ROSTER) is not configured.');
    }
    if (row > master.sheet.getLastRow()) {
      throw new Error('Roster row not found.');
    }
    master.sheet.deleteRow(row);
    return { ok: true };
  });
}

/**
 * Create a new announcement (admin only).
 *
 * @param {string} token
 * @param {{ title: string, body: string, pinned?: boolean }} input
 */
function saveAnnouncement(token, input) {
  const adminEmail = requireSession(token, 'admin').email;
  const title = String((input && input.title) || '').trim();
  const body = String((input && input.body) || '').trim();
  if (!title || !body) {
    throw new Error('Announcement title and message are required.');
  }
  const id = Utilities.getUuid();
  appendTabObject_('Announcements', {
    id: id,
    title: title,
    body: body,
    pinned: Boolean(input && input.pinned),
    authorEmail: adminEmail,
    createdAt: new Date().toISOString(),
  });
  return { ok: true, id: id };
}

/**
 * Toggle pinned state on an announcement (admin only).
 *
 * @param {string} token
 * @param {string} id
 */
function toggleAnnouncementPin(token, id) {
  requireSession(token, 'admin');
  return withScriptLock_(function () {
    const row = readTabObjects_('Announcements').find(function (a) { return a.id === id; });
    if (!row) throw new Error('Announcement not found.');
    const currentlyPinned = row.pinned === true || row.pinned === 'true';
    updateTabRow_('Announcements', row.rowNumber, { pinned: !currentlyPinned });
    return { ok: true, pinned: !currentlyPinned };
  });
}

/**
 * Delete an announcement by id (admin only).
 *
 * @param {string} token
 * @param {string} id
 */
function deleteAnnouncement(token, id) {
  requireSession(token, 'admin');
  return withScriptLock_(function () {
    const row = readTabObjects_('Announcements').find(function (a) { return a.id === id; });
    if (!row) throw new Error('Announcement not found.');
    deleteTabRow_('Announcements', row.rowNumber);
    return { ok: true };
  });
}

/**
 * Save or update a role description (admin only).
 *
 * @param {string} token
 * @param {{ roleKey: string, title: string, summary: string, checklist: string }} input
 */
function saveRoleDescription(token, input) {
  requireSession(token, 'admin');
  const roleKey = String((input && input.roleKey) || '').trim();
  const title = String((input && input.title) || '').trim();
  if (!roleKey || !title) {
    throw new Error('Role key and title are required.');
  }
  return withScriptLock_(function () {
    const existing = readTabObjects_('Roles').find(function (r) { return r.roleKey === roleKey; });
    const payload = {
      roleKey: roleKey,
      title: title,
      summary: String((input && input.summary) || '').trim(),
      checklist: String((input && input.checklist) || '').trim(),
    };
    if (existing) {
      updateTabRow_('Roles', existing.rowNumber, payload);
    } else {
      appendTabObject_('Roles', payload);
    }
    return { ok: true, roleKey: roleKey };
  });
}

function clearAssignmentCell_(sheetType, rowNum) {
  const sheet = getSheet_(sheetType);
  const ssTz = sheet.getParent().getSpreadsheetTimeZone();
  if (sheetType === 'parkingLot') {
    if (rowNum < 3 || !normalizeDateCell_(sheet.getRange(rowNum, 1).getDisplayValue(), ssTz)) {
      throw new Error('Row ' + rowNum + ' is not an editable Parking Lot shift.');
    }
    sheet.getRange(rowNum, 3, 1, 2).clearContent();
    return;
  }
  if (sheetType === 'lockUp') {
    if (rowNum < 1 || rowNum > 24) {
      throw new Error('Row ' + rowNum + ' is outside the Lockup monthly range (1-24).');
    }
    sheet.getRange(rowNum, 2).clearContent();
    return;
  }
  if (sheetType === 'platform') {
    if (rowNum < 4 || !normalizeDateCell_(sheet.getRange(rowNum, 1).getDisplayValue(), ssTz)) {
      throw new Error('Row ' + rowNum + ' is not an editable Platform shift.');
    }
    sheet.getRange(rowNum, 2).clearContent();
  }
}

/**
 * Release only the selected shift belonging to the signed-in member.
 *
 * @param {string} token
 * @param {{ sheetType: 'parkingLot' | 'lockUp' | 'platform', row: number }} selection
 */
function releaseMyShift(token, selection) {
  if (!selection || !selection.sheetType || !selection.row) {
    throw new Error('Select a single shift to release.');
  }

  const ctx = getAppContext(token);
  if (!ctx.appDataReady) {
    throw new Error('App data spreadsheet (SHEET_ID_APP_DATA) is not configured.');
  }
  if (!ctx.email || !ctx.memberName) {
    throw new Error('Your account is not mapped in the Members tab.');
  }

  const schedules = getScheduleDataInternal_();
  const rowNum = Number(selection.row);
  let target = null;
  let dateOrMonth = '';
  let time = '';

  if (selection.sheetType === 'parkingLot') {
    target = schedules.parkingLot.find(function (s) { return s.row === rowNum; });
    if (target) { dateOrMonth = target.date; time = target.time || ''; }
  } else if (selection.sheetType === 'lockUp') {
    target = schedules.lockUp.find(function (s) { return s.row === rowNum; });
    if (target) { dateOrMonth = String(target.month); }
  } else if (selection.sheetType === 'platform') {
    target = schedules.platform.find(function (s) { return s.row === rowNum; });
    if (target) { dateOrMonth = target.date; }
  }

  if (!target) {
    throw new Error('Selected shift was not found.');
  }
  if (!namesMatch_(target.name, ctx.memberName)) {
    throw new Error('You can only release your own assigned shift.');
  }

  const shiftId = buildShiftId_(selection.sheetType, rowNum, dateOrMonth, time);

  return withScriptLock_(function () {
    const existing = readTabObjects_('OpenShifts').find(function (s) {
      return s.shiftId === shiftId && s.status === 'open';
    });
    if (existing) {
      throw new Error('This shift is already marked open.');
    }

    appendTabObject_('OpenShifts', {
      shiftId: shiftId,
      sheetType: selection.sheetType,
      row: rowNum,
      dateOrMonth: dateOrMonth,
      time: time,
      originalName: target.name,
      releasedByEmail: ctx.email,
      releasedAt: new Date().toISOString(),
      status: 'open',
      claimedByName: '',
      claimedByEmail: '',
      claimedAt: '',
    });

    clearAssignmentCell_(selection.sheetType, rowNum);

    return { ok: true, shiftId: shiftId };
  });
}

/**
 * Claim an open shift for the signed-in member and update the underlying schedule Sheet.
 *
 * @param {string} token
 * @param {string} shiftId
 */
function claimOpenShift(token, shiftId) {
  if (!shiftId) {
    throw new Error('Missing shiftId.');
  }

  const ctx = getAppContext(token);
  if (!ctx.appDataReady) {
    throw new Error('App data spreadsheet (SHEET_ID_APP_DATA) is not configured.');
  }
  if (!ctx.email || !ctx.memberName) {
    throw new Error(
      'You must be a registered team member to claim a shift.'
    );
  }

  const claimerName = ctx.memberName;

  return withScriptLock_(function () {
    const openRow = readTabObjects_('OpenShifts').find(function (s) {
      return s.shiftId === shiftId && s.status === 'open';
    });
    if (!openRow) {
      throw new Error('This shift is no longer open.');
    }

    const schedules = getScheduleDataInternal_();
    const roster = schedules.rosters[openRow.sheetType] || [];
    const matchedRoster = roster.find(function (r) { return namesMatch_(r.name, claimerName); });
    const assignedName = matchedRoster ? matchedRoster.name : claimerName;

    writeAssignmentCell_({
      sheetType: openRow.sheetType,
      row: Number(openRow.row),
      name: assignedName,
      phone: openRow.sheetType === 'parkingLot' ? (matchedRoster ? matchedRoster.phone : '') : undefined,
    });

    updateTabRow_('OpenShifts', openRow.rowNumber, {
      status: 'claimed',
      claimedByName: assignedName,
      claimedByEmail: ctx.email,
      claimedAt: new Date().toISOString(),
    });

    return { ok: true, shiftId: shiftId, claimedByName: assignedName };
  });
}

/**
 * Load all three schedules and their rosters for the UI.
 *
 * @param {string} token
 */
function getScheduleData(token) {
  requireSession(token);
  return getScheduleDataInternal_();
}

function getScheduleDataInternal_() {
  const parkingSheet = getSheet_('parkingLot');
  const parkingTz = parkingSheet.getParent().getSpreadsheetTimeZone();
  const parkingRange = parkingSheet.getRange(1, 1, parkingSheet.getLastRow(), 4);
  const parkingRows = parkingRange.getValues();
  const parkingDisplayDates = parkingSheet.getRange(1, 1, parkingSheet.getLastRow(), 1).getDisplayValues();
  const parkingLot = [];
  const parkingRosterMap = {};
  let scheduleYear = null;

  for (let i = 2; i < parkingRows.length; i += 1) {
    const dateStr = normalizeDateCell_(parkingDisplayDates[i][0], parkingTz) || normalizeDateCell_(parkingRows[i][0], parkingTz);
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
    });
  }

  const lockUpSheet = getSheet_('lockUp');
  const lockUpRows = lockUpSheet.getRange(1, 1, lockUpSheet.getLastRow(), 5).getValues();
  const lockUpRef = extractPhoneRoster_(lockUpRows, 1);
  const lockUp = [];
  let currentMonth = null;
  let monthEntryCount = 0;

  for (let i = 0; i < lockUpRows.length; i += 1) {
    const sectionMarker = normalizeNameKey_(lockUpRows[i][3]);
    if (sectionMarker === 'notes' || sectionMarker === 'notes:') break;

    const parsedMonth = parseMonthIndex_(lockUpRows[i][0]);
    if (parsedMonth !== null) {
      currentMonth = parsedMonth;
      monthEntryCount = 0;
    }
    if (currentMonth === null) continue;

    const name = lockUpRows[i][1] != null ? String(lockUpRows[i][1]).trim() : '';
    if (!name && monthEntryCount >= 2) continue;

    lockUp.push({
      row: i + 1,
      month: currentMonth,
      year: scheduleYear,
      name: name,
    });
    monthEntryCount += 1;
  }

  const platformSheet = getSheet_('platform');
  const platformTz = platformSheet.getParent().getSpreadsheetTimeZone();
  const platformRows = platformSheet.getRange(1, 1, platformSheet.getLastRow(), 5).getValues();
  const platformDisplayDates = platformSheet.getRange(1, 1, platformSheet.getLastRow(), 1).getDisplayValues();
  const platformRef = extractPhoneRoster_(platformRows, 4);
  const platform = [];

  for (let i = 3; i < platformRows.length; i += 1) {
    const dateStr = normalizeDateCell_(platformDisplayDates[i][0], platformTz) || normalizeDateCell_(platformRows[i][0], platformTz);
    if (!dateStr) continue;
    if (scheduleYear === null) scheduleYear = Number(dateStr.slice(0, 4));
    const name = platformRows[i][1] != null ? String(platformRows[i][1]).trim() : '';
    platform.push({
      row: i + 1,
      date: dateStr,
      name: name,
    });
  }

  if (scheduleYear !== null) {
    for (let i = 0; i < lockUp.length; i += 1) {
      lockUp[i].year = scheduleYear;
    }
  }

  const master = readMasterRosterInternal_();
  function filterMasterRoster_(roleLabel, fallbackList) {
    if (!master.configured) {
      return fallbackList.map(function (r) { return { name: r.name }; });
    }
    return master.members
      .filter(function (m) {
        if (!m.roles || m.roles.length === 0) return true;
        return m.roles.some(function (r) {
          return r.toLowerCase().indexOf(roleLabel.toLowerCase()) !== -1;
        });
      })
      .map(function (m) { return { name: m.name }; });
  }

  return {
    parkingLot: parkingLot,
    lockUp: lockUp,
    platform: platform,
    rosters: {
      parkingLot: filterMasterRoster_('parking', Object.values(parkingRosterMap).sort(function (a, b) {
        return a.name.localeCompare(b.name);
      })),
      lockUp: filterMasterRoster_('lock', lockUpRef.roster),
      platform: filterMasterRoster_('platform', platformRef.roster),
    },
  };
}

/**
 * Save a single assignment change to the confirmed editable cell range (admin only).
 *
 * @param {string} token
 * @param {{ sheetType: 'parkingLot' | 'lockUp' | 'platform', row: number, name: string, phone?: string }} change
 */
function saveAssignment(token, change) {
  const adminEmail = requireSession(token, 'admin').email;
  const result = writeAssignmentCell_(change);

  const appDataId = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.appData);
  if (appDataId && appDataId.trim()) {
    withScriptLock_(function () {
      const openRows = readTabObjects_('OpenShifts').filter(function (s) {
        return s.sheetType === change.sheetType &&
          Number(s.row) === Number(change.row) &&
          s.status === 'open';
      });
      if (openRows.length === 0) return;

      const members = readTabObjects_('Members');
      const matchedMember = members.find(function (m) {
        return namesMatch_(m.name, result.name);
      });
      const claimedEmail = matchedMember && matchedMember.email
        ? String(matchedMember.email).trim().toLowerCase()
        : adminEmail;

      openRows.forEach(function (openRow) {
        updateTabRow_('OpenShifts', openRow.rowNumber, {
          status: 'claimed',
          claimedByName: result.name,
          claimedByEmail: claimedEmail,
          claimedAt: new Date().toISOString(),
        });
      });
    });
  }

  return result;
}

function lookupPhoneForSheet_(name) {
  const key = canonicalPersonKey_(name);
  const master = readMasterRosterInternal_();
  if (master.configured && master.phoneMap[key]) {
    return master.phoneMap[key];
  }

  const parkingSheet = getSheet_('parkingLot');
  const rows = parkingSheet.getRange(1, 1, parkingSheet.getLastRow(), 4).getValues();
  for (let i = 2; i < rows.length; i += 1) {
    const rowName = rows[i][2] != null ? String(rows[i][2]).trim() : '';
    const rowPhone = rows[i][3] != null ? String(rows[i][3]).trim() : '';
    if (rowName && rowPhone && canonicalPersonKey_(rowName) === key) {
      return rowPhone;
    }
  }
  return '';
}

function writeAssignmentCell_(change) {
  if (!change || !change.sheetType || !change.row) {
    throw new Error('Invalid assignment payload.');
  }

  const rowNum = Number(change.row);
  const name = String(change.name || '').trim();
  if (!name) {
    throw new Error('Assignee name cannot be empty.');
  }

  const sheet = getSheet_(change.sheetType);
  const ssTz = sheet.getParent().getSpreadsheetTimeZone();

  if (change.sheetType === 'parkingLot') {
    if (!Number.isInteger(rowNum) || rowNum < 3 || rowNum > sheet.getLastRow() ||
        !normalizeDateCell_(sheet.getRange(rowNum, 1).getDisplayValue(), ssTz)) {
      throw new Error('Row ' + rowNum + ' is not an editable Parking Lot shift.');
    }
    sheet.getRange(rowNum, 3).setValue(name);
    const phone = change.phone !== undefined ? String(change.phone || '').trim() : lookupPhoneForSheet_(name);
    sheet.getRange(rowNum, 4).setValue(phone);
    return { ok: true, row: rowNum, name: name };
  }

  if (change.sheetType === 'lockUp') {
    const lastRow = sheet.getLastRow();
    if (!Number.isInteger(rowNum) || rowNum < 1 || rowNum > lastRow) {
      throw new Error('Row ' + rowNum + ' is outside the Lockup sheet.');
    }

    let lastLockUpRow = lastRow;
    const markers = sheet.getRange(1, 4, lastRow, 1).getValues();
    for (let i = 0; i < markers.length; i += 1) {
      const sectionMarker = normalizeNameKey_(markers[i][0]);
      if (sectionMarker === 'notes' || sectionMarker === 'notes:') {
        lastLockUpRow = i;
        break;
      }
    }
    if (rowNum > lastLockUpRow) {
      throw new Error('Row ' + rowNum + ' is outside the Lockup assignment range.');
    }

    let lockUpMonth = null;
    const monthValues = sheet.getRange(1, 1, lastRow, 1).getValues();
    for (let monthRow = rowNum - 1; monthRow >= 0; monthRow -= 1) {
      const parsedMonth = parseMonthIndex_(monthValues[monthRow][0]);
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
        !normalizeDateCell_(sheet.getRange(rowNum, 1).getDisplayValue(), ssTz)) {
      throw new Error('Row ' + rowNum + ' is not an editable Platform shift.');
    }
    sheet.getRange(rowNum, 2).setValue(name);
    return { ok: true, row: rowNum, name: name };
  }

  throw new Error('Unsupported sheetType: ' + change.sheetType);
}

const MAX_ISSUE_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const ALLOWED_ISSUE_MIME_TYPES = {
  'image/png': true,
  'image/jpeg': true,
  'image/jpg': true,
  'image/gif': true,
  'image/webp': true,
  'application/pdf': true,
};

function getOrCreateIssueFolder_() {
  const props = PropertiesService.getScriptProperties();
  const existingId = String(props.getProperty(PROP_KEYS.issueFolderId) || '').trim();
  if (existingId) {
    try {
      return DriveApp.getFolderById(existingId);
    } catch (err) {
      throw new Error(
        'Cannot access DRIVE_ISSUE_FOLDER_ID. Verify the folder ID exists and the deploying account has access.',
      );
    }
  }

  return withScriptLock_(function () {
    const lockedId = String(props.getProperty(PROP_KEYS.issueFolderId) || '').trim();
    if (lockedId) return DriveApp.getFolderById(lockedId);

    const folder = DriveApp.createFolder('NSBC Safety Issue Screenshots');
    props.setProperty(PROP_KEYS.issueFolderId, folder.getId());
    return folder;
  });
}

function sanitizeFileName_(name) {
  return String(name || 'attachment')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 100);
}

function uploadIssueAttachment_(attachment) {
  if (!attachment) return null;

  const mimeType = String(attachment.mimeType || '').trim().toLowerCase();
  if (!ALLOWED_ISSUE_MIME_TYPES[mimeType]) {
    throw new Error('Unsupported attachment type. Please upload a PNG, JPEG, GIF, WebP, or PDF file.');
  }

  const base64Data = String(attachment.base64Data || '').trim();
  if (!base64Data) {
    throw new Error('Attachment data is empty.');
  }

  const bytes = Utilities.base64Decode(base64Data);
  if (bytes.length > MAX_ISSUE_ATTACHMENT_BYTES) {
    throw new Error('Attachment exceeds the 10 MB limit.');
  }

  const timestamp = Utilities.formatDate(new Date(), TIME_ZONE, 'yyyyMMdd-HHmmss');
  const safeName = sanitizeFileName_(attachment.name);
  const blob = Utilities.newBlob(bytes, mimeType, timestamp + '_' + safeName);
  const folder = getOrCreateIssueFolder_();
  const file = folder.createFile(blob);

  return {
    name: file.getName(),
    url: file.getUrl(),
    sizeBytes: bytes.length,
  };
}

/**
 * Create a GitHub issue from a signed-in user's bug report, optionally uploading
 * a single screenshot/PDF (max 10 MB) to Google Drive and linking it in the issue body.
 *
 * @param {string} token
 * @param {{ title: string, description: string, view?: string, attachment?: { name: string, mimeType: string, base64Data: string } | null }} payload
 */
function reportIssue(token, payload) {
  const ctx = getAppContext(token);

  const title = String((payload && payload.title) || '').trim();
  const description = String((payload && payload.description) || '').trim();
  const view = String((payload && payload.view) || 'Unknown').trim();

  if (!title) {
    throw new Error('Issue title is required.');
  }
  if (title.length > 200) {
    throw new Error('Issue title must be 200 characters or fewer.');
  }
  if (!description) {
    throw new Error('Issue description is required.');
  }
  if (description.length > 10000) {
    throw new Error('Issue description must be 10,000 characters or fewer.');
  }

  const props = PropertiesService.getScriptProperties();
  const githubToken = String(props.getProperty(PROP_KEYS.githubToken) || '').trim();
  const repo = String(props.getProperty(PROP_KEYS.githubRepo) || '').trim();
  if (!githubToken) {
    throw new Error('Missing Script Property: ' + PROP_KEYS.githubToken);
  }
  if (!repo || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new Error('Missing or invalid Script Property: ' + PROP_KEYS.githubRepo + ' (expected owner/repo).');
  }

  const uploaded = payload && payload.attachment
    ? uploadIssueAttachment_(payload.attachment)
    : null;

  const reporterLabel = ctx.memberName ? ctx.memberName + ' (' + ctx.email + ')' : ctx.email;
  const bodyLines = [description];
  if (uploaded) {
    bodyLines.push('', '### Attachment', '- [' + uploaded.name + '](' + uploaded.url + ')');
  }
  bodyLines.push(
    '',
    '---',
    '**Reported by:** ' + reporterLabel,
    '**Page:** ' + view,
    '**Submitted:** ' + new Date().toISOString(),
  );

  const response = UrlFetchApp.fetch('https://api.github.com/repos/' + repo + '/issues', {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + githubToken,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'NSBC-Safety-Team-AppsScript',
    },
    payload: JSON.stringify({
      title: title,
      body: bodyLines.join('\n'),
      labels: ['user-reported'],
    }),
    muteHttpExceptions: true,
  });

  const status = response.getResponseCode();
  const text = response.getContentText() || '';
  if (status < 200 || status >= 300) {
    let detail = text;
    try {
      const parsedErr = JSON.parse(text);
      if (parsedErr && parsedErr.message) detail = parsedErr.message;
    } catch (err) {
      // Keep raw response text
    }
    throw new Error('GitHub issue creation failed (' + status + '): ' + detail);
  }

  const data = JSON.parse(text);
  return {
    ok: true,
    issueNumber: data.number,
    issueUrl: data.html_url,
    attachmentUrl: uploaded ? uploaded.url : '',
  };
}
