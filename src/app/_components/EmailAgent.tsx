'use client';
import { useState } from 'react';
import { MAIL_TEMPLATES } from '../../core/mailTemplates';
import { Mail } from './icons';

const STEPS = [
  { t: 'You send an email', b: 'From the pilot address. Plain text is best.' },
  { t: 'The sender is checked', b: 'Mail from anyone else is logged and ignored.' },
  { t: 'The agent acts', b: 'It applies the change, or answers the question.' },
  { t: 'You get a reply', b: 'It lists what changed and the rules now in force.' },
];

/** Starts an email to the agent. The mailbox address is fetched only when a button is pressed, so it is not part of the page. */
export function EmailAgent() {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function open(id: string) {
    setBusy(id); setErr(null);
    try {
      const r = await fetch(`/api/mailbox?t=${encodeURIComponent(id)}`, { cache: 'no-store' });
      const j = (await r.json()) as { href?: string; error?: string };
      if (!r.ok || !j.href) throw new Error(j.error ?? 'Could not prepare the email.');
      window.location.href = j.href;
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }
  async function reveal() {
    setErr(null);
    try {
      const r = await fetch('/api/mailbox', { cache: 'no-store' });
      const j = (await r.json()) as { address?: string; error?: string };
      if (!r.ok || !j.address) throw new Error(j.error ?? 'Could not load the address.');
      setAddress(j.address);
    } catch (e) { setErr((e as Error).message); }
  }
  async function copy() {
    if (!address) return;
    try { await navigator.clipboard.writeText(address); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* the address is on screen to copy by hand */ }
  }

  return (
    <div className="ea">
      <div className="ea-main">
        <h3 className="ea-h serif">Talk to the agent by email</h3>
        <p className="ea-lead">The agent has its own mailbox. Karthik can change the rules, ask how things stand, or pause buying just by writing to it. Pick a starting message and your email app opens with it filled in.</p>
        <ul className="ea-chips">
          {MAIL_TEMPLATES.map((t) => (
            <li key={t.id}>
              <button className="ea-chip" onClick={() => open(t.id)} disabled={busy !== null} aria-describedby={`ea-${t.id}`}>
                <Mail width={16} height={16} /><span>{busy === t.id ? 'Opening…' : t.label}</span>
              </button>
              <span className="ea-hint" id={`ea-${t.id}`}>{t.hint}</span>
            </li>
          ))}
        </ul>
        <div className="ea-addr">
          {address ? (
            <><code className="ea-code">{address}</code><button className="ea-link" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button></>
          ) : (
            <button className="ea-link" onClick={reveal}>No email app? Show the mailbox address</button>
          )}
        </div>
        {err && <p className="ea-err" role="alert">{err}</p>}
      </div>
      <ol className="ea-steps" aria-label="What happens to your email">
        {STEPS.map((s, i) => (
          <li key={s.t}><span className="ea-n" aria-hidden="true">{i + 1}</span><div><b>{s.t}</b><span>{s.b}</span></div></li>
        ))}
        <li className="ea-note">Only email from the pilot address can change the rules. Anyone else&rsquo;s message is logged as suspicious and ignored, and the log below shows it.</li>
      </ol>
    </div>
  );
}
