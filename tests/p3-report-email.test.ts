import { describe, expect, it } from 'vitest';
import { renderReportHtml, type ReportView } from '../src/core/report-html';
import { splitBody, HTML_MARK } from '../src/core/outbox';
import { estimateCost } from '../src/adapters/openrouter';
import { makeSystem, PILOT, OWNER } from './harness';

const view = (over: Partial<ReportView> = {}): ReportView => ({
  kind: 'daily', forDate: '2026-12-15', testMode: false, ordersOff: false,
  account: { equity: 100251.4, cash: 93182, dayPct: 0.05 }, sinceStart: { pct: 0.25, spyPct: -0.1 },
  bought: [{ symbol: 'NVCR', qty: 568, price: 12.28, reason: 'Novocure won a "Category 2A" nod <b>big</b>', headline: 'Novocure TTFields guideline', source: 'ceo.ca', published: '2026-12-14T17:21:00Z', url: 'https://www.ceo.ca/x?a=1&b=2', sellBy: '2026-12-17' }],
  sold: [{ symbol: 'FER', pnl: -37.5, retPct: -0.5, spyPct: 0.1, exitReason: 'stop loss', boughtFor: 'Ferrovial contract', url: 'https://example.test/fer' }],
  open: [{ symbol: 'NVCR', qty: 568, value: 6937, entryPrice: 12.28, sellBy: '2026-12-17' }],
  pilotLabel: '14 to 18 December pilot', pilot: { n: 1, wins: 0, pnl: -37.5 }, later: { n: 0, wins: 0, pnl: 0 },
  rules: ['New buying is on.'], emails: ['rule change: cap at 5% (applied)'], noBuyNote: null, problems: [], costUsd: 0.1492, ...over,
});

describe('P3 report email', () => {
  it('P3-EMAIL-01 the HTML report shows every section, the news link works, and outside text cannot inject markup', () => {
    const html = renderReportHtml(view());
    for (const t of ['Anchorline', '$100,251.40', 'Bought', 'NVCR', '568 shares at $12.28', 'Sold', 'FER', '−$37.50', 'Holding now', 'Results so far', 'Problems', 'Rules in force', '$0.1492']) expect(html).toContain(t);
    expect(html).toContain('href="https://www.ceo.ca/x?a=1&amp;b=2"');
    expect(html).not.toContain('<b>big</b>');
    expect(html).toContain('&lt;b&gt;big&lt;/b&gt;');
    expect(html).not.toMatch(/<script|javascript:/i);
  });
  it('P3-EMAIL-02 a link that is not http(s) is never made clickable', () => {
    const html = renderReportHtml(view({ bought: [{ ...view().bought[0], url: 'javascript:alert(1)' }] }));
    expect(html).not.toContain('href="javascript');
    expect(html).toContain('link unavailable');
  });
  it('P3-EMAIL-03 quiet day, problems and test mode are all stated plainly', () => {
    const html = renderReportHtml(view({ bought: [], sold: [], open: [], testMode: true, ordersOff: true, noBuyNote: 'No purchases in this period. No qualifying news was found.', problems: ['News feed "fed-press" is failing: HTTP 500'] }));
    expect(html).toContain('Nothing bought in this period.');
    expect(html).toContain('No qualifying news was found.');
    expect(html).toContain('No open positions.');
    expect(html).toContain('Test mode: this is a rehearsal');
    expect(html).toContain('Orders are off');
    expect(html).toContain('fed-press');
  });
  it('P3-EMAIL-04 the text and HTML versions share one outbox row and split back apart', () => {
    const stored = `plain words${HTML_MARK}<p>html words</p>`;
    expect(splitBody(stored)).toEqual({ text: 'plain words', html: '<p>html words</p>' });
    expect(splitBody('just text')).toEqual({ text: 'just text', html: null });
  });
  it('P3-EMAIL-05 a live report goes out as text plus HTML to the pilot address, and the owner gets the same with a copy note', async () => {
    const s = makeSystem();
    await s.tick();
    const reports = s.mail.sent.filter((m) => m.subject.includes('daily report'));
    const toPilot = reports.find((m) => m.to === PILOT)!, toOwner = reports.find((m) => m.to === OWNER)!;
    for (const m of [toPilot, toOwner]) { expect(m.html).toContain('<!doctype html>'); expect(m.text).toContain('Daily report'); expect(m.text).not.toContain('anchorline-html'); }
    expect(toOwner.html).toContain('This is your copy');
    expect(toPilot.html).not.toContain('This is your copy');
  });
  it('P3-COST-01 cost is estimated from tokens when the API reports none, and stays 0 when there is no price', () => {
    expect(estimateCost({ prompt: 0.0000015, completion: 0.000009 }, 400, 300)).toBeCloseTo(0.0033, 6);
    expect(estimateCost(null, 400, 300)).toBe(0);
  });
});

