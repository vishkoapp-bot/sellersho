import { useState, type ReactNode } from 'react';
import { Camera, Check, ChevronLeft, CircleHelp, FileCheck, Landmark, Package, Search, Truck, Users, Wallet, Warehouse } from 'lucide-react';
import { SupplierTeamTab } from './SupplierTeamTab';
import { fa } from '../common/MerchantUI';

const questions = [
  [Camera, 'چطور عکس کالا را اصلاح کنم؟', 'در «کالاهای من» کالای تأییدشده را پیدا کنید و «ویرایش کالا» را بزنید. برای درخواست ردشده، ابتدا «نیازمند اصلاح» را باز کنید.'],
  [Package, 'چطور موجودی را تغییر بدهم؟', 'در «موجودی» مداد کنار کالا را بزنید. تعداد نهایی قابل فروش را برای مدل درست وارد کنید. اگر ۱۲ عدد داشتید و ۴ عدد فروخته‌اید، عدد ۸ را بنویسید.'],
  [Truck, 'کد رهگیری را کجا ثبت کنم؟', 'در «سفارش‌ها» سفارش ارسال مستقیم را باز کنید. پس از تأیید موجودی و بسته‌بندی، «ثبت کد رهگیری» را بزنید. تحویل واقعی به مأمور حمل را جداگانه ثبت کنید.'],
  [Wallet, 'چرا همه درآمدم قابل برداشت نیست؟', 'درآمد سفارش پرداخت‌شده پس از تحویل قطعی می‌شود. مبلغ درخواست‌های باز و هزینه‌ها را در بخش «درآمد من» و «جزئیات موجودی» ببینید.'],
] as const;
const normalize = (value: string) => value.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\s\u200c]/g, '');

export function SupplierHelp({ children }: { children: ReactNode }) {
  const [query, setQuery] = useState('');
  const results = questions.filter(([, title, text]) => normalize(title + text).includes(normalize(query)));
  return <div className="supplier-columns">
    <section className="supplier-card merchant-stack">
      <h2 className="merchant-line"><CircleHelp aria-hidden />راهنما و پشتیبانی</h2>
      <label className="supplier-search"><Search aria-hidden size={20} />
        <input type="search" aria-label="جست‌وجو در راهنما" placeholder="جست‌وجو در راهنما" value={query}
          onChange={event => setQuery(event.target.value)} />
      </label>
      {results.map(([Icon, title, text]) => <details className="supplier-faq" key={title}>
        <summary><Icon size={20} aria-hidden />{title}<ChevronLeft aria-hidden size={18} /></summary>
        <p>{text}</p>
      </details>)}
      {!results.length && <p role="status">راهنمایی پیدا نشد. می‌توانید به پشتیبانی پیام بدهید.</p>}
    </section>
    <div className="supplier-card">{children}</div>
  </div>;
}

// The profile section is restricted to supplier.manage. Its destinations are manager sections.
export function AccountShortcuts({ navigate }: { navigate: (tab: string) => void }) {
  return <div className="supplier-account"><h2>حساب و همکاران</h2><div className="supplier-columns">
    <section className="supplier-card">
    <div>
      <button type="button" onClick={() => {
        const business = document.getElementById('supplier-profile-settings');
        business?.scrollIntoView({ block: 'start' });
        business?.focus({ preventScroll: true });
      }}><Package size={21} aria-hidden />مشخصات کسب‌وکار<ChevronLeft size={18} aria-hidden /></button>
      {([
      [Landmark, 'حساب‌های بانکی', 'settlement'], [Warehouse, 'انبارهای من', 'my-warehouses'],
      [FileCheck, 'قرارداد همکاری', 'contract'], [Users, 'دسترسی همکاران', 'team'],
    ] as const).map(([Icon, title, tab]) => <button type="button" key={tab} onClick={() => navigate(tab)}>
      <Icon size={21} aria-hidden />{title}<ChevronLeft size={18} aria-hidden />
    </button>)}</div>
    </section>
    <section className="supplier-card"><SupplierTeamTab summary /></section>
  </div></div>;
}

export function SupplierSteps({ labels, current }: { labels: readonly string[]; current: number }) {
  return <ol className="supplier-tasks">
    {labels.map((label, index) => <li key={label} aria-current={index === current ? 'step' : undefined}>
      <span>{index < current ? <Check size={17} aria-label="انجام شد" /> : fa(index + 1)}</span>
      {label}
      {index === current && <strong>قدم بعدی</strong>}
    </li>)}
  </ol>;
}

export function ShippingIllustration({ kind = 'van' }: { kind?: 'van' | 'warehouse' | 'direct' }) {
  return <span aria-hidden className="supplier-shipping-art" data-kind={kind} />;
}
