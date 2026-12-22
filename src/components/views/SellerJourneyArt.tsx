import React, { memo, type Ref } from 'react';
import { journeyModels } from '../../seo/partnerPages';

// Use the actual dimensions of each rendered model to preserve the original
// camera projections. Only four models are visible on the initial poster.
const dimensions = {
  shop: [641, 670], factory: [695, 626], lamp: [228, 242], parcel: [240, 181],
  clock: [203, 203], home: [558, 505], van: [437, 274], badge: [165, 165],
} as const;

function model(kind: keyof typeof journeyModels, width: number, x = 0, y = 0) {
  const [w,h] = dimensions[kind];
  const height = width * h / w;
  return <image href={journeyModels[kind]} x={x-width/2} y={y-height/2} width={width} height={height}/>;
}

export const SellerJourneyArt = memo(function SellerJourneyArt({ canvas, ready }: {
  canvas: Ref<SVGSVGElement>;
  ready: boolean;
}) {
  return <svg className="seller-journey-stage" viewBox="0 0 720 442" ref={canvas} aria-hidden="true" focusable="false"
    textAnchor="middle" fontWeight="700" fontSize="24" fill="#153b31" direction="rtl">
    <defs>
      <radialGradient id="studio-shadow">
        <stop stopColor="#874821" stopOpacity=".22"/><stop offset="1" stopColor="#874821" stopOpacity="0"/>
      </radialGradient>
    </defs>
    <g data-cue="route" opacity="0" fill="none" stroke="#84582f" strokeWidth="4" strokeDasharray="5 12" strokeLinecap="round">
      <path d="M445 90C490 90 516 109 530 149 M505 350H197" />
    </g>
    <g data-cue="shop" transform="translate(301 213)">
      <ellipse cx="0" cy="176" rx="275" ry="47" fill="url(#studio-shadow)"/>
      {model('shop',400)}
    </g>
    <g data-cue="listing" transform="translate(546 185) rotate(5)">
      <rect x="-96" y="-136" width="192" height="296" rx="19" fill="#b69264" opacity=".23" />
      <rect x="-96" y="-142" width="192" height="296" rx="19" fill="#fffdf7" stroke="#d4c5ab" strokeWidth="2" />
      <text y="-100">کاتالوگ</text>
      <rect x="-78" y="-83" width="156" height="124" rx="11" fill="#faefe0" stroke="#166148" strokeWidth="3" />
      <circle cx="-65" cy="-70" r="17" fill="#14503e"/>
      <path d="M-72-70l5 5 9-11" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round"/>
      <text y="26" fontSize="21">چراغ مطالعه</text>
      {model('clock',78,0,94)}
    </g>
    <g data-cue="lamp" transform="translate(550 142) rotate(5)">{model('lamp',79)}</g>
    <g data-cue="added" opacity="0">
      <rect x="-112" y="-65" width="224" height="130" rx="18" fill="#fffdf7" stroke="#d4c5ab" strokeWidth="2" />
      <circle cy="-20" r="23" fill="#14503e" />
      <path d="M-10-19l7 7 13-16" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
      <text y="37" fontSize="23">در ویترین تو</text>
    </g>
    <g data-cue="pricing" opacity="0">
      <rect x="-132" y="-121" width="264" height="242" rx="22" fill="#fffdf7" stroke="#d4c5ab" strokeWidth="2"/>
      <text y="-72" fontSize="22">درصد سود من</text><text y="-12" fontSize="46">۲۰٪</text>
      <path d="M-93 20H93" stroke="#d2dbd0" strokeWidth="9" strokeLinecap="round"/>
      <path d="M-8 20H93" stroke="#20634e" strokeWidth="9" strokeLinecap="round"/>
      <circle cx="-8" cy="20" r="13" fill="#fff" stroke="#20634e" strokeWidth="4"/>
      <text y="84" fontSize="26">۱٬۲۰۰٬۰۰۰ تومان</text>
    </g>
    <g data-cue="receipt" opacity="0">
      <rect x="-115" y="-91" width="230" height="182" rx="21" fill="#fffdf7" stroke="#d4c5ab" strokeWidth="2"/>
      {ready && model('badge',69,0,-44)}
      <text y="21">خرید انجام شد</text><text y="60" fontSize="22">یک چراغ مطالعه</text>
    </g>
    <g data-cue="factory" opacity="0">{ready && model('factory',278)}</g>
    <g data-cue="home" opacity="0">{ready && model('home',252)}</g>
    <g data-cue="parcel" transform="translate(100 343) rotate(-5)">{model('parcel',181)}</g>
    <g data-cue="van" opacity="0">{ready && model('van',187)}</g>
    <g data-cue="delivered" opacity="0">{ready && model('badge',68)}</g>
    <g data-cue="cursor" opacity="0">
      <path d="M0 0L16 57 28 41 45 60 56 50 39 32 59 25Z" fill="#123d30" stroke="white" strokeWidth="4" strokeLinejoin="round"/>
    </g>
    <g data-cue="result" opacity="0">
      <rect x="-305" y="-56" width="610" height="114" rx="18" fill="#fffdf7" stroke="#d5c6ac" strokeWidth="2" />
      <text x="202" y="-14" fontSize="22">قیمت پایه</text>
      <text y="-14" fontSize="22">فروش</text>
      <text x="-202" y="-14" fontSize="22" fill="#915023">سود ناخالص</text>
      <text x="202" y="29" fontSize="27">۱٬۰۰۰٬۰۰۰</text>
      <text y="29" fontSize="27">۱٬۲۰۰٬۰۰۰</text>
      <text x="-202" y="29" fontSize="27" fill="#915023">۲۰۰٬۰۰۰</text>
    </g>
  </svg>;
});
