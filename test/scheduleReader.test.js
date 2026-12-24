import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { before, describe, it } from 'node:test';
import {
  getDatePartsInTimeZone,
  getNextServiceDateParts,
  normalizeExcelDate,
  readTodaySchedule,
} from '../src/scheduleReader.js';

const SAMPLES_DIR = path.resolve('data/samples');

describe('scheduleReader (offline local mode)', () => {
  before(async () => {
    if (!fs.existsSync(path.join(SAMPLES_DIR, 'parking_lot.xlsx'))) {
      await import('../scripts/generateSampleData.js');
    }
  });

  it('normalizes dates in America/Chicago without UTC drift', () => {
    // 2027-01-04 02:00 UTC is 2027-01-03 20:00 CST (Sunday)
    const parts = getDatePartsInTimeZone(new Date('2027-01-04T02:00:00Z'), 'America/Chicago');
    assert.deepEqual(parts, {
      dateStr: '2027-01-03',
      year: 2027,
      month: 1,
      day: 3,
      isSunday: true,
    });

    assert.equal(normalizeExcelDate(46390), '2027-01-03');
    assert.equal(normalizeExcelDate('1/3/2027'), '2027-01-03');
    assert.equal(normalizeExcelDate('not-a-date'), null);
  });

  it('resolves Thu-Sun to upcoming Sunday and Mon-Wed to upcoming Wednesday', () => {
    // Thu 2026-12-31 -> Sun 2027-01-03 (crosses year boundary)
    const thu = getNextServiceDateParts(new Date('2026-12-31T15:00:00Z'), 'America/Chicago');
    assert.deepEqual(thu, { dateStr: '2027-01-03', year: 2027, month: 1, day: 3, isSunday: true });

    // Sun 2027-01-03 -> same day
    const sun = getNextServiceDateParts(new Date('2027-01-03T15:00:00Z'), 'America/Chicago');
    assert.equal(sun.dateStr, '2027-01-03');
    assert.equal(sun.isSunday, true);

    // Mon 2027-01-04 -> Wed 2027-01-06
    const mon = getNextServiceDateParts(new Date('2027-01-04T15:00:00Z'), 'America/Chicago');
    assert.deepEqual(mon, { dateStr: '2027-01-06', year: 2027, month: 1, day: 6, isSunday: false });

    // Wed 2027-01-06 -> same day
    const wed = getNextServiceDateParts(new Date('2027-01-06T15:00:00Z'), 'America/Chicago');
    assert.equal(wed.dateStr, '2027-01-06');
    assert.equal(wed.isSunday, false);
  });

  it('reads Sunday schedules including Platform and missing phones', async () => {
    const schedule = await readTodaySchedule({
      dataDir: SAMPLES_DIR,
      date: new Date('2027-01-03T15:00:00Z'),
      source: 'local',
    });

    assert.equal(schedule.dateStr, '2027-01-03');
    assert.equal(schedule.isSunday, true);

    assert.deepEqual(schedule.parkingLot, [
      { date: '2027-01-03', time: 'M', name: 'Extra Duty Officer', phone: null },
      { date: '2027-01-03', time: 'E', name: 'Doe, John', phone: '555-0101' },
    ]);

    assert.deepEqual(schedule.lockUp, [
      { month: 1, name: 'John Doe', phone: '555-0101' },
      { month: 1, name: 'Jane Smith', phone: '555-0102' },
    ]);

    assert.deepEqual(schedule.platform, [
      { date: '2027-01-03', name: 'John Doe', phone: '555-0101' },
    ]);
  });

  it('excludes Platform on non-Sundays', async () => {
    const schedule = await readTodaySchedule({
      dataDir: SAMPLES_DIR,
      date: new Date('2027-01-06T15:00:00Z'),
      source: 'local',
    });

    assert.equal(schedule.dateStr, '2027-01-06');
    assert.equal(schedule.isSunday, false);
    assert.deepEqual(schedule.parkingLot, [
      { date: '2027-01-06', time: null, name: 'Smith, Jane', phone: '555-0102' },
    ]);
    assert.deepEqual(schedule.platform, []);
  });

  it('falls back to .csv when .xlsx is absent', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'safe-notifier-csv-'));
    try {
      fs.writeFileSync(
        path.join(tmpDir, 'parking_lot.csv'),
        'Sample Parking\nDate,Time,Name,Phone Number\n1/3/2027,E,"Doe, John",555-0101\n',
      );
      fs.writeFileSync(
        path.join(tmpDir, 'lock_up.csv'),
        'Jan,John Doe,,Phone Numbers,\n,Jane Smith,,John Doe,555-0101\n,,,Jane Smith,555-0102\n',
      );
      fs.writeFileSync(
        path.join(tmpDir, 'platform.csv'),
        'Sample Platform\n\nDate,Name,,Phone Numbers Reference,\n1/3/2027,John Doe,,Name,Phone Number\n,,,John Doe,555-0101\n',
      );

      const schedule = await readTodaySchedule({
        dataDir: tmpDir,
        date: new Date('2027-01-03T15:00:00Z'),
        source: 'local',
      });

      assert.equal(schedule.parkingLot.length, 1);
      assert.equal(schedule.lockUp.length, 2);
      assert.equal(schedule.platform.length, 1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
