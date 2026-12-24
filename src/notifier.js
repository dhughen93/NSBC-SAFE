const GROUPME_BOT_POST_URL = 'https://api.groupme.com/v3/bots/post';

async function postToGroupMe(message) {
  const appEnv = (process.env.APP_ENV || process.env.NODE_ENV || 'development').toLowerCase();
  const isProduction = appEnv === 'production';
  const botId = process.env.GROUPME_BOT_ID?.trim();
  const isDryRun = process.env.DRY_RUN !== 'false' || !isProduction || !botId;

  if (isDryRun) {
    const reason = process.env.DRY_RUN !== 'false'
      ? 'DRY_RUN=true'
      : !isProduction
        ? `APP_ENV=${appEnv}`
        : 'missing GROUPME_BOT_ID';
    console.log(`[DRY-RUN GroupMe (${reason})]\n${message}\n---`);
    return 'dry-run';
  }

  const response = await fetch(GROUPME_BOT_POST_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bot_id: botId, text: message }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `GroupMe bot post failed with status ${response.status}: ${errorText || response.statusText}`,
    );
  }

  return 'sent';
}

/**
 * Send an alert message via the configured GroupMe bot webhook.
 * Defaults to dry-run console logging when `DRY_RUN` is not `'false'` or `GROUPME_BOT_ID` is missing.
 *
 * @param {object} params
 * @param {string} params.to - Recipient identifier (retained for signature compatibility).
 * @param {string} params.message - Alert body text.
 * @returns {Promise<{ status: 'dry-run' | 'sent' | 'skipped', provider: string, to: string }>}
 */
export async function sendSms({ to, message }) {
  const status = await postToGroupMe(message);
  return { status, provider: 'groupme', to: to || 'groupme-bot' };
}

/**
 * Dispatch an alert message to the GroupMe bot channel.
 *
 * @param {object} params
 * @param {string[]} params.recipients - List of destination identifiers (retained for signature compatibility).
 * @param {string} params.message - Summary message to send.
 * @returns {Promise<Array<{ status: 'dry-run' | 'sent' | 'skipped', provider: string, to: string }>>}
 */
export async function sendAlerts({ recipients, message }) {
  const status = await postToGroupMe(message);
  return [{ status, provider: 'groupme', to: recipients?.[0] || 'groupme-bot' }];
}
