import { apiRequest } from '../../services/apiClient';

export async function getOutboundOrders<Order extends { id: string }>(stage: 'pack' | 'ship', selectedOrderId?: string): Promise<Order[]> {
  const endpoint = `/warehouse/orders/ready-to-${stage}`;
  async function read(path: string) {
    const result = await apiRequest<{ orders?: Order[] } | Order[]>(path, { auth: true });
    return Array.isArray(result) ? result : result.orders ?? [];
  }
  const orders = await read(endpoint);
  if (!selectedOrderId || orders.some(order => order.id === selectedOrderId)) return orders;
  const selected = (await read(`${endpoint}?orderId=${encodeURIComponent(selectedOrderId)}`)).find(order => order.id === selectedOrderId);
  return selected ? [...orders, selected] : orders;
}
