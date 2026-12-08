import { respondWithApiError } from '@/server/error-response';
import { EnvVariables } from '@/server/iface';
import { runVmInstantQuery } from '@/server/lib/vm-query';
import { logApiSuccess } from '@/server/logger';
import { authMiddleware } from '@/server/middleware';
import { createSuccessResponse } from '@/server/response';
import { env } from '@/utils/config/env.server';
import { createRequestLogger } from '@/utils/logger';
import { Hono } from 'hono';

export const clusterRoutes = new Hono<{ Variables: EnvVariables }>();

interface CertDetail {
  name: string;
  namespace: string | null;
  issuer: string | null;
  expiryDays: number;
}

const CLUSTER_FILTERS = {
  production: 'cluster!="", cluster!~".*lab.*|.*control-plane.*"',
  staging: 'cluster!="", cluster!~".*lab.*"',
} as const;

// Cluster names follow the `<iso-country-code>-<locality>-<index>` convention
// (e.g. `us-east-1`). We derive a display label from those parts rather than
// maintaining a hand-written lookup. The trailing index is only shown when a
// country/locality has more than one cluster, to keep single-cluster labels tidy.
function buildRegionLabels(names: Iterable<string>): Map<string, string> {
  const parsed = new Map<string, { country: string; locality: string; index: string }>();
  const localityCount = new Map<string, number>();

  for (const name of names) {
    const match = name.match(/^([a-z]{2})-([a-z]+)-(\d+)/);
    if (!match) continue;
    const [, country, locality, index] = match;
    parsed.set(name, { country, locality, index });
    const key = `${country}-${locality}`;
    localityCount.set(key, (localityCount.get(key) ?? 0) + 1);
  }

  const labels = new Map<string, string>();
  for (const [name, p] of parsed) {
    const country = p.country.toUpperCase();
    const locality = p.locality.charAt(0).toUpperCase() + p.locality.slice(1);
    const showIndex = (localityCount.get(`${p.country}-${p.locality}`) ?? 0) > 1;
    labels.set(name, showIndex ? `${country} ${locality} ${p.index}` : `${country} ${locality}`);
  }

  return labels;
}

function buildHealthQueries(f: string) {
  return {
    nodeReady: `min by (cluster) (kube_node_status_condition{condition="Ready", status="true", ${f}})`,
    gateway: `min by (cluster) (gatewayapi_gateway_status{${f}, type=~"Accepted|Programmed"})`,
    memoryPressure: `max by (cluster) (kube_node_status_condition{condition="MemoryPressure", status="true", ${f}} == 1)`,
    diskPressure: `max by (cluster) (kube_node_status_condition{condition="DiskPressure", status="true", ${f}} == 1)`,
    pidPressure: `max by (cluster) (kube_node_status_condition{condition="PIDPressure", status="true", ${f}} == 1)`,
    requestRate: `sum by (cluster) (rate(envoy_cluster_upstream_rq_total{${f}}[5m]))`,
    certExpiry: `(certmanager_certificate_expiration_timestamp_seconds{${f}} - time()) / 86400 > 0`,
    restartingContainers: `count by (cluster) (kube_pod_container_status_restarts_total{${f}} > 5)`,
  };
}

