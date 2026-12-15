import { DEFAULT_SETTINGS, type Settings } from './settings';

/** Plain-language list of rules that are in force and differ from the defaults. */
export function describeRules(s: Settings): string[] {
  const d = DEFAULT_SETTINGS;
  const out: string[] = [];
  out.push(s.paused ? 'New buying is PAUSED (exits and stop losses still run).' : 'New buying is on.');
  if (s.buyPct !== d.buyPct) out.push(`At most ${s.buyPct}% of the account per stock (default ${d.buyPct}%).`);
  if (s.maxInvestedPct !== d.maxInvestedPct) out.push(`At most ${s.maxInvestedPct}% of the account invested (default ${d.maxInvestedPct}%).`);
  if (s.stopLossPct !== d.stopLossPct) out.push(`Stop loss at -${s.stopLossPct}% (default -${d.stopLossPct}%).`);
  if (s.dayLossHaltPct !== d.dayLossHaltPct) out.push(`No new buys for the day if the account is down ${s.dayLossHaltPct}% (default ${d.dayLossHaltPct}%).`);
  if (s.holdTradingDays !== d.holdTradingDays) out.push(`Sell by trading day ${s.holdTradingDays} (the buy day counts as day 1).`);
  if (s.minPrice !== d.minPrice) out.push(`Minimum share price $${s.minPrice}.`);
  if (s.excludedSectors.length) out.push(`Excluded sectors: ${s.excludedSectors.join(', ')}.`);
  if (s.excludedTickers.length) out.push(`Excluded stocks: ${s.excludedTickers.join(', ')}.`);
  if (s.reportTimeIST !== d.reportTimeIST) out.push(`Daily report at ${s.reportTimeIST} IST (default ${d.reportTimeIST}).`);
  if (s.pilotEndDate !== d.pilotEndDate) out.push(`Pilot end date ${s.pilotEndDate}.`);
  if (s.endDate !== d.endDate) out.push(`Final end date ${s.endDate}.`);
  for (const n of s.reportNotes) out.push(`Report includes: ${n}`);
  for (const r of s.writtenRules) out.push(`Written rule: "${r.text}"`);
  if (s.sellAllRequestedAt) out.push(`Sell-everything requested ${s.sellAllRequestedAt.slice(0, 16).replace('T', ' ')} UTC.`);
  return out;
}

/** The limits that are in force right now, defaults included, as label and value pairs for a table. */
export function describeLimits(s: Settings): { label: string; value: string }[] {
  return [
    { label: 'Most of the account in one stock', value: `${s.buyPct}%` },
    { label: 'Most of the account invested', value: `${s.maxInvestedPct}%` },
    { label: 'Safety sell order below every buy', value: `${s.stopLossPct}%` },
    { label: 'No new buying after a day down', value: `${s.dayLossHaltPct}%` },
    { label: 'Sell by trading day', value: `${s.holdTradingDays}` },
    { label: 'Daily report', value: `${s.reportTimeIST} IST` },
  ];
}
