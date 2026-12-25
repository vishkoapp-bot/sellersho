import { useEffect, useState } from 'react';
import { BadgeCheck } from 'lucide-react';
import { storeTrustRequest, trustSealLinks, type StoreTrust } from '../../services/storeTrust';

export function StoreTrustBadges({ storeId }: { storeId: string }) {
  const [result, setResult] = useState<{ storeId: string; trust: StoreTrust }>();
  const [brokenLogo, setBrokenLogo] = useState('');
  useEffect(() => {
    if (!storeId) return;
    const controller = new AbortController();
    void storeTrustRequest(storeId, 'public', undefined, controller.signal).then(trust => {
      if (!controller.signal.aborted) setResult({ storeId, trust });
    }).catch(() => { /* An unverifiable seal stays hidden. */ });
    return () => controller.abort();
  }, [storeId]);
  if (result?.storeId !== storeId || !result.trust) return null;
  const trust = result.trust;
  const links = trust.status === 'approved' && trust.domain === window.location.hostname && window.location.protocol === 'https:'
    ? trustSealLinks(trust) : null;
  if (!trust.platformVerified && !links) return null;
  return <div data-testid="store-trust-badges" className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
    {trust.platformVerified && <span className="inline-flex items-center gap-1.5 text-sm font-bold">
      <BadgeCheck aria-hidden="true" size={19} />فروشگاه تأییدشدهٔ سلرشو
    </span>}
    {links && <a className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-xs font-bold underline underline-offset-4" href={links.href} target="_blank" rel="noopener" referrerPolicy="origin">
      {links.logo !== brokenLogo && <img alt="" width={76} height={76} className="size-[76px] bg-white object-contain" src={links.logo} loading="lazy" referrerPolicy="origin" onError={() => setBrokenLogo(links.logo)} />}
      استعلام اینماد
    </a>}
  </div>;
}
