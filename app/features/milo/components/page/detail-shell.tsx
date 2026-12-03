import { EntityHeader, type EntityHeaderProps } from './entity-header';
import { EntityTabNav, type EntityTab } from './entity-tab-nav';
import { type ReactNode } from 'react';
import { Outlet } from 'react-router';

interface DetailShellProps extends EntityHeaderProps {
  /**
   * Tabs for the sticky nav under the header. Omit once the page's nav has
   * moved to the left rail via `handle.entityNav` (#775/#656) — the strip
   * only remains for section pages that still use `DetailShell` (Operations →
   * Activity).
   */
  tabs?: EntityTab[];
  /** A notice shown under the header, above the tab content. */
  banner?: ReactNode;
}

/**
 * Layout shell for entity detail pages (#777): padded {@link EntityHeader},
 * sticky {@link EntityTabNav}, then the routed tab content. Detail layouts just
 * declare the header props + tabs instead of repeating this skeleton.
 */
export function DetailShell({ tabs, banner, ...header }: DetailShellProps) {
  return (
    <div className="flex flex-col">
      <div className="px-4 pt-4">
        <EntityHeader {...header} />
      </div>
      {banner && <div className="px-4 pt-4">{banner}</div>}
      {tabs && <EntityTabNav tabs={tabs} />}
      <Outlet />
    </div>
  );
}
