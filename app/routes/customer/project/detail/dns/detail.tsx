import type { Route } from './+types/detail';
import { BadgeState } from '@/components/badge';
import { Chip } from '@/components/chip';
import { PageHeader } from '@/components/page-header';
import { DnsRecordStatusProbe, DnsZoneStatusCard } from '@/features/dns';
import { ListColumnHeader, ListTable, SectionCard } from '@/features/milo';
import { authenticator } from '@/modules/auth';
import { useProjectDnsRecordListQuery } from '@/resources/request/client';
import { projectDnsDetailQuery, projectDomainDetailQuery } from '@/resources/request/server';
import { DNSRecordFlattened } from '@/resources/schemas';
import { useProjectDetailData } from '@/routes/customer/project/shared';
import { extractDataFromMatches, formatTTL, metaObject } from '@/utils/helpers';
import { createColumnHelper } from '@/utils/table';
import { Text } from '@datum-cloud/datum-ui/typography';
import { t } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { ComMiloapisNetworkingDnsV1Alpha1DnsZone } from '@openapi/dns.networking.miloapis.com/v1alpha1';
import { ComDatumapisNetworkingV1AlphaDomain } from '@openapi/networking.datumapis.com/v1alpha';
import { useMemo } from 'react';
import { useLoaderData } from 'react-router';

type DNSZoneWithDomain = {
  dns: ComMiloapisNetworkingDnsV1Alpha1DnsZone;
  domain: ComDatumapisNetworkingV1AlphaDomain;
};

type NameserverRow = {
  hostname?: string;
  ips?: Array<{
    address?: string;
    registrantName?: string;
  }>;
  registrarName?: string;
};

export const meta: Route.MetaFunction = ({ matches }) => {
  const data = extractDataFromMatches<DNSZoneWithDomain>(matches);
  return metaObject(`DNS - ${data?.dns?.spec?.domainName}`);
};

export const handle = {
  breadcrumb: (data: DNSZoneWithDomain) => <span>{data?.dns?.spec?.domainName}</span>,
};

export const loader = async ({ params, request }: Route.LoaderArgs) => {
  const session = await authenticator.getSession(request);

  const dns = await projectDnsDetailQuery(
    session?.accessToken ?? '',
    params?.projectName ?? '',
    params?.dnsName ?? '',
    params?.namespace as string
  );

  let domain: ComDatumapisNetworkingV1AlphaDomain | undefined;
  if (dns?.status?.domainRef?.name) {
    domain = await projectDomainDetailQuery(
      session?.accessToken ?? '',
      params?.projectName ?? '',
      dns?.status?.domainRef?.name ?? '',
      params?.namespace as string
    );
  }

  return { dns, domain };
};

const dnsRecordColumnHelper = createColumnHelper<DNSRecordFlattened>();
const nameserverColumnHelper = createColumnHelper<NameserverRow>();

