import { ProductFieldReview, reviewLabel } from './ProductFieldReview';
import React, { useState, useEffect, useRef } from 'react';
import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { PendingApprovalItem, ApprovalEntityType } from '../../types';
import { adminApi, PendingApprovalDto } from '../../services/adminApi';
import { isMockMode } from '../../services/apiClient';
import { adminSectionHref } from './AdminNavigation';
import {
  Inbox,
  Check,
  X,
  Clock,
  CheckCircle2,
  Eye,
  Store,
  Globe,
  Package,
  DollarSign,
  Link2
} from 'lucide-react';

const detailLabels: Record<string, string> = {
  value: 'مقدار درخواستی', previousValue: 'مقدار قبلی', storeName: 'فروشگاه', storeId: 'شناسه فروشگاه',
  kind: 'نوع', priceMode: 'نوع قیمت', priceValue: 'مبلغ یا درصد', capToman: 'سقف (تومان)', linkedProductId: 'شناسه کالای مرتبط', sortOrder: 'ترتیب',
};
const detailLabel = (key: string) => detailLabels[key] ?? reviewLabel('/' + key);
const canDecide = (type: ApprovalEntityType) => isMockMode()
  || ['store_name', 'store_slug', 'custom_domain', 'product_addon', 'warranty_property'].includes(type);

const formatDetailValue = (v: any): string => {
  if (v === null || v === undefined) return 'ثبت نشده';
  if (typeof v === 'boolean') return v ? 'بله' : 'خیر';
  if (typeof v === 'number') return v.toLocaleString('fa-IR');
  if (Array.isArray(v)) return v.map(formatDetailValue).join('، ');
  if (typeof v === 'object') return JSON.stringify(v, null, 2);
  return String(v);
};

