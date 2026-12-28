import { useEffect, useRef, useState } from 'react';
import { SupplierLabeledInboundTab } from './SupplierLabeledInboundTab';
import { SupplierProductsTab } from './SupplierProductsTab';

export type ShipmentStage = 'products' | 'prepare' | 'track';

const stages = [
  { id: 'products', title: 'ثبت کالا' },
  { id: 'prepare', title: 'آماده‌سازی محموله' },
  { id: 'track', title: 'ارسال و برچسب‌ها' },
] as const;

interface Props {
  initialProductId: string;
  activeStage?: ShipmentStage;
  onStageChange?: (stage: ShipmentStage) => void;
  onProductConsumed: () => void;
  onOpenWarehouses?: () => void;
  active?: boolean;
  canManageProducts: boolean;
  canManageShipments: boolean;
  openOnly?: boolean;
}

export function SupplierInboundFlowTab({ initialProductId, activeStage, onStageChange, onProductConsumed, onOpenWarehouses, active = true, canManageProducts, canManageShipments, openOnly }: Props) {
  const [stage, setStage] = useState<ShipmentStage>(initialProductId || !canManageProducts ? 'prepare' : 'products');
  const requestedStage = activeStage ?? stage;
  const [requestedProduct, setRequestedProduct] = useState<{ id: string }>();
  const [shipmentsOpened, setShipmentsOpened] = useState(stage !== 'products');
  const stepNavigation = useRef<HTMLElement>(null);
  const availableStages = stages.filter(item => item.id === 'products' ? canManageProducts : canManageShipments);
  const currentStage = availableStages.some(item => item.id === requestedStage) ? requestedStage : availableStages[0]?.id;

  useEffect(() => {
    if (!initialProductId) return;
    setRequestedProduct({ id: initialProductId });
    onProductConsumed();
  }, [initialProductId, onProductConsumed]);

  useEffect(() => {
    if (currentStage && currentStage !== 'products') setShipmentsOpened(true);
  }, [currentStage]);

  const navigate = (next: ShipmentStage) => {
    if (next !== 'products') setShipmentsOpened(true);
    if (onStageChange) onStageChange(next);
    else setStage(next);
    stepNavigation.current?.scrollIntoView({ block: 'nearest' });
  };

  const prepareProduct = (productId: string) => {
    setRequestedProduct({ id: productId });
    navigate('prepare');
  };

  return (
    <div className="merchant-stack">
      {availableStages.length > 1 && (
        <nav ref={stepNavigation} aria-label="مراحل ثبت کالا و ارسال" className="merchant-tabs supply-stages">
          {availableStages.map(({ id, title }) => (
            <button key={id} type="button" aria-current={id === currentStage ? 'step' : undefined} onClick={() => navigate(id)}>
              {title}
            </button>
          ))}
        </nav>
      )}

      {canManageProducts && (
        <section hidden={currentStage !== 'products'}>
          <SupplierProductsTab onPrepareShipment={canManageShipments ? prepareProduct : undefined} onOpenWarehouses={canManageShipments ? onOpenWarehouses : undefined} />
        </section>
      )}

      {canManageShipments && (shipmentsOpened || currentStage !== 'products') && (
        <section hidden={currentStage === 'products'}>
          <SupplierLabeledInboundTab requestedProduct={requestedProduct}
            onPrepare={() => navigate('prepare')} onProducts={canManageProducts ? () => navigate('products') : undefined} stage={currentStage === 'track' ? 'track' : 'prepare'}
            onShipmentCreated={() => navigate('track')} onOpenWarehouses={onOpenWarehouses} active={active} openOnly={openOnly} />
        </section>
      )}
    </div>
  );
}