export default function Page() {
  const { t: tMacro } = useLingui();
  const { project } = useProjectDetailData();
  const { dns, domain } = useLoaderData<typeof loader>();
  const projectName = project.metadata?.name ?? '';
  const dnsName = dns?.metadata?.name ?? '';
  const namespace = dns?.metadata?.namespace ?? 'default';

  const tableQuery = useProjectDnsRecordListQuery(projectName, dnsName, namespace);

  const nameserverData = useMemo(
    () =>
      (domain?.status?.nameservers ?? []).map((nameserver) => ({
        ...nameserver,
        registrarName: domain?.status?.registration?.registrar?.name,
      })),
    [domain]
  );

  const dnsRecordColumns = [
    dnsRecordColumnHelper.accessor('type', {
      header: ({ column }) => <ListColumnHeader column={column} title={t`Type`} />,
      cell: ({ getValue, row }) => (
        <div className="flex items-center gap-2">
          <BadgeState state={getValue()} message={getValue()?.toUpperCase() ?? ''} />
          <DnsRecordStatusProbe
            projectName={projectName}
            dnsRecordName={row.original.recordSetName ?? ''}
            namespace={namespace}
            initialStatus={row.original.status}
          />
        </div>
      ),
      size: 50,
    }),
    dnsRecordColumnHelper.accessor('name', {
      header: ({ column }) => <ListColumnHeader column={column} title={t`Name`} />,
      size: 50,
    }),
    dnsRecordColumnHelper.accessor('value', {
      header: ({ column }) => <ListColumnHeader column={column} title={t`Content`} />,
      cell: ({ row }) => {
        const { type, value } = row.original;
        const content = () => {
          if (type === 'MX' && value.includes('|')) {
            const [preference, exchange] = value.split('|');
            // A blank preference would make BadgeState fall back to its state
            // label ("Info") instead of a priority — only show it when present.
            return (
              <div className="flex items-center gap-2">
                <Text className="break-all">{exchange}</Text>
                {preference.trim() && (
                  <BadgeState
                    state="info"
                    message={preference}
                    tooltip={tMacro`Priority of mail servers defined by MX records. Lowest value = highest priority.`}
                  />
                )}
              </div>
            );
          }
          if (type === 'SOA') {
            try {
              const soa = JSON.parse(value);
              return (
                <Text className="text-sm break-all">
                  {soa.mname} {soa.rname} {soa.refresh || 0} {soa.retry || 0} {soa.expire || 0}{' '}
                  {soa.ttl || 0}
                </Text>
              );
            } catch {
              return <Text className="text-sm break-all">{value}</Text>;
            }
          }
          return <Text className="text-sm break-all">{value}</Text>;
        };
        return <div className="text-wrap break-all whitespace-normal">{content()}</div>;
      },
    }),
    dnsRecordColumnHelper.accessor('ttl', {
      header: ({ column }) => <ListColumnHeader column={column} title={t`TTL`} />,
      size: 50,
      cell: ({ getValue }) => formatTTL(getValue()),
    }),
  ];

  const nameserverColumns = [
    nameserverColumnHelper.display({
      id: 'type',
      header: () => <Trans>Type</Trans>,
      cell: () => <BadgeState state="pending" message="NS" />,
    }),
    nameserverColumnHelper.accessor('hostname', {
      header: () => <Trans>Value</Trans>,
    }),
    nameserverColumnHelper.accessor('ips', {
      header: () => <Trans>DNS Host</Trans>,
      cell: ({ getValue }) => {
        // Drop IPs with no registrant name and dedupe — otherwise an empty
        // name renders as an outline badge with no text (just a border).
        const names = Array.from(
          new Set(
            (getValue() ?? [])
              .map((ip: { registrantName?: string }) => ip.registrantName?.trim())
              .filter((name): name is string => Boolean(name))
          )
        );
        return names.length > 0 ? (
          <Chip items={names} maxVisible={2} variant="outline" wrap={false} />
        ) : (
          <Text textColor="muted">-</Text>
        );
      },
    }),
    nameserverColumnHelper.accessor('registrarName', {
      header: () => <Trans>Registrar</Trans>,
      cell: ({ getValue }) => {
        // Without a message BadgeState falls back to the state label, so an
        // unknown registrar would render "Pending". Show the name or a dash.
        const name = getValue()?.trim();
        return name ? (
          <BadgeState state="pending" message={name} />
        ) : (
          <Text textColor="muted">-</Text>
        );
      },
    }),
  ];

  return (
    <div className="m-4 flex flex-col gap-1">
      <PageHeader title={dns?.spec?.domainName} />

      <DnsZoneStatusCard className="mt-4" status={dns?.status} />

      {/* Both tables use ListTable inside a padding-free SectionCard (title on the
          table, inset governs spacing) so DNS Records and Nameservers read the
          same. ListTable also gives search + paging for zones with many records. */}
      <SectionCard className="mt-4" contentClassName="p-0">
        <ListTable
          title={<Trans>DNS Records</Trans>}
          loading={tableQuery.isLoading}
          error={tableQuery.error}
          data={tableQuery.data ?? []}
          columns={dnsRecordColumns}
          // Must be one of ListPagination's LIST_PAGE_SIZES ([10,20,50,100]) —
          // an off-list value leaves the "Rows per page" select blank.
          pageSize={20}
          // A record *set* flattens into one row per value, all sharing the set's
          // uid — so keying on recordSetId alone collides and rows duplicate on
          // sort. Use the full composite (includes value) for a per-row unique id.
          getRowId={(row) =>
            `${row.recordSetId ?? row.recordSetName ?? ''}-${row.type}-${row.name}-${row.value}-${row.dnsZoneId}`
          }
          defaultSort={[{ id: 'name', desc: false }]}
          searchPlaceholder={t`Search records...`}
          emptyMessage={t`No DNS records found.`}
          inset="tab"
          searchFn={(row, search) => {
            const q = search.trim().toLowerCase();
            if (!q) return true;
            return [row.type, row.name, row.value]
              .map((v) => (v ?? '').toLowerCase())
              .some((v) => v.includes(q));
          }}
        />
      </SectionCard>

      <SectionCard className="mt-4" contentClassName="p-0">
        <ListTable
          title={<Trans>Nameservers</Trans>}
          data={nameserverData}
          columns={nameserverColumns}
          pageSize={20}
          getRowId={(row) => row?.hostname ?? ''}
          searchPlaceholder={t`Search nameservers...`}
          emptyMessage={t`No nameservers found.`}
          inset="tab"
          searchFn={(row, search) => {
            const q = search.trim().toLowerCase();
            if (!q) return true;
            return [row.hostname, row.registrarName]
              .map((v) => (v ?? '').toLowerCase())
              .some((v) => v.includes(q));
          }}
        />
      </SectionCard>
    </div>
  );
}
