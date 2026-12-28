import { useState, type ReactNode } from 'react';
import { Check, CheckCheck, X } from 'lucide-react';
import { SupplierDialog } from '../supplier/SupplierDialog';
import { fa, PanelAction, PanelEmpty, PanelIssue, PanelLoading } from './MerchantUI';

type Category = 'all' | 'unread' | 'read';
const categories = [['all', 'همه'], ['unread', 'خوانده‌نشده'], ['read', 'خوانده‌شده']] as const;
type Notice = { id: string; title: string; status: string; body: string; createdAt: string };

interface InboxProps<T extends Notice> {
  id: string;
  title: string;
  close: () => void;
  loading: boolean;
  error: string;
  retry: () => void;
  emptyTitle: string;
  emptyHint: string;
  counts: Record<Category, number>;
  categoryNames?: Record<Category, string>;
  category: Category;
  select: (category: Category) => void;
  visible: T[];
  markOne: (notice: T) => void;
  markAll: () => Promise<void>;
  markError?: string;
  formatDate: (date: string) => string;
  icon: (notice: T) => ReactNode;
  markOnClick?: boolean;
  actionFor?: (notice: T) => { label: string; open: () => void } | undefined;
}

export function MerchantInbox<T extends Notice>({
  id, title, close, loading, error, retry, emptyTitle, emptyHint, counts, category, select,
  visible, markOne, markAll, markError, categoryNames, formatDate, icon, markOnClick, actionFor,
}: InboxProps<T>) {
  const [busy, setBusy] = useState(false);
  const mark = async () => {
    if (busy) return;
    setBusy(true);
    try { await markAll(); } finally { setBusy(false); }
  };

  return <SupplierDialog titleId={id} onDismiss={close}>
    <div className="merchant-stack">
      <div className="merchant-links">
        <div>
          <h2 id={id}>{title}</h2>
          {!loading && !error && <p className="merchant-meta">{counts.unread
            ? `${fa(counts.unread)} اعلان جدید خوانده‌نشده` : 'تمام اعلان‌ها خوانده شده است'}</p>}
        </div>
        <button type="button" aria-label="بستن اعلان‌ها" className="merchant-icon" onClick={close}>
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      {loading ? <PanelLoading label="در حال دریافت اعلان‌ها…" rows={3} />
        : error ? <PanelIssue retry={retry}>{error}</PanelIssue>
        : !counts.all ? <PanelEmpty title={emptyTitle} detail={emptyHint}
          action={<PanelAction secondary onClick={close}>بازگشت به پنل</PanelAction>} />
        : <>
          <div className="merchant-tabs" role="group" aria-label="دسته‌بندی اعلان‌ها">
            {categories.map(([key, label]) => <button key={key} type="button" aria-pressed={category === key}
              aria-label={categoryNames ? `${categoryNames[key]} ${fa(counts[key])}` : undefined}
              onClick={() => select(key)}>{label} {fa(counts[key])}</button>)}
          </div>
          {markError && <PanelIssue retry={mark}>{markError}</PanelIssue>}
          {counts.unread > 0 && <div>
            <PanelAction secondary pending={busy} onClick={mark}><CheckCheck size={16} aria-hidden="true" />خواندن همه</PanelAction>
          </div>}
          {!visible.length && <PanelEmpty title={category === 'unread' ? 'اعلان خوانده‌نشده‌ای نیست.' : 'اعلان خوانده‌شده‌ای نیست.'}
            detail="در بخش همه، کل اعلان‌ها را می‌بینی." action={<PanelAction secondary onClick={() => select('all')}>همهٔ اعلان‌ها</PanelAction>} />}
          {visible.map(item => {
            const unread = item.status !== 'read';
            const action = actionFor?.(item);
            return <article key={item.id} className="merchant-notice" data-unread={unread || undefined}
              onClick={markOnClick ? () => { markOne(item); action?.open(); } : undefined}>
              <div className="merchant-links">
                <h3 className="merchant-line">{icon(item)}<bdi>{item.title}</bdi></h3>
                <time className="merchant-meta" dateTime={item.createdAt}>{formatDate(item.createdAt)}</time>
              </div>
              <p>{item.body}</p>
              <div className="merchant-links">
                {unread && <>
                  <span className="sr-only">اعلان خوانده‌نشده</span>
                  <button type="button" className="merchant-link" aria-label={`خوانده شد: ${item.title}`}
                    onClick={event => { event.stopPropagation(); markOne(item); }}><Check size={16} />خوانده شد</button>
                </>}
                {action && <PanelAction secondary onClick={event => {
                  event.stopPropagation();
                  if (markOnClick) markOne(item);
                  action.open();
                }}>{action.label}</PanelAction>}
              </div>
            </article>;
          })}
        </>}
    </div>
  </SupplierDialog>;
}
