import { GoogleAuth } from 'google-auth-library';

export const SHEET_HEADER = [
  'Ref', 'Created', 'Closed', 'Status', 'Tour', 'Date', 'Time', 'People', 'Guest', 'Guest phone',
  'Operator', 'Amount', 'Operator payout', 'Margin', 'Currency', 'Payment ID',
];

/**
 * Appends one row per finished request to a Google Sheet (shared with a service account).
 * Without GOOGLE_SHEET_ID this is a no-op, so the sheet is optional.
 */
export function createSheetsLog({ sheetId, range, serviceAccountJson }, { log = console } = {}) {
  if (!sheetId || !serviceAccountJson) return { enabled: false, append: async () => {} };

  const raw = serviceAccountJson.trim().startsWith('{') ? serviceAccountJson : Buffer.from(serviceAccountJson, 'base64').toString('utf8');
  const auth = new GoogleAuth({ credentials: JSON.parse(raw), scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;

  return {
    enabled: true,
    async append(row) {
      try {
        const client = await auth.getClient();
        await client.request({ url, method: 'POST', data: { values: [row] } });
      } catch (err) {
        log.error?.(`[sheets] append failed: ${err.message}`);
      }
    },
  };
}
