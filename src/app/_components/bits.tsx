import type { ReactNode } from 'react';
import { Down, Flat, Up } from './icons';

/** Direction is shown three ways: arrow, sign and colour. Never colour alone. */
export function Delta({ v, children, icon = true }: { v: number; children: ReactNode; icon?: boolean }) {
  const dir = v > 0.005 ? 'gain' : v < -0.005 ? 'loss' : 'flat';
  return (
    <span className={`delta ${dir}`}>
      {icon && (dir === 'gain' ? <Up width={16} height={16} /> : dir === 'loss' ? <Down width={16} height={16} /> : <Flat width={16} height={16} />)}
      <span>{children}</span>
    </span>
  );
}
