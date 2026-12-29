import type { ReactNode } from 'react';
import { ProposalSearch } from './ProposalSelect';

export function ProductEditorWorkspace({ heading, preview, children }: {
  heading: string; preview?: ReactNode; children: ReactNode;
}) {
  return <ProposalSearch.Provider value>
    <div className={preview ? 'proposal-workspace' : 'supply-form'}>
      {preview}
      <section className="proposal-editor supply-form" aria-labelledby={heading}>
        {children}
      </section>
    </div>
  </ProposalSearch.Provider>;
}
