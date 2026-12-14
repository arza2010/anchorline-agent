import type { Metadata, Viewport } from 'next';
import { Instrument_Sans, Newsreader } from 'next/font/google';
import './globals.css';

const serif = Newsreader({ subsets: ['latin'], variable: '--font-serif', axes: ['opsz'], style: ['normal', 'italic'], display: 'swap' });
const sans = Instrument_Sans({ subsets: ['latin'], variable: '--font-sans', axes: ['wdth'], display: 'swap' });

export const metadata: Metadata = {
  title: 'Anchorline Capital',
  description: 'A practice trading account run by software. No real money.',
  robots: { index: false, follow: false },
  icons: { icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%230A1026'/%3E%3Cpath d='M16 7v17M10 14h12M8.5 19c1 3.6 3.8 6 7.5 6s6.500-2.400 7.500-6' fill='none' stroke='%23EEF0F6' stroke-width='2' stroke-linecap='round'/%3E%3Ccircle cx='16' cy='7.500' r='2' fill='none' stroke='%23EEF0F6' stroke-width='2'/%3E%3C/svg%3E" },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0A1026' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable}`}>
      <body>{children}</body>
    </html>
  );
}
