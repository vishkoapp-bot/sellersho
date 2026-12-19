import { useEffect, useRef, useState } from 'react';
import { Monitor, Smartphone } from 'lucide-react';
import type { HomepageSection } from '../../services/homepageApi';
import { toPersianDigits } from '../../utils/formatters';

export function AdminHomepagePreview({ sections, editing }: { sections: HomepageSection[]; editing?: HomepageSection }) {
  const [device, setDevice] = useState<'mobile' | 'desktop'>('mobile');
  const [available, setAvailable] = useState(0);
  const [ready, setReady] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const bounds = useRef<HTMLDivElement>(null);
  const width = device === 'mobile' ? 390 : 1120;
  const height = device === 'mobile' ? 700 : 800;
  const scale = Math.min(1, (available || width) / width);
  const focusSection = editing?.isActive ? editing.id : null;

  useEffect(() => {
    const element = bounds.current;
    if (!element) return;
    const observer = new ResizeObserver(entries => setAvailable(entries[0].contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source === frame.current?.contentWindow && event.origin === location.origin && event.data?.type === 'sellersho:homepage-preview-ready') setReady(true);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, []);

  useEffect(() => {
    if (ready) frame.current?.contentWindow?.postMessage({ type: 'sellersho:homepage-draft', sections, focusSection }, location.origin);
  }, [sections, ready, focusSection]);

  return <aside aria-label="پیش‌نمایش صفحهٔ اصلی" className="min-w-0 self-start rounded-xl border border-brand-border bg-white p-2.5 lg:sticky lg:top-20">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
      <div role="group" aria-label="اندازهٔ پیش‌نمایش" className="flex gap-1">
        {(['mobile', 'desktop'] as const).map(mode => {
          const Icon = mode === 'mobile' ? Smartphone : Monitor;
          return <button key={mode} type="button" aria-pressed={device === mode} onClick={() => setDevice(mode)}
            className={`inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-bold ${device === mode ? 'bg-brand-soft text-brand-deep' : 'text-slate-600 hover:bg-brand-bg'}`}>
            <Icon size={16} aria-hidden="true" /> {mode === 'mobile' ? 'موبایل' : 'دسکتاپ'}
          </button>;
        })}
      </div>
      <p className="text-xs text-slate-600">{toPersianDigits(width)} پیکسل</p>
      {editing?.isActive && ready && <button type="button" className="min-h-11 rounded-md px-2 text-xs font-bold text-brand-deep hover:bg-brand-bg"
        onClick={() => frame.current?.contentWindow?.postMessage({ type: 'sellersho:homepage-jump', id: editing.id }, location.origin)}>برو به بخش</button>}
    </div>
    {editing && <p className="mb-2 px-1 text-xs text-slate-600">{editing.isActive ? 'در حال مشاهدهٔ پیش‌نویس' : 'این بخش در پیش‌نمایش پنهان است.'}</p>}
    <div ref={bounds} className="min-w-0 rounded-lg bg-brand-bg" dir="ltr">
      <div className="relative mx-auto overflow-hidden rounded-lg border border-brand-border" style={{ width: width * scale, height: height * scale }}>
        <iframe ref={frame} title="پیش‌نمایش فروشگاه سلرشو" src="/?homepagePreview=1"
          className="absolute left-0 top-0 origin-top-left border-0 bg-white" style={{ width, height, transform: `scale(${scale})` }} />
      </div>
    </div>
  </aside>;
}