clusterRoutes.post('/health', authMiddleware(), async (c) => {
  const startTime = performance.now();
  const reqLogger = createRequestLogger(c);
  const reqId = c.get('requestId');

  reqLogger.info('Cluster Health API Request Started', {
    path: c.req.path,
    method: c.req.method,
  });

  try {
    const isProduction = env.SENTRY_ENV === 'production';
    const filter = isProduction ? CLUSTER_FILTERS.production : CLUSTER_FILTERS.staging;
    const queries = buildHealthQueries(filter);

    const { getMcpClient } = await import('@/modules/assistant/tools/mcp-client');

    const client = await getMcpClient();
    if (!client) {
      throw new Error('MCP is not configured or unreachable');
    }

    const [
      nodeReadyResults,
      gatewayResults,
      memoryResults,
      diskResults,
      pidResults,
      requestRateResults,
      certExpiryResults,
      restartResults,
    ] = await Promise.all([
      runVmInstantQuery(client, queries.nodeReady),
      runVmInstantQuery(client, queries.gateway),
      runVmInstantQuery(client, queries.memoryPressure),
      runVmInstantQuery(client, queries.diskPressure),
      runVmInstantQuery(client, queries.pidPressure),
      runVmInstantQuery(client, queries.requestRate),
      runVmInstantQuery(client, queries.certExpiry),
      runVmInstantQuery(client, queries.restartingContainers),
    ]);

    const valueLookup = (results: any[]) => {
      const map = new Map<string, number>();
      for (const r of results) {
        const cluster = r.metric?.cluster;
        if (cluster) map.set(cluster, parseFloat(r.value?.[1] ?? '0'));
      }
      return map;
    };

    const pressureLookup = (results: any[]) => {
      const set = new Set<string>();
      for (const r of results) {
        const cluster = r.metric?.cluster;
        if (cluster && parseFloat(r.value?.[1] ?? '0') === 1) {
          set.add(cluster);
        }
      }
      return set;
    };

    // Per-certificate expiry, grouped by cluster and sorted soonest-first so the
    // dashboard can surface which specific certs are approaching expiry.
    const certLookup = (results: any[]) => {
      const map = new Map<string, CertDetail[]>();
      for (const r of results) {
        const m = r.metric ?? {};
        const cluster = m.cluster;
        if (!cluster) continue;
        const expiryDays = Math.round(parseFloat(r.value?.[1] ?? '0'));
        const issuerName = m.issuer_name ?? m.issuer ?? null;
        const issuer = issuerName
          ? `${issuerName}${m.issuer_kind ? ` (${m.issuer_kind})` : ''}`
          : null;
        const detail: CertDetail = {
          name: m.name ?? m.certificate ?? 'unknown',
          namespace: m.namespace ?? null,
          issuer,
          expiryDays,
        };
        const list = map.get(cluster) ?? [];
        list.push(detail);
        map.set(cluster, list);
      }
      for (const list of map.values()) {
        list.sort((a, b) => a.expiryDays - b.expiryDays);
      }
      return map;
    };

    const nodeReadyMap = valueLookup(nodeReadyResults);
    const gatewayMap = valueLookup(gatewayResults);
    const memPressure = pressureLookup(memoryResults);
    const dskPressure = pressureLookup(diskResults);
    const pidPress = pressureLookup(pidResults);
    const requestRateMap = valueLookup(requestRateResults);
    const certsByCluster = certLookup(certExpiryResults);
    const restartMap = valueLookup(restartResults);

    const allClusterNames = new Set([...nodeReadyMap.keys(), ...gatewayMap.keys()]);
    const regionLabels = buildRegionLabels(allClusterNames);

    const clusters = Array.from(allClusterNames)
      .map((name) => {
        const nodesReady = nodeReadyMap.get(name) === 1;
        const gatewayHealthy = gatewayMap.has(name) ? gatewayMap.get(name) === 1 : null;
        const certs = certsByCluster.get(name) ?? [];
        return {
          name,
          region: regionLabels.get(name),
          nodesReady,
          gatewayHealthy,
          memoryPressure: memPressure.has(name),
          diskPressure: dskPressure.has(name),
          pidPressure: pidPress.has(name),
          requestRate: requestRateMap.has(name)
            ? Math.round(requestRateMap.get(name)! * 100) / 100
            : null,
          certExpiryDays: certs.length > 0 ? certs[0].expiryDays : null,
          certs: certs.slice(0, 8),
          restartingContainers: restartMap.get(name) ?? 0,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const healthy = clusters.filter(
      (cl) =>
        cl.nodesReady &&
        cl.gatewayHealthy !== false &&
        !cl.memoryPressure &&
        !cl.diskPressure &&
        !cl.pidPressure
    ).length;

    const data = {
      clusters,
      summary: {
        total: clusters.length,
        healthy,
        unhealthy: clusters.length - healthy,
      },
    };

    const duration = Math.round(performance.now() - startTime);

    logApiSuccess(reqLogger, {
      path: c.req.path,
      method: c.req.method,
      duration,
    });

    return c.json(createSuccessResponse(reqId, data, c.req.path), 200, {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    });
  } catch (error) {
    return respondWithApiError(c, error, { startTime, path: '/cluster/health' });
  }
});
