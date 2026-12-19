import React from 'react';
import { createRoot } from 'react-dom/client';
import { HistoricalReconciliationReviewTab } from '../../../src/components/admin/HistoricalReconciliationReviewTab';
import { ToastProvider } from '../../../src/context/ToastContext';
import type { HistoricalInventoryReportRow } from '../../../src/services/adminApi';

const base: HistoricalInventoryReportRow = {
  productId: 'first-product', productTitle: 'کالای اول', supplierId: 'fixture-supplier',
  legacyStock: 8, canonicalQuantity: 9, canonicalSellableQuantity: 8, physicalQuantity: 9,
  canonicalRows: 2, unreconciledRows: 1, movementQuantity: 0, measurementStatus: 'verified', hasMeasurement: true,
  hasInboundEvidence: true, hasQCEvidence: false, hasPutawayEvidence: false, hasLedgerEvidence: false,
  classifications: ['EVIDENCE_INSUFFICIENT'], classification: 'EVIDENCE_INSUFFICIENT',
  evidenceInsufficient: true, unresolved: true, suggestedAction: '', difference: 0, physicalInventory: true,
  measurementClassification: 'VERIFIED', locationBreakdown: [], activeReservations: [], movements: [],
  measurementEvidence: [], evidenceIds: [], reviewStatus: 'in_review',
  lastReviewReason: 'صورت‌جلسه قبلی انبار', lastReviewedAt: '2026-12-01T10:00:00Z',
};

const rows: HistoricalInventoryReportRow[] = [base, {
  ...base, productId: 'second-product', productTitle: 'کالای صفحه دوم', reviewStatus: 'needs_review',
  lastReviewReason: undefined, lastReviewedAt: undefined, evidenceIds: ['receipt-2'],
  locationBreakdown: [{ locationKey: 'wh-1', locationType: 'warehouse', warehouseName: 'انبار مرکزی', status: 'sellable', quantity: 8, reconciled: true }],
  movements: [{ id: 'mov-2', quantity: 2, referenceType: 'inbound_received', referenceId: 'receipt-2', createdAt: '2026-12-01T10:00:00Z' }],
  evidenceTotal: 53, evidenceTruncated: true,
}];

const historicalFixture = { reports: [] as Record<string, string>[], decisions: [] as unknown[] };
Object.assign(window, { historicalFixture });

window.fetch = async (input, init) => {
  const url = new URL(String(input), location.href);
  if (url.pathname.endsWith('/reconciliation-report')) {
    const id = url.searchParams.get('productId');
    if (id) return Response.json(rows.find(row => row.productId === id));
    historicalFixture.reports.push(Object.fromEntries(url.searchParams));
    const query = url.searchParams.get('query');
    const status = url.searchParams.get('reviewStatus');
    const classification = url.searchParams.get('classification');
    const matches = rows.filter(row => (!query || row.productTitle.includes(query)) && (!status || row.reviewStatus === status)
      && (!classification || row.classifications.includes(classification)));
    const start = url.searchParams.has('cursor') ? 1 : 0;
    const hasMore = start + 1 < matches.length;
    return Response.json({ rows: matches.slice(start, start + 1), total: matches.length, hasMore, nextCursor: hasMore ? 'page-two' : '' });
  }
  if (url.pathname.includes('/reconciliation-reviews/') && init?.method === 'POST') {
    const id = url.pathname.split('/').at(-1);
    const decision = JSON.parse(String(init.body));
    historicalFixture.decisions.push({ id, ...decision });
    const row = rows.find(row => row.productId === id);
    if (row) row.reviewStatus = decision.status;
    return Response.json({ reviewStatus: decision.status, currentStatus: decision.status });
  }
  return new Response(null, { status: 404 });
};

createRoot(document.getElementById('root')!).render(<ToastProvider><HistoricalReconciliationReviewTab enableSpncx={false} /></ToastProvider>);
