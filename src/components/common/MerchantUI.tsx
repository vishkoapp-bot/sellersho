import { type ButtonHTMLAttributes, type ImgHTMLAttributes, type InputHTMLAttributes, type ReactNode, useId } from 'react';
import { AlertCircle, ArrowLeft, ImageOff, RotateCcw } from 'lucide-react';
import { FallbackImage } from './FallbackImage';
import { HelpExplainer } from './HelpExplainer';

const number = new Intl.NumberFormat('fa-IR');
export const fa = (value: number) => number.format(value);
export const inputDigits = (value: string) => value.replace(/[۰-۹٠-٩]/gu, digit =>
  String(digit.charCodeAt(0) - (digit >= '۰' ? 1776 : 1632)));

const digitFormatter = new Intl.NumberFormat('fa-IR', { useGrouping: false });
export const faText = (text: string) => inputDigits(text).replace(/\d/g, digit => digitFormatter.format(Number(digit)));
export const inputDecimal = (value: string) => inputDigits(value).replace(/٫/g, '.');

type MerchantImageProps = Pick<ImgHTMLAttributes<HTMLImageElement>, 'className' | 'loading' | 'decoding' | 'width' | 'height'> & {
  src?: string | null;
  alt: string;
};

export function MerchantImage({ src, alt, className, ...props }: MerchantImageProps) {
  const label = src?.trim() ? (alt || 'تصویر') + ' در دسترس نیست' : 'بدون تصویر';
  return <FallbackImage {...props} srcs={[src]} alt={alt} className={className} fallback={
    <span className={`merchant-photo-missing ${className ?? ''}`} role="img" aria-label={label} title={label}>
      <ImageOff size={20} strokeWidth={1.5} aria-hidden />
    </span>
  } />;
}

// A misplaced separator must not silently change an entered amount.
export function inputAmount(value: string) {
  const normalized = inputDecimal(value);
  return /^[+-]?\d{1,3}([٬,])\d{3}(?:\1\d{3})*(?:\.\d+)?$/u.test(normalized)
    ? normalized.replace(/[٬,]/gu, '') : normalized;
}

type GroupedInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'defaultValue'> & {
  value: string;
  onValueChange: (draft: string) => void;
};

// Keep the unformatted draft in the form. Never round an invalid amount or
// remove a separator the user supplied in an incomplete or malformed paste.
export function GroupedInput({ value, onValueChange, ...props }: GroupedInputProps) {
  const digits = inputDigits(value);
  const grouped = /^[1-9]\d{3,}$/u.test(digits) && Number.isSafeInteger(Number(digits));
  const display = grouped ? fa(Number(digits)) : value;
  return <input {...props} type="text" inputMode="numeric" dir="ltr" value={display}
    onChange={event => {
      const field = event.currentTarget;
      const { data, inputType } = event.nativeEvent as InputEvent;
      const editingGroup = grouped && !/[٬,]/u.test(data ?? '') &&
        (inputType?.startsWith('delete') || inputType === 'insertText' || !!data);
      const source = editingGroup ? field.value.replace(/٬/gu, '') : field.value;
      const draft = inputAmount(source);
      const tail = field.value.slice(field.selectionStart ?? field.value.length).replace(/[٬,]/gu, '').length;
      onValueChange(draft);
      if (!/^\d+$/u.test(draft)) return;
      // A new separator shifts the caret. Keep the count of trailing digits
      // stable even when the user edits the middle of a price on mobile.
      queueMicrotask(() => {
        if (document.activeElement !== field || inputAmount(field.value) !== draft) return;
        let point = field.value.length;
        for (let n = 0; point > 0 && n < tail;) {
          if (field.value[--point] !== '٬') n++;
        }
        if (inputType === 'deleteContentBackward' && draft === digits && field.value[point - 1] === '٬') point--;
        field.setSelectionRange(point, point);
      });
    }} />;
}

