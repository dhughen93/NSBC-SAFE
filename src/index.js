import { readTodaySchedule } from './scheduleReader.js';
import { sendAlerts } from './notifier.js';

function formatMember(name, phone, tag = '') {
  const prefix = tag ? `[${tag}] ` : '';
  return `- ${prefix}${name}${phone ? ` (${phone})` : ' (no phone)'}`;
}

/**
 * Build a concise SMS summary message for today's safety team schedule.
 *
 * @param {ReturnType<typeof readTodaySchedule>} schedule - Parsed schedule for today.
 * @returns {string} Formatted SMS alert text.
 */
export function buildSummaryMessage(schedule) {
  const lines = [`NSBC Safety Team (${schedule.dateStr})`];

  if (schedule.parkingLot.length > 0) {
    lines.push('', 'Parking Lot:');
    for (const shift of schedule.parkingLot) {
      lines.push(formatMember(shift.name, shift.phone, shift.time ?? ''));
    }
  } else {
    lines.push('', 'Parking Lot: None scheduled');
  }

  if (schedule.lockUp.length > 0) {
    lines.push('', 'Lockup:');
    for (const member of schedule.lockUp) {
      lines.push(formatMember(member.name, member.phone));
    }
  } else {
    lines.push('', 'Lockup: None scheduled');
  }

  if (schedule.isSunday) {
    if (schedule.platform.length > 0) {
      lines.push('', 'Platform:');
      for (const member of schedule.platform) {
        lines.push(formatMember(member.name, member.phone));
      }
    } else {
      lines.push('', 'Platform: None scheduled');
    }
  }

  return lines.join('\n');
}

/**
 * Run the daily safety team notification check for today in `America/Chicago`.
 *
 * @returns {Promise<void>}
 */
export async function run() {
  const timeZone = process.env.TIMEZONE || 'America/Chicago';
  const dataDir = process.env.DATA_DIR || './data';

  const schedule = await readTodaySchedule({ dataDir, timeZone });
  const message = buildSummaryMessage(schedule);

  const envRecipients = (process.env.ALERT_RECIPIENTS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const scheduledPhones = [
    ...schedule.parkingLot.map((s) => s.phone),
    ...schedule.lockUp.map((s) => s.phone),
    ...schedule.platform.map((s) => s.phone),
  ].filter(Boolean);

  const recipients = envRecipients.length > 0 ? envRecipients : scheduledPhones;
  await sendAlerts({ recipients, message });
}

run().catch((err) => {
  console.error('[safe-notifier] Failed:', err);
  process.exitCode = 1;
});
