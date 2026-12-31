import { CircleHelp, ChevronLeft } from 'lucide-react';
import { useState } from 'react';
import type { AdminSection } from './AdminNavigation';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import type { PanelNavigationGroup } from '../common/PanelNavigation';

const guide: Record<AdminSection, [string, string]> = {
  'overview': ['پیشخوان مدیریت', 'خلاصهٔ فروش و کارهای امروز'],
  'approvals': ['درخواست‌های تأیید', 'درخواست‌ها را بررسی کنید و برای هر مورد تصمیم بگیرید.'],
  'supplier-prices': ['تغییرات قیمت تأمین‌کنندگان', 'افزایش‌های بالاتر از سقف را بررسی و قانون هر دسته را تنظیم کنید.'],
  'catalog': ['بررسی کالاها', 'تصاویر، قیمت و تنوع‌ها را پیش از تأیید بررسی کنید.'],
  'suppliers': ['تأمین‌کنندگان', 'پرونده، کالاها و وضعیت همکاری هر تأمین‌کننده'],
  'warehouses': ['انبارها و تعرفه‌ها', 'ظرفیت، نشانی، تعرفه و اتصال پستی انبارها'],
  'historical-reconciliation': ['تطبیق سوابق انبار', 'اختلاف میان سوابق و شمارش انبار را بررسی کنید.'],
  'storage-fee-settings': ['هزینه انبارداری', 'مبالغ به تومان و برای یک روز نگهداری هستند.'],
  'spncx-backfill': ['شماره سریال کالا', 'برای هر واحد فاقد سریال، یک کد یکتا در نظر بگیرید.'],
  'orders': ['رهگیری سفارش‌ها', 'وضعیت سفارش را از پرداخت تا تحویل دنبال کنید.'],
  'support-returns': ['مرجوعی‌ها', 'علت بازگشت کالا و نتیجهٔ بررسی انبار'],
  'support-disputes': ['اختلاف‌ها و داوری', 'مدارک خریدار و فروشگاه را کنار هم ببینید.'],
  'shipping-settings': ['روش‌های ارسال', 'تعرفهٔ مرجوعی و وزن بسته را تنظیم کنید.'],
  'stores': ['مدیریت ویترین‌ها', 'فروشگاه‌ها را با نام، نشانی یا مالک پیدا کنید.'],
  'homepage': ['صفحه اصلی', 'ترتیب و نمایش بخش‌ها را در موبایل و دسکتاپ بررسی کنید.'],
  'banners': ['بنرها', 'تصویر، مقصد و ترتیب نمایش هر بنر'],
  'site-content': ['صفحه‌ها و محتوا', 'متن صفحه‌های عمومی سایت را مدیریت کنید.'],
  'reviews': ['نظرات مشتریان', 'دیدگاه‌ها را پیش از نمایش در فروشگاه بررسی کنید.'],
  'finance-overview': ['تراز و دفتر کل', 'گزارش گردش حساب‌ها به تومان'],
  'finance-pending-payments': ['بررسی پرداخت‌ها', 'پیگیری وضعیت پرداخت و استرداد وجه سفارش‌ها'],
  'finance-reconciliation': ['تطبیق شاپرک', 'وضعیت استعلام بانکی و سفارش‌های پرداخت‌نشده'],
  'finance-callback-retries': ['پیگیری پرداخت‌های ناموفق', 'نتیجهٔ بازگشت از درگاه و سوابق تلاش‌های خودکار'],
  'finance-payouts': ['تسویه شبا', 'تسویه‌های تأییدشده و اطلاعات واریز بانکی'],
  'finance-adjustments': ['تعدیل و برگشتی', 'سند مرتبط را پیش از ثبت تغییر مالی بررسی کنید.'],
  'commission': ['سهم پلتفرم و قراردادها', 'سهم پلتفرم، تغییر قیمت و نسخهٔ قراردادها'],
  'settlement-settings': ['تنظیمات تسویه ماهانه', 'برنامهٔ تسویه و هزینهٔ برداشت زودهنگام'],
  'support-tickets': ['تیکت‌های پشتیبانی', 'گفت‌وگو و اطلاعات سفارش را با هم بررسی کنید.'],
  'partner-campaign': ['کمپین ثبت‌نام', 'نتیجهٔ جذب فروشندگان و تأمین‌کنندگان'],
  'campaigns': ['طرح‌های اشتراک', 'مدت، ظرفیت و قیمت هر طرح به تومان'],
  'ad-network': ['تبلیغات و ضدتقلب', 'عملکرد تبلیغات و موارد مشکوک را بررسی کنید.'],
  'referral-network': ['دعوت همکاران', 'مسیر دعوت و وضعیت عضویت همکاران'],
  'sms': ['پیامک و اعتبار', 'اعتبار پنل و وضعیت تحویل پیامک‌ها'],
  'users': ['کاربران و ثبت‌نام‌ها', 'حساب کاربری، نقش‌ها و فروشگاه‌های هر فرد'],
  'staff': ['کارکنان انبار', 'نقش و وضعیت حساب کارکنان انبار را بررسی کنید.'],
  'operations': ['پایش عملیات', 'وضعیت ارسال، مغایرت‌ها و کارهای خودکار'],
  'jobs-queue': ['صف کارها', 'کارهای در انتظار، در حال اجرا و متوقف‌شده'],
  'audit-logs': ['گزارش حسابرسی', 'چه کسی، چه تغییری را در چه زمانی ثبت کرده است؟'],
};

type Group = PanelNavigationGroup<AdminSection>;

// Keep the same permission-filtered links and aliases. Home and inbox
// are separate shortcuts in the new navigation.
export function officeMenu(groups: Group[]) {
  return groups.flatMap(group => group.id === 'home'
    ? group.items.map(item => ({ ...item, items: [item] }))
    : [group]);
}

export function AdminHeading({ current }: { current: AdminSection }) {
  const [title, hint] = guide[current];
  return <div className="office-heading">
    <h1>{title}</h1>
    <p>{current === 'overview' && new Date().toLocaleDateString('fa-IR', {
      weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Tehran',
    }) + ' · '}{hint}</p>
  </div>;
}

export function AdminHelp({ current, group, navigate }: {
  current: AdminSection; group: Group; navigate: (tab: AdminSection) => void;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="office-help" aria-haspopup="dialog" aria-label="راهنمای این بخش" onClick={() => setOpen(true)}>
      <CircleHelp aria-hidden size={21} />
    </button>
    {open && <SupplierDialog titleId="office-guide" onDismiss={() => setOpen(false)}>
      <SupplierDialogHeading id="office-guide" title={group.label} detail="راهنمای بخش‌ها" onClose={() => setOpen(false)} />
      <div className="office-guide">
        {group.items.map(({ id, icon: Icon }) => <button type="button" key={id} aria-current={id === current ? 'page' : undefined}
          onClick={() => { setOpen(false); if (id !== current) navigate(id); }}>
          <Icon size={20} aria-hidden /><span><b>{guide[id][0]}</b><small>{guide[id][1]}</small></span><ChevronLeft size={18} aria-hidden />
        </button>)}
      </div>
    </SupplierDialog>}
  </>;
}
