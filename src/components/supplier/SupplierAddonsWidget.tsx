import React, { useState } from 'react';
import { supplierApi, SupplierAddonDto } from '../../services/supplierApi';
import { useToast } from '../../context/ToastContext';
import { fa, inputDigits, PanelAction } from '../common/MerchantUI';
import { useSupplierResource } from './useSupplierResource';
import { SupplierEmptyState, SupplierResourceState, SupplierSectionHeading } from './SupplierPanel';
import { Plus, Edit, Link2 } from 'lucide-react';

const digitGroup = new Intl.NumberFormat('fa-IR');
const parseSep = (raw: string) => inputDigits(raw).replace(/[^0-9]/gu, '');
const formatSep = (raw: string) => {
  const digits = parseSep(raw);
  return digits ? digitGroup.format(BigInt(digits)) : '';
};

interface FormState {
  title: string;
  description: string;
  kind: string;
  priceMode: string;
  priceValue: string;
  capToman: string;
  sortOrder: string;
  mode: string;
  linkedProductId: string;
}

const EMPTY_FORM: FormState = { title: '', description: '', kind: 'service', priceMode: 'fixed', priceValue: '', capToman: '', sortOrder: '0', mode: 'custom', linkedProductId: '' };

const formFromAddon = (addon: SupplierAddonDto): FormState => ({
  title: addon.title,
  description: addon.description || '',
  kind: addon.kind,
  priceMode: addon.priceMode,
  priceValue: String(addon.priceValue ?? ''),
  capToman: addon.capToman ? String(addon.capToman) : '',
  sortOrder: String(addon.sortOrder ?? 0),
  mode: addon.linkedProductId ? 'product' : 'custom',
  linkedProductId: addon.linkedProductId || '',
});

const addonStatus = (addon: SupplierAddonDto): string => {
  const s = addon.proposalStatus || addon.approvalStatus;
  return s === 'approved' || s === 'rejected' ? s : 'pending';
};

function StatusBadge({ addon }: { addon: SupplierAddonDto }) {
  const status = addonStatus(addon);
  const approved = addon.approvalStatus === 'approved';
  return <span className="supply-tag">{status === 'approved' ? 'تأییدشده'
    : status === 'rejected' ? approved ? 'ویرایش رد شد' : 'ردشده'
      : approved ? 'ویرایش در انتظار تأیید' : 'در انتظار تأیید'}</span>;
}

