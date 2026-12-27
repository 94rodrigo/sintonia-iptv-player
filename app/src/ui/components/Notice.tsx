import type { ReactNode } from 'react';
import { Icon } from './Icon';

/** A remark beside what it is about. */
export function Notice({ good = false, children }: { good?: boolean; children: ReactNode }) {
  return (
    <div className="notice" role="status">
      <Icon name={good ? 'check' : 'warning'} />
      <div className="notice__text">{children}</div>
    </div>
  );
}
