import type { Route } from './+types/milo.layout';
import { AssistantPanel, AssistantProvider } from '@/features/assistant';
import { MiloShell } from '@/features/milo';
import { useEnv } from '@/hooks';
import {
  getStaffUser,
  staffAccessMiddleware,
  staffSessionContext,
} from '@/modules/auth/require-staff.server';
import { AppProvider } from '@/providers/app.provider';
import { metaObject, revalidateOnParamChange } from '@/utils/helpers';
import { SidebarProvider } from '@datum-cloud/datum-ui/sidebar';
import { TaskQueueProvider } from '@datum-cloud/datum-ui/task-queue';
import { data, useLoaderData } from 'react-router';

export const meta: Route.MetaFunction = () => {
  return metaObject('Dashboard');
};

// The staff gate runs on every request under the shell (documents and `.data`),
// including the ones that skip this layout's loader. Access control must not
// depend on which loaders revalidate.
export const middleware: Route.MiddlewareFunction[] = [staffAccessMiddleware];

export async function loader({ context }: Route.LoaderArgs) {
  return data({ user: await getStaffUser(context.get(staffSessionContext)) });
}

// The loader only reads the signed-in staff user for display, which doesn't
// change on client navigation. Access is checked by the middleware above.
export const shouldRevalidate = revalidateOnParamChange();

export default function MiloLayout() {
  const data = useLoaderData<typeof loader>();
  const env = useEnv();

  const content = (
    <AppProvider user={data?.user ?? undefined}>
      <TaskQueueProvider config={{ storageType: 'memory' }}>
        {/* SidebarProvider supplies the ambient useSidebar context that
            legacy SubLayout's menu (app/components/sub-layout/sidebar-menu*.tsx)
            still needs — it renders datum-ui's SidebarMenuButton, which calls
            useSidebar() internally and throws without a provider ancestor.
            Wraps the whole shell (not individual pages) so page content keeps
            a normal block layout. Unrelated to MiloSubNav (the left rail),
            which nests its own scoped provider — see the sub-nav parity
            plan's Phase 0a/2. Removed once pages migrate to the Milo page
            templates (#777). */}
        <SidebarProvider defaultOpen={false}>
          <MiloShell sidePanel={env?.CHATBOT_ENABLED ? <AssistantPanel /> : undefined} />
        </SidebarProvider>
      </TaskQueueProvider>
    </AppProvider>
  );

  if (env?.CHATBOT_ENABLED) {
    return <AssistantProvider>{content}</AssistantProvider>;
  }

  return content;
}
