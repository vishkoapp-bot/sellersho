import React, { useState } from 'react';
import { BadgeCheck, PackageCheck, Phone, Wallet } from 'lucide-react';
import type { CampaignContent } from '../../../services/partnerCampaign';
import { partnerLink } from '../../../utils/partnerLinks';
import { Start, SupplierIntroLink, useCampaign } from './CampaignNav';

const comparison = [
  ['خرید عمده','معمولاً لازمه','نیاز نداری'],
  ['سرمایه برای موجودی','با فروشنده','نیاز نداری'],
  ['فضای انبار','معمولاً لازمه','برای تو لازم نیست'],
  ['ساخت سایت','راه‌اندازی جداگانه','فروشگاه پایه رایگانه'],
  ['بسته‌بندی','با فروشنده','تأمین‌کننده یا انبار'],
  ['ارسال سفارش','با فروشنده','از مبدأ تأمین کالا'],
  ['تعیین سود','با فروشنده','در محدودهٔ مجاز'],
  ['پیدا کردن مشتری','با فروشنده','با خودت'],
];

export function Comparison() {
  return <details className="seller-compare" id="comparison">
    <summary className="partner-wrap">فروش با سلرشو چه فرقی با فروش سنتی داره؟</summary>
    <section className="partner-wrap campaign-band partner-comparison" aria-labelledby="comparison-title" data-observe="comparison_viewed">
      <div>
        <h2 id="comparison-title">کار تو چیه، کار سلرشو چیه؟</h2>
        <p>انتخاب کالا و جذب مشتری با توئه. لازم نیست قبل از فروش کالا بخری یا انبار داشته باشی.</p>
      </div>
      <table aria-labelledby="comparison-title">
        <thead><tr><th scope="col">کارهای فروشگاه</th><th scope="col">فروش سنتی</th><th scope="col">با سلرشو</th></tr></thead>
        <tbody>{comparison.map(([topic,old,now])=><tr key={topic}>
          <th scope="row">{topic}</th><td>{old}</td><td>{now}</td>
        </tr>)}</tbody>
      </table>
    </section>
  </details>;
}

export const supplierReach = 'محصولت رو یک‌بار ثبت کن تا بعد از تأیید، فروشنده‌ها بتونن اون رو در ویترین خودشون عرضه کنن. قیمت عمده، موجودی و سفارش‌ها رو از یک پنل مدیریت کن.';

export function SupplyInvite() {
  const {search} = useCampaign();
  return <section className="supply-invite" id="supply" aria-labelledby="invite-title">
    <div className="partner-wrap">
      <div>
        <h2 id="invite-title">خودت محصول داری؟</h2>
        <p>{supplierReach}</p>
        <div className="invite-actions">
          <SupplierIntroLink at="supplier_intro">مسیر عرضهٔ کالا</SupplierIntroLink>
          <a className="partner-link" href={partnerLink('/become-supplier#terms',search)}>شرایط همکاری</a>
        </div>
      </div>
      <img loading="lazy" decoding="async" src="/storefront/campaigns/partners-shop-720.webp"
        width="720" height="480" alt="فروشگاهی در یک جعبهٔ پستی"/>
    </div>
  </section>;
}

export function SupplierTerms({content}:{content?:CampaignContent}) {
  return <section id="terms" className="partner-wrap campaign-band terms-sheet" tabIndex={-1} aria-labelledby="terms-title">
    <div><h2 id="terms-title">شرایط همکاری و تسویه</h2>
      <p>قیمت عمده رو تو تعیین می‌کنی. سهم سلرشو، سود فروشنده و تخفیف‌ها روی قیمت نهایی ویترین اثر دارن.</p>
      <Start at="terms" role="supplier"/>
    </div>
    <dl>
      <div><dt>ارسال از انبار خودت</dt><dd>انبارت رو ثبت کن و برای ارسال مستقیم تأیید بگیر. بسته‌بندی و تحویل سفارش‌های مجاز با توئه. مغایرت موجودی و وضعیت مرجوعی رو از پنل پیگیری کن.</dd></div>
      <div><dt>ارسال از انبار مرکزی</dt><dd>محموله رو برای پذیرش به انبار سلرشو تحویل بده. انبار کالا رو بررسی، بسته‌بندی و ارسال می‌کنه. نتیجهٔ مغایرت و مرجوعی در پنل ثبت می‌شه.</dd></div>
      <div><dt>کارمزد و هزینهٔ خدمات</dt><dd>{content?.supplierCommission ||
        <>تعرفه به روش ارسال و خدماتی که می‌گیری بستگی داره. قبل از ثبت‌نام <a className="partner-link" href="#guide-contact">دربارهٔ هزینه‌ها سؤال کن</a>.</>}</dd></div>
      <div><dt>تسویه</dt><dd>{content?.supplierSettlement ||
        'بعد از پرداخت و تحویل، سهمت با احتساب هزینه‌ها و مرجوعی در بخش مالی نمایش داده می‌شه.'}</dd></div>
    </dl>
  </section>;
}

function VerifiedPhoto({src,description}:{src:string;description:string}) {
  const [failed, hide] = useState(false);
  return failed ? null : <img src={src} alt={description} loading="lazy" decoding="async" width="640" height="400"
    onError={()=>hide(true)} className="operations-photo"/>;
}

export function Operations({content}:{content?:CampaignContent}) {
  const {page} = useCampaign();
  const supplier = page==='supplier';
  return <section className="partner-wrap campaign-band real-work" aria-labelledby="work-title">
    <div>
      <h2 id="work-title">بعد از سفارش چی می‌شه؟</h2>
      {content?.about && <p>{content.about}</p>}
      {content?.supportPhone && <a className="partner-link" href={'tel:'+content.supportPhone}><Phone size={16} aria-hidden="true"/>
        پشتیبانی <bdi dir="ltr">{content.supportPhone.replace(/\d/g,n=>'۰۱۲۳۴۵۶۷۸۹'[Number(n)])}</bdi></a>}
      {content?.operationsImage && content.operationsCaption && <VerifiedPhoto key={content.operationsImage}
        src={content.operationsImage} description={content.operationsCaption}/>}
    </div>
    <ul>
      <li><PackageCheck aria-hidden="true"/><div><h3>ارسال</h3><p>{supplier ?
        'برای ارسال مستقیم، اول موجودی رو تأیید یا مغایرت رو گزارش کن. کد رهگیری و تحویل بسته رو جدا ثبت کن.' :
        'تأمین‌کننده یا انبار مرکزی بسته رو می‌فرسته. تو از پنلت پیگیری می‌کنی.'}</p></div></li>
      <li><BadgeCheck aria-hidden="true"/><div><h3>مرجوعی</h3><p>{content?.returnsPolicy || 'خریدار از بخش سفارش‌ها درخواست می‌ده. نتیجهٔ بررسی روی تسویه اثر می‌ذاره.'}</p></div></li>
      <li><Wallet aria-hidden="true"/><div><h3>برداشت</h3><p>{supplier ?
        'از بخش مالی درخواست تسویه بده و وضعیت واریز رو ببین.' :
        'بعد از تحویل و پایان دورهٔ نگهداری وجه، مبلغ قابل برداشت رو در بخش مالی ببین.'}</p></div></li>
    </ul>
  </section>;
}
