import React, { useEffect, useId, useRef, useState } from 'react';
import { PanelAction } from '../common/MerchantUI';

export function RetiredPrintedCodesPanel({ codes, onAcknowledge }: { codes: string[]; onAcknowledge: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [copying, setCopying] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  const copyAll = async () => {
    if (typeof document === 'undefined' || typeof navigator === 'undefined') return;
    const text = codes.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus('کدها کپی شدند.');
      return;
    } catch {
      // Plain HTTP and denied clipboard permissions can still use selection-based copying.
    }
    const previousFocus = document.activeElement;
    const input = document.createElement('textarea');
    input.value = text;
    input.readOnly = true;
    input.className = 'fixed opacity-0 pointer-events-none';
    dialog.current?.appendChild(input);
    try {
      input.select();
      setCopyStatus(document.execCommand('copy') ? 'کدها کپی شدند.' : 'کپی کدها انجام نشد.');
    } catch {
      setCopyStatus('کپی کدها انجام نشد.');
    } finally {
      input.remove();
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    }
  };

  return (
    <dialog ref={dialog} onCancel={event => event.preventDefault()} aria-labelledby={titleId} dir="rtl"
      className="panel-dialog-theme merchant-invoice supply-form supply-code-alert">
      <h3 id={titleId}>این برچسب‌های چاپ‌شده دیگر معتبر نیستند</h3>
      <p>برچسب‌ها را از قفسه یا کارتن جدا و معدوم کنید.</p>
      <ul className="supply-rows">
        {codes.map((code, index) => <li key={index} dir="ltr" className="font-mono supply-code">{code}</li>)}
      </ul>
      <div className="merchant-line">
        <PanelAction secondary onClick={() => { setCopying(true); void copyAll().finally(() => setCopying(false)); }} pending={copying}>کپی همه کدها</PanelAction>
        <PanelAction onClick={onAcknowledge}>متوجه شدم</PanelAction>
        <span role="status">{copyStatus}</span>
      </div>
    </dialog>
  );
}
