import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';

const OUTPUT_DIR = path.resolve('data/samples');

const SAMPLE_ROSTER = [
  { name: 'John Doe', phone: '555-0101' },
  { name: 'Jane Smith', phone: '555-0102' },
  { name: 'Alex Johnson', phone: '555-0103' },
  { name: 'Chris Taylor', phone: '555-0104' },
  { name: 'Pat Morgan', phone: '555-0105' },
  { name: 'Sam Lee', phone: '555-0106' },
  { name: 'Jordan Rivera', phone: '555-0107' },
  { name: 'Casey Brooks', phone: '555-0108' },
];

function writeWorkbook(fileName, rows) {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'Sheet1');
  XLSX.writeFile(workbook, path.join(OUTPUT_DIR, fileName));
}

function buildParkingLotRows() {
  return [
    ['1st Quarter Parking Lot Assignments (Sample)'],
    ['Date', 'Time', 'Name', 'Phone Number'],
    ['1/3/2027', 'M', 'Extra Duty Officer', null],
    ['1/3/2027', 'E', 'Doe, John', '555-0101'],
    ['1/6/2027', null, 'Smith, Jane', '555-0102'],
    ['1/10/2027', 'M', 'Extra Duty Officer', '555-0109'],
    ['1/10/2027', 'E', 'Johnson, Alex', '555-0103'],
    ['1/13/2027', null, 'Taylor, Chris', '555-0104'],
    ['1/17/2027', 'M', 'Extra Duty Officer', null],
    ['1/17/2027', 'E', 'Morgan, Pat', '555-0105'],
  ];
}

function buildLockUpRows() {
  const months = [
    'Jan', 'Feb', 'Mar', 'April', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];

  const rows = [];
  months.forEach((month, idx) => {
    const first = SAMPLE_ROSTER[(idx * 2) % SAMPLE_ROSTER.length];
    const second = SAMPLE_ROSTER[(idx * 2 + 1) % SAMPLE_ROSTER.length];
    rows.push([month, first.name, null, null, null]);
    rows.push([null, second.name, null, null, null]);
  });

  // Cols D–E phone reference table: D1 header, D2+ entries
  rows[0][3] = 'Phone Numbers';
  SAMPLE_ROSTER.forEach((member, i) => {
    rows[i + 1][3] = member.name;
    rows[i + 1][4] = member.phone;
  });

  rows[SAMPLE_ROSTER.length + 3][3] = 'Notes';
  rows[SAMPLE_ROSTER.length + 4][3] = '1. Sample lockup note.';

  return rows;
}

function buildPlatformRows() {
  const sundays = [
    '1/3/2027', '1/10/2027', '1/17/2027', '1/24/2027',
    '1/31/2027', '2/7/2027', '2/14/2027', '2/21/2027',
  ];

  const rows = [
    ['Scheduled Platform Assignments: Sample'],
    [],
    ['Date', 'Name', null, 'Phone Numbers Reference'],
    [sundays[0], SAMPLE_ROSTER[0].name, null, 'Name', 'Phone Number'],
  ];

  for (let i = 1; i < sundays.length; i += 1) {
    const member = SAMPLE_ROSTER[i % SAMPLE_ROSTER.length];
    rows.push([sundays[i], member.name, null, null, null]);
  }

  // Ensure enough rows for phone reference table (starts at row 5 / index 4)
  while (rows.length < SAMPLE_ROSTER.length + 4) {
    rows.push([null, null, null, null, null]);
  }

  SAMPLE_ROSTER.forEach((member, i) => {
    rows[i + 4][3] = member.name;
    rows[i + 4][4] = member.phone;
  });

  rows.push([]);
  rows.push(['Notes:']);
  rows.push(['1. Sample platform note.']);

  return rows;
}

fs.mkdirSync(OUTPUT_DIR, { recursive: true });
writeWorkbook('parking_lot.xlsx', buildParkingLotRows());
writeWorkbook('lock_up.xlsx', buildLockUpRows());
writeWorkbook('platform.xlsx', buildPlatformRows());

console.log(`Generated anonymized sample workbooks in ${OUTPUT_DIR}`);
