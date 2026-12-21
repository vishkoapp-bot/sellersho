import React, { useState, useEffect } from 'react';
import { Package } from 'lucide-react';
import { productDisplayImage } from '../utils/productImage';

interface ProductGalleryProps {
  images?: string[];
  mainImage: string;
  title: string;
}

export const ProductGallery: React.FC<ProductGalleryProps> = ({ images, mainImage, title }) => {
  const [activeIdx, setActiveIdx] = useState(0);
  // P0: a variant swap changes mainImage — reset to the first thumbnail
  // instead of keeping the previous variant's selected thumbnail.
  const galleryKey = [mainImage, ...(images || [])].join('|');
  useEffect(() => { setActiveIdx(0); }, [galleryKey]);
  const validImages = (images || []).filter((image) => typeof image === 'string' && image.trim().length > 0);
  const current = validImages[activeIdx] || (typeof mainImage === 'string' && mainImage.trim() ? mainImage : null);

  return (
    <div className="space-y-2">
      <div className="product-media-surface h-52 w-full rounded-2xl overflow-hidden border border-slate-100 flex items-center justify-center">
        {current ? (
          <img src={productDisplayImage(current)} alt={title} className="h-full w-full object-cover" />
        ) : (
          <Package aria-label="تصویر کالا موجود نیست" className="w-12 h-12 text-slate-300"  strokeWidth={1.5}/>
        )}
      </div>
      {validImages.length > 1 && (
        <div className="flex gap-2 justify-center">
          {validImages.map((img, i) => (
            <button
              key={i}
              onClick={() => setActiveIdx(i)}
              className={`product-media-surface w-12 h-12 rounded-xl overflow-hidden border-2 transition-all ${
                activeIdx === i ? 'border-blue-600 scale-105' : 'border-slate-200 opacity-70'
              }`}
            >
              <img src={productDisplayImage(img)} alt="" className="w-full h-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