import { renderReplyHtml } from '../src/core/reply-html';
import { MAIL_TEMPLATES, templateById } from '../src/core/mailTemplates';
import { GET as mailbox } from '../src/app/api/mailbox/route';
import { pilotMail } from './harness';

describe('P3 replies and the email panel', () => {
  it('P3-REPLY-01 a rule-change reply goes out as text plus a designed HTML version, with the changes in cards', async () => {
    const s = makeSystem();
    s.mail.deliver(pilotMail('Please cap any single stock at 5% of the account.', { id: '<r1@x>', subject: 'Anchorline rules' }));
    await s.tick();
    const r = s.mail.sent.find((m) => m.to === PILOT && m.subject.startsWith('Re:'))!;
    expect(r.text).toContain('Changed:');
    expect(r.html).toContain('<!doctype html>');
    expect(r.html).toContain('Changed');
    expect(r.html).toContain('Rules in force now');
    expect(r.html).toContain('Standing limits');
    expect(r.text).not.toContain('anchorline-html');
  });
  it('P3-REPLY-02 a question gets a status reply with the account value in dollars and commas', async () => {
    const s = makeSystem();
    await s.tick(); // the first tick records the account snapshot the answer quotes
    s.mail.deliver(pilotMail('How is the account doing?', { id: '<r2@x>', subject: 'Anchorline status' }));
    await s.tick();
    const r = s.mail.sent.find((m) => m.to === PILOT && m.subject.startsWith('Re:'))!;
    expect(r.text).toMatch(/Account value \$[\d,]+\.\d\d/);
    expect(r.html).toContain('Where things stand');
  });
  it('P3-REPLY-03 text from outside is escaped in a reply', () => {
    const html = renderReplyHtml({ heading: 'Re: <script>x</script>', lead: 'ok', blocks: [{ title: 'Changed', tone: 'ok', items: ['<img src=x onerror=1>'] }], status: null, rules: [], limits: [], footer: 'f' });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
  });
  it('P3-PANEL-01 every starting message has a subject that carries the word Anchorline, so a stranger\'s copy still lands in the log', () => {
    for (const t of MAIL_TEMPLATES) expect(t.subject).toMatch(/^Anchorline/);
    expect(templateById('nope')).toBeUndefined();
  });
  it('P3-PANEL-02 the address is only given out by the route, never inside the templates', async () => {
    process.env.GMAIL_USER = 'agent.mailbox@example.test';
    expect(JSON.stringify(MAIL_TEMPLATES)).not.toContain('example.test');
    const withT = await (await mailbox(new Request('http://x/api/mailbox?t=status'))).json() as { href: string };
    expect(withT.href.startsWith('mailto:agent.mailbox@example.test?subject=Anchorline%20status')).toBe(true);
    expect((await mailbox(new Request('http://x/api/mailbox?t=bad'))).status).toBe(404);
    const bare = await (await mailbox(new Request('http://x/api/mailbox'))).json() as { address: string };
    expect(bare.address).toBe('agent.mailbox@example.test');
    delete process.env.GMAIL_USER;
    expect((await mailbox(new Request('http://x/api/mailbox'))).status).toBe(503);
  });
});

