import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { partnerArt, sellerJourneyArt } from '../../seo/partnerPages';
import { SellerJourneyArt } from './SellerJourneyArt';
import { animateJourney, salesStory, still, wholesaleStep } from './sellerJourneyMotion';

const reducedMotion = '(prefers-reduced-motion: reduce)';
const last = salesStory.length - 1;

export function SellerJourney({ covered = false }: { covered?: boolean }) {
  const canvas = useRef<SVGSVGElement>(null);
  const progress = useRef<SVGCircleElement>(null);
  const scene = useRef<Animation[]>([]);
  const [media, setMedia] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [visible, setVisible] = useState(false);
  const [playback, setPlayback] = useState<'play' | 'pause' | 'still' | 'end'>('still');
  const [step, setStep] = useState(0);
  const traditional = step >= wholesaleStep && step < last;
  const running = media === 'ready' && playback === 'play' && visible && !covered;

  // A cached SVG <image> may finish before React attaches the load handler.
  // Decode the same URL explicitly, including on back navigation.
  useEffect(() => {
    const atlas = new Image();
    let active = true;
    atlas.src = sellerJourneyArt;
    atlas.decode().then(
      () => { if (active) setMedia('ready'); },
      () => { if (active) setMedia('failed'); },
    );
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const svg = canvas.current;
    if (!svg || !progress.current || media !== 'ready') return;
    if (typeof svg.animate !== 'function') { setMedia('failed'); return; }
    const preference = window.matchMedia(reducedMotion);
    // The guest HTML and first client paint share a still poster. Only start
    // playback once the browser's motion preference and visibility are known.
    setPlayback(preference.matches ? 'still' : 'play');
    const animations = animateJourney(svg, progress.current);
    scene.current = animations;
    for (const track of animations) {
      track.pause();
      track.currentTime = preference.matches ? still.direct * 1000 : 0;
    }
    const stopMotion = () => {
      if (preference.matches) setPlayback('pause');
    };
    preference.addEventListener('change', stopMotion);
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
      preference.removeEventListener('change', stopMotion);
    };
  }, [media]);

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
      const next = salesStory.findIndex(cue => cue.at * 1000 > ms);
      setStep(next < 0 ? last : next - 1);
      if (next >= 0) timer = window.setTimeout(caption, Math.max(32, salesStory[next].at * 1000 - ms));
    }
    caption();
    return () => window.clearTimeout(timer);
  }, [running, step]);

  function select(bulk: boolean, start = playback === 'play' || playback === 'end') {
    const target = bulk ? wholesaleStep : 0;
    const second = start ? salesStory[target].at : bulk ? still.wholesale : still.direct;
    for (const track of scene.current) track.currentTime = second * 1000;
    setStep(target);
    setPlayback(start ? 'play' : 'still');
  }

  function toggle() {
    if (playback === 'end' || playback === 'still') select(traditional, true);
    else setPlayback(playback === 'play' ? 'pause' : 'play');
  }

  if (media === 'failed') {
    return <img className="partner-art" {...partnerArt} width="1536" height="1024" fetchPriority="high" />;
  }
  return <figure className="seller-journey" aria-label="مقایسهٔ فروش با سلرشو و خرید عمده">
    <SellerJourneyArt canvas={canvas} />
    <figcaption>
      <p className="seller-journey-line" aria-hidden="true">{salesStory[step].text}</p>
      <p className="sr-only">در سلرشو چراغ را از کاتالوگ به ویترینت اضافه می‌کنی. مشتری از تو می‌خرد و در این مثال، تأمین‌کننده چراغ را مستقیم برای او می‌فرستد. در خرید سنتی، چراغ‌ها را از عمده‌فروش می‌خری و تا زمان فروش در انبار خودت نگه می‌داری.</p>
      <div className="seller-journey-nav" role="group" aria-label="نمایش مسیر فروش">
        <button type="button" disabled={media !== 'ready'} aria-pressed={!traditional} onClick={() => select(false)}>با سلرشو</button>
        <button type="button" disabled={media !== 'ready'} aria-pressed={traditional} onClick={() => select(true)}>خرید سنتی</button>
        <button type="button" disabled={media !== 'ready'} className="seller-journey-play"
          aria-label={playback === 'end' ? 'پخش دوبارهٔ مقایسه' : playback === 'play' ? 'توقف انیمیشن' : 'پخش انیمیشن'}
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