export function PanelTitle({ title, subtitle, help, status, action }: {
  title: string; subtitle?: string; help?: string; status?: ReactNode; action?: ReactNode;
}) {
  return <div className={subtitle ? "merchant-title seller-page" : "merchant-title"}>
    <div className="min-w-0">
      <div className="merchant-line"><h2>{title}</h2>
        {help && <HelpExplainer title={title} text={help} />}
      </div>
      {subtitle && <p className="merchant-subtitle">{subtitle}</p>}
      {status && <p className="merchant-meta">{status}</p>}
    </div>
    {action}
  </div>;
}

type ActionProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  pending?: boolean;
  reason?: string;
  secondary?: boolean;
  arrow?: boolean;
};
export function PanelAction({ children, pending, reason, secondary, arrow, className = '', disabled, ...props }: ActionProps) {
  const id = useId();
  return <>
    <button type="button" {...props} className={`merchant-button ${secondary ? 'merchant-secondary' : 'merchant-primary'} ${className}`}
      disabled={disabled || pending || !!reason} aria-busy={pending || undefined}
      aria-describedby={reason ? id : props['aria-describedby']}>
      <span>{children}{arrow && <ArrowLeft aria-hidden="true" size={20} />}</span>
      {pending && <span role="status">در حال انجام…</span>}
    </button>
    {reason && <p id={id} className="merchant-meta">{reason}</p>}
  </>;
}

export function PanelIssue({ children, retry, label = 'تلاش دوباره', primary = false }: {
  children: ReactNode; retry: () => void; label?: string; primary?: boolean;
}) {
  const action = <><RotateCcw size={16} aria-hidden="true" />{label}</>;
  return <div role="alert" className="merchant-issue">
    <AlertCircle aria-hidden="true" size={20} />
    <span>{children}</span>
    {primary ? <PanelAction onClick={retry}>{action}</PanelAction>
      : <button type="button" onClick={retry}>{action}</button>}
  </div>;
}

export function PanelLoading({ label, rows = 3, media = false, showLabel = false }: {
  label: string; rows?: number; media?: boolean; showLabel?: boolean;
}) {
  return <div className="merchant-loading" role="status" aria-busy="true">
    <span className={showLabel ? undefined : "sr-only"}>{label}</span>
    {Array.from({ length: rows }, (_, index) => <div aria-hidden="true" key={index}>
      {media && <span className="merchant-placeholder merchant-loading-media" />}
      <span className="merchant-placeholder" /><span className="merchant-placeholder" />
    </div>)}
  </div>;
}

export function Metric({ label, value, hint, prominent = false }: {
  label: string; value?: number | null; hint?: ReactNode; prominent?: boolean;
}) {
  return <div className={prominent ? 'merchant-metric merchant-leading' : 'merchant-metric'}>
    <dt>{label}</dt>
    <dd>{value === undefined
      ? <span role="status" aria-label="در حال بارگذاری مبلغ" className="merchant-placeholder" />
      : value === null || !Number.isSafeInteger(value)
        ? <span className="merchant-missing">بارگذاری مبلغ انجام نشد.</span>
        : <><bdi dir="ltr">{fa(value)}</bdi> <span>تومان</span></>}</dd>
    {hint && <dd className="merchant-meta">{hint}</dd>}
  </div>;
}

export function PanelEmpty({ title, detail, action, icon }: {
  title: string; detail: string; action: ReactNode; icon?: ReactNode;
}) {
  return <div className="merchant-empty">
    {icon}
    <h3 role="status">{title}</h3>
    <p>{detail}</p>
    {action}
  </div>;
}

export function RelatedSections<T extends string>({ sections, current, href, navigate }: {
  sections: ReadonlyArray<readonly [T, string]>;
  current: T;
  href: (tab: T) => string;
  navigate: (tab: T) => void;
}) {
  if (sections.length < 2 || !sections.some(([tab]) => tab === current)) return null;
  return <nav className="merchant-nearby" aria-label="بخش‌های مرتبط">
    {sections.map(([tab, title]) => <a key={tab} href={href(tab)}
      aria-current={current === tab ? 'page' : undefined} onClick={event => {
        if (event.button || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        if (tab !== current) navigate(tab);
      }}>{title}</a>)}
  </nav>;
}
