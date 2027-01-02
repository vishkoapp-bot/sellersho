import { PLATFORM_ICON_HREF } from '../../seo/seo';

export function PlatformLogo({ className = 'size-8 rounded-lg', standalone = false }: {
  className?: string;
  standalone?: boolean;
}) {
  return <img src={PLATFORM_ICON_HREF} alt={standalone ? 'سلرشو' : ''} width={192} height={192}
    className={'shrink-0 object-contain ' + className} decoding="async" fetchPriority={standalone ? "auto" : "low"} />;
}
