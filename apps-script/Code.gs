const TIME_ZONE = 'America/Chicago';
const MONTH_ABBRS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const PROP_KEYS = {
  parkingLot: 'SHEET_ID_PARKING_LOT',
  lockUp: 'SHEET_ID_LOCK_UP',
  platform: 'SHEET_ID_PLATFORM',
  appData: 'SHEET_ID_APP_DATA',
  adminEmails: 'ADMIN_EMAILS',
  googleClientId: 'GOOGLE_CLIENT_ID',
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
 * Serve the drag-and-drop schedule editor HTML UI.
 * Runs as the accessing Google user so Sheets permissions are enforced per editor.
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

function getGoogleClientId_() {
  return String(PropertiesService.getScriptProperties().getProperty(PROP_KEYS.googleClientId) || '').trim();
}

function verifyGoogleIdToken_(idToken) {
  const token = String(idToken || '').trim();
  if (!token) return '';

  const clientId = getGoogleClientId_();
  if (!clientId) {
    throw new Error('Missing Script Property: ' + PROP_KEYS.googleClientId);
  }

  const cache = CacheService.getScriptCache();
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token);
  const cacheKey = 'gis_' + Utilities.base64EncodeWebSafe(digest).slice(0, 40);
  const cached = cache.get(cacheKey);
  if (cached) {
    const parsed = JSON.parse(cached);
    if (parsed.expMs > Date.now()) return parsed.email;
  }

  const res = UrlFetchApp.fetch(
    'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token),
    { muteHttpExceptions: true },
  );
  if (res.getResponseCode() !== 200) {
    throw new Error('Invalid or expired Google Sign-In session. Please sign in again.');
  }

  const payload = JSON.parse(res.getContentText() || '{}');
  const verified = payload.email_verified === true || payload.email_verified === 'true';
  const expMs = Number(payload.exp || 0) * 1000;
  if (!verified || payload.aud !== clientId || expMs <= Date.now()) {
    throw new Error('Google Sign-In token failed verification.');
  }

  const email = String(payload.email || '').trim().toLowerCase();
  const ttlSec = Math.min(300, Math.max(10, Math.floor((expMs - Date.now()) / 1000)));
  cache.put(cacheKey, JSON.stringify({ email: email, expMs: expMs }), ttlSec);
  return email;
}

function getCurrentUserEmail_(idToken) {
  if (idToken) {
    return verifyGoogleIdToken_(idToken);
  }
  return String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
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

function requireAdmin_(idToken) {
  const email = getCurrentUserEmail_(idToken);
  if (!isUserAdmin_(email)) {
    throw new Error('Admin access required.');
  }
  return email;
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
 * Return the signed-in user's workspace/GIS identity, admin flag, and mapped member name.
 *
 * @param {string} [idToken]
 */
function getAppContext(idToken) {
  let email = '';
  try {
    email = getCurrentUserEmail_(idToken);
  } catch (err) {
    email = '';
  }
  const isAdmin = isUserAdmin_(email);
  const appDataId = PropertiesService.getScriptProperties().getProperty(PROP_KEYS.appData);
  let memberName = '';
  let appDataReady = false;

  if (appDataId && appDataId.trim()) {
    ensureAppDataTabs_();
    appDataReady = true;
    if (email) {
      const members = readTabObjects_('Members');
      const match = members.find(function (m) {
        return String(m.email || '').trim().toLowerCase() === email;
      });
      if (match && match.name) {
        memberName = String(match.name).trim();
      }
    }
  }

  return {
    email: email,
    isAdmin: isAdmin,
    memberName: memberName,
    appDataReady: appDataReady,
    googleClientId: getGoogleClientId_(),
  };
}

function buildShiftId_(sheetType, row, dateOrMonth, time) {
  return [sheetType, row, dateOrMonth, time || ''].join('|');
}

function buildTeamRoster_(schedules, membersRows) {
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
          name: item.name,
          phone: item.phone || '',
          email: emailByPerson[key] || '',
          roles: [],
        };
      }
      if (!byPerson[key].phone && item.phone) {
        byPerson[key].phone = item.phone;
      }
      if (byPerson[key].roles.indexOf(roleLabel) === -1) {
        byPerson[key].roles.push(roleLabel);
      }
    });
  }

  addEntries(schedules.rosters.lockUp, 'Lockup');
  addEntries(schedules.rosters.platform, 'Platform');
  addEntries(schedules.rosters.parkingLot, 'Parking Lot');

  return Object.keys(byPerson)
    .map(function (k) { return byPerson[k]; })
    .sort(function (a, b) { return a.name.localeCompare(b.name); });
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
 * @param {string} [idToken]
 */
