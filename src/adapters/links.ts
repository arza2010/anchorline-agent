import type { LinkChecker } from '../core/interfaces';

/** A news link must actually open. HEAD first, GET if the site refuses HEAD. */
export class HttpLinkChecker implements LinkChecker {
  constructor(private userAgent: string) {}
  async opens(url: string): Promise<boolean> {
    if (!/^https:\/\//i.test(url)) return false;
    for (const method of ['HEAD', 'GET']) {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 6000);
      try {
        const r = await fetch(url, { method, redirect: 'follow', signal: ctl.signal, headers: { 'user-agent': this.userAgent } });
        if (r.ok) return true;
        if (method === 'HEAD' && (r.status === 405 || r.status === 403 || r.status === 501)) continue;
        return false;
      } catch { if (method === 'GET') return false; } finally { clearTimeout(t); }
    }
    return false;
  }
}
