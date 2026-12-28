import { useEffect } from 'react';
import { inputAmount } from './MerchantUI';

// Native number fields reject Persian glyphs before React receives onChange.
// Normalize at the point of entry, preserving native min, max and step checks.
export function useMerchantDigits(enabled = false) {
  useEffect(() => {
    if (!enabled) return;
    const normalize = (event: InputEvent | ClipboardEvent) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || input.type !== 'number' ||
        !input.closest('[data-merchant], .panel-dialog-theme, [role="dialog"]') ||
        !event.cancelable || input.disabled || input.readOnly || event.defaultPrevented) return;
      const text = 'clipboardData' in event ? event.clipboardData?.getData('text/plain') : event.data;
      if (!text) return;
      const normalized = inputAmount(text);
      if (/[٬,]/u.test(normalized)) {
        event.preventDefault();
        input.setCustomValidity('جداکنندهٔ هزارگان باید بین گروه‌های سه‌رقمی باشد.');
        input.reportValidity();
        input.setCustomValidity('');
        return;
      }
      if (normalized === text || !/^[+\-.\d]+$/u.test(normalized)) return;
      event.preventDefault();
      // The native editor retains the current selection and undo history.
      if (document.execCommand('insertText', false, normalized)) return;
      const next = input.value + normalized;
      if (!Number.isFinite(Number(next))) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, next);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    document.addEventListener('beforeinput', normalize, true);
    document.addEventListener('paste', normalize, true);
    return () => {
      document.removeEventListener('beforeinput', normalize, true);
      document.removeEventListener('paste', normalize, true);
    };
  }, [enabled]);
}
