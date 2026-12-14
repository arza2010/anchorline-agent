export const SECTORS = [
  'technology', 'healthcare', 'financials', 'energy', 'consumer_discretionary', 'consumer_staples',
  'industrials', 'materials', 'utilities', 'real_estate', 'communication_services', 'other',
] as const;
export type Sector = (typeof SECTORS)[number];

const ALIASES: Record<string, Sector> = {
  tech: 'technology', technology: 'technology', software: 'technology', semiconductors: 'technology', semis: 'technology', chips: 'technology', 'it': 'technology',
  health: 'healthcare', healthcare: 'healthcare', biotech: 'healthcare', pharma: 'healthcare', pharmaceutical: 'healthcare', pharmaceuticals: 'healthcare', medical: 'healthcare',
  financial: 'financials', financials: 'financials', finance: 'financials', banks: 'financials', banking: 'financials', bank: 'financials', insurance: 'financials',
  energy: 'energy', oil: 'energy', gas: 'energy',
  retail: 'consumer_discretionary', consumer: 'consumer_discretionary', autos: 'consumer_discretionary', auto: 'consumer_discretionary',
  staples: 'consumer_staples', food: 'consumer_staples',
  industrial: 'industrials', industrials: 'industrials', airlines: 'industrials', defense: 'industrials', defence: 'industrials',
  materials: 'materials', mining: 'materials', metals: 'materials',
  utilities: 'utilities', utility: 'utilities',
  'real estate': 'real_estate', reits: 'real_estate', reit: 'real_estate',
  telecom: 'communication_services', media: 'communication_services', communications: 'communication_services',
};
export function sectorFromWord(w: string): Sector | null {
  return ALIASES[w.toLowerCase().trim()] ?? null;
}
export const sectorAliasWords = () => Object.keys(ALIASES).filter((k) => k !== 'it');
