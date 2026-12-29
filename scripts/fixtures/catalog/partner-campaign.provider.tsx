import './composed.provider';

// Test-only backend for the visible clock, edit conflicts and sign-up deltas.
const fetchFixture = window.fetch.bind(window);
const params = new URLSearchParams(location.search);
const scenario = params.get('launch');
const key = 'fixture:launch';
const elapsedKey = 'fixture:launch:elapsed';
// All tabs in a test share the same simulated Tehran day, just like the server.
if (scenario === 'late') localStorage.setItem(elapsedKey, '5');
const settings = () => JSON.parse(localStorage.getItem(key) || '{"durationDays":10,"revision":1}');
let readAttempts = 0;
let productAttempts = 0;
const requests = {wishlistReads:0, events:[] as unknown[], leads:[] as unknown[], adminReads:[] as string[]};
let leadStatus = 'new';
Object.assign(window, {partnerTest:requests});
window.fetch = async (input, options) => {
  const { pathname } = new URL(String(input), location.href);
  if (pathname === '/api/v1/wishlist' && (!options?.method || options.method === 'GET')) {
    requests.wishlistReads++;
    return Response.json({wishlist:[]});
  }
  if (pathname === '/api/v1/admin/banners/upload-image' && options?.method === 'POST') {
    if (!(options.body instanceof FormData) || !options.body.has('image')) return Response.json({}, {status:400});
    return Response.json({imageUrl:'/static/uploads/banners/selersho-editorial-digital-v1.webp'});
  }
  if (pathname === '/api/v1/public/partner-campaign/events') {
    requests.events.push(JSON.parse(String(options?.body)));
    return Response.json({success:true});
  }
  if (pathname === '/api/v1/public/partner-campaign/leads') {
    requests.leads.push(JSON.parse(String(options?.body)));
    if (scenario === 'lead-retry' && requests.leads.length === 1) return Response.json({}, {status:503});
    return Response.json({success:true});
  }
  if (pathname === '/api/v1/public/partner-products') {
    if (scenario === 'retry-products' && !productAttempts++) return Response.json({}, {status:503});
    if (scenario === 'paged-products') return Response.json({products: Array.from({length:8},(_,index)=>({
      id:'lamp-'+index,title:'چراغ مطالعه '+index,categorySlug:'home-'+index,categoryTitle:'خانه '+index,
      nicheIds:[['niche-smartwatch','niche-powerbank','niche-audio','niche-gold','niche-leather','niche-appliances','niche-beauty','niche-culture'][index]],
      inStock:true,imageUrl:'/static/uploads/products/lamp.webp',
    }))});
    return Response.json({products: scenario === 'no-products' ? [] : [
      {id:'drp32-speaker', nicheIds:['niche-audio'],nicheTitles:['صوتی'], title:'اسپیکر بلوتوثی',categorySlug:'digital',categoryTitle:'دیجیتال',inStock:true,imageUrl:'/static/uploads/products/speaker.webp'},
      {id:'lamp',nicheIds:['niche-appliances'],nicheTitles:['لوازم خانه'],title:'چراغ مطالعه',categorySlug:'home',categoryTitle:'خانه',inStock:true,imageUrl:'/static/uploads/products/lamp.webp'},
    ]});
  }
  if (pathname.startsWith('/api/v1/admin/partner-campaign/')) {
    if (!new Headers(options?.headers).has('Authorization')) return Response.json({}, {status:403});
    requests.adminReads.push(String(input));
    if (pathname.endsWith('/funnel')) {
      const stages = (events:string[]) => events.map((event,i)=>({event,count:20-i,previous:i?21-i:0,progressed:i?18-i:0}));
      return Response.json({
        general:stages(['landing_view','role_selected']),
        seller:stages(['landing_view','cta_clicked','signup_started','otp_verified','store_created','first_product_added','first_order_paid']),
        supplier:stages(['landing_view','signup_started','otp_verified','signup_completed','first_product_submitted','first_product_approved']),
      });
    }
    if (scenario==='lead-error' && requests.adminReads.length===1) return Response.json({}, {status:503});
    const id = 'f05c2ebd-3ff5-453c-894c-521fc1f13203';
    if (options?.method==='PATCH') {
      const change = JSON.parse(String(options.body));
      if (change.id!==id || !['new','contacted','closed'].includes(change.status)) return Response.json({}, {status:400});
      leadStatus = change.status;
      return Response.json({success:true});
    }
    const status = new URL(String(input),location.href).searchParams.get('status');
    const sample = {id,role:'supplier',mobile:'09120000000',businessName:'کارگاه بهار',page:'/become-supplier',
      createdAt:'2026-12-19T07:00:00Z',consentedAt:'2026-12-19T07:00:00Z',updatedAt:'2026-12-19T07:00:00Z',
      utmSource:'ig',utmMedium:'story',utmCampaign:'new',utmContent:'',status:leadStatus};
    const leads = status && status!==leadStatus ? [] : [sample];
    return Response.json({leads,total:leads.length});
  }
  const admin = pathname === '/api/v1/admin/settings/partner-campaign';
  if (!admin && pathname !== '/api/v1/public/partner-campaign') return fetchFixture(input, options);
  if (new Headers(options?.headers).has('Authorization') !== admin) return Response.json({}, { status: 403 });
  if (scenario === 'retry' && !readAttempts++) return Response.json({}, { status: 503 });
  let state = settings();
  if (options?.method === 'PUT') {
    const body = JSON.parse(String(options.body));
    if (!admin || !['durationDays,revision','content,durationDays,revision','draft,durationDays,revision'].includes(Object.keys(body).sort().join(','))) return Response.json({}, { status: 400 });
    if (state.revision !== body.revision) return Response.json({}, { status: 409 });
    state = { ...state, ...body, revision: state.revision + 1 };
    if (body.content) delete state.draft;
    localStorage.setItem(key, JSON.stringify(state));
  }
  const endsAt = Date.parse('2026-12-18T20:30:00Z') + state.durationDays * 86400000;
  const expiring = scenario === 'expiring';
  const elapsed = expiring && readAttempts++ > 0;
  if (elapsed) await new Promise(resolve => setTimeout(resolve, 800));
  const closed = elapsed || ['upcoming','ended'].includes(scenario || '') || state.durationDays<=Number(localStorage.getItem(elapsedKey));
  const content=state.content || {title:'دورهٔ شروع',about:'', supportPhone:'', supplierCommission:'',supplierSettlement:'',
    sellerBenefits:scenario==='no-offer' ? []:['آموزش انتخاب کالا'], supplierBenefits:['no-offer','seller-only'].includes(scenario || '')?[]:['راهنمای درج کالا']};
  return Response.json({
    ...(admin ? state : {}),
    serverNow: expiring ? new Date(endsAt + (elapsed ? 900 : -1500)).toISOString() : scenario === 'ended' ? '2027-02-14T02:00:00Z' : scenario === 'upcoming'
      ? '2026-12-17T02:00:00Z' : new Date(Date.parse('2026-12-19T02:00:00Z') + Number(localStorage.getItem(elapsedKey))*86400000).toISOString(),
    sellerState: scenario === 'upcoming' ? 'upcoming' : scenario === 'empty' ? 'full' : elapsed || scenario === 'ended' || state.durationDays<=Number(localStorage.getItem(elapsedKey)) ? 'ended':'active',
    supplierState: scenario === 'upcoming' ? 'upcoming' : elapsed || scenario === 'ended' || state.durationDays<=Number(localStorage.getItem(elapsedKey)) ? 'ended':'active',
    content:admin ? content : {...content, title:closed?'':content.title, sellerBenefits:closed || scenario==='empty'?[]:content.sellerBenefits,
      supplierBenefits:closed?[]:content.supplierBenefits},
    startedAt: '2026-12-19T02:00:00Z',
    endsAt: new Date(endsAt).toISOString(),
    daysRemaining: elapsed || scenario === 'ended' ? 0 : expiring ? 1 : Math.max(0, state.durationDays - Number(localStorage.getItem(elapsedKey))),
    sellerRemaining: scenario === 'empty' ? 0 : 49965, supplierRemaining: 9865,
    sellerUnits: 35, supplierUnits: 135,
  });
};
