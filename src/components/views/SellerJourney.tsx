import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { partnerArt, journeyModels } from '../../seo/partnerPages';
import { SellerJourneyArt } from './SellerJourneyArt';
import { animateJourney, salesStory, chapterMs } from './sellerJourneyMotion';

const reducedMotion = '(prefers-reduced-motion: reduce)';
const last = salesStory.length - 1;

function limitedDevice() {
  const device = navigator as Navigator & {deviceMemory?:number; connection?:{saveData?:boolean; effectiveType?:string}};
  return (device.hardwareConcurrency || 8) <= 2 || (device.deviceMemory || 8) <= 2 ||
    device.connection?.saveData || /^(slow-)?2g$/.test(device.connection?.effectiveType || '');
}

export function SellerJourney({ covered = false }: { covered?: boolean }) {
  const canvas = useRef<SVGSVGElement>(null);
  const progress = useRef<SVGCircleElement>(null);
  const scene = useRef<Animation[]>([]);
  const [media, setMedia] = useState<'loading' | 'poster' | 'ready' | 'failed'>('loading');
  const [requested, setRequested] = useState(false);
  const [visible, setVisible] = useState(false);
  const [playback, setPlayback] = useState<'play' | 'pause' | 'still' | 'end'>('still');
  const [step, setStep] = useState(0);

  const running = media === 'ready' && playback === 'play' && visible && !covered;

  // The prerendered frame is complete without the remaining scenes. Decode
  // them once JS is available so seeking never shows a partially loaded sale.
  useEffect(() => {
    if (!requested && limitedDevice()) {
      setMedia('poster');
      return;
    }
    let active = true;
    async function preload(src: string) {
      const model = new Image();
      model.src = src;
      await model.decode();
    }
    Promise.all(Object.values(journeyModels).map(preload)).then(
      () => { if (active) setMedia('ready'); },
      () => { if (active) setMedia('failed'); },
    );
    return () => { active = false; };
  }, [requested]);

  useEffect(() => {
    const svg = canvas.current;
    if (!svg || !progress.current || media !== 'ready') return;
    if (typeof svg.animate !== 'function') { setMedia('failed'); return; }
    const preference = window.matchMedia(reducedMotion);
    // The guest HTML and first client paint share a still poster. Only start
    // playback once the browser's motion preference and visibility are known.
    const still = !requested && preference.matches;
    setPlayback(still ? 'still' : 'play');
    setStep(still ? last : 0);
    const animations = animateJourney(svg, progress.current);
    scene.current = animations;
    for (const track of animations) {
      track.pause();
      track.currentTime = still ? last * chapterMs + 1100 : 0;
    }
    const stopMotion = () => {
      if (preference.matches) setPlayback('pause');
    };
    preference.addEventListener?.('change', stopMotion);
    let inView = !('IntersectionObserver' in window);
    const update = () => setVisible(inView && !document.hidden);
    const observer = inView ? null : new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      update();
    });
    observer?.observe(svg);
    document.addEventListener('visibilitychange', update);
    update();
    return () => {
      for (const track of animations) track.cancel();
      scene.current = [];
      observer?.disconnect();
      document.removeEventListener('visibilitychange', update);
      preference.removeEventListener?.('change', stopMotion);
    };
  }, [media, requested]);

  useEffect(() => {
    if (!running) return;
    const tracks = scene.current;
    const [clock] = tracks;
    for (const track of tracks) track.play();
    clock.onfinish = () => { setStep(last); setPlayback('end'); };
    return () => {
      clock.onfinish = null;
      for (const track of tracks) track.pause();
    };
  }, [running]);

  // Read the animation clock at caption boundaries, including after a seek.
  useEffect(() => {
    if (!running) return;
    let timer: number;
    function caption() {
      const ms = Number(scene.current[0].currentTime);
      const index = Math.min(last, Math.max(0, Math.floor(ms / chapterMs)));
      setStep(index);
      if (index < last) timer = window.setTimeout(caption, Math.max(32, (index+1)*chapterMs - ms));
    }
    caption();
    return () => window.clearTimeout(timer);
  }, [running, step]);

  function select(index: number, play = false) {
    for (const track of scene.current) track.currentTime = index * chapterMs + (play ? 0 : 1220);
    setStep(index);
    setPlayback(play ? 'play' : 'pause');
  }

  function toggle() {
    if (media === 'poster') {
      setMedia('loading');
      setRequested(true);
      return;
    }
    if (playback === 'end' || playback === 'still') select(0, true);
    else setPlayback(playback === 'play' ? 'pause' : 'play');
  }

  return <figure className="seller-journey" aria-label="مثال آموزشی فروش چراغ مطالعه">
    {media === 'failed' ? <img className="partner-art seller-journey-fallback" {...partnerArt} width="1536" height="1024" /> :
      <SellerJourneyArt canvas={canvas} ready={media === 'ready'} />}
    <figcaption>
      <div className="story-type">مثال آموزشی <span aria-hidden="true">/</span> چراغ مطالعه</div>
      <p className="seller-journey-line" aria-hidden="true">{media === 'failed' ? 'از انتخاب کالا تا ارسال سفارش' : salesStory[step]}</p>
      <p className="seller-journey-example">فروش ۱٬۲۰۰٬۰۰۰ تومان · سود ناخالص ۲۰۰٬۰۰۰ تومان</p>
      <p className="sr-only">چراغ رو از کاتالوگ به ویترینت اضافه می‌کنی. قیمت پایه یک میلیون تومانه و تأمین‌کننده بسته رو می‌فرسته.</p>
      <div className="seller-journey-nav" role="group" aria-label="نمایش مراحل فروش" hidden={media === 'failed'}>
        {salesStory.map((chapter,index) => <button type="button" key={chapter} disabled={media !== 'ready'}
          aria-label={chapter} aria-pressed={index === step} onClick={() => select(index)} />)}
        <button type="button" disabled={media === 'loading' || media === 'failed'} className="seller-journey-play"
          aria-label={playback === 'end' ? 'پخش دوبارهٔ مسیر فروش' : playback === 'play' ? 'توقف انیمیشن' : 'پخش انیمیشن'}
          onClick={toggle}>
          <svg className="seller-journey-ring" viewBox="0 0 36 36" aria-hidden="true">
            <circle r="16" cx="18" cy="18" opacity=".25" />
            <circle ref={progress} r="16" cx="18" cy="18" pathLength="100" strokeDasharray="100" strokeDashoffset="100" />
          </svg>
          {playback === 'end' ? <RotateCcw /> : playback === 'play' ? <Pause /> : <Play />}
        </button>
      </div>
    </figcaption>
  </figure>;
}
