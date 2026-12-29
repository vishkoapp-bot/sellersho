import { Children, createContext, isValidElement, useContext, useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { normalizePersian } from '../../services/categorySuggest';
import { fa, faText } from '../common/MerchantUI';
import { SupplierDialog } from './SupplierDialog';

export const ProposalSearch = createContext(false);

type Props = Pick<ComponentProps<'button'>, 'id' | 'ref' | 'disabled' | 'title' | 'className' | 'aria-invalid' | 'aria-describedby'> & {
  'aria-label': string;
  children: ReactNode;
  value: string;
  onPick: (value: string) => void;
  onOpen?: () => void;
};

function optionsOf(children: ReactNode) {
  return Children.toArray(children).flatMap(option => {
    if (!isValidElement<ComponentProps<'option'>>(option) || option.type !== 'option') return [];
    const label = faText(Children.toArray(option.props.children).join(''));
    return [{ label, value: String(option.props.value), search: normalizePersian(label) }];
  });
}

// Shared SKU editors outside the proposal retain their native controls.
export function ProposalSelect({ children, value, onPick, onOpen, ref, ...props }: Props) {
  const searchable = useContext(ProposalSearch);
  const [open, setOpen] = useState(false);
  if (!searchable) return <select {...props} onFocus={onOpen} value={value} onChange={event => onPick(event.target.value)}>{children}</select>;
  const options = optionsOf(children);
  const current = options.find(option => option.value === value) ?? options[0];
  const label = props['aria-label'];
  const close = () => setOpen(false);
  return <>
    <button {...props} ref={ref} type="button" value={value} aria-haspopup="dialog" aria-expanded={open}
      aria-label={label + '، ' + (current?.label || 'انتخاب کنید')} className="supply-input proposal-select"
      onClick={() => { onOpen?.(); setOpen(true); }}>
      <Search size={16} aria-hidden /><span>{current?.label || 'انتخاب کنید'}</span><ChevronDown size={16} aria-hidden />
    </button>
    {open && !props.disabled && createPortal(
      <OptionPicker label={label} options={options} value={value} close={close}
        choose={next => { close(); if (next !== value) onPick(next); }} />, document.body)}
  </>;
}

function OptionPicker({ label, options, value, choose, close }: {
  label: string;
  options: ReturnType<typeof optionsOf>;
  value: string;
  choose: (value: string) => void;
  close: () => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(() => Math.max(0, options.findIndex(item => item.value === value)));
  const words = normalizePersian(query).split(' ');
  const matches = options.filter(item => words.every(word => item.search.includes(word)));
  const active = Math.min(cursor, matches.length - 1);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active, query]);
  return <SupplierDialog titleId={id} onDismiss={close}>
    <div className="supply-form proposal-picker">
      <div className="supply-between">
        <h3 id={id}>{label}</h3>
        <button type="button" onClick={close} aria-label="بستن"><X size={20} aria-hidden /></button>
      </div>
      <input ref={input} className="supply-input" role="combobox" aria-expanded="true" aria-autocomplete="list"
        aria-controls={id + '-list'} aria-activedescendant={active >= 0 ? id + '-' + active : undefined}
        aria-label={'جست‌وجو در ' + label} placeholder="جست‌وجو…" autoComplete="off" value={query}
        onChange={event => { setCursor(0); setQuery(event.target.value); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || active < 0) return;
          if (event.key === 'Enter') choose(matches[active].value);
          else if (event.key === 'ArrowDown') setCursor(Math.min(active + 1, matches.length - 1));
          else if (event.key === 'ArrowUp') setCursor(Math.max(active - 1, 0));
          else return;
          event.preventDefault();
        }} />
      <p className="merchant-meta" role="status">{matches.length ? fa(matches.length) + ' گزینه' :
        options.length ? 'نتیجه‌ای پیدا نشد. عبارت دیگری بنویسید.' : 'گزینه‌ای برای انتخاب وجود ندارد.'}</p>
      <div id={id + '-list'} ref={list} role="listbox" aria-label={label}>
        {matches.map((item, index) => <button type="button" role="option" key={index} id={id + '-' + index}
          tabIndex={-1} aria-selected={value === item.value} data-current={index === active}
          onClick={() => choose(item.value)}>
          {item.label}{value === item.value && <Check size={16} aria-hidden />}
        </button>)}
      </div>
      {query && <button type="button" onClick={() => { setQuery(''); setCursor(0); input.current?.focus(); }}>پاک کردن جست‌وجو</button>}
    </div>
  </SupplierDialog>;
}
