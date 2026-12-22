export const salesStory = [
  'محصولت رو انتخاب کن',
  'محصول وارد ویترینت می‌شه',
  'قیمت فروشت رو مشخص کن',
  'مشتری از تو خرید می‌کنه',
  'سفارش مستقیم ارسال می‌شه',
  'سهم نمونهٔ فروشنده مشخص می‌شه',
] as const;

export const chapterMs = 3000;
export const duration = chapterMs * salesStory.length;

// Each track moves a whole object on the stage. The coordinates are in SVG
// units, so the desktop and mobile compositions follow the same keyframes.
type Key = [second: number, x: number, y: number, scale?: number, alpha?: number, rotation?: number];
const placeInStore = new Set(['shop','listing','lamp','cursor','parcel']);
const tracks: Record<string, Key[]> = {
  shop: [[0,301,213],[2.2,301,213],[3.1,283,205,1.05],[7.4,283,205,1.05],[8.2,354,110,.46],[11.9,354,110,.46],[12.65,356,134,.53]],
  listing: [[0,546,185,1,1,5],[1.7,546,178,1,1,5],[2,546,181,.98,1,5],[2.28,546,178,1,1,5],[2.6,546,178,1,1,5],[3.1,591,200,.93,0,7]],
  lamp: [[0,550,142,1,1,5],[1.7,550,135,1,1,5],[2,550,138,.96,1,5],[2.35,550,116,1.2],[2.7,431,88,1.25],[3.1,275,193,1.44],[3.35,275,197,1.4],[7.4,275,197,1.4],[8.2,351,106,.61],[11.9,351,106,.61],[12.65,352,130,.7]],
  cursor: [[0,708,310,1,0],[1.6,582,165,1,1],[2,582,165,.87],[2.3,582,165,1],[2.6,612,203,1,0],[5.9,179,376,1,0],[6.58,288,305],[6.8,288,305,.85],[7,288,305],[7.32,293,334,1,0]],
  parcel: [[0,100,343,1,1,-5],[2.2,100,343,1,1,-5],[3.2,93,341,.95,1,-5],[7.35,93,341,.95,1,-5],[8,46,365,.8,0,-5],[8.42,583,227,.5,0],[8.93,519,318,.64],[9.43,466,336,.64],[9.66,441,346,.53,0]],
  added: [[0,547,192,.94,0],[3.48,547,192,.94,0],[4.12,547,192,1,1],[5.7,547,192],[6,575,190,.94,0]],
  pricing: [[0,580,215,.87,0],[2.92,580,215,.87,0],[3.45,546,195,1,1],[5.8,546,195],[6.22,560,171,.94,0]],
  receipt: [[0,540,202,.85,0],[6.76,540,202,.85,0],[7.14,540,175,1.04],[7.35,540,175],[7.74,540,175],[8.18,562,151,.91,0]],
  factory: [[0,656,315,.78,0],[7.79,656,315,.78,0],[8.53,565,254,1],[11.88,565,254],[12.65,566,176,.86]],
  home: [[0,51,296,.8,0],[7.87,51,296,.8,0],[8.59,139,266,1],[11.88,139,266],[12.65,149,180,.87]],
  route: [[0,0,0,1,0],[8.28,0,0,1,0],[8.81,0,0],[11.86,0,0],[12.26,0,0,1,0]],
  van: [[0,499,350,.8,0],[9.15,499,350,.8,0],[9.65,476,350],[10.93,241,354],[11.08,232,352],[11.89,232,352],[12.57,197,226,.64]],
  delivered: [[0,135,167,.5,0],[11,135,167,.5,0],[11.38,135,152,1.1],[11.57,135,152,1],[12.02,135,152],[12.52,132,98,.7]],
  result: [[0,360,391,.95,0],[12,360,391,.95,0],[12.65,360,341]],
};

function timeline(cue: string, frames: Key[]): Key[] {
  if (cue === 'added') return frames;
  // Give the existing transfer its own chapter before pricing. Later
  // objects keep their timing relative to the order and shipping chapters.
  return frames.map(([second, ...pose]) => {
    if (placeInStore.has(cue) && second < 4) return [second >= 2.2 ? second + 1.05 : second, ...pose];
    return [second === 0 ? 0 : second + 3, ...pose];
  });
}

function keyframe([s,x,y,scale=1,opacity=1,angle=0]: Key) {
  return { offset: s*1000/duration, transform: 'translate(' + x + 'px,' + y + 'px) rotate(' + angle + 'deg) scale(' + scale + ')',
    opacity, easing:'cubic-bezier(.34,.05,.18,1)' };
}

export function animateJourney(stage: SVGSVGElement, progress: SVGCircleElement) {
  const options = { duration, fill: 'both' as const };
  const animations = [progress.animate([{ strokeDashoffset: '100' }, { strokeDashoffset: '0' }], options)];
  for (const node of stage.querySelectorAll<SVGGElement>('[data-cue]')) {
    const cue = node.dataset.cue!;
    const frames = timeline(cue, tracks[cue]);
    // Explicit last frame prevents automatic interpolation to the poster.
    const end: Key = [...frames[frames.length-1]];
    end[0] = duration / 1000;
    animations.push(node.animate([...frames,end].map(keyframe), options));
  }
  return animations;
}