export const AdminApprovalInbox: React.FC = () => {
  const { unifiedPendingApprovals, approveUnifiedItem, rejectUnifiedItem, toPersianDigits } = useStore();
  const { success, warning, error } = useToast();
  const [selectedType, setSelectedType] = useState<'all' | ApprovalEntityType>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [inspectingItem, setInspectingItem] = useState<PendingApprovalItem | null>(null);
  const [serverApprovals, setServerApprovals] = useState<PendingApprovalDto[]>([]);
  const [loadError, setLoadError] = useState('');

  const [loading, setLoading] = useState(!isMockMode());
  const [deciding, setDeciding] = useState('');
  const generation = useRef(0);

  const fetchApprovals = async () => {
    if (isMockMode()) return;
    const id = ++generation.current;
    setLoading(true);
    try {
      const data = await adminApi.getApprovals('pending');
      if (generation.current !== id) return;
      if (!Array.isArray(data)) throw new Error('پاسخ صندوق معتبر نیست.');
      setServerApprovals(data);
      setLoadError('');
    } catch (err) {
      if (generation.current === id) setLoadError(err instanceof Error ? err.message : 'بارگذاری درخواست‌ها ناموفق بود');
    } finally {
      if (generation.current === id) setLoading(false);
    }
  };

  useEffect(() => {
    if (isMockMode()) return;
    void fetchApprovals();
    const refresh = () => { if (!document.hidden) void fetchApprovals(); };
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => {
      ++generation.current;
      window.removeEventListener('focus', refresh);
      window.clearInterval(timer);
    };
  }, []);

  const combinedApprovals: PendingApprovalItem[] = [
    ...serverApprovals.map((a): PendingApprovalItem => ({
      id: a.id,
      entityType: a.entityType as ApprovalEntityType,
      targetId: a.targetId,
      title: a.title,
      requestedData: a.requestedData || {},
      requestedBy: a.requestedBy,
      status: a.status,
      createdAt: a.createdAt ? new Date(a.createdAt).toLocaleDateString('fa-IR') : 'امروز',
    })),
    ...(isMockMode() ? unifiedPendingApprovals : []),
  ];

  const filtered = combinedApprovals.filter((item) => {
    if (selectedType !== 'all' && item.entityType !== selectedType) return false;
    if (item.status !== 'pending') return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return [item.title, item.requestedBy, item.targetId, item.id, item.requestedData.storeName, item.requestedData.value, item.requestedData.previousValue]
        .some(value => typeof value === 'string' && value.toLowerCase().includes(q));
    }
    return true;
  });
  const countByType = (type: ApprovalEntityType) => combinedApprovals.filter(i => i.status === 'pending' && i.entityType === type).length;

  const getEntityIcon = (type: ApprovalEntityType) => {
    switch (type) {
      case 'store_name':
        return <Store className="w-3.5 h-3.5 text-blue-600"  strokeWidth={1.5}/>;
      case 'store_slug':
        return <Link2 className="w-3.5 h-3.5 text-indigo-600"  strokeWidth={1.5}/>;
      case 'custom_domain':
        return <Globe className="w-3.5 h-3.5 text-teal-600"  strokeWidth={1.5}/>;
      case 'proposed_product':
        return <Package className="w-3.5 h-3.5 text-purple-600"  strokeWidth={1.5}/>;
      case 'payout':
        return <DollarSign className="w-3.5 h-3.5 text-emerald-600"  strokeWidth={1.5}/>;
    }
  };

  const getEntityBadge = (type: ApprovalEntityType) => {
    const labels: Record<ApprovalEntityType, { text: string; cls: string }> = {
      store_name: { text: 'تغییر نام ویترین', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
      store_slug: { text: 'تغییر نامک (Slug)', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
      custom_domain: { text: 'اتصال دامنه اختصاصی', cls: 'bg-teal-50 text-teal-700 border-teal-200' },
      proposed_product: { text: 'کالای پیشنهادی تأمین', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
      product_addon: { text: 'محصول مکمل', cls: 'bg-purple-50 text-purple-700' },
      warranty_property: { text: 'ضمانت', cls: 'bg-teal-50 text-teal-700' },
      payout: { text: 'تسویه حساب پایا', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    };
    const b = labels[type] || {text: String(type), cls: 'bg-slate-50 text-slate-700'};
    return (
      <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full border ${b.cls}`}>
        {b.text}
      </span>
    );
  };

  const review = async (item: PendingApprovalItem, status: 'approved' | 'rejected') => {
    if (deciding || !canDecide(item.entityType)) return;
    const reason = 'عدم انطباق با ضوابط پلتفرم';
    setDeciding(item.id);
    try {
      let pendingDNS = false;
      if (isMockMode()) {
        if (status === 'approved') approveUnifiedItem(item);
        else rejectUnifiedItem(item, reason);
      } else {
        const result = await adminApi.reviewApproval(item.id, {
          status, ...(status === 'rejected' && { rejectionReason: reason }),
        });
        pendingDNS = item.entityType === 'custom_domain' && result.dnsVerified !== true;
        setServerApprovals(rows => rows.filter(row => row.id !== item.id));
        void fetchApprovals();
      }
      if (status === 'rejected') warning(`درخواست «${item.title}» رد شد.`);
      else if (pendingDNS) warning('درخواست تأیید شد. فعال‌سازی دامنه هنوز به تأیید تنظیمات DNS نیاز دارد.');
      else success(`درخواست «${item.title}» تأیید و در سیستم اعمال شد.`);
      setInspectingItem(null);
    } catch (err) {
      error(err instanceof Error ? err.message : 'ثبت تصمیم تأیید نشد.');
      void fetchApprovals();
      setInspectingItem(null);
    } finally {
      setDeciding('');
    }
  };

  return (
    <div className="space-y-3 pb-6">
      <div className="bg-white rounded-2xl p-3.5 border border-slate-200/90 shadow-2xs space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-indigo-700">
            <Inbox className="w-5 h-5"  strokeWidth={1.5}/>
            <div>
              <h3 className="text-sm font-bold text-slate-800">صندوق تأیید درخواست‌ها</h3>
              <span className="text-xs text-slate-400 block mt-0.5">
                تغییر نام و نشانی فروشگاه، دامنه، کالا، محصولات مکمل و ضمانت
              </span>
            </div>
          </div>
          {!isMockMode() && <button type="button" onClick={fetchApprovals} disabled={loading || !!deciding}
            className="min-h-11 shrink-0 rounded-lg border px-2 text-xs font-bold text-brand-deep">به‌روزرسانی</button>}
        </div>

        <input
          type="text"
          placeholder="جستجوی عنوان یا متقاضی..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          aria-label="جستجوی درخواست‌ها"
          className="w-full min-h-11 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-hidden"
        />

        <div className="flex gap-1 overflow-x-auto no-scrollbar pt-1 text-xs">
          {[
            { id: 'all', label: 'همه', count: combinedApprovals.filter(i => i.status === 'pending').length },
            { id: 'store_name', label: 'نام ویترین', count: countByType('store_name') },
            { id: 'store_slug', label: 'نامک (Slug)', count: countByType('store_slug') },
            { id: 'custom_domain', label: 'دامنه', count: countByType('custom_domain') },
            { id: 'proposed_product', label: 'کالای جدید', count: countByType('proposed_product') },
            { id: 'product_addon', label: 'محصول مکمل', count: countByType('product_addon') },
            { id: 'warranty_property', label: 'ضمانت', count: countByType('warranty_property') },
            { id: 'payout', label: 'تسویه', count: countByType('payout') },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSelectedType(tab.id as any)}
              className={`min-h-9 py-1.5 px-3 rounded-xl font-bold whitespace-nowrap transition-all ${
                selectedType === tab.id
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {tab.label} ({toPersianDigits(tab.count)})
            </button>
          ))}
        </div>
      </div>

      {loadError && <div role="alert" className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs leading-7 text-rose-800"><p className="font-bold">بارگذاری صندوق تاییدات ناموفق بود.</p><p>{loadError}</p><button type="button" onClick={fetchApprovals} className="min-h-11 rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white">تلاش مجدد</button></div>}

      <div className="space-y-2.5">
        {filtered.length === 0 && loading ? <p role="status">در حال دریافت درخواست‌ها…</p> : filtered.length === 0 && loadError ? null : filtered.length === 0 ? (
          <div className="bg-white rounded-2xl p-6 text-center text-slate-400 text-sm border border-slate-100">
            درخواستی در این صف وجود ندارد.
          </div>
        ) : (
          filtered.map((item) => {
            const entries = Object.entries(item.requestedData || {});
            const previewEntries = item.entityType === 'store_name' || item.entityType === 'store_slug'
              ? entries.filter(([key]) => key !== 'storeId') : entries.slice(0, 3);
            return (
            <div
              key={item.id}
              className="bg-white rounded-2xl p-3.5 border border-slate-200/90 shadow-2xs space-y-2 text-xs"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {getEntityIcon(item.entityType)}
                  <span className="font-bold text-sm text-slate-900 truncate">{item.title}</span>
                </div>
                {getEntityBadge(item.entityType)}
              </div>

              <div className="bg-slate-50 p-2 rounded-xl text-xs text-slate-500 flex flex-wrap gap-x-2 gap-y-1 justify-between">
                <span className="min-w-0 [overflow-wrap:anywhere]">شناسه: <strong className="font-mono text-slate-700">{item.id}</strong> • متقاضی: {item.requestedBy}</span>
                <span className="font-mono">{item.createdAt}</span>
              </div>

              {item.entityType === 'proposed_product' && <p className="rounded-lg bg-purple-50 px-2 py-1.5 text-xs leading-7 text-purple-800">بازبینی فیلدبه‌فیلد این کالا در پنجرهٔ بازبینی انجام می‌شود؛ تأیید نهایی فقط پس از تأیید همهٔ فیلدها ممکن است.</p>}
              {previewEntries.length > 0 && item.entityType !== 'proposed_product' && <dl className="space-y-1 rounded-xl bg-slate-50 p-2 text-xs leading-7">
                {previewEntries.map(([k, v]) => <div key={k} className="flex justify-between gap-2"><dt className="shrink-0 text-slate-600">{detailLabel(k)}:</dt><dd className="min-w-0 font-bold text-slate-800 [overflow-wrap:anywhere]">{typeof v === 'object' && v !== null ? 'چند مقدار — جزئیات را باز کنید' : formatDetailValue(v)}</dd></div>)}
                {entries.length > previewEntries.length && <p className="text-xs text-slate-600">و {toPersianDigits(entries.length - previewEntries.length)} مورد دیگر…</p>}
              </dl>}

              <div className="flex items-center gap-2 pt-1">
                {item.entityType === 'proposed_product' ? (
                  <button
                    type="button"
                    onClick={() => setInspectingItem(item)}
                    className="flex-1 min-h-11 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1 shadow-2xs"
                  >
                    <Check className="w-4 h-4"  strokeWidth={1.5}/>
                    <span>بازبینی فیلدها</span>
                  </button>
                ) : !canDecide(item.entityType) ? (
                  item.entityType === 'payout'
                    ? <a className="flex-1 text-indigo-700 underline" href={adminSectionHref('finance-payouts')}>بررسی در بخش تسویه شبا</a>
                    : <span className="flex-1">این درخواست از این صندوق قابل بررسی نیست.</span>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={!!deciding} onClick={() => review(item, 'approved')}
                      className="flex-1 min-h-11 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1 shadow-2xs"
                    >
                      <Check className="w-4 h-4"  strokeWidth={1.5}/>
                      <span>تأیید و اعمال</span>
                    </button>
                    <button
                      type="button"
                      disabled={!!deciding} onClick={() => review(item, 'rejected')}
                      className="flex-1 min-h-11 py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs rounded-xl border border-rose-200 flex items-center justify-center gap-1"
                    >
                      <X className="w-4 h-4"  strokeWidth={1.5}/>
                      <span>رد درخواست</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setInspectingItem(item)}
                  aria-label={`مشاهده جزئیات ${item.title}`}
                  className="min-h-11 min-w-11 p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl"
                  title="مشاهده جزئیات داده"
                >
                  <Eye className="w-4 h-4"  strokeWidth={1.5}/>
                </button>
              </div>
            </div>
            );
          })
        )}
      </div>

      {inspectingItem?.entityType === "proposed_product" && <ProductFieldReview id={inspectingItem.id} onClose={()=>setInspectingItem(null)} onUpdated={fetchApprovals}/> }
      {inspectingItem && inspectingItem.entityType !== "proposed_product" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-900/60 backdrop-blur-xs">
          <div role="dialog" aria-modal="true" aria-label={`جزئیات ${inspectingItem.title}`} className="bg-white rounded-2xl max-w-lg w-full max-h-[92vh] flex flex-col p-4 shadow-2xl space-y-3 text-sm">
            <div className="flex items-center justify-between border-b pb-2">
              <h4 className="min-w-0 font-bold text-slate-900 [overflow-wrap:anywhere]">{inspectingItem.title}</h4>
              <button type="button" onClick={() => setInspectingItem(null)} aria-label="بستن جزئیات" className="min-h-9 min-w-9 p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"><X className="w-4 h-4 text-slate-400"  strokeWidth={1.5}/></button>
            </div>
            <div className="space-y-1.5 overflow-auto">
              {Object.entries(inspectingItem.requestedData).map(([k, v]) => (
                <div key={k} className="p-2 bg-slate-50 rounded-xl flex justify-between gap-2">
                  <span className="shrink-0 text-slate-600">{detailLabel(k)}:</span>
                  <span className="min-w-0 font-bold text-slate-800 text-xs leading-7 text-left [overflow-wrap:anywhere]">
                    {typeof v === 'object' && v !== null ? <pre className="whitespace-pre-wrap break-words max-h-64 overflow-auto" dir="auto">{formatDetailValue(v)}</pre> : formatDetailValue(v)}
                  </span>
                </div>
              ))}
            </div>
            {canDecide(inspectingItem.entityType) && <div className="flex gap-2 pt-2 border-t">
              <button
                type="button"
                disabled={!!deciding} onClick={() => review(inspectingItem, 'approved')}
                className="flex-1 min-h-11 py-2.5 bg-emerald-600 text-white font-bold rounded-xl text-sm"
              >
                تأیید درخواست
              </button>
              <button
                type="button"
                disabled={!!deciding} onClick={() => review(inspectingItem, 'rejected')}
                className="min-h-11 px-4 py-2.5 bg-rose-50 text-rose-700 font-bold rounded-xl text-sm"
              >
                رد
              </button>
            </div>}
          </div>
        </div>
      )}
    </div>
  );
};
