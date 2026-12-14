/** Hard limit 1: refuse to run against anything but the Alpaca PAPER endpoint with a paper key. */
export const PAPER_HOST = 'paper-api.alpaca.markets';

export class RefusedToRun extends Error {}

export function assertPaperBroker(baseUrl: string, keyId?: string): void {
  let u: URL;
  try { u = new URL(baseUrl); } catch { throw new RefusedToRun(`Refusing to run: Alpaca base URL is not a valid URL`); }
  if (u.protocol !== 'https:' || u.hostname !== PAPER_HOST || u.username || u.password || (u.port && u.port !== '443')) {
    throw new RefusedToRun(`Refusing to run: Alpaca base URL must be https://${PAPER_HOST} (got ${u.protocol}//${u.hostname})`);
  }
  if (keyId !== undefined) {
    if (/^AK/i.test(keyId)) throw new RefusedToRun('Refusing to run: Alpaca key looks like a LIVE key (AK...). Paper keys start with PK.');
    if (!/^PK/i.test(keyId)) throw new RefusedToRun('Refusing to run: Alpaca key does not look like a paper key (expected PK...).');
  }
}

/** Paper account numbers begin with "PA". Checked on every tick against the real account. */
export function assertPaperAccount(accountNumber: string): void {
  if (!/^PA/i.test(accountNumber)) throw new RefusedToRun(`Refusing to run: account ${accountNumber.slice(0, 2)}… is not a paper account`);
}
