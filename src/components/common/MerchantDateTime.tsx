import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Keyboard } from 'lucide-react';
import { faText, inputDigits, PanelAction } from './MerchantUI';

type Props = {
  id?: string;
  label: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  title?: string;
};

// The native picker reads and writes local Gregorian minutes. Keep the draft
// separate so a partial date cannot silently replace a saved campaign window.
function localMinute(day: string, time: string) {
  const dateParts = /^(\d{4})([-/]?)(\d{2})\2(\d{2})$/u.exec(day);
  const clockParts = /^(\d{2}):?(\d{2})$/u.exec(time);
  if (!dateParts || !clockParts || dateParts[1] === '0000') return '';
  const local = dateParts[1] + '-' + dateParts[3] + '-' + dateParts[4] + 'T' + clockParts[1] + ':' + clockParts[2];
  // Check the components without timezone conversion or date rollover.
  const probe = new Date(local + 'Z');
  return Number.isFinite(probe.getTime()) && probe.toISOString().slice(0, 16) === local ? local : '';
}

function splitEntry(raw: string) {
  const text = inputDigits(raw.trim());
  const full = /^(\d{4}[-/]\d{2}[-/]\d{2})[T ](\d{2}:\d{2})$/u.exec(text) ||
    /^(\d{8})(\d{4})$/u.exec(text);
  return full ? { day: full[1], time: full[2] } : { day: text, time: '' };
}

function DateEntry({ label, initial, close, apply }: {
  label: string;
  initial: string;
  close: () => void;
  apply: (value: string) => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(() => splitEntry(initial));
  const value = localMinute(draft.day, draft.time);
  const reason = !draft.day ? 'سال، ماه و روز را با ۸ رقم بنویس.'
    : !draft.time ? 'ساعت و دقیقه را با ۴ رقم بنویس.'
    : !value ? 'تاریخ میلادی و ساعت را بررسی کن.' : undefined;
  useLayoutEffect(() => {
    const opener = document.activeElement;
    const modal = dialog.current!;
    modal.showModal();
    const field = modal.querySelector('input')!;
    field.focus();
    if (field.value.length > 1) field.select();
    else field.setSelectionRange(field.value.length, field.value.length);
    return () => {
      modal.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <dialog ref={dialog} className="merchant-date-entry" dir="rtl" aria-labelledby={id}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}>
      <form className="merchant-stack" onSubmit={event => {
        event.preventDefault();
        event.stopPropagation();
        if (value) apply(value);
      }}>
        <h3 id={id}>{label}</h3>
        <label>تاریخ میلادی <span className="merchant-meta">(سال، ماه، روز)</span>
          <input aria-label="تاریخ میلادی" inputMode="numeric" autoComplete="off" dir="ltr"
            value={faText(draft.day)} onChange={event => {
              const next = splitEntry(event.target.value);
              setDraft(next.time ? next : { ...draft, day: next.day });
            }} />
        </label>
        <label>ساعت و دقیقه <span className="merchant-meta">(۲۴ ساعته)</span>
          <input aria-label="ساعت و دقیقه" inputMode="numeric" autoComplete="off" dir="ltr"
            value={faText(draft.time)} onChange={event => setDraft({ ...draft, time: inputDigits(event.target.value.trim()) })} />
        </label>
        <p className="merchant-meta" aria-live="polite" id={id + '-preview'}>
          {value ? <bdi dir="ltr">{faText(value.replace('T', ' '))}</bdi> : reason}
        </p>
        <div className="merchant-links">
          <PanelAction type="submit" disabled={!value} title={reason} aria-describedby={id + '-preview'}>اعمال زمان</PanelAction>
          <PanelAction secondary onClick={close}>انصراف</PanelAction>
        </div>
      </form>
    </dialog>, document.body,
  );
}

export function MerchantDateTime({ id, label, name = label, value, onChange, disabled, title }: Props) {
  const generated = useId();
  const fieldId = id ?? generated;
  const [initial, setInitial] = useState<string>();
  const keyboardLabel = 'ورود دستی ' + name;
  return <div className="merchant-date">
    <label htmlFor={fieldId}>{label}</label>
    {!disabled && <button type="button" aria-haspopup="dialog" aria-label={keyboardLabel} title={keyboardLabel}
      onClick={() => setInitial(value)}><Keyboard aria-hidden size={20} /></button>}
    <input id={fieldId} type="datetime-local" lang="fa-IR" aria-label={name} disabled={disabled} title={title}
      value={value} onChange={event => onChange(event.target.value)}
      onPaste={event => {
        const text = event.clipboardData.getData('text/plain');
        if (!text) return;
        event.preventDefault();
        setInitial(text);
      }}
      onKeyDown={event => {
        // Some browsers discard these keys before emitting an input event.
        if (event.ctrlKey || event.metaKey || event.altKey || !/^[۰-۹٠-٩]$/u.test(event.key)) return;
        event.preventDefault();
        setInitial(event.key);
      }} />
    {value && <bdi className="merchant-date-readout" dir="ltr">{faText(value.replace('T', ' '))}</bdi>}
    {!disabled && initial !== undefined && <DateEntry label={name} initial={initial} close={() => setInitial(undefined)}
      apply={next => { onChange(next); setInitial(undefined); }} />}
  </div>;
}
