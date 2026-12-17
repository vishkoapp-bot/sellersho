import { ArrowLeft, ArrowRight, Store, PackageOpen } from 'lucide-react';

type Role = 'dropshipper' | 'supplier';
const roles = {
  dropshipper: ['فروشگاه خودت را بساز، بدون خرید عمده', 'از کاتالوگ سلرشو کالا انتخاب کن و با نام خودت بفروش. تأمین‌کننده یا انبار مرکزی سفارش را برای مشتری می‌فرستد.', 'ساخت فروشگاه', 'دراپ‌شیپر', 'style'],
  supplier: ['یک بار ثبت کن، در چند ویترین بفروش', 'قیمت عمده و موجودی را تو تعیین می‌کنی. فروشندگان سلرشو می‌توانند کالاهای تأییدشده‌ات را به ویترین خود اضافه کنند.', 'ثبت‌نام تأمین‌کننده', 'تأمین‌کننده', 'home'],
} as const;

export function PartnerCampaignFrame({role, onBack, onPrimary, onSecondary}: {
  role?: Role; onBack: () => void; onPrimary: () => void; onSecondary: () => void;
}) {
  const [title, description, action, name, image] = role ? roles[role] : [
    'از انبار تو تا ویترین من', 'برای فروش، فروشگاه خودت را بدون خرید موجودی بساز. اگر تولیدکننده یا عمده‌فروشی، کالاهایت را به فروشندگان سلرشو معرفی کن.',
    'ثبت‌نام دراپ‌شیپر', '', 'gifts',
  ];
  return <>
    <nav className="flex items-center justify-between gap-2 text-sm text-brand-deep">
      <button onClick={onBack} className="flex min-h-11 items-center gap-2"><ArrowRight size={17}/> فروشگاه سلرشو</button>
      {role && <a className="inline-flex min-h-11 items-center font-bold" href="/join">همهٔ مسیرهای همکاری</a>}
    </nav>
    <section className="grid overflow-hidden rounded-2xl bg-[#123b30] text-white md:grid-cols-[1.12fr_1fr]">
      <div className="self-center p-5 sm:p-9 lg:p-12">
        <p className="flex items-center gap-3 text-sm font-bold text-[#efcf84]"><span className="h-px w-9 bg-current"/>همکاری با سلرشو {name && ' / ' + name}</p>
        <h1 className="my-4 text-[clamp(1.75rem,3.8vw,3.6rem)] leading-[1.45] font-black text-balance">{title}</h1>
        <p className="max-w-lg text-sm leading-7 text-[#e2ebe4] lg:text-base lg:leading-8">{description}</p>
        <div className="mt-6 flex flex-wrap gap-3 text-sm font-extrabold">
          <button onClick={onPrimary} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#efc771] px-4 text-[#123b30] hover:bg-[#ffdc94] sm:w-auto">{action}<ArrowLeft size={17}/></button>
          <button onClick={onSecondary} className="min-h-12 w-full rounded-xl border border-white/50 px-4 hover:bg-white/10 sm:w-auto">{role ? 'ورود به پنل ' + name : 'ثبت‌نام تأمین‌کننده'}</button>
        </div>
      </div>
      <img alt="" fetchPriority="high" src={'/storefront/campaigns/selersho-editorial-' + image + '-v1.webp'} className="h-44 w-full object-cover object-left sm:h-64 md:h-full"/>
    </section>
  </>;
}

export function JoinView({onBack, onPrimary, onSecondary}: Parameters<typeof PartnerCampaignFrame>[0]) {
  return <main dir="rtl" id="main-content" className="central-wrap space-y-5 py-5">
    <PartnerCampaignFrame {...{onBack, onPrimary, onSecondary}}/>
    <section className="grid gap-6 py-4 md:grid-cols-2">
      {(['dropshipper','supplier'] as const).map(role => {
        const seller = role === 'dropshipper';
        const Icon = seller ? Store : PackageOpen;
        return <article key={role} className="border-t border-[var(--shop-line)] py-5">
          <h2 className="flex items-center gap-3 text-xl font-black"><Icon/>{seller ? 'می‌خواهم آنلاین بفروشم' : 'کالا برای عرضه دارم'}</h2>
          <ol className="my-4 space-y-2 text-sm leading-7">
            {(seller ? ['شماره‌ات را با پیامک تأیید کن.', 'نام و نشانی فروشگاهت را انتخاب کن.', 'کالاها و سودت را تنظیم کن و لینک فروشگاه را به مشتری بده.'] : ['نام برند، موبایل و شهر انبار را ثبت کن.', 'با کد پیامکی وارد پنل شو.', 'عکس، قیمت و موجودی کالا را برای بازبینی بفرست.']).map((line,i)=><li key={line}><b className="me-3 text-brand-deep">{'۱۲۳'[i]}</b>{line}</li>)}
          </ol>
          <a className="inline-flex min-h-11 items-center gap-2 text-sm font-bold text-brand-deep underline underline-offset-4" href={seller ? '/become-seller' : '/become-supplier'}>{seller ? 'بررسی پلن‌ها و نحوهٔ محاسبه سود' : 'شرایط همکاری و تسویه'}<ArrowLeft size={16}/></a>
        </article>;
      })}
    </section>
  </main>;
}
