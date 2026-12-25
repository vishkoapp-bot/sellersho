import React from 'react';

export function RouteLoading({ label, screen = false, compact = false }: { label: string; screen?: boolean; compact?: boolean }) {
  return (
    <div dir="rtl" className={`route-loading${screen ? ' route-loading--screen' : compact ? ' route-loading--compact' : ''}`} role="status">
      <span className="route-loading-icon" aria-hidden="true"><span /></span>
      <span>{label}</span>
    </div>
  );
}
