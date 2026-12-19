import React from 'react';
import { Store } from '../../types';

import { storeDisplayName, storeLogo } from './templates/templateContent';

export const StoreSuspendedView: React.FC<{
  store: Store;
  onBack: () => void;
}> = ({ store, onBack }) => {
  const name = storeDisplayName(store);
  const logo = storeLogo(store);
  return (
    <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-slate-50 min-h-[480px] space-y-3.5">
      {logo ? (
        <img src={logo} alt={name} className="w-20 h-20 rounded-2xl object-contain bg-white border border-slate-200 p-2" />
      ) : null}
      <div>
        <h2 className="text-sm font-bold text-slate-900">ویترین «{name}» در حال حاضر تعلیق شده است</h2>
        <p className="text-xs text-slate-500 mt-1 max-w-[280px] leading-6">
          این فروشگاه به‌طور موقت توسط مدیریت پلتفرم تعلیق شده است. لطفاً بعداً مراجعه فرمایید.
        </p>
      </div>
      <button
        type="button"
        onClick={onBack}
        className="rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white"
      >
        بازگشت به صفحه اصلی
      </button>
    </div>
  );
};
