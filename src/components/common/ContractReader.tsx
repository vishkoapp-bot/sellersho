import { useId, useState } from 'react';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { toPersianDigits } from '../../utils/formatters';
import type { ContractRevision } from '../../services/contractApi';

export function ContractReader({ title, contract }: { title: string; contract: ContractRevision }) {
  const [reading, setReading] = useState(false);
  const heading = useId();
  const close = () => setReading(false);
  return <>
    <button type="button" className="min-h-11 rounded-lg px-2 text-sm font-bold text-brand-deep underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand"
      aria-haspopup="dialog" onClick={() => setReading(true)}>مطالعه در نمای بزرگ</button>
    {reading && <div onKeyDown={event => event.stopPropagation()}>
      <SupplierDialog titleId={heading} onDismiss={close} wide surface="brand">
        <SupplierDialogHeading id={heading} title={title} detail={'نسخهٔ ' + toPersianDigits(contract.version)} onClose={close} />
        <p className="whitespace-pre-wrap break-words text-base leading-8">{contract.text}</p>
        <button type="button" className="mt-4 min-h-11 rounded-lg bg-brand-deep px-4 text-sm font-bold text-white focus-visible:ring-2 focus-visible:ring-brand"
          onClick={close}>بازگشت به فرم</button>
      </SupplierDialog>
    </div>}
  </>;
}
