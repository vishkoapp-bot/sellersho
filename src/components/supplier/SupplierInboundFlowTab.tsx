import { useEffect, useRef, useState } from 'react';
import { SupplierLabeledInboundTab } from './SupplierLabeledInboundTab';

export type ShipmentStage = 'prepare' | 'track';

const stages = [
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
  onProducts?: () => void;
  canManageShipments: boolean;
  openOnly?: boolean;
}

export function SupplierInboundFlowTab({ initialProductId, activeStage, onStageChange, onProductConsumed, onOpenWarehouses, active = true, onProducts, canManageShipments, openOnly }: Props) {
  const [stage, setStage] = useState<ShipmentStage>('prepare');
  const currentStage = activeStage ?? stage;
  const [requestedProduct, setRequestedProduct] = useState<{ id: string }>();
  const stepNavigation = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!initialProductId) return;
    setRequestedProduct({ id: initialProductId });
    onProductConsumed();
  }, [initialProductId, onProductConsumed]);

  const navigate = (next: ShipmentStage) => {
    if (onStageChange) onStageChange(next);
    else setStage(next);
    stepNavigation.current?.scrollIntoView({ block: 'nearest' });
  };

  if (!canManageShipments) return null;
  return (
    <div className="merchant-stack">
      <nav ref={stepNavigation} aria-label="مراحل ارسال به انبار" className="merchant-tabs supply-stages">
        {stages.map(({ id, title }) => (
          <button key={id} type="button" aria-current={id === currentStage ? 'step' : undefined} onClick={() => navigate(id)}>
            {title}
          </button>
        ))}
      </nav>
      <SupplierLabeledInboundTab requestedProduct={requestedProduct} onPrepare={() => navigate('prepare')}
        onProducts={onProducts} stage={currentStage} onShipmentCreated={() => navigate('track')}
        onOpenWarehouses={onOpenWarehouses} active={active} openOnly={openOnly} />
    </div>
  );
}
