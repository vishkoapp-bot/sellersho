import { createContext, useContext, useState, type ReactNode } from 'react';
import { Boxes, CircleHelp, Ellipsis, Home, ListChecks, ScanBarcode } from 'lucide-react';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { followWarehouseLink, warehouseSectionHref, warehouseSections, type WarehouseSection } from './WarehouseNavigation';

const labels: Record<WarehouseSection, string> = {
  overview: 'پیشخوان', receive: 'دریافت کارتن', inbound: 'محموله‌های ورودی', qc: 'کنترل کیفیت',
  putaway: 'جانمایی کالا', inventory: 'موجودی قفسه‌ها', picking: 'جمع‌آوری اقلام', packing: 'بسته‌بندی',
  shipping: 'ارسال و مانیفست', 'customer-returns': 'مرجوعی مشتری', returns: 'مرجوعی تأمین‌کننده',
  'return-backs': 'پیگیری برگشت‌ها',
};
const guidance: Record<WarehouseSection, string> = {
  overview: 'صف‌های باز و ظرفیت انبار را ببینید.',
  receive: 'برچسب کارتن را اسکن کنید و هر قلم را بشمارید.',
  inbound: 'محموله را با نام تأمین‌کننده یا کد مانیفست پیدا کنید.',
  qc: 'تعداد سالم، آسیب‌دیده و کسری را برای همان ردیف ثبت کنید.',
  putaway: 'ابتدا ظرفیت را رزرو کنید و پس از انتقال، جانمایی را تأیید کنید.',
  inventory: 'با کد قفسه، موجودی و حجم آزاد آن را بررسی کنید.',
  picking: 'موجودی را بررسی کنید و کد واحدهای برداشته‌شده را تیک بزنید.',
  packing: 'وزن بسته را وارد کنید و بعد از ثبت، برچسب آن را چاپ کنید.',
  shipping: 'ابتدا کد رهگیری و پس از تحویل فیزیکی، خروج بسته را ثبت کنید.',
  'customer-returns': 'کالا را با سفارش مشتری تطبیق دهید و محل آن را ثبت کنید.',
  returns: 'درخواست، مشخصات مرسوله و نتیجه بازرسی را بررسی کنید.',
  'return-backs': 'علت و آخرین وضعیت برگشت را با شماره سفارش پیدا کنید.',
};

export const warehouseSidebar = warehouseSections.map(item => ({
  ...item, items: [{ ...item, label: labels[item.id], keywords: item.label }],
}));

const shortcuts = [
  ['overview', 'خانه', Home], ['receive', 'دریافت', ScanBarcode],
  ['picking', 'جمع‌آوری', ListChecks], ['inventory', 'موجودی', Boxes],
] as const;
type Navigation = { navigate: (section: WarehouseSection) => void };

export function WarehouseDock({ current, navigate, open }: Navigation & { current: WarehouseSection; open: () => void }) {
  return <nav className="admin-dock" aria-label="دسترسی سریع انبار">
    {shortcuts.map(([id, title, Icon]) =>
      <a key={id} href={warehouseSectionHref(id)} aria-current={current === id ? 'page' : undefined}
        onClick={event => followWarehouseLink(event, () => { if (current !== id) navigate(id); })}><Icon size={20} aria-hidden />{title}</a>)}
    <button type="button" onClick={open} aria-haspopup="dialog" data-current={!shortcuts.some(([id]) => id === current)}>
      <Ellipsis size={20} aria-hidden />بیشتر
    </button>
  </nav>;
}

export function WarehouseHelp({ section, navigate }: Navigation & { section: WarehouseSection }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return <>
    <button className="office-help" type="button" onClick={() => setOpen(true)} aria-label="راهنمای انبار" aria-haspopup="dialog">
      <CircleHelp size={20} aria-hidden />
    </button>
    {open && <SupplierDialog titleId="warehouse-guide" onDismiss={close}>
      <SupplierDialogHeading id="warehouse-guide" title="راهنمای انبار" onClose={close} />
      <div className="office-guide">
        {warehouseSections.map(({ id, icon: Icon }) => <button key={id} type="button"
          aria-current={section === id ? 'page' : undefined} onClick={() => { close(); if (id !== section) navigate(id); }}>
          <Icon size={20} aria-hidden /><span>{labels[id]}<small>{guidance[id]}</small></span>
        </button>)}
      </div>
    </SupplierDialog>}
  </>;
}

export const WarehouseStages = createContext<ReactNode>(null);

export function WarehouseHeading({ title, description, action, icon }: {
  title: ReactNode; description: ReactNode; action?: ReactNode; icon: ReactNode;
}) {
  const stages = useContext(WarehouseStages);
  return <>
    <header className="wh-heading">
      <div><h1>{!stages && icon}{title}</h1><p>{description}</p></div>
      {action}
    </header>
    {stages}
  </>;
}

export function WarehouseFacts({ title, rows, children }: {
  title: ReactNode; rows: [string, ReactNode][]; children?: ReactNode;
}) {
  return <div className="wh-card wh-facts">
    <h2>{title}</h2>
    <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><bdi>{value ?? '—'}</bdi></dd></div>)}</dl>
    {children}
  </div>;
}

const nf = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 });

export function WarehouseProgress({ value, total, label }: { value: number; total: number; label: string }) {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return null;
  const percentage = Math.min(100, Math.max(0, 100 * value / total));
  return <div className="wh-progress">
    <span>{label}<b>{nf.format(value)} از {nf.format(total)}</b></span>
    <progress aria-label={label} max={100} value={percentage} />
  </div>;
}

export function WarehouseFilters({ options, value, change }: {
  options: [string, string][]; value: string; change: (value: string) => void;
}) {
  return <div className="wh-tabs" role="group" aria-label="فیلتر وضعیت">
    {options.map(([id, label]) => <button type="button" key={id} aria-pressed={id === value}
      onClick={() => change(id)}>{label}</button>)}
  </div>;
}
