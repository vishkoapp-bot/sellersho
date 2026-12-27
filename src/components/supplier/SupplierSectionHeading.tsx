import type { ReactNode } from 'react';
import { HelpExplainer } from '../common/HelpExplainer';

/**
 * Shared section heading for panel tabs (supplier + dropshipper). One
 * plain-language title, a one-line purpose, and any longer explanation
 * behind the "?" help icon next to the title — never a wall of text.
 */
export function SupplierSectionHeading({ title, description, icon, action, help }: {
  title: string;
  description: string;
  icon: ReactNode;
  action?: ReactNode;
  help?: string;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 px-0.5 pb-1 pt-1">
      <div className="flex min-w-0 items-start gap-3">
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-deep [&>svg]:size-5">{icon}</span>
        <div className="min-w-0">
          <h2 className="flex items-center gap-1 break-words text-lg font-black leading-8 text-slate-900">
            {title}
            {help && <HelpExplainer title={title} text={help} />}
          </h2>
          {description && <p className="max-w-prose text-sm leading-6 text-slate-600">{description}</p>}
        </div>
      </div>
      {action}
    </header>
  );
}
