import type { SellerCampaignAnalytics } from '../../services/storeApi';
import { SupplierDialog, SupplierDialogHeading } from '../supplier/SupplierDialog';
import { PanelAction, fa } from './MerchantUI';

interface Props {
  campaign?: SellerCampaignAnalytics;
  isOpen: boolean;
  onClose: () => void;
}

export function AdCampaignStatsModal({ campaign, isOpen, onClose }: Props) {
  if (!isOpen || !campaign) return null;
  return (
    <SupplierDialog titleId="seller-ad-result" onDismiss={onClose}>
      <SupplierDialogHeading id="seller-ad-result" title="گزارش پیشنهاد ویژه" onClose={onClose} />
      <dl className="merchant-stack">
        <div className="merchant-links"><dt>تعداد نمایش</dt><dd>{fa(campaign.impressions)}</dd></div>
        <div className="merchant-links"><dt>تعداد کلیک</dt><dd>{fa(campaign.clicks)}</dd></div>
        <div className="merchant-links"><dt>نرخ کلیک</dt><dd>{fa(campaign.ctr)}٪</dd></div>
      </dl>
      <PanelAction className="mt-4" onClick={onClose}>بستن گزارش</PanelAction>
    </SupplierDialog>
  );
}
