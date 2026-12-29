import { useContext, useState } from 'react';
import { normalizeDigits } from '../../utils/validators';
import { SupervisorSection } from './AdminWorkspace';

function normalize(value: string) {
  return normalizeDigits(value).replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\s\u200c]/gu, '').toLowerCase();
}

// Search only the fields displayed in the current result set, including any loaded pages.
export function useAdminListSearch<T>(items: T[], label: string, text: (row: T) => string) {
  const section = useContext(SupervisorSection);
  const [query, setQuery] = useState('');
  const key = section && normalize(query);
  const results = key ? items.filter(row => normalize(text(row)).includes(key)) : items;
  const search = section && items.length > 0 && <div className="admin-list-search">
    <label>جست‌وجو در موارد بارگذاری‌شده
      <input type="search" value={query} placeholder={label} onChange={event => setQuery(event.target.value)} />
    </label>
    {key && !results.length && <div role="status">نتیجه‌ای پیدا نشد.{' '}
      <button type="button" onClick={() => setQuery('')}>پاک کردن جست‌وجو</button></div>}
  </div>;
  return { results, search };
}
