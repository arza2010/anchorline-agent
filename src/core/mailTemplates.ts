/** Ready-made first messages for the "Email the agent" panel. The mailbox address is never part of this file or the page: the server adds it when someone presses a button. */
export interface MailTemplate { id: string; label: string; hint: string; subject: string; body: string }

export const MAIL_TEMPLATES: MailTemplate[] = [
  { id: 'status', label: 'Ask how things stand', hint: 'Get the account value, the open positions and the rules in force.', subject: 'Anchorline status', body: 'How is the account doing?' },
  { id: 'cap', label: 'Cap one stock at 5%', hint: 'Tighten the most the account may hold in a single stock.', subject: 'Anchorline rules', body: 'Please cap any single stock at 5% of the account.' },
  { id: 'bigger', label: 'Allow up to 8% in one stock', hint: 'Loosen the most the account may hold in a single stock (up to 9%).', subject: 'Anchorline rules', body: 'Please allow up to 8% of the account in a single stock.' },
  { id: 'sector', label: 'Avoid a sector', hint: 'Stop new buys in a sector, for example technology.', subject: 'Anchorline rules', body: 'Please do not buy technology stocks.' },
  { id: 'pause', label: 'Pause buying', hint: 'Stop new buys. Exits and safety sell orders keep running.', subject: 'Anchorline pause', body: 'Please pause new buying.' },
  { id: 'time', label: 'Move the daily report', hint: 'Change when the evening report is sent.', subject: 'Anchorline report time', body: 'Please send the daily report at 6:30 pm.' },
  { id: 'blank', label: 'Write your own', hint: 'Start an empty message to the agent.', subject: 'Anchorline', body: '' },
];

export const templateById = (id: string): MailTemplate | undefined => MAIL_TEMPLATES.find((t) => t.id === id);
