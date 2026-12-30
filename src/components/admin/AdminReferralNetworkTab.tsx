import { useStore } from '../../context/StoreContext';
import { HelpExplainer } from '../common/HelpExplainer';
import { OfficeList, OfficeFacts } from './OfficeList';
import { useAdminListSearch } from './useAdminListSearch';
import type { Store } from '../../types';

// A partial directory can have missing parents, self-links or cycles.
// Bound each walk to the loaded records. Never infer links or payouts.
export function invitationPath(store: Store, directory: Map<string, Store>) {
  const seen = new Set([store.id]);
  const chain: Store[] = [];
  let id = store.referrerSellerId;
  while (id) {
    if (seen.has(id)) return { chain, status: 'حلقه در دعوت‌ها' };
    const parent = directory.get(id);
    if (!parent) return { chain, status: 'معرف در فهرست نیست' };
    seen.add(id);
    chain.push(parent);
    id = parent.referrerSellerId;
  }
  return { chain, status: '' };
}

export function AdminReferralNetworkTab() {
  const { stores, formatPrice } = useStore();
  const directory = new Map(stores.map(store => [store.id, store]));
  const invitations = stores.filter(store => store.referrerSellerId);
  const { results, search } = useAdminListSearch(invitations, 'نام فروشگاه یا معرف', store => {
    const parent = directory.get(store.referrerSellerId!);
    return [store.name, store.slug, parent?.name, parent?.slug].join(' ');
  });
  return (
    <OfficeList rows={results} render={store => <OfficeFacts title={store.name} rows={[
      ['معرف مستقیم', directory.get(store.referrerSellerId!)?.name || '—'],
      ['نشانی ویترین', <bdi>{store.slug}</bdi>],
      ['دعوت‌ها در فهرست فعلی', invitations.length.toLocaleString('fa-IR')],
    ]} />}>
    <section className="panel-surface min-w-0 space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">دعوت‌های ثبت‌شده</h2>
        <HelpExplainer title="دعوت همکاران" text="هر ردیف یک فروشگاه و معرف مستقیم آن را نشان می‌دهد. ردیف را باز کنید تا مسیر دعوت را در میان فروشگاه‌های بارگذاری‌شده ببینید." />
      </div>
      {search}
      {invitations.length === 0 && <p role="status">در فهرست فعلی، فروشگاهی با معرف ثبت‌شده وجود ندارد.</p>}
      <div className="divide-y divide-slate-200">
        {results.map(store => {
          const { chain, status } = invitationPath(store, directory);
          return <details key={store.id} className="py-2">
            <summary className="min-h-11 cursor-pointer break-words py-2 text-sm">
              <strong>{store.name || store.slug}</strong>
              {chain.length > 0 && <span> · معرف {chain[0].name || chain[0].slug}</span>}
              {status && <span className="block text-rose-800">{status}</span>}
            </summary>
            <div className="space-y-2 break-words text-sm text-slate-600">
              <bdi>{store.slug}</bdi>
              {store.ownerName && <p>مالک {store.ownerName}</p>}
              {Number.isFinite(store.totalSales) && <p>فروش کل {formatPrice(store.totalSales)} تومان</p>}
              {chain.length > 0 && <ol aria-label="مسیر دعوت از نزدیک‌ترین معرف" className="list-decimal ps-5">
                {chain.map(parent => <li key={parent.id}>{parent.name} <bdi>{parent.slug}</bdi></li>)}
              </ol>}
            </div>
          </details>;
        })}
      </div>
    </section>
    </OfficeList>
  );
}
