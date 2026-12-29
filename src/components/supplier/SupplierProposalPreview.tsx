import { useId, useState } from 'react';
import { Check, ChevronDown, ImagePlus, Images, Star, Trash2 } from 'lucide-react';
import { MerchantImage, PanelAction, fa, faText } from '../common/MerchantUI';
import { HelpExplainer } from '../common/HelpExplainer';

interface Props {
  title: string;
  category?: string;
  price: string;
  images: string[];
  uploading: boolean;
  error: string;
  review: boolean;
  manageGallery?: () => void;
  onUpload: () => void;
  onCover: (index: number) => void;
  onRemove: (index: number) => void;
}

export function SupplierProposalPreview({ title, category, price, images, uploading, error, review, manageGallery, onUpload, onCover, onRemove }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<string>();
  const gallery = useId();
  const current = selected && images.includes(selected) ? selected : images[0];
  const open = review || expanded || uploading || !!error;
  const name = faText(title.trim()) || 'نام کالا';
  const uploadLabel = error ? 'تلاش دوباره' : images.length ? 'افزودن تصویر' : 'افزودن تصویر کالا (الزامی)';
  return (
    <aside className="proposal-preview" aria-label="پیش‌نمایش کالا">
      {!review && !images.length && !open ? (
        <button type="button" className="proposal-toggle" onClick={onUpload}>
          <ImagePlus size={20} aria-hidden />{uploadLabel}
        </button>
      ) : !review && <button type="button" className="proposal-toggle" aria-controls={gallery} aria-expanded={open}
        onClick={() => setExpanded(!expanded)} disabled={uploading || !!error}
        title={uploading ? 'در حال بارگذاری…' : error || undefined}>
        {images.length ? <MerchantImage src={images[0]} alt="" /> : <Images size={20} aria-hidden />}
        <span>{images.length ? name : 'تصویر کالا (الزامی)'}</span>
        {price && <b>{price}</b>}
        <ChevronDown size={16} aria-hidden />
      </button>}
      <div className="proposal-gallery supply-form" id={gallery}>
        <div className="supply-between">
          <div className="merchant-line">
            <h4>پیش‌نمایش کالا</h4>
            <HelpExplainer title="تصاویر محصول" text="تا ۸ تصویر JPG، PNG یا WEBP با حجم هرکدام حداکثر ۲ مگابایت انتخاب کنید. اولین عکس، تصویر شاخص است. برای تغییر آن ستارهٔ زیر عکس دلخواه را بزنید." />
          </div>
          <span className="merchant-meta">{fa(images.length)} از {fa(8)}</span>
        </div>
        {current ? <MerchantImage className="proposal-cover" src={current} alt={current === images[0] ? 'تصویر شاخص' : 'پیش‌نمایش تصویر انتخابی'} /> :
          <button type="button" className="proposal-upload" onClick={onUpload} disabled={uploading} aria-busy={uploading}
            title={uploading ? 'در حال بارگذاری…' : undefined}>
            <ImagePlus size={24} aria-hidden />
            <strong>{uploading ? 'در حال بارگذاری…' : uploadLabel}</strong>
            <span className="merchant-meta">تا ۸ تصویر، هرکدام ۲ مگابایت</span>
          </button>}
        <div className="proposal-caption">
          {category && <p className="merchant-meta">{faText(category)}</p>}
          <strong>{name}</strong>
          <p>{price || 'قیمت عمده هنوز وارد نشده است'}</p>
        </div>
        {images.length > 0 && <>
          <div className="proposal-thumbnails">
            {images.map((src, index) => {
              const number = fa(index + 1);
              return <div key={src + index}>
                <button type="button" className="group" aria-pressed={current === src}
                  onClick={() => setSelected(src)} aria-label={`نمایش تصویر ${number}`}>
                  <MerchantImage src={src} alt={`تصویر ${number}`} />
                </button>
                {!manageGallery && <>{index === 0 ? <span title="تصویر شاخص"><Check size={16} aria-hidden />شاخص</span> :
                  <button type="button" className="min-h-11 min-w-11" aria-label={`انتخاب تصویر ${number} به‌عنوان شاخص`} title="شاخص شود"
                    onClick={() => { setSelected(undefined); onCover(index); }}><Star size={16} aria-hidden /></button>}
                <button type="button" className="min-h-11 min-w-11" onClick={() => onRemove(index)} title="حذف" aria-label={`حذف تصویر ${number}`}>
                  <Trash2 size={16} aria-hidden />
                </button></>}
              </div>;
            })}
          </div>
          {manageGallery ? <PanelAction secondary onClick={manageGallery}>مدیریت تصاویر</PanelAction> : images.length < 8 && <PanelAction secondary onClick={onUpload} pending={uploading}>
            <ImagePlus aria-hidden size={20} />{uploadLabel}
          </PanelAction>}
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
    </aside>
  );
}
