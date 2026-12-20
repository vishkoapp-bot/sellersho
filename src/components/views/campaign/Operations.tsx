import React, { useState } from 'react';
import { BadgeCheck, PackageCheck, Phone, Wallet } from 'lucide-react';
import type { CampaignContent } from '../../../services/partnerCampaign';
import { partnerLink } from '../../../utils/partnerLinks';
import { Start, useCampaign } from './CampaignNav';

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
  return <section className="partner-wrap campaign-band partner-comparison" id="comparison" aria-labelledby="comparison-title" data-observe="comparison_viewed">
    <div>
      <h2 id="comparison-title">چرا فروش با سلرشو رو انتخاب کنم؟</h2>
      <p>در فروش سنتی معمولاً اول موجودی می‌خری. اینجا می‌تونی با معرفی کالا شروع کنی. انتخاب محصول، معرفی و پیدا کردن مشتری همچنان با خودته.</p>
    </div>
    <table aria-labelledby="comparison-title">
      <thead><tr><th scope="col">کارهای فروشگاه</th><th scope="col">فروش سنتی</th><th scope="col">با سلرشو</th></tr></thead>
      <tbody>{comparison.map(([topic,old,now])=><tr key={topic}>
        <th scope="row">{topic}</th><td>{old}</td><td>{now}</td>
      </tr>)}</tbody>
    </table>
  </section>;
}

export function SupplyInvite() {
  const {search} = useCampaign();
  return <section className="supply-invite" id="supply" aria-labelledby="invite-title">
    <div className="partner-wrap">
      <div>
        <h2 id="invite-title">محصول داری؟ از طریق فروشگاه‌های بیشتری عرضه‌اش کن</h2>
        <p>محصولت رو یک‌بار ثبت کن تا بعد از تأیید، فروشنده‌ها بتونن اون رو در فروشگاه خودشون عرضه کنن. قیمت عمده، موجودی و سفارش‌هات رو از یک پنل مدیریت کن.</p>
        <p>روش ارسال رو براساس شرایط همکاری انتخاب کن و تسویه‌ها رو از گزارش مالی پیگیری کن.</p>
        <div className="invite-actions">
          <Start role="supplier" at="supplier_intro">می‌خوام تأمین‌کننده سلرشو بشم</Start>
          <a className="partner-link" href={partnerLink('/become-supplier#terms',search)}>مشاهده شرایط همکاری</a>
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
      <p>قیمت عمده رو برای هر تنوع مشخص می‌کنی. با اضافه شدن سهم پلتفرم، قیمت پایهٔ فروشنده به دست میاد. قیمت نهایی هر ویترین به سود انتخابی فروشنده و تخفیف‌ها بستگی داره.</p>
      <Start at="terms" role="supplier">شروع همکاری و ثبت محصولات</Start>
    </div>
    <dl>
      <div><dt>ارسال از انبار خودت</dt><dd>مبدأ رو در پنل ثبت کن و برای ارسال مستقیم درخواست بده. بعد از تأیید، سفارش‌های واجد شرایط رو خودت آماده و ارسال می‌کنی.</dd></div>
      <div><dt>ارسال از انبار مرکزی</dt><dd>محموله بساز و بعد از هماهنگی تحویل بده. انبار بعد از پذیرش و کنترل کیفیت، موجودی رو ثبت می‌کنه و سفارش رو برای مشتری می‌فرسته.</dd></div>
      <div><dt>کارمزد و هزینهٔ خدمات</dt><dd>{content?.supplierCommission ||
        'شرایط کارمزد، انبارداری و بسته‌بندی رو قبل از ارسال کالا در قرارداد و تعرفهٔ خدمات بررسی کن.'}</dd></div>
      <div><dt>تسویه</dt><dd>{content?.supplierSettlement ||
        'بعد از پرداخت و تأیید تحویل، مبلغ قابل برداشت رو در بخش مالی می‌بینی. هزینه‌های خدمات، مرجوعی و اصلاحات روی این مبلغ اثر دارن. درخواست تسویه از همین بخش بررسی می‌شه.'}</dd></div>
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
      <h2 id="work-title">{supplier?'بعد از ثبت سفارش چی می‌شه؟':'از سفارش تا تسویه، چه چیزی رو می‌تونی پیگیری کنی؟'}</h2>
      {content?.about && <p>{content.about}</p>}
      {content?.supportPhone && <a className="partner-link" href={'tel:'+content.supportPhone}><Phone size={16} aria-hidden="true"/>
        پشتیبانی <bdi dir="ltr">{content.supportPhone.replace(/\d/g,n=>'۰۱۲۳۴۵۶۷۸۹'[Number(n)])}</bdi></a>}
      {content?.operationsImage && content.operationsCaption && <VerifiedPhoto key={content.operationsImage}
        src={content.operationsImage} description={content.operationsCaption}/>}
      {content?.privacyNotice && <details className="operations-notice"><summary>حریم خصوصی و نحوهٔ تماس</summary>
        <p>{content.privacyNotice}</p>
      </details>}
    </div>
    <ul>
      <li><PackageCheck aria-hidden="true"/><div><h3>آماده‌سازی و ارسال</h3><p>{supplier ?
        'موجودی سفارش‌های ارسال مستقیم رو در انبار مبدأ بررسی کن، مغایرت رو گزارش بده و بعد از بسته‌بندی، کد رهگیری و تحویل به مأمور رو ثبت کن.' :
        'تأمین‌کننده یا انبار مرکزی موجودی رو بررسی می‌کنه، بسته رو آماده می‌کنه و به مأمور ارسال تحویل می‌ده. وضعیت سفارش رو در پنلت می‌بینی.'}</p></div></li>
      <li><BadgeCheck aria-hidden="true"/><div><h3>بررسی مرجوعی</h3><p>{content?.returnsPolicy || 'خریدار از روی سفارش درخواست می‌ده. دلیل درخواست، مهلت و نتیجهٔ بررسی مشخص می‌کنن که چه اتفاقی برای کالا و مبلغ فروش می‌افته.'}</p></div></li>
      <li><Wallet aria-hidden="true"/><div><h3>مبلغ قابل برداشت</h3><p>{supplier ?
        'فروش ثبت‌شده و مبلغ قابل برداشت رو جدا بررسی کن. وضعیت درخواست‌های تسویه رو در بخش مالی دنبال کن.' :
        'پس از تحویل و پایان دورهٔ نگهداری وجه، مبلغ قابل برداشت رو در بخش مالی ببین. هزینه‌ها و مرجوعی می‌تونن مبلغ نهایی رو تغییر بدن.'}</p></div></li>
    </ul>
  </section>;
}
