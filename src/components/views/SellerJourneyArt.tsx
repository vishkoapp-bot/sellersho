import React, { memo, type Ref } from 'react';
import { sellerJourneyArt } from '../../seo/partnerPages';

// Source pixels in the transparent, orthographic WebP atlas. All movement is
// relative to the 720 × 380 stage, with the pivot at each miniature's centre.
const crops = {
  shop: [0, 0, 641, 670],
  factory: [644, 0, 695, 626],
  lamp: [1344, 0, 228, 242],
  parcel: [1344, 248, 240, 181],
  clock: [1344, 432, 203, 203],
  home: [0, 672, 558, 505],
  wholesale: [560, 672, 508, 422],
  rack: [1072, 672, 508, 434],
  van: [560, 1108, 437, 274],
  coin: [1004, 1114, 138, 138],
  badge: [1146, 1114, 165, 165],
} as const;

export const SellerJourneyArt = memo(function SellerJourneyArt({ canvas }: { canvas: Ref<SVGSVGElement> }) {
  // Only one campaign hero per document. Keep fragment references identical
  // in the build-time Join tree and the application that hydrates it.
  const id = 'seller-journey-models';
  function model(kind: keyof typeof crops, width: number) {
    const rect = crops[kind];
    const height = width * rect[3] / rect[2];
    return <svg x={-width / 2} y={-height / 2} width={width} height={height} overflow="hidden" viewBox={rect.join(' ')}>
      <use href={'#' + id} />
    </svg>;
  }

  return <svg className="seller-journey-stage" viewBox="0 0 720 380" ref={canvas} aria-hidden="true" focusable="false">
    <defs>
      <image id={id} href={sellerJourneyArt} width="1584" height="1384" />
      <radialGradient id={id + '-shadow'}>
        <stop stopColor="#5a3314" stopOpacity=".45" />
        <stop offset="1" stopColor="#5a3314" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={id + '-light'}>
        <stop stopColor="#fffcc2" /><stop offset="1" stopColor="#ffba38" stopOpacity="0" />
      </radialGradient>
      <g id={id + '-rays'} fill="none" stroke="#ad5a21" strokeWidth="5" strokeLinecap="round">
        <path d="M-21 -10l-9 -12M0 -16v-18M21 -10l9 -12" />
      </g>
    </defs>

    <g data-cue="source" transform="translate(536 205)">
      {model('factory', 360)}
      <g transform="translate(-65 70)">
        <ellipse rx="39" ry="9" cy="33" fill={'url(#' + id + '-shadow)'} />
        <g data-cue="stock">{model('lamp', 66)}</g>
        <g data-cue="packed" opacity="0">{model('parcel', 91)}</g>
      </g>
    </g>

    <g data-cue="window" transform="translate(176 188)">
      {model('shop', 352)}
      <g transform="translate(7 1)">
        <ellipse data-cue="light" fill={'url(#' + id + '-light)'} rx="85" ry="83" opacity="0" />
        <g data-cue="add" fill="none" stroke="#82603e" strokeWidth="4" strokeLinecap="round" opacity="0">
          <circle r="33" strokeWidth="2.5" strokeDasharray="6 8" />
          <path d="M0 -12v24M-12 0h24" />
        </g>
        <ellipse data-cue="base" rx="50" ry="10" cy="51" fill={'url(#' + id + '-shadow)'} />
      </g>
    </g>
    <g data-cue="route" stroke="#98602f" strokeWidth="4.3" strokeLinecap="round" fill="none">
      <path d="M412 218Q351 90 278 163" strokeDasharray="5 13" />
      <path d="M298 162l-22 4 5-22" strokeLinejoin="round" />
    </g>
    <g data-cue="listing" transform="translate(183 189)">{model('lamp', 110)}</g>
    <g data-cue="order" opacity="0">
      <path d="M-60-78H60V83L45 73 30 83 15 73 0 83-15 73-30 83-45 73-60 83Z" fill="#ac764c" />
      <path d="M-60-82H60V79L45 69 30 79 15 69 0 79-15 69-30 79-45 69-60 79Z" fill="#fffdf3" />
      <path d="M-37-54h74m-45 19h45m-74 19h74" stroke="#b3bfad" strokeWidth="7" strokeLinecap="round" />
      <g transform="translate(0 26)">{model('badge', 72)}</g>
    </g>
    <g data-cue="door" opacity="0">{model('home', 336)}</g>
    <g data-cue="delivered" opacity="0">{model('parcel', 106)}</g>
    <g data-cue="received" opacity="0">{model('badge', 90)}</g>
    <g data-cue="van" opacity="0">
      <path d="M102 7h26m-16 13h23m-31 14h9" stroke="#b26e37" strokeWidth="4" strokeLinecap="round" />
      {model('van', 231)}
    </g>

    <g data-cue="broker" opacity="0">{model('wholesale', 253)}</g>
    <g data-cue="shelf" opacity="0">{model('rack', 238)}</g>
    <g data-cue="chain" opacity="0">
      <g textAnchor="middle" fill="#57351e" fontSize="26" fontWeight="800">
        <text x="605" y="350">تولیدکننده</text><text x="360" y="350">عمده‌فروش</text><text x="115" y="350">انبار تو</text>
      </g>
      <path d="M543 119Q484 45 419 102m0 0 6-21m-6 21 22-1M301 94Q248 43 198 88m0 0 5-21m-5 21 21-1"
        fill="none" stroke="#9e612e" strokeWidth="4.7" strokeLinecap="round" strokeLinejoin="round" />
    </g>
    <g data-cue="lot" opacity="0">{model('parcel', 98)}</g>
    <g data-cue="payment" opacity="0">{model('coin', 74)}</g>
    <g data-cue="boxes" opacity="0">
      {model('parcel', 131)}
      <g transform="translate(82 9)">{model('parcel', 118)}</g>
      <g transform="translate(42 -63)">{model('parcel', 119)}</g>
    </g>
    <g data-cue="time" opacity="0">
      {model('clock', 173)}
      <g stroke="#452614" strokeWidth="8" strokeLinecap="round">
        <path data-cue="hours" d="M0 0v-38" />
        <path data-cue="minutes" d="M0 0v-52" strokeWidth="5" />
      </g>
      <circle r="7" fill="#a24a1f" />
    </g>

    <g data-cue="spark" opacity="0"><use href={'#' + id + '-rays'}/></g>
    <circle data-cue="tap" opacity="0" r="36" fill="none" stroke="#fff4d6" strokeWidth="4" />
    <g data-cue="pointer" opacity="0">
      <path d="M0 5 13 65 26 48 43 70 56 60 39 38 61 34Z" fill="#18382d" stroke="#18382d" strokeWidth="7" strokeLinejoin="round"/>
      <path d="M0 0 13 60 26 43 43 65 56 55 39 33 61 29Z" fill="#fffdf4" stroke="#174538" strokeWidth="3" strokeLinejoin="round"/>
    </g>
  </svg>;
});
