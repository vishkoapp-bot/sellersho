import type { Product } from '../../types';
import { useStore } from '../../context/StoreContext';
import { automaticStoreAbout, storeDisplayName } from './templates/templateContent';

export function SellerStorefrontAbout({ products }: { products: Product[] }) {
  const { currentStore, categories } = useStore();
  return (
    <section id="about" data-testid="store-about" className="mx-3.5 space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-bold text-slate-800">درباره {storeDisplayName(currentStore)}</h2>
      <p className="text-xs leading-7 text-slate-600">{automaticStoreAbout(currentStore, products, categories)}</p>
    </section>
  );
}
