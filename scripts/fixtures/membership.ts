export const plans = [
  {id: 'base',name: 'پایه',price: 0,productLimit: 100,maxStores: 1,allowedCustomDomains: 0,nicheLimit: 4,durationLabel: 'رایگان',billingPeriod: 'free',durationDays: 1,sortOrder: 0,features: [],updatedAt: '2026-12-01T00:00:00Z',isActive: true},
  {id: 'bronze',name: 'برنز',price: 199000,productLimit: 200,maxStores: 1,allowedCustomDomains: 1,nicheLimit: 6,durationLabel: 'ماهانه',billingPeriod: 'month',durationDays: 30,sortOrder: 10,features: [],updatedAt: '2026-12-01T00:00:00Z',isActive: true},
  {id: 'silver',name: 'نقره‌ای',price: 499000,productLimit: 400,maxStores: 2,allowedCustomDomains: 1,nicheLimit: 10,durationLabel: 'ماهانه',billingPeriod: 'month',durationDays: 30,sortOrder: 20,features: [],updatedAt: '2026-12-01T00:00:00Z',isActive: true},
  {id: 'gold',name: 'طلایی',price: 975000,productLimit: 1000,maxStores: 3,allowedCustomDomains: 2,nicheLimit: 15,durationLabel: 'ماهانه',billingPeriod: 'month',durationDays: 30,sortOrder: 30,features: [],updatedAt: '2026-12-01T00:00:00Z',isActive: true},
  {id: 'platinum',name: 'پلاتینیوم',price: 14900000,productLimit: 0,maxStores: 10,allowedCustomDomains: 10,nicheLimit: 0,durationLabel: 'سالانه',billingPeriod: 'year',durationDays: 365,sortOrder: 40,features: [],updatedAt: '2026-12-01T00:00:00Z',isActive: true},
];


type Badge = { platformVerified: boolean; status: string; domain: string; enamadId: string; code: string; revision: number };
export function membershipResponses() {
  const localPlans = structuredClone(plans);
  const domain = 'shop.example.com';
  const base: Badge = { platformVerified: false, status: 'none', domain: '', enamadId: '', code: '', revision: 0 };
  let seller = base;
  let admin: Badge = { ...base, status: 'pending', domain, enamadId: '123456', code: 'ABCD1234567' };
  const writes: object[] = [];
  const membershipDomains = { otherStatus: 'active', profileUnavailable: false };
  Object.assign(window, { membershipWrites: writes, membershipDomains });
  return function(url: string, init?: RequestInit) {
    const path = new URL(url, location.origin).pathname.replace('/api/v1/', '');
    const update = init?.method === 'PUT';
    const body = update ? JSON.parse(String(init?.body)) : {};
    if (path === 'marketing-settings') {
      return Response.json({ success: true, settings: { trialCatalogQuota: localPlans[0].productLimit, referralIsEnabled: false } });
    }
    if (path === 'subscription-plans' || path === 'admin/subscription-plans') {
      if (!update) return Response.json(localPlans);
      writes.push(body);
      Object.assign(localPlans.find(p => p.id === body.id)!, body);
      return Response.json({success:true});
    }
    if (path === 'seller/domain-target') return Response.json({a: '203.0.113.8', aaaa: ''});
    if (path === 'seller/domains') return Response.json([
      { storeId: 'other-store', status: membershipDomains.otherStatus, approved: true, domain:'other.example.com' },
      { storeId: 'fixture-store', status: 'active', approved: true, domain },
    ]);
    if (path === 'seller/profile') {
      if (membershipDomains.profileUnavailable) return Response.json({}, {status:503});
      return Response.json({profile:{
        ...plans[3], planId:'gold',planName:plans[3].name,rank:30,expiresAt:'2032-03-19T13:00:00Z',expired:false,trialActive:false,trialUsed:true,
        revision: 8,legacy:false, productCount: 27, storeCount: 2,domainCount:1,nicheIds:['niche-audio','niche-smartwatch'],
      }});
    }
    if (path === 'seller/store-trust') {
      if (update) {
        writes.push(body);
        seller = body.action === 'remove' ? {...base, revision: seller.revision+1} : {...body, status:'pending', platformVerified:false, revision:seller.revision+1};
      }
      return Response.json(seller);
    }
    if (path === 'admin/store-trust') {
      if (update) {
        writes.push(body);
        if (body.action === 'approve') admin.status='approved';
        if (body.action === 'verify') admin.platformVerified=true;
        admin.revision++;
      }
      return Response.json(admin);
    }
    return undefined;
  };
}
