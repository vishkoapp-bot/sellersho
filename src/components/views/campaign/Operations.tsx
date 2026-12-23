import React, { useState } from 'react';
import { BadgeCheck, PackageCheck, Phone, Wallet } from 'lucide-react';
import type { CampaignContent } from '../../../services/partnerCampaign';
import { SupplierIntroLink, useCampaign } from './CampaignNav';

const comparison = [
  ['خرید موجودی','معمولاً لازمه','نیاز نداری'],
  ['فضای انبار','معمولاً لازمه','برای تو لازم نیست'],
  ['ساخت سایت','راه‌اندازی جداگانه','فروشگاه پایه رایگانه'],
  ['بسته‌بندی و ارسال','با فروشنده','تأمین‌کننده یا انبار'],
  ['تعیین سود','با فروشنده','در محدودهٔ مجاز'],
  ['پیدا کردن مشتری','با فروشنده','با خودت'],
];

export function Comparison() {
  return <details className="seller-compare" id="comparison">
    <summary className="partner-wrap">فروش با سلرشو چه فرقی با فروش سنتی داره؟</summary>
    <section className="partner-wrap campaign-band partner-comparison" aria-labelledby="comparison-title" data-observe="comparison_viewed">
      <div>
        <h2 id="comparison-title">کار تو چیه، کار سلرشو چیه؟</h2>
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

export const supplierReach = 'محصولت رو یک‌بار ثبت کن تا پس از تأیید، فروشنده‌ها بتونن توی ویترینشون عرضه‌اش کنن.';

export function SupplyInvite() {
  return <section className="supply-invite" id="supply" aria-labelledby="invite-title">
    <div className="partner-wrap">
      <div>
        <h2 id="invite-title">خودت محصول داری؟</h2>
        <p>{supplierReach}</p>
        <div className="invite-actions">
          <SupplierIntroLink at="supplier_intro">مسیر تأمین‌کننده</SupplierIntroLink>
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
      <p>قیمت عمده رو تو تعیین می‌کنی. کارمزد، سود فروشنده و تخفیف‌ها روی قیمت ویترین اثر دارن.</p>
    </div>
    <dl>
      <div><dt>ارسال از انبار خودت</dt><dd>با تأیید ارسال مستقیم، بسته‌بندی و تحویل سفارش‌های مجاز با خودته.</dd></div>
      <div><dt>ارسال از انبار مرکزی</dt><dd>محموله رو به انبار سلرشو تحویل بده. انبار کالا رو بررسی، بسته‌بندی و ارسال می‌کنه.</dd></div>
      <div><dt>کارمزد و هزینهٔ خدمات</dt><dd>{content?.supplierCommission ||
        <>تعرفه به روش ارسال و نوع خدمات بستگی داره. <a className="partner-link" href="#guide-contact">دربارهٔ هزینه‌ها بپرس</a></>}</dd></div>
      <div><dt>تسویه</dt><dd>{content?.supplierSettlement ||
        'بعد از پرداخت و تحویل، سهمت پس از کسر هزینه‌ها و مرجوعی در بخش مالی مشخص می‌شه.'}</dd></div>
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
      <h2 id="work-title">ارسال، مرجوعی و تسویه</h2>
      {content?.about && <p>{content.about}</p>}
      {content?.supportPhone && <a className="partner-link" href={'tel:'+content.supportPhone}><Phone size={16} aria-hidden="true"/>
        پشتیبانی <bdi dir="ltr">{content.supportPhone.replace(/\d/g,n=>'۰۱۲۳۴۵۶۷۸۹'[Number(n)])}</bdi></a>}
      {content?.operationsImage && content.operationsCaption && <VerifiedPhoto key={content.operationsImage}
        src={content.operationsImage} description={content.operationsCaption}/>}
    </div>
    <ul>
      <li><PackageCheck aria-hidden="true"/><div><h3>ارسال</h3><p>{supplier ?
        'در ارسال مستقیم، موجودی، کد رهگیری و تحویل بسته رو در پنل ثبت کن.' :
        'تأمین‌کننده یا انبار مرکزی بسته رو می‌فرسته. تو از پنلت پیگیری می‌کنی.'}</p></div></li>
      <li><BadgeCheck aria-hidden="true"/><div><h3>مرجوعی</h3><p>{content?.returnsPolicy || 'خریدار درخواست مرجوعی می‌ده. نتیجهٔ بررسی روی تسویه اثر داره.'}</p></div></li>
      <li><Wallet aria-hidden="true"/><div><h3>برداشت</h3><p>{supplier ?
        'از بخش مالی درخواست تسویه بده و وضعیت واریز رو ببین.' :
        'بعد از تحویل و پایان دورهٔ نگهداری وجه، از بخش مالی برداشت کن.'}</p></div></li>
    </ul>
  </section>;
}
