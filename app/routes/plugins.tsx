/**
 * Platform-wide plugin mount — the portal's permanent catch-all for
 * platform-scoped service plugins (`/plugins/:slug/*`). One static route;
 * plugin content resolves inside it at runtime. Sibling to
 * `app/routes/customer/project/detail/plugins.tsx`'s project-scoped mount,
 * minus the project scoping.
 *
 * The server `loader` resolves `slug` against the registry before any plugin
 * byte reaches the browser and returns only the sanitized `PublicPlugin`.
 *
 * A plugin whose `portal.nav/platform` entry declares `items` gets an
 * `Operations / <entry> / <item>` breadcrumb (its items nest under the entry
 * in the Operations rail, see `toPluginNavItems`); one without keeps its
 * display-name crumb.
 */
import type { Route } from './+types/plugins';
import { platformPluginBreadcrumbs } from '@/modules/plugins/client/plugin-breadcrumbs';
import { PluginOutlet } from '@/modules/plugins/client/plugin-outlet';
import { getPlugin, toPublicPlugin } from '@/modules/plugins/server';
import { NotFoundError } from '@/utils/errors/http';
import { metaObject } from '@/utils/helpers/meta.helper';
import { Trans } from '@lingui/react/macro';
import { useLoaderData } from 'react-router';

export const loader = async ({ params }: Route.LoaderArgs) => {
  const { slug } = params;
  if (!slug) {
    throw new NotFoundError('Plugin not found');
  }

  const entry = getPlugin(slug);
  const plugin = entry ? toPublicPlugin(entry) : null;
  if (!plugin) {
    throw new NotFoundError('Plugin not found');
  }

  // `slug`/`splat` feed the breadcrumb; the splat changes on every in-plugin
  // navigation, so the loader reruns (cheap, in-memory lookup).
  return { plugin, slug, splat: params['*'] ?? '' };
};

type LoaderData = Awaited<ReturnType<typeof loader>>;

export const meta: Route.MetaFunction = ({ loaderData }) => {
  return metaObject(loaderData?.plugin.displayName ?? 'Plugin');
};

export const handle = {
  breadcrumb: (data?: LoaderData) =>
    (data &&
      platformPluginBreadcrumbs({
        plugin: data.plugin,
        slug: data.slug,
        splat: data.splat,
        sectionLabel: <Trans>Operations</Trans>,
      })) ??
    data?.plugin.displayName ??
    'Plugin',
};

export default function PluginMount() {
  const { plugin } = useLoaderData<typeof loader>();
  return <PluginOutlet plugin={plugin} />;
}
