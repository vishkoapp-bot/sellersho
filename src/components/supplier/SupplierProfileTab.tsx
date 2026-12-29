import { SupplierEmptyState, SupplierResourceState, SupplierSectionHeading } from './SupplierPanel';
import React, { useState, useRef } from 'react';
import { supplierApi, type SupplierProfileFull } from '../../services/supplierApi';
import { useToast } from '../../context/ToastContext';
import { fa, PanelAction } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';
import { Upload, Trash2 } from 'lucide-react';
import { useSupplierResource } from './useSupplierResource';

// Live supplier profile tab (Tn): registered name (read-only), logo upload
// (reuses the product-image upload endpoint), description, warehouse city
// with confirmation flag, and save.
export const SupplierProfileTab: React.FC<{ onOpenWarehouses?: () => void; onOwnerSaved?: (name: string) => void }> = ({ onOpenWarehouses, onOwnerSaved }) => {
  const profile = useSupplierResource(supplierApi.getSupplierProfileFull);
  const warehouses = useSupplierResource(supplierApi.getMyWarehouses);
  const { success, error } = useToast();
  const [selecting, setSelecting] = useState('');
  const selectDefault = async (id: string) => {
    if (selecting) return;
    setSelecting(id);
    try {
      await supplierApi.setDefaultWarehouse(id);
      await warehouses.reload();
      success('انبار پیش‌فرض ذخیره شد.');
    } catch (cause) {
      error(cause instanceof Error ? cause.message : 'ذخیرهٔ انبار پیش‌فرض انجام نشد.');
    } finally {
      setSelecting('');
    }
  };
  const management = onOpenWarehouses && <PanelAction secondary onClick={onOpenWarehouses}>مدیریت انبارها</PanelAction>;
  return (
    <div className="merchant-stack">
      <SupplierSectionHeading title="پروفایل تأمین‌کننده" description="توضیحات و لوگوی کسب‌وکار را مدیریت کنید. در صورت وجود چند انبار، مبدأ پیش‌فرض را مشخص کنید." />
      <SupplierResourceState loading={profile.loading} error={profile.error} retry={profile.reload} />
      {!profile.loading && !profile.error && (profile.data ? <SupplierProfileForm profile={profile.data} onOwnerSaved={onOwnerSaved}
        showFallbackCity={!profile.data.warehouse_city?.trim() || !warehouses.loading && !warehouses.error && !warehouses.data?.some(warehouse => warehouse.isActive)} /> :
        <SupplierEmptyState title="اطلاعات کسب‌وکار در دسترس نیست." description="برای ویرایش پروفایل، اطلاعات را دوباره دریافت کنید."
          action={<PanelAction onClick={profile.reload}>دریافت اطلاعات</PanelAction>} />)}
      <section className="supply-form supply-rule" aria-labelledby="supplier-profile-warehouses">
        <div className="supply-between">
          <h3 id="supplier-profile-warehouses">انبارهای کسب‌وکار</h3>
          {!warehouses.loading && !warehouses.error && !!warehouses.data?.length && management}
        </div>
        <SupplierResourceState loading={warehouses.loading} error={warehouses.error} retry={warehouses.reload} />
        {!warehouses.loading && !warehouses.error && (warehouses.data?.length ? (
          <ul className="supply-rows">{warehouses.data.map(warehouse => (
            <li key={warehouse.id} className="supply-between">
              <div>
                <strong>{warehouse.name}</strong>
                <p className="merchant-meta">{[warehouse.cityName, warehouse.provinceName !== warehouse.cityName && warehouse.provinceName].filter(Boolean).join('، ')}</p>
              </div>
              {warehouse.isDefault ? <span className="supply-tag">پیش‌فرض</span> : warehouse.isActive ?
                <PanelAction secondary disabled={!!selecting} pending={selecting === warehouse.id} title={selecting ? 'در حال تغییر انبار پیش‌فرض…' : undefined}
                  onClick={() => void selectDefault(warehouse.id)} aria-label={'انتخاب ' + warehouse.name + ' به‌عنوان انبار پیش‌فرض'}>
                  انتخاب به‌عنوان پیش‌فرض
                </PanelAction> : <span className="supply-tag">غیرفعال</span>}
            </li>
          ))}</ul>
        ) : <SupplierEmptyState title="هنوز انباری ثبت نشده است." description="با ثبت انبار، مبدأ کالاها را مشخص کنید."
          action={management || <PanelAction secondary onClick={warehouses.reload}>بررسی دوبارهٔ انبارها</PanelAction>} />)}
      </section>
    </div>
  );
};

