import { getUserDetailMetadata } from '../shared';
import type { Route } from './+types/index';
import AccountRiskPage from './account-risk';
import { USER_DEFAULT_TAB } from './default-tab';
import OverviewPage from './overview';
import { metaObject } from '@/utils/helpers';
import type { ComponentType } from 'react';

/**
 * `/customers/users/:userId` renders the default tab in place, without a
 * redirect, so links to the bare user URL keep working and stay short. The tab
 * rail marks that tab active here (see `layout.tsx`).
 */
const DEFAULT_TABS: Record<typeof USER_DEFAULT_TAB, { title: string; Page: ComponentType }> = {
  overview: { title: 'Overview', Page: OverviewPage },
  'account-risk': { title: 'Account & Risk', Page: AccountRiskPage },
};

const defaultTab = DEFAULT_TABS[USER_DEFAULT_TAB];

export const meta: Route.MetaFunction = ({ matches }) => {
  const { userName } = getUserDetailMetadata(matches);
  return metaObject(`${defaultTab.title} - ${userName}`);
};

export default function Page() {
  return <defaultTab.Page />;
}