function getTeamHomeData(idToken) {
  const ctx = getAppContext(idToken);
  const schedules = getScheduleData();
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
  const teamRoster = buildTeamRoster_(schedules, membersRows);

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
    teamRoster: teamRoster,
  }));
}

/**
 * Create a new announcement (admin only).
 *
 * @param {{ title: string, body: string, pinned?: boolean }} input
 * @param {string} [idToken]
 */
function saveAnnouncement(input, idToken) {
  const adminEmail = requireAdmin_(idToken);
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
 * @param {string} id
 * @param {string} [idToken]
 */
function toggleAnnouncementPin(id, idToken) {
  requireAdmin_(idToken);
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
 * @param {string} id
 * @param {string} [idToken]
 */
function deleteAnnouncement(id, idToken) {
  requireAdmin_(idToken);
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
 * @param {{ roleKey: string, title: string, summary: string, checklist: string }} input
 * @param {string} [idToken]
 */
function saveRoleDescription(input, idToken) {
  requireAdmin_(idToken);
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
 * @param {{ sheetType: 'parkingLot' | 'lockUp' | 'platform', row: number }} selection
 * @param {string} [idToken]
 */
function releaseMyShift(selection, idToken) {
  if (!selection || !selection.sheetType || !selection.row) {
    throw new Error('Select a single shift to release.');
  }

  const ctx = getAppContext(idToken);
  if (!ctx.appDataReady) {
    throw new Error('App data spreadsheet (SHEET_ID_APP_DATA) is not configured.');
  }
  if (!ctx.email || !ctx.memberName) {
    throw new Error('Your Google account is not mapped in the Members tab.');
  }

  const schedules = getScheduleData();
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
 * @param {string} shiftId
 * @param {string} [idToken]
 */
function claimOpenShift(shiftId, idToken) {
  if (!shiftId) {
    throw new Error('Missing shiftId.');
  }

  const ctx = getAppContext(idToken);
  if (!ctx.appDataReady) {
    throw new Error('App data spreadsheet (SHEET_ID_APP_DATA) is not configured.');
  }
  if (!ctx.email) {
    throw new Error('Sign in with Google to claim a shift.');
  }

  const claimerName = ctx.memberName || ctx.email;

  return withScriptLock_(function () {
    const openRow = readTabObjects_('OpenShifts').find(function (s) {
      return s.shiftId === shiftId && s.status === 'open';
    });
    if (!openRow) {
      throw new Error('This shift is no longer open.');
    }

    const schedules = getScheduleData();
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
 */
function getScheduleData() {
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
 * Save a single assignment change to the confirmed editable cell range (admin only).
 *
 * @param {{ sheetType: 'parkingLot' | 'lockUp' | 'platform', row: number, name: string, phone?: string }} change
 * @param {string} [idToken]
 */
function saveAssignment(change, idToken) {
  const adminEmail = requireAdmin_(idToken);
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
        !normalizeDateCell_(sheet.getRange(rowNum, 1).getDisplayValue(), ssTz)) {
      throw new Error('Row ' + rowNum + ' is not an editable Platform shift.');
    }
    sheet.getRange(rowNum, 2).setValue(name);
    return { ok: true, row: rowNum, name: name };
  }

  throw new Error('Unsupported sheetType: ' + change.sheetType);
}
