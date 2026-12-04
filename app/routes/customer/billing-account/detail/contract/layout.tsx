import { Trans } from '@lingui/react/macro';
import { Outlet } from 'react-router';

// The crumb for the Contract page and the editor under it.
export const handle = {
  breadcrumb: () => <Trans>Offer</Trans>,
};

export default function Layout() {
  return <Outlet />;
}
