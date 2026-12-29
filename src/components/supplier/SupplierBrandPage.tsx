import { useState, type FormEvent } from 'react';
import { supplierApi } from '../../services/supplierApi';
import { PanelAction } from '../common/MerchantUI';

export function SupplierBrandPage({ back }: { back: () => void }) {
  const [origin, setOrigin] = useState('');
  const [relation, setRelation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState('');
  const proof = relation === 'agent' || relation === 'owner';
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const body = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const result = await supplierApi.requestBrand(body);
      if (!result.id || result.status !== 'pending') throw new Error('رسید درخواست دریافت نشد.');
      setReceipt(result.id);
    } catch (e) { setError(e instanceof Error ? e.message : 'ثبت درخواست انجام نشد.'); }
    finally { setBusy(false); }
  };
  return <section className="supply-form proposal-editor" aria-label="درخواست برند جدید">
    <h2>درخواست برند جدید</h2>
    {receipt ? <div role="status" className="supply-form">
      <strong>در انتظار تأیید سوپرادمین</strong>
      <p>پس از تأیید، برند در فهرست انتخاب کالا نمایش داده می‌شود.</p>
      <bdi dir="ltr" className="break-all">{receipt}</bdi>
    </div> : <form onSubmit={submit} className="supply-form">
      <label className="supply-field">نام برند<input name="name" required maxLength={100} /></label>
      <fieldset className="supply-options">
        <legend>مبدأ برند</legend>
        {Object.entries({ iran: 'ایرانی', foreign: 'خارجی' }).map(([value, name]) =>
          <label key={value} className="merchant-line"><input type="radio" name="origin" value={value}
            required checked={value === origin} onChange={() => setOrigin(value)} />{name}</label>)}
      </fieldset>
      <fieldset className="supply-options">
        <legend>چه نسبتی با برند دارید؟</legend>
        {Object.entries({ owner: 'مالک برند هستم', agent: 'نماینده هستم', public: 'درخواست برند عمومی' }).map(([value, name]) =>
          <label key={value} className="merchant-line"><input type="radio" name="relation" value={value}
            required checked={value === relation} onChange={() => setRelation(value)} />{name}</label>)}
      </fieldset>
      {proof && <div key={relation} className="supply-form">
        <label className="supply-field">{relation === 'owner' ? 'مدرک مالکیت برند' : 'مدرک نمایندگی'} · PDF، JPG یا PNG تا ۵ مگابایت
          <input type="file" required name="document" accept="image/jpeg,image/png,application/pdf" /></label>
        <fieldset className="supply-options">
          <legend>تأمین‌کنندگان دیگر اجازهٔ استفاده از برند را دارند؟</legend>
          <label className="merchant-line"><input type="radio" required name="shared" value="true" />بله، عمومی باشد</label>
          <label className="merchant-line"><input type="radio" name="shared" value="false" />خیر، فقط برای من</label>
        </fieldset>
      </div>}
      {origin === 'foreign' && <label className="supply-field">سایت رسمی برند<input name="website" type="url" required maxLength={1000} dir="ltr" /></label>}
      {(origin === 'foreign' || relation === 'public') &&
        <label className="supply-field">اطلاعات برند و منبع قابل بررسی<textarea name="description" rows={4} maxLength={2000} required /></label>}
      {error && <p role="alert">{error}</p>}
      <PanelAction type="submit" pending={busy}>ارسال برای بررسی</PanelAction>
    </form>}
    <button className="merchant-button merchant-secondary" type="button" disabled={busy} onClick={back}>بازگشت به کالا</button>
  </section>;
}