function SupplierProfileForm({ profile, showFallbackCity, onOwnerSaved }: { profile: SupplierProfileFull; showFallbackCity: boolean; onOwnerSaved?: (name: string) => void }) {
  const [logoError, setLogoError] = useState('');
  const { success, error } = useToast();
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [ownerName, setOwnerName] = useState(profile.ownerContact?.fullName || '');
  const [email, setEmail] = useState(profile.ownerContact?.email || '');
  const [description, setDescription] = useState(profile.description || '');
  const [savedCity, setSavedCity] = useState(profile.warehouse_city?.trim() || '');
  const [city, setCity] = useState(savedCity);
  const [cityConfirmed, setCityConfirmed] = useState(profile.warehouse_city_confirmed !== false);
  const [logo, setLogo] = useState(profile.logo_url || '');
  const [logoBroken, setLogoBroken] = useState(false);
  const [cityError, setCityError] = useState('');
  const [saveError, setSaveError] = useState('');
  const cityRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const busy = saving || uploading || deleting;

  const onFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file || busy) return;
    if (fileRef.current) fileRef.current.value = '';
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      error('فرمت لوگو نامعتبر است. فقط JPG، PNG و WEBP مجاز هستند.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      error('حجم لوگو نباید بیشتر از ۲ مگابایت باشد.');
      return;
    }
    setLogoError('');
    setUploading(true);
    try {
      const uploaded = await supplierApi.uploadLogoImage(file);
      if (!uploaded.imageUrl) throw new Error('خطا در آپلود لوگو');
      const updated = await supplierApi.updateSupplierProfile({ logo_url: uploaded.imageUrl });
      setLogo(updated.logo_url || uploaded.imageUrl);
      setLogoBroken(false);
      success('لوگو ذخیره شد.');
    } catch (cause: unknown) {
      setLogoError(cause instanceof Error ? cause.message : 'بارگذاری لوگو انجام نشد.');
    } finally {
      setUploading(false);
    }
  };

  const deleteLogo = async () => {
    if (busy) return;
    setLogoError('');
    setDeleting(true);
    try {
      await supplierApi.updateSupplierProfile({ logo_url: '' });
      setLogo('');
      success('لوگو حذف شد.');
    } catch (cause: unknown) {
      setLogoError(cause instanceof Error ? cause.message : 'حذف لوگو انجام نشد.');
    } finally {
      setDeleting(false);
    }
  };

  const save = async () => {
    if (busy) return;
    setSaveError('');
    setCityError('');
    if (profile.ownerContact && (!ownerName.replace(/[‌‍ـ]/g, '').trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()))) {
      setSaveError('نام کامل مالک و ایمیل معتبر را وارد کنید.');
      return;
    }
    if (description.trim().length > 2000) {
      setSaveError('توضیحات تأمین‌کننده باید حداکثر ۲۰۰۰ نویسه باشد.');
      return;
    }
    const nextCity = city.trim();
    if (showFallbackCity && !nextCity) {
      setCityError('نام شهر انبار را وارد کن.');
      cityRef.current?.focus();
      return;
    }
    setSaving(true);
    try {
      const updated = await supplierApi.updateSupplierProfile({
        description: description.trim(),
        ...(profile.ownerContact ? { contact_person: ownerName.trim(), email: email.trim() } : {}),
        ...(showFallbackCity && nextCity !== savedCity ? { warehouse_city: nextCity } : {}),
      });
      const updatedCity = updated.warehouse_city?.trim() || '';
      setDescription(updated.description || '');
      setSavedCity(updatedCity);
      setCity(updatedCity);
      setCityConfirmed(updated.warehouse_city_confirmed !== false);
      if (profile.ownerContact) onOwnerSaved?.(ownerName.trim());
      success('پروفایل ذخیره شد.');
    } catch (cause: unknown) {
      setSaveError(cause instanceof Error ? cause.message : 'ذخیره پروفایل انجام نشد.');
    } finally {
      setSaving(false);
    }
  };

  const pendingText = uploading ? 'در حال بارگذاری لوگو…' : deleting ? 'در حال حذف لوگو…' : saving ? 'در حال ذخیرهٔ پروفایل…' : undefined;
  return (
    <div className="merchant-stack">
      <form aria-labelledby="supplier-profile-business" onSubmit={event => { event.preventDefault(); void save(); }} className="supply-form">
        <h3 id="supplier-profile-business">اطلاعات کسب‌وکار</h3>
        <div className="supply-between">
          <p className="merchant-meta">نام ثبت‌شده</p>
          <strong>{profile.name || profile.company_name || '—'}</strong>
        </div>
        {profile.ownerContact && <>
          {(!ownerName.trim() || !email.trim()) && <p role="status">نام کامل مالک و ایمیل را تکمیل کنید.</p>}
          <div className="supply-pair">
            <label className="supply-field">نام و نام خانوادگی مالک<input required disabled={saving} autoComplete="name" maxLength={100} value={ownerName} onChange={e => setOwnerName(e.target.value)} /></label>
            <label className="supply-field">ایمیل مالک<input type="email" required disabled={saving} autoComplete="email" dir="ltr" maxLength={254} value={email} onChange={e => setEmail(e.target.value)} /></label>
          </div>
        </>}
        <label className="supply-field" htmlFor="supplier-profile-description">توضیحات تأمین‌کننده
          <textarea id="supplier-profile-description" aria-describedby="supplier-profile-description-count" disabled={saving} title={pendingText}
            value={description} onChange={event => setDescription(event.target.value)} rows={4} maxLength={2000} placeholder="توضیح کوتاهی دربارهٔ کسب‌وکار" />
        </label>
        <p id="supplier-profile-description-count" className="merchant-meta">{fa(description.length)} از {fa(2000)} نویسه</p>
        {showFallbackCity && <div>
          <div className="merchant-line">
            <label htmlFor="supplier-profile-city">شهر مبدأ در نبود انبار فعال</label>
            <HelpExplainer title="شهر مبدأ" text="این شهر، مبدأ پیش‌فرض کالاهایی است که انبار مشخص ندارند." />
          </div>
          <input ref={cityRef} id="supplier-profile-city" required aria-invalid={!!cityError}
            aria-describedby={cityError ? 'supplier-profile-city-error' : undefined} disabled={saving} title={pendingText}
            type="text" value={city} onChange={event => { setCity(event.target.value); setCityError(''); }} maxLength={50} className="supply-input" />
          {cityError && <p id="supplier-profile-city-error" role="alert">{cityError}</p>}
          {!cityConfirmed && savedCity && city.trim() === savedCity && <p className="merchant-meta">این شهر در انتظار تأیید است.</p>}
        </div>}
        {saveError && <p role="alert">{saveError}</p>}
        <div className="merchant-line">
          <PanelAction type="submit" pending={saving} disabled={busy} title={pendingText}>{saveError ? 'تلاش دوباره' : 'ذخیره پروفایل'}</PanelAction>
        </div>
      </form>
      <section aria-labelledby="supplier-profile-logo-heading" className="supply-form supply-rule">
        <div className="merchant-line">
          <h3 id="supplier-profile-logo-heading">لوگوی تأمین‌کننده</h3>
          <HelpExplainer title="لوگوی تأمین‌کننده" text="لوگو پس از بارگذاری ذخیره می‌شود. فایل JPG، PNG یا WEBP تا ۲ مگابایت انتخاب کنید." />
        </div>
        <div className="merchant-line">
          {logo && !logoBroken ? <div className="supply-photo supply-logo">
            <img src={logo} alt="لوگوی تأمین‌کننده" onError={() => setLogoBroken(true)} />
          </div> : logo && logoBroken ? <>
            <span role="alert">لوگو نمایش داده نشد.</span>
            <PanelAction secondary onClick={() => setLogoBroken(false)}>تلاش دوباره</PanelAction>
          </> : <p className="merchant-meta">لوگو ندارید. یک تصویر برای معرفی کسب‌وکار انتخاب کنید.</p>}
          <PanelAction secondary pending={uploading} disabled={busy} title={pendingText} onClick={() => fileRef.current?.click()}>
            <Upload aria-hidden size={16} />{logo ? 'تعویض لوگو' : 'بارگذاری لوگو'}
          </PanelAction>
          {logo && <PanelAction secondary pending={deleting} disabled={busy} title={pendingText} onClick={() => void deleteLogo()}>
            <Trash2 aria-hidden size={16} />حذف لوگو
          </PanelAction>}
          <input hidden ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => void onFile(event.target.files)} />
        </div>
        {logoError && <p role="alert">{logoError}</p>}
      </section>
    </div>
  );
}
