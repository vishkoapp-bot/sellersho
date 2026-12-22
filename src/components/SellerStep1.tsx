import { useState, type Dispatch, type SetStateAction } from 'react';
import { storePublicUrlPrefix } from '../utils/routing';
import { normalizeDigits, validateStoreSlug } from '../utils/validators';
import type { makeSellerOnboardingForm } from '../context/SellerOnboardingContext';
import { storeAddressNotice, useStoreAddressAvailability } from './seller/useStoreAddressAvailability';

type Draft = ReturnType<typeof makeSellerOnboardingForm>;
type Field = 'storeName' | 'slug' | 'ownerName';

interface Props {
  formData: Draft;
  setFormData: Dispatch<SetStateAction<Draft>>;
  unavailableSlug?: string;
  onNext: () => void;
}

const fieldId = { storeName: 'onboarding-store-name', slug: 'onboarding-store-slug', ownerName: 'onboarding-owner-name' };
const fieldClass = 'mt-1.5 min-h-12 w-full rounded-lg border border-[var(--ui-line)] px-3 text-base aria-invalid:border-rose-700';

export function SellerStep1({ formData, setFormData, unavailableSlug, onNext }: Props) {
  const [visited, setVisited] = useState<Partial<Record<Field, boolean>>>({});
  const slug = formData.slug.trim();
  const availability = useStoreAddressAvailability(slug);
  const taken = availability === 'taken' || unavailableSlug && slug === unavailableSlug;
  const reserved = availability === 'invalid';
  const slugIssue = validateStoreSlug(slug).error?.replaceAll('نامک', 'نشانی');
  const errors = {
    storeName: !formData.storeName.trim() ? 'نام فروشگاه را وارد کن.' : '',
    ownerName: !formData.ownerName.trim() ? 'نام و نام خانوادگی مدیر را وارد کن.' : '',
    slug: taken ? 'این نشانی قبلاً گرفته شده است. یک نشانی دیگر انتخاب کن.' :
      reserved ? 'این نشانی رزرو شده یا قابل استفاده نیست.' :
      /[^a-z0-9-]/.test(slug) ? 'برای نشانی از حروف انگلیسی، عدد و خط تیره استفاده کن.' : slugIssue,
  };
  const errorFor = (key: Field) => (visited[key] || key === 'slug' && (taken || reserved)) && errors[key];
  const bind = (key: Field) => ({
    id: fieldId[key], value: formData[key], required: true,
    onBlur: () => setVisited(prev => ({ ...prev, [key]: true })),
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      const raw = event.currentTarget.value;
      const value = key === 'slug' ? normalizeDigits(raw).toLowerCase().replace(/\s+/g, '-') : raw;
      setFormData(prev => ({ ...prev, [key]: value }));
    },
    'aria-invalid': Boolean(errorFor(key)),
    'aria-describedby': errorFor(key) ? fieldId[key] + '-error' : key === 'slug' ? 'slug-preview' : undefined,
  });
  const message = (key: Field) => errorFor(key) && <p id={fieldId[key] + '-error'} className="mt-1 text-sm leading-6 text-rose-800" role="alert">{errors[key]}</p>;

  return <form id="seller-details" className="space-y-4" noValidate onSubmit={event => {
    event.preventDefault();
    const invalid = (Object.keys(fieldId) as Field[]).find(key => errors[key]);
    if (invalid) {
      setVisited({ storeName: true, slug: true, ownerName: true });
      document.getElementById(fieldId[invalid])?.focus();
      return;
    }
    onNext();
  }}>
    <div>
      <label htmlFor={fieldId.storeName} className="text-sm font-bold">نام فروشگاه یا برند</label>
      <input {...bind('storeName')} type="text" autoComplete="organization" placeholder="مثلاً گالری آریا" className={fieldClass}/>
      {message('storeName')}
    </div>
    <div>
      <label htmlFor={fieldId.slug} className="text-sm font-bold">نشانی فروشگاه</label>
      <input {...bind('slug')} type="text" dir="ltr" spellCheck={false} autoComplete="off" autoCapitalize="none"
        placeholder="my-store" className={fieldClass + ' text-left font-mono'}/>
      <div id="slug-preview" className="mt-1.5 space-y-1 text-xs leading-6 text-[var(--ui-muted)]">
        {slug && !errors.slug
          ? <bdi dir="ltr" className="block break-all text-left font-mono text-[var(--ui-accent)]">{storePublicUrlPrefix()}{slug}</bdi>
          : <p>۳ تا ۳۰ حرف انگلیسی، عدد یا خط تیره</p>}
        <p role="status">{storeAddressNotice(availability)}</p>
      </div>
      {message('slug')}
    </div>
    <div>
      <label htmlFor={fieldId.ownerName} className="text-sm font-bold">نام مدیر فروشگاه</label>
      <input {...bind('ownerName')} type="text" autoComplete="name" placeholder="نام و نام خانوادگی" className={fieldClass} />
      {message('ownerName')}
    </div>
  </form>;
}
