import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { HelpExplainer } from '../common/HelpExplainer';
import { PanelEmpty, PanelIssue, PanelLoading, PanelTitle } from '../common/MerchantUI';

// Supplier pages can show multiple independent requests. Keep each retry beside its own result.
export function SupplierResourceState({ loading, error, retry, label = 'در حال دریافت اطلاعات…', rows, media }: {
  loading: boolean; error: string; retry: () => void; label?: string; rows?: number; media?: boolean;
}) {
  if (loading) return <PanelLoading showLabel label={label} rows={rows} media={media} />;
  return error ? <PanelIssue retry={retry}>{error}</PanelIssue> : null;
}

export function SupplierEmptyState({ title, description, action }: {
  title: string; description?: string; action: ReactNode;
}) {
  return <PanelEmpty title={title} detail={description ?? ''} action={action} />;
}

export function SupplierSectionHeading({ title, description, action, status, help }: {
  title: string; description?: string; action?: ReactNode; status?: ReactNode; help?: string;
}) {
  return <PanelTitle title={title} help={[description, help].filter(Boolean).join(' ')} status={status} action={action} />;
}

export function SupplyDialogTitle({ id, title, detail, onClose, busy, help }: {
  id: string; title: string; detail?: string; onClose: () => void; busy?: boolean; help?: string;
}) {
  return <div className="supply-dialog-head">
    <div>
      <div className="merchant-line">
        <h3 id={id}>{title}</h3>
        {help && <HelpExplainer title={title} text={help} />}
      </div>
      {detail && <p className="merchant-meta">{detail}</p>}
    </div>
    <button type="button" disabled={busy} title={busy ? 'در حال ثبت تغییرات…' : undefined}
      aria-label={'بستن ' + title} onClick={onClose}><X aria-hidden size={20} /></button>
  </div>;
}
