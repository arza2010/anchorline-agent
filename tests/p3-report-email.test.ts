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