describe('P3 backup sender', () => {
  const BACKUP = 'owner.backup@hotmail.test';
  const mailFrom = (text: string, id: string, auth: 'pass' | 'fail' = 'pass') => ({
    messageId: id, folder: 'INBOX' as const, fromName: 'Owner', fromAddress: BACKUP, subject: 'Anchorline report time', date: new Date().toISOString(), text, html: null, attachments: [], inReplyTo: null,
    headers: { from: [`Owner <${BACKUP}>`], 'authentication-results': [`mx.google.com; dkim=${auth} header.i=@hotmail.test header.s=s1; spf=pass smtp.mailfrom=${BACKUP}; dmarc=${auth} (p=NONE) header.from=hotmail.test`] },
  });
  it('P3-BACKUP-01 an authorised backup address can change the rules, and the reply goes back to it, not to squad_1', async () => {
    const s = makeSystem();
    (s.deps.env as { backupSenders: string[] }).backupSenders = [BACKUP];
    s.mail.deliver(mailFrom('Please send the daily report at 6:30 pm.', '<b1@hotmail.test>'));
    await s.tick();
    const r = s.mail.sent.find((m) => m.subject.startsWith('Re:'))!;
    expect(r.to).toBe(BACKUP);
    expect(r.text).toContain('Daily report moved to 18:30 IST');
    expect((await s.store.select('settings_versions', { orderBy: ['version', 'desc'], limit: 1 }))[0].settings.reportTimeIST).toBe('18:30');
  });
  it('P3-BACKUP-02 a backup address that fails Gmail\'s authentication is ignored and flagged', async () => {
    const s = makeSystem();
    (s.deps.env as { backupSenders: string[] }).backupSenders = [BACKUP];
    s.mail.deliver(mailFrom('Please send the daily report at 6:30 pm.', '<b2@hotmail.test>', 'fail'));
    await s.tick();
    expect(s.mail.sent.filter((m) => m.subject.startsWith('Re:'))).toHaveLength(0);
    expect((await s.store.select('settings_versions', { orderBy: ['version', 'desc'], limit: 1 }))[0].settings.reportTimeIST).toBe('19:00');
  });
  it('P3-BACKUP-03 an address that is not listed still cannot change the rules', async () => {
    const s = makeSystem();
    s.mail.deliver(mailFrom('Please send the daily report at 6:30 pm.', '<b3@hotmail.test>'));
    await s.tick();
    expect(s.mail.sent.filter((m) => m.subject.startsWith('Re:'))).toHaveLength(0);
    expect((await s.store.select('settings_versions', { orderBy: ['version', 'desc'], limit: 1 }))[0].settings.reportTimeIST).toBe('19:00');
  });
});

describe('P3 report problems', () => {
  const run = (at: Date, errors: string[]) => ({ id: `r-${at.getTime()}`, started_at: at.toISOString(), finished_at: at.toISOString(), ok: errors.length === 0, market_open: false, steps: {}, errors, duration_ms: 1000 });
  it('P3-PROBLEM-01 an error that has stopped is listed as resolved, not as a problem', async () => {
    const s = makeSystem();
    const t = s.world.now().getTime();
    await s.store.insert('tick_runs', run(new Date(t - 2 * 3600_000), ['news: fed-press HTTP 404']));
    await s.store.insert('tick_runs', run(new Date(t - 10 * 60_000), []));
    await s.tick();
    const r = s.mail.sent.find((m) => m.subject.includes('daily report') && m.to === PILOT)!;
    expect(r.text).toMatch(/Problems:\n- none/);
    expect(r.text).toContain('Earlier in this period, since resolved:');
    expect(r.text).toContain('fed-press HTTP 404');
    expect(r.html).toContain('since resolved');
  });
  it('P3-PROBLEM-02 an error still happening in the latest check is a problem', async () => {
    const s = makeSystem();
    const t = s.world.now().getTime();
    await s.store.insert('tick_runs', run(new Date(t - 10 * 60_000), ['news: fed-press HTTP 404']));
    await s.tick();
    const r = s.mail.sent.find((m) => m.subject.includes('daily report') && m.to === PILOT)!;
    expect(r.text).toMatch(/Problems:\n- news: fed-press HTTP 404/);
    expect(r.text).not.toContain('since resolved');
  });
});
