import { PanelLoading } from '../common/MerchantUI';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, CircleHelp, Search, X } from 'lucide-react';
import { searchTopics, type SellerTopics } from '../../data/sellerTopics';

type Props = {
  topics: SellerTopics;
  selected: string[];
  limit?: number;
  disabled: boolean;
  saving: boolean;
  loading: boolean;
  failed: boolean;
  retry: () => void;
  onToggle: (id: string) => void;
  onBrowseCovered: (id: string) => void;
};

const digits = new Intl.NumberFormat('fa-IR');
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';
const button = 'min-h-11 rounded-lg px-3 text-sm font-bold  ' + focus;
const pageSize = 24;

export function SellerTopicPicker({ topics, selected, limit, disabled, saving, loading, failed, retry, onToggle, onBrowseCovered }: Props) {
  const [help, setHelp] = useState(false);
  const [query, setQuery] = useState('');
  const [browse, setBrowse] = useState(false);
  const [parent, setParent] = useState('');
  const [shown, setShown] = useState(pageSize);
  const [blockedTopic, setBlockedTopic] = useState('');
  const warning = useRef<HTMLParagraphElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const searching = !!query.trim();
  const matches = useMemo(() => searchTopics(topics.all, query), [topics, query]);
  const branch = topics.byId.get(parent);
  const items = searching ? matches : topics.children.get(parent) ?? [];
  const selectedIds = new Set(selected);
  const chosen = selected.flatMap(id => topics.byId.get(id) ?? []);
  const inTree = browse || searching;
  const path = (ids: string[]) => ids.map(id => topics.byId.get(id)?.title).join(' / ');
  const showLimit = !!blockedTopic && !!limit && selected.length >= limit && !selectedIds.has(blockedTopic);
  useLayoutEffect(() => {
    if (showLimit) warning.current?.scrollIntoView({ block: 'nearest' });
  }, [blockedTopic, showLimit]);
  const toggle = (id: string) => {
    // A parent can replace selected children at capacity. Count the resolved selection.
    if (limit && !selectedIds.has(id) && topics.resolve([...selected, id]).length > limit) {
      if (blockedTopic === id) warning.current?.scrollIntoView({ block: 'nearest' });
      setBlockedTopic(id);
      return;
    }
    setBlockedTopic('');
    onToggle(id);
  };
  const reset = () => {
    setBlockedTopic('');
    setShown(pageSize);
    if (results.current) results.current.scrollTop = 0;
  };
  const filter = (value: string) => { setQuery(value); reset(); };
  const open = (id: string) => {
    setParent(id);
    setBrowse(true);
    filter('');
    results.current?.focus({ preventScroll: true });
  };

  return <section aria-labelledby="seller-niche-heading" className="panel-surface min-w-0 space-y-3 p-3 sm:p-5">
    <div className="merchant-line">
      <h3 id="seller-niche-heading" className="flex flex-wrap items-center gap-2 text-base font-bold text-slate-900">
        موضوع فروشگاه
        {limit !== undefined && <span className="text-sm font-normal text-slate-600">
          {digits.format(selected.length)} از {limit ? digits.format(limit) : 'نامحدود'}
        </span>}
      </h3>
      <button type="button" onClick={() => setHelp(!help)} aria-expanded={help} aria-controls="seller-niche-help"
        className={'flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg text-sm font-bold text-brand-deep hover:underline ' + focus}>
        <CircleHelp size={16} aria-hidden="true" /><span className="sr-only">موضوع فروشگاه چه کاربردی دارد؟</span>
      </button>
    </div>
    <p className="text-sm leading-6 text-slate-600">موضوع‌ها برای همهٔ فروشگاه‌هایت ذخیره می‌شوند.</p>
    {!!limit && selected.length > limit && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm leading-7 text-amber-950">
      تعداد موضوع‌های ذخیره‌شدهٔ قبلی از ظرفیت فعلی حساب بیشتر است. برای افزودن موضوع تازه، انتخاب‌هایت را در همین بخش مدیریت کن.
    </p>}
    <p id="seller-niche-help" hidden={!help} className="rounded-lg bg-brand-bg p-3 text-sm leading-6 text-slate-700">
      انتخاب موضوع فقط پیشنهادهای کالا را تغییر می‌دهد. برای تغییر ویترین، کالاها را انتخاب و ذخیره کن.
    </p>

    {failed ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      فهرست موضوع‌ها کامل دریافت نشد. انتخاب‌هایت تغییری نکرده‌اند.
      <button type="button" onClick={retry} className={button + ' border border-amber-300 bg-white'}>دریافت دوبارهٔ موضوع‌ها</button>
    </div> : loading ? <PanelLoading label="در حال دریافت موضوع‌ها…" rows={2} /> : <>
      <div className="flex flex-col gap-2 md:flex-row">
        <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 focus-within:ring-2 focus-within:ring-brand">
          <Search size={20} aria-hidden="true" className="shrink-0 text-slate-500"/>
          <input ref={input} type="search" aria-label="جست‌وجوی موضوع و دسته‌بندی" value={query} onChange={event => filter(event.target.value)}
            placeholder="جست‌وجوی موضوع و دسته‌بندی" className="min-h-11 min-w-0 flex-1 border-0 bg-transparent text-base"/>
        </label>
        <div role="group" aria-label="نمایش موضوع‌ها" className="grid grid-cols-2 gap-1 rounded-lg bg-brand-bg p-1">
          <button type="button" aria-pressed={!inTree} onClick={() => { filter(''); setBrowse(false); }}
            className={button + ' text-slate-700 aria-pressed:bg-white aria-pressed:text-brand-deep '}>موضوع‌های تخصصی</button>
          <button type="button" aria-pressed={browse && !searching} onClick={() => open('')}
            className={button + ' text-slate-700 aria-pressed:bg-white aria-pressed:text-brand-deep '}>دسته‌بندی‌ها</button>
        </div>
      </div>
      {chosen.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="موضوع‌های انتخاب‌شده"
        className="flex max-h-52 min-w-0 flex-1 basis-52 flex-wrap items-center gap-2 overflow-y-auto">
        {chosen.map(row => {
          const label = path([...row.ancestors, row.id]);
          return <span key={row.id} title={label}
            className="inline-flex min-h-10 max-w-full items-center gap-1 rounded-lg bg-brand-soft ps-3 text-sm font-bold text-brand-deep">
            <span className="truncate">{row.title}</span>
            {chosen.length > 1 ?
              <button type="button" disabled={disabled} onClick={() => toggle(row.id)} aria-label={'حذف موضوع ' + label}
                className={'grid size-11 shrink-0 place-items-center rounded-lg hover:bg-brand-bg ' + focus}>
                <X size={16} aria-hidden="true"/>
              </button> :
              <Check size={16} className="mx-2 shrink-0" aria-hidden="true"/>}
          </span>;
        })}
        </div>
        <button type="button" className={button + ' inline-flex items-center gap-1 bg-brand-deep text-white disabled:opacity-60'}
          disabled={disabled} onClick={() => onBrowseCovered(chosen.length === 1 ? chosen[0].id : '*')}>
          {saving ? 'در حال ذخیره…' : chosen.length === 1 ? 'دیدن کالاهای این موضوع' : 'دیدن کالاهای مرتبط'}
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
      </div>}
      <span className="sr-only" role="status">{saving ? 'در حال ذخیرهٔ موضوع‌ها' : digits.format(selected.length) + ' موضوع انتخاب شده'}</span>
      {showLimit && <p key={blockedTopic} ref={warning} role="alert" className="merchant-meta scroll-my-24 rounded-lg bg-brand-bg p-3">
        ظرفیت موضوع‌ها تکمیل شده است. در پلن فعلی حداکثر {digits.format(limit)} نیچ می‌توانی انتخاب کنی.
        {limit > 1 && ' برای انتخاب نیچ جدید، یکی از انتخاب‌های قبلی را بردار.'}
      </p>}
      <div hidden={inTree}>
        <div className="grid max-h-80 gap-1 overflow-y-auto sm:grid-cols-2 xl:grid-cols-3" role="group" aria-label="موضوع‌های تخصصی">
          {topics.curated.map(row => {
            const active = selectedIds.has(row.id);
            return <button key={row.id} type="button" aria-pressed={active} disabled={disabled} onClick={() => toggle(row.id)}
              className={button + ' flex items-center justify-between gap-2 border py-1 text-start leading-6 disabled:cursor-wait disabled:opacity-60 ' +
                (active ? 'border-brand bg-brand text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-brand-bg')}>
              {row.title}{active && <Check size={16} aria-hidden="true" className="shrink-0"/>}
            </button>;
          })}
        </div>
        {!topics.curated.length && <button type="button" onClick={() => open('')} className={button + ' text-brand-deep'}>انتخاب موضوع از دسته‌ها</button>}
      </div>
      {inTree && <div className="min-w-0 rounded-lg border border-brand-border">
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 border-b border-brand-border bg-brand-bg px-3 text-sm">
          {searching ? <>
            <span role="status" className="font-bold">{digits.format(items.length)} نتیجه در همهٔ موضوع‌ها</span>
            <button type="button" onClick={() => { filter(''); input.current?.focus(); }} className={button + ' text-brand-deep'}>پاک کردن</button>
          </> : branch ? <>
            <button type="button" onClick={() => open(branch.ancestors.at(-1) ?? '')}
              className={button + ' flex items-center gap-1 text-brand-deep'}><ChevronRight size={16} aria-hidden="true"/>بازگشت</button>
            <span className="py-2 leading-6 text-slate-700">{path([...branch.ancestors, branch.id])}</span>
          </> : <span className="py-2 leading-6 text-slate-700">هر دسته با زیردسته‌هایش یک موضوع حساب می‌شود.</span>}
        </div>
        <div ref={results} role="group" aria-label="فهرست موضوع‌ها" tabIndex={-1}
          className="max-h-[min(50dvh,26rem)] divide-y divide-slate-100 overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:outline-brand">
          {items.slice(0, shown).map(row => {
            const active = selectedIds.has(row.id);
            const coveringId = !active ? topics.coveringTopic(row.id, selectedIds) : undefined;
            const covering = coveringId ? topics.byId.get(coveringId) : undefined;
            const childCount = topics.children.get(row.id)?.length || 0;
            return <div key={row.id} className={'flex min-w-0 items-center gap-1 p-1' + (active ? ' bg-brand-soft' : '')}>
              <button type="button" aria-label={(covering ? 'دیدن کالاهای ' : 'انتخاب موضوع ') + row.title}
                aria-description={covering ? 'زیرمجموعهٔ ' + covering.title : path(row.ancestors) || undefined}
                aria-pressed={covering ? undefined : active} disabled={disabled}
                onClick={() => covering ? onBrowseCovered(row.id) : toggle(row.id)}
                className={'flex min-h-11 min-w-0 grow items-center gap-2 rounded-lg px-2 py-1 text-start text-sm leading-6 hover:bg-brand-bg disabled:opacity-60 ' + focus}>
                <span aria-hidden="true" className={'grid size-5 shrink-0 place-items-center rounded-lg border ' +
                  (active ? 'border-brand bg-brand text-white' : covering ? 'border-brand bg-brand-soft text-brand-deep' : 'border-slate-400 bg-white')}>
                  {(active || covering) && <Check size={16}/>}</span>
                <span className="min-w-0"><span className="block font-bold">{row.title}</span>
                  {covering && <span className="block text-xs leading-5 text-slate-600">زیرمجموعهٔ {covering.title}</span>}
                  {searching && <span className="block text-xs leading-5 text-slate-600">{path(row.ancestors) || (row.id.startsWith('category:') ? 'دستهٔ اصلی' : 'موضوع تخصصی')}</span>}
                </span>
              </button>
              {!!childCount && <button type="button" aria-label={'زیردسته‌های ' + row.title} onClick={() => open(row.id)}
                className={'flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-bold text-brand-deep hover:bg-brand-bg ' + focus}>
                {digits.format(childCount)} زیردسته <ChevronLeft size={16} aria-hidden="true"/>
              </button>}
            </div>;
          })}
          {!items.length && <p className="p-4 text-sm leading-6 text-slate-600">موضوعی پیدا نشد. نام کوتاه‌تری را امتحان کن.</p>}
          {items.length > shown && <button type="button" onClick={() => setShown(n => n + pageSize)}
            className={button + ' w-full text-brand-deep hover:bg-brand-bg'}>نمایش بیشتر</button>}
        </div>
      </div>}
    </>}
  </section>;
}