export const SupplierAddonsWidget: React.FC<{ ownProducts: { id: string; title: string }[] }> = ({ ownProducts }) => {

  const { success, error } = useToast();
  const resource = useSupplierResource(supplierApi.getAddons);
  const list = resource.error ? [] : resource.data || [];
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierAddonDto | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [attachId, setAttachId] = useState<string | null>(null);
  const [attached, setAttached] = useState<string[]>([]);
  const [savingAttach, setSavingAttach] = useState(false);

  const openNew = () => { setEditing(null); setForm(EMPTY_FORM); setFormOpen(true); };
  const openEdit = (addon: SupplierAddonDto) => { setEditing(addon); setForm(formFromAddon(addon)); setFormOpen(true); };

  const save = async () => {
    if (form.mode === 'product') {
      const product = ownProducts.find((item) => item.id === form.linkedProductId);
      if (!product) {
        error('کالای مکمل را از کالاهای خودت انتخاب کن.');
        return;
      }
      const payload = { title: product.title, description: form.description.trim(), kind: 'physical', priceMode: 'fixed', priceValue: 0, capToman: 0, linkedProductId: product.id, sortOrder: Math.floor(Number(form.sortOrder) || 0) };
      setSaving(true);
      try {
        if (editing) {
          const res = await supplierApi.updateAddon(editing.id, payload);
          if (res.staged) success('تغییرات ثبت شد؛ پس از تأیید مدیر اعمال می‌شود و تا آن زمان نسخه فعلی فعال می‌ماند.');
          else success('درخواست ویرایش محصول مکمل برای بررسی مدیر ثبت شد.');
        } else {
          await supplierApi.createAddon(payload);
          success('محصول مکمل ثبت شد و برای تأیید به مدیر ارسال شد.');
        }
        setFormOpen(false);
        setEditing(null);
        await resource.reload();
      } catch (cause: unknown) {
        error(cause instanceof Error ? cause.message : 'ذخیره محصول مکمل انجام نشد.');
      } finally {
        setSaving(false);
      }
      return;
    }
    if (!form.title.trim()) {
      error('عنوان محصول مکمل الزامی است.');
      return;
    }
    const price = Number(form.priceValue);
    if (!Number.isFinite(price) || price < 0) {
      error('مبلغ/درصد قیمت معتبر نیست.');
      return;
    }
    const payload = { title: form.title.trim(), description: form.description.trim(), kind: form.kind, priceMode: form.priceMode, priceValue: price, capToman: form.priceMode === 'percent' ? Math.max(0, Math.floor(Number(form.capToman) || 0)) : 0, sortOrder: Math.floor(Number(form.sortOrder) || 0) };
    setSaving(true);
    try {
      if (editing) {
        const res = await supplierApi.updateAddon(editing.id, payload);
        if (res.staged) success('تغییرات ثبت شد؛ پس از تأیید مدیر اعمال می‌شود و تا آن زمان نسخه فعلی فعال می‌ماند.');
        else success('درخواست ویرایش محصول مکمل برای بررسی مدیر ثبت شد.');
      } else {
        await supplierApi.createAddon(payload);
        success('محصول مکمل ثبت شد و برای تأیید به مدیر ارسال شد.');
      }
      setFormOpen(false);
      setEditing(null);
      await resource.reload();
    } catch (cause: unknown) {
      error(cause instanceof Error ? cause.message : 'ذخیره محصول مکمل انجام نشد.');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (addon: SupplierAddonDto) => {
    setTogglingId(addon.id);
    try {
      await supplierApi.setAddonActive(addon.id, !addon.isActive);
      success(addon.isActive ? 'محصول مکمل غیرفعال شد.' : 'محصول مکمل فعال شد.');
      await resource.reload();
    } catch (cause: unknown) {
      error(cause instanceof Error ? cause.message : 'تغییر وضعیت محصول مکمل انجام نشد.');
    } finally {
      setTogglingId(null);
    }
  };

  const toggleAttachPanel = (addon: SupplierAddonDto) => {
    if (attachId === addon.id) {
      setAttachId(null);
      return;
    }
    setAttachId(addon.id);
    setAttached((addon.attachments || []).filter((att) => att.scopeType === 'product' && att.productId).map((att) => att.productId));
  };

  const saveAttachments = async (addon: SupplierAddonDto) => {
    setSavingAttach(true);
    try {
      await supplierApi.setAddonAttachments(addon.id, attached);
      success('اتصال محصول مکمل به کالاها ذخیره شد.');
      setAttachId(null);
      await resource.reload();
    } catch (cause: unknown) {
      error(cause instanceof Error ? cause.message : 'ذخیره اتصال‌ها انجام نشد.');
    } finally {
      setSavingAttach(false);
    }
  };

  const priceDisplay = (addon: SupplierAddonDto): string => {
    if (addon.linkedProductId) return 'قیمت خود کالا';
    if (addon.priceMode === 'percent') return `درصدی: ${fa(addon.priceValue)}٪${addon.capToman > 0 ? ` — سقف ${fa(addon.capToman)} تومان` : ''}`;
    return `ثابت: ${fa(addon.priceValue)} تومان`;
  };

  const addButton = <PanelAction onClick={openNew} secondary={!!attachId}>
    <Plus size={16} aria-hidden />محصول مکمل تازه
  </PanelAction>;
  const selectingProduct = form.mode === 'product';
  const emptyList = !resource.loading && !list.length && !resource.error;
  const showForm = formOpen && <div className="supply-form">
    {editing?.approvalStatus === 'approved' && <p className="merchant-meta">نسخهٔ تأییدشده را می‌بینی. ذخیرهٔ دوباره، جایگزین درخواست قبلی می‌شود.</p>}
    <div className="merchant-tabs" role="group" aria-label="نوع محصول مکمل">
      <button type="button" aria-pressed={!selectingProduct} onClick={() => setForm(prev => ({ ...prev, mode: 'custom' }))}>عنوان دلخواه</button>
      <button type="button" aria-pressed={selectingProduct} onClick={() => setForm(prev => ({ ...prev, mode: 'product' }))}>انتخاب از کالاهای من</button>
    </div>
    {selectingProduct ? <>
      <label className="supply-field">کالای مکمل
        <select value={form.linkedProductId} onChange={event => {
          const id = event.target.value;
          const product = ownProducts.find(item => item.id === id);
          setForm(prev => ({ ...prev, linkedProductId: id, title: product ? product.title : prev.title }));
        }}>
          <option value="">کالا را انتخاب کن…</option>
          {ownProducts.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      </label>
      <p className="merchant-meta">قیمت و تصویر از کالای انتخاب‌شده در هر فروشگاه گرفته می‌شود.</p>
    </> : <>
      <label className="supply-field">عنوان مکمل
        <input value={form.title} onChange={event => setForm(prev => ({ ...prev, title: event.target.value }))} />
      </label>
      <div className="supply-pair">
        <label className="supply-field">نوع مکمل
          <select value={form.kind} onChange={event => setForm(prev => ({ ...prev, kind: event.target.value }))}>
            <option value="service">خدمات</option><option value="physical">فیزیکی</option>
          </select>
        </label>
        <label className="supply-field">روش قیمت‌گذاری
          <select value={form.priceMode} onChange={event => setForm(prev => ({ ...prev, priceMode: event.target.value }))}>
            <option value="fixed">قیمت ثابت (تومان)</option><option value="percent">درصدی از قیمت کالا</option>
          </select>
        </label>
        <label className="supply-field">{form.priceMode === 'percent' ? 'درصد قیمت کالا' : 'مبلغ هر عدد (تومان)'}
          <input type="text" inputMode="numeric" dir="ltr" value={form.priceMode === 'percent' ? form.priceValue : formatSep(form.priceValue)}
            onChange={event => setForm(prev => ({ ...prev, priceValue: parseSep(event.target.value) }))} />
        </label>
        {form.priceMode === 'percent' && <label className="supply-field">سقف مبلغ (تومان، اختیاری)
          <input type="text" inputMode="numeric" value={formatSep(form.capToman)} dir="ltr"
            onChange={event => setForm(prev => ({ ...prev, capToman: parseSep(event.target.value) }))} />
        </label>}
      </div>
    </>}
    <label className="supply-field">ترتیب نمایش
      <input type="text" inputMode="numeric" value={formatSep(form.sortOrder)} dir="ltr"
        onChange={event => setForm(prev => ({ ...prev, sortOrder: parseSep(event.target.value) }))} />
    </label>
    <label className="supply-field">توضیحات برای مشتری
      <textarea value={form.description} rows={2} onChange={event => setForm(prev => ({ ...prev, description: event.target.value }))} />
    </label>
    <div className="merchant-line">
      <PanelAction pending={saving} onClick={save} reason={selectingProduct && !ownProducts.length ? 'ابتدا یک کالا برای تأیید مدیر پیشنهاد بده.' : undefined}>
        {editing ? 'ذخیره و ارسال برای تأیید' : 'ثبت و ارسال برای تأیید'}
      </PanelAction>
      <PanelAction secondary onClick={() => setFormOpen(false)}>انصراف</PanelAction>
    </div>
  </div>;

  return <section className="merchant-stack">
    <SupplierSectionHeading title={formOpen ? (editing ? 'ویرایش محصول مکمل' : 'محصول مکمل تازه') : 'محصولات مکمل من'}
      description="مشتری می‌تواند محصول یا خدمت مکمل را کنار کالای اصلی سفارش بدهد. بعد از تأیید مدیر آن را به کالاهایت وصل کن. هر فروشگاه دربارهٔ نمایش آن جداگانه تصمیم می‌گیرد."
      action={!formOpen && !emptyList && !resource.error && !resource.loading && addButton} />
    <SupplierResourceState loading={resource.loading} error={resource.error} retry={resource.reload} />
    {formOpen ? showForm : emptyList ? (
      <SupplierEmptyState title="هنوز مکملی ثبت نکرده‌ای." description="محصول یا خدمت مکمل را تعریف کن و پس از تأیید مدیر به کالاهایت وصل کن." action={addButton} />
    ) : !resource.loading && !resource.error && <ul className="supply-rows">
      {list.map(addon => {
        const attachCount = (addon.attachments || []).filter(att => att.scopeType === 'product').length;
        const unavailable = !addon.isActive && addon.approvalStatus !== 'approved';
        return <li key={addon.id} className="supply-form">
          <div className="supply-between"><h3>{addon.title}</h3><StatusBadge addon={addon} /></div>
          <div className="merchant-line merchant-meta">
            <span>{addon.kind === 'service' ? 'خدمات' : 'فیزیکی'}</span><strong>{priceDisplay(addon)}</strong>
            <span>ترتیب {fa(addon.sortOrder)}</span><span>{fa(attachCount)} اتصال{!addon.isActive && ' · غیرفعال'}</span>
          </div>
          {addon.description && <p>{addon.description}</p>}
          {addonStatus(addon) === 'rejected' && addon.rejectionReason && <p>دلیل رد · {addon.rejectionReason}</p>}
          <div className="merchant-line">
            <PanelAction secondary onClick={() => openEdit(addon)}><Edit size={16} aria-hidden />ویرایش</PanelAction>
            <PanelAction secondary aria-expanded={attachId === addon.id} onClick={() => toggleAttachPanel(addon)}>
              <Link2 size={16} aria-hidden />اتصال به کالاها
            </PanelAction>
            <PanelAction secondary pending={togglingId === addon.id} reason={unavailable ? 'فعال‌سازی پس از تأیید مدیر امکان‌پذیر است.' : undefined}
              onClick={() => void toggleActive(addon)}>{addon.isActive ? 'غیرفعال‌کردن' : 'فعال‌کردن'}</PanelAction>
          </div>
          {attachId === addon.id && <div className="supply-form">
            <h4>کالاهای مرتبط</h4>
            {ownProducts.length === 0 ? <p>کالای تأییدشده‌ای برای اتصال نداری.</p>
              : <div className="supply-checklist">
                {ownProducts.map(item => <label key={item.id} className="merchant-line">
                  <input type="checkbox" checked={attached.includes(item.id)} onChange={event => setAttached(prev => event.target.checked
                    ? [...prev, item.id] : prev.filter(id => id !== item.id))} />
                  <span>{item.title}</span>
                </label>)}
              </div>}
            <div className="merchant-line">
              <PanelAction pending={savingAttach} onClick={() => void saveAttachments(addon)}>ذخیره اتصال‌ها</PanelAction>
              <PanelAction secondary onClick={() => setAttachId(null)}>انصراف</PanelAction>
            </div>
          </div>}
        </li>;
      })}
    </ul>}
  </section>;
};
