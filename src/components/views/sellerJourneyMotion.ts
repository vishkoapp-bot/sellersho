// Seconds, x/y on the stage, relative scale, angle, opacity. Each child
// inherits its parent's local coordinates. Hold the last pose between shots.
type Pose = [second: number, x: number, y: number, scale?: number, turn?: number, opacity?: number];
const dispatch = 7.4;
const bulk = 12.2;
const recap = 20.8;
const end = 22;
export const salesStory = [
  { at: 0, text: 'چراغ را از کاتالوگ به ویترینت اضافه می‌کنی.' },
  { at: 3.9, text: 'مشتری چراغ را از فروشگاه تو می‌خرد.' },
  { at: dispatch, text: 'تأمین‌کننده بسته را مستقیم به مشتری می‌رساند.' },
  { at: bulk, text: 'قبل از فروش، از عمده‌فروش خرید می‌کنی.' },
  { at: 16.8, text: 'تا پیدا شدن مشتری، کالا را انبار می‌کنی.' },
  { at: recap, text: 'با سلرشو، بدون خرید عمده می‌فروشی.' },
];

export const wholesaleStep = salesStory.findIndex(cue => cue.at === bulk);
export const still = { direct: 3.78, wholesale: 16.2 };

// A parabolic arc carries the catalogue image onto the phone's shelf.
function toWindow(): Pose[] {
  return Array.from({ length: 19 }, (_, i) => {
    const t = i / 18;
    return [1.1 + 1.62 * t, 471 - 288 * t, 275 - 86 * t - 500 * t * (1 - t),
      .6 + .4 * t + .22 * Math.sin(Math.PI * t), 11 * Math.sin(2 * Math.PI * t)];
  });
}

