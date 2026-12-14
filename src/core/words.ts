/** Plain-language reasons a position ended. Shared by the server (agent log) and the pages (trade evidence). */
export const EXIT_WORDS: Record<string, string> = {
  sell_by: 'it reached its holding limit',
  software_stop: 'the price fell to the safety level',
  stop: 'the safety sell order triggered',
  gap: 'the price gapped below the safety level',
  sell_all: 'a rule email asked to sell everything',
  excluded: 'a rule email excluded this stock or sector',
  flatten: 'a rule email asked to be out of the market',
  trim: 'the position was trimmed after a rule change',
  day_loss: 'the daily loss limit was reached',
  planned: 'the planned exit was carried out',
};
export const exitWords = (r: string | null) => (r ? EXIT_WORDS[r] ?? r.replace(/_/g, ' ') : null);
