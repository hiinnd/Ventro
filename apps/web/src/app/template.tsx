import type { ReactNode } from 'react';

export default function MarketingTemplate({ children }: { children: ReactNode }) {
  return <div className="ventro-page-transition">{children}</div>;
}
