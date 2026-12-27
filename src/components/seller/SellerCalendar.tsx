import { useState } from 'react';

const persian = new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-latn', { day: 'numeric' });
const monthTitle = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { month: 'long', year: 'numeric' });
const fullDate = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { dateStyle: 'full' });

function shift(date: Date, days: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);
}

function monthStart(date: Date) {
  return shift(date, 1 - Number(persian.format(date)));
}

function dayKey(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}

// Work in local calendar days. The native control and submission use the same device timezone.
export function SellerCalendar({ value, label, onChange }: {
  value: string; label: string; onChange: (value: string) => void;
}) {
  const [start, setStart] = useState<Date>();
  const days = start ? Array.from({ length: 31 }, (_, n) => shift(start, n))
    .filter((day, index) => Number(persian.format(day)) === index + 1) : [];
  return (
    <details className="mt-1" onToggle={event => setStart(event.currentTarget.open
      ? monthStart(value ? new Date(value) : new Date()) : undefined)}>
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-bold text-brand-deep">تقویم شمسی {label}</summary>
      {start && <div className="rounded-xl border border-brand-border bg-white p-1">
        <div className="flex items-center justify-between text-sm">
          <button type="button" className="min-h-11 px-2" onClick={() => setStart(monthStart(shift(start, -1)))}>ماه قبل</button>
          <strong aria-live="polite">{monthTitle.format(start)}</strong>
          <button type="button" className="min-h-11 px-2" onClick={() => setStart(monthStart(shift(start, 31)))}>ماه بعد</button>
        </div>
        <div className="grid grid-cols-7 text-center text-sm">
          {['ش','ی','د','س','چ','پ','ج'].map(day => <span key={day} className="text-slate-600">{day}</span>)}
          {days.map((day, i) => <button type="button" key={dayKey(day)}
            style={i === 0 ? { gridColumnStart: (start.getDay() + 1) % 7 + 1 } : undefined}
            className="min-h-11 rounded-lg hover:bg-brand-soft aria-pressed:bg-brand aria-pressed:text-white"
            aria-label={fullDate.format(day)} aria-pressed={dayKey(day) === value.slice(0, 10)}
            onClick={event => {
              const time = value.slice(11, 16) || (label === 'شروع' ? '00:00' : '23:59');
              onChange(dayKey(day) + 'T' + time);
              const details = event.currentTarget.closest('details');
              if (details) { details.open = false; details.querySelector('summary')?.focus(); }
            }}>{(i + 1).toLocaleString('fa-IR')}</button>)}
        </div>
      </div>}
    </details>
  );
}
