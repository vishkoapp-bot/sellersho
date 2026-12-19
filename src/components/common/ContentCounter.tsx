import { isContentTextValid, isPlainTextValid } from '../../services/contentPolicy';
import { toPersianDigits } from '../../utils/formatters';

export function ContentCounter({ value, limit, allowContact = false }: { value: string; limit: number; allowContact?: boolean }) {
  const count = Array.from(value).length;
  const valid = (allowContact ? isPlainTextValid : isContentTextValid)(value, limit);
  return <span className={'mt-1 flex flex-wrap items-baseline justify-between gap-1 text-xs font-normal ' + (valid ? 'text-slate-600' : 'text-rose-800')}>
    <span>{valid ? '' : count > limit ? 'متن را کوتاه‌تر کنید.' : allowContact ? 'فقط متن ساده وارد کنید.' : 'کد، پیوند و اطلاعات تماس مجاز نیست.'}</span>
    <span className="whitespace-nowrap">{toPersianDigits(count)} از {toPersianDigits(limit)} نویسه</span>
  </span>;
}