const tracks: Record<string, Pose[]> = {
  source: [
    [0,536,205], [bulk,536,205], [12.95,605,196,.63],
    [16.8,605,196,.63], [17.36,775,196,.42,0,0],
    [recap,707,220,.61,0,0], [21.64,536,205],
  ],
  stock: [
    [0,0,0], [.98,0,0], [1.12,0,3,.89], [1.31,0,0],
    [7.6,0,0], [8,0,9,.6,0,0], [12.52,0,9,.6,0,0], [12.95,0,0],
  ],
  packed: [[7.72,0,19,.4,0,0], [8.14,0,6,1.08], [8.31,0,8], [8.87,0,8], [9.12,0,10,.6,0,0]],
  window: [
    [0,176,188], [5,176,188], [5.14,176,191,.975], [5.4,176,188],
    [dispatch,176,188], [8.04,-99,203,.79,-6,0], [recap,-90,205,.81,-6,0], [21.6,176,188],
  ],
  route: [[0,0,0], [1.11,0,0], [1.9,0,0,1,0,0], [3.15,0,0,1,0,0], [3.7,0,0], [4.06,0,0], [4.5,0,0,1,0,0], [21.3,0,0,1,0,0], [end,0,0]],
  add: [[0,0,0], [1.74,0,0], [2.28,0,0,.7,0,0]],
  base: [[0,0,0,1,0,0], [2.29,0,0,1,0,0], [2.75,0,0]],
  // Only the listing travels. The original lamp stays on the loading belt.
  listing: [
    [1.08,471,275,.6,0,0], ...toWindow(), [2.87,183,181,1.01,2], [3.05,183,189],
    [5,183,189], [5.14,183,192,.975], [5.4,183,189],
    [dispatch,183,189], [8.04,-94,204,.79,-6,0], [recap,-85,206,.81,-6,0], [21.6,183,189],
  ],
  light: [[2.66,0,0,1,0,0], [2.99,0,0], [3.7,0,0,1,0,.48], [5.28,0,0,1,0,.48], [5.56,0,0], [6.8,0,0,1,0,.48]],
  tap: [
    [1.03,470,272,.1,0,0], [1.12,470,272,.6], [1.52,470,272,1.55,0,0],
    [5.05,184,284,.1,0,0], [5.16,184,284,.7], [5.54,184,284,1.66,0,0],
  ],
  pointer: [
    [.25,588,304,.95,17,0], [.89,470,272,.93], [1.09,470,272,.75],
    [1.26,470,272,.93], [1.7,513,319,.83,6,0],
    [4.1,325,296,1,11,0], [4.88,184,284], [5.11,184,284,.82],
    [5.26,184,284], [5.66,208,318,1,-7,0],
  ],
  order: [
    [5.18,249,258,.2,-8,0], [5.76,346,180,.96,12], [6.04,343,191,.87,7],
    [7.36,343,191,.87,7], [7.93,273,213,.38,-8,0],
  ],
  spark: [
    [2.8,257,159,.3,54,0], [3.12,266,155,1,54], [3.71,277,149,1.1,54,0],
    [5.64,362,123,.35,14,0], [5.97,362,111,1,14], [6.9,362,106,1.1,14,0],
    [11.03,244,139,.25,0,0], [11.39,244,131], [12.04,244,126,1.09,0,0],
  ],
  door: [[7.62,144,238,.67,0,0], [8.33,169,210], [bulk,169,210], [12.8,82,233,.69,0,0]],
  van: [
    [8.45,534,282,.36,0,0], [9.12,461,296,.91,-2], [9.56,403,299,1,1],
    [10.33,299,300,1,-3], [10.57,306,297], [10.91,306,297], [12.15,-158,299,1,2],
  ],
  delivered: [[10.58,267,293,.32,0,0], [10.86,205,269,.86,-9], [11.12,200,307], [bulk,200,307], [12.64,109,314,.65,0,0]],
  received: [[10.97,244,232,.28,-15,0], [11.34,244,176,1.12,5], [11.51,244,181], [bulk,244,181], [12.57,173,196,.39,0,0]],

  // The indirect route inserts a wholesaler. Cash goes out before stock comes in.
  broker: [[12.2,361,240,.3,0,0], [12.94,360,196], [16.8,360,196], [17.36,584,208,.72,0,0]],
  shelf: [[12.47,47,218,.65,0,0], [13.08,115,192], [16.8,115,192], [17.56,234,184,1.65], [recap,234,184,1.65], [21.4,377,221,.91,0,0]],
  chain: [[12.9,0,8,1,0,0], [13.3,0,0], [16.74,0,0], [17,0,8,1,0,0]],
  payment: [
    [13.44,124,224,.29,0,0], [13.95,181,248,.93,21], [14.46,308,237,.82,80], [14.68,338,214,.34,99,0],
  ],
  lot: [
    [13.02,566,233,.33,0,0], [13.45,527,131,.73,12], [13.82,478,77,.86,-4],
    [14.22,393,143,.47,-7,0], [14.55,315,159,.47,0,0],
    [15.03,280,84,.72,9], [15.52,218,71,.83,-10], [16,133,145,.55,0,0],
  ],
  boxes: [
    [17.01,476,198,.6,0,0], [17.64,447,292,1.19], [17.77,447,285,1.19], [17.93,447,292,1.19],
    [recap,447,292,1.19], [21.4,582,320,.47,0,0],
  ],
  time: [[17.59,501,191,.37,-12,0], [18.02,501,93,1.05,6], [18.23,501,101], [recap,501,101], [21.35,576,165,.32,19,0]],
  minutes: [[17.6,0,0,1,15], [20.7,0,0,1,765]],
  hours: [[17.6,0,0,1,115], [20.7,0,0,1,177.5]],
};

const ease = 'cubic-bezier(.36,0,.21,1)';
const continuous = new Set(['listing', 'lot', 'van', 'hours', 'minutes']);

// A single document timeline keeps the scene seekable, including on resume.
// No React renders or geometry measurements per frame.
export function animateJourney(svg: SVGSVGElement, progress: SVGCircleElement) {
  const timing = { duration: end * 1000, fill: 'both' } as const;
  const layers = Array.from(svg.querySelectorAll<SVGElement>('[data-cue]'), node => {
    const name = node.dataset.cue!;
    const poses = tracks[name];
    const frames = poses.map(([second, x, y, scale = 1, angle = 0, opacity = 1]) => ({
      offset: second / end,
      transform: `translate(${x}px,${y}px) rotate(${angle}deg) scale(${scale})`,
      opacity,
      easing: continuous.has(name) && second !== recap && second !== dispatch ? 'linear' : ease,
    }));
    // Explicit endpoints prevent interpolation from/to the static poster.
    if (frames[0].offset > 0) frames.unshift({ ...frames[0], offset: 0 });
    if (frames.at(-1)!.offset < 1) frames.push({ ...frames.at(-1)!, offset: 1 });
    return node.animate(frames, timing);
  });
  return [...layers, progress.animate({ strokeDashoffset: [100, 0] }, timing)];
}
