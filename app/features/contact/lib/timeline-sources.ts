/**
 * Pure mappers for the person timeline's user-only sources: fraud checks, the
 * user's own actions and platform-access changes. Each one turns API data into
 * {@link TimelineEvent}s; `buildTimelineEvents` merges them with the rest.
 * Structural input types name only the fields read, so tests pass small fixtures.
 */
import type { TimelineEvent } from './contact-timeline';

type EventOf<T extends TimelineEvent['type']> = Extract<TimelineEvent, { type: T }>;

// ─── Fraud checks ────────────────────────────────────────────────────────────

export interface TimelineFraudEvaluation {
  metadata?: { name?: string };
  status?: {
    compositeScore?: string;
    decision?: string;
    lastEvaluationTime?: string;
    trigger?: string;
    history?: {
      compositeScore?: string;
      decision?: string;
      timestamp?: string;
      trigger?: string;
    }[];
  };
}

/**
 * One event per fraud check run. A FraudEvaluation keeps its runs in
 * `status.history`; the latest run is also in the top-level status, so it is
 * added only when the history doesn't already hold it.
 */
export function fraudEvaluationEvents(
  evaluations: readonly TimelineFraudEvaluation[]
): EventOf<'fraud'>[] {
  return evaluations.flatMap((evaluation) => {
    const name = evaluation.metadata?.name ?? '';
    const status = evaluation.status ?? {};
    const runs = status.history ?? [];
    const latest =
      status.lastEvaluationTime && !runs.some((run) => run.timestamp === status.lastEvaluationTime)
        ? [
            {
              compositeScore: status.compositeScore,
              decision: status.decision,
              timestamp: status.lastEvaluationTime,
              trigger: status.trigger,
            },
          ]
        : [];
    return [...runs, ...latest]
      .filter((run) => Boolean(run.timestamp))
      .map((run): EventOf<'fraud'> => ({
        id: `fraud/${name}/${run.timestamp}`,
        type: 'fraud',
        timestamp: run.timestamp ?? '',
        evaluation: name,
        score: run.compositeScore,
        decision: run.decision,
        trigger: run.trigger,
      }));
  });
}

// ─── Passkey recovery links ──────────────────────────────────────────────────

export const RECOVERY_REQUESTED_BY_LABEL = 'identity.miloapis.com/recovery-requested-by';
export const RECOVERY_REQUESTER_ANNOTATION = 'identity.miloapis.com/recovery-requester';
export const RECOVERY_REASON_ANNOTATION = 'identity.miloapis.com/recovery-reason';

export interface RecoveryLinkInfo {
  /** `self` when the user asked for it, `support` when staff sent it. */
  requestedBy: string;
  /** Who in support sent it (support requests only). */
  requester?: string;
  /** Why support sent it (support requests only). */
  reason?: string;
}

/**
 * Reads whether an email is a passkey recovery link from its labels and
 * annotations only. Never reads the email's variables or bodies: those carry
 * the live recovery code.
 */
export function recoveryLinkInfo(metadata?: {
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
}): RecoveryLinkInfo | undefined {
  const requestedBy = metadata?.labels?.[RECOVERY_REQUESTED_BY_LABEL];
  if (!requestedBy) return undefined;
  return {
    requestedBy,
    requester: metadata?.annotations?.[RECOVERY_REQUESTER_ANNOTATION] || undefined,
    reason: metadata?.annotations?.[RECOVERY_REASON_ANNOTATION] || undefined,
  };
}

// ─── Audit events (shared shape) ─────────────────────────────────────────────

/** The fields of an `audit.k8s.io/v1` Event the timeline reads. */
export interface TimelineAuditEvent {
  auditID?: string;
  verb?: string;
  user?: { username?: string };
  objectRef?: { apiGroup?: string; resource?: string; namespace?: string; name?: string };
  responseStatus?: { code?: number };
  requestObject?: unknown;
  responseObject?: unknown;
  requestReceivedTimestamp?: string;
  stageTimestamp?: string;
  annotations?: Record<string, string>;
}

const auditTime = (event: TimelineAuditEvent): string =>
  event.requestReceivedTimestamp ?? event.stageTimestamp ?? '';

// ─── The user's own actions ──────────────────────────────────────────────────

/** Verbs that change something; reads are left out of the timeline. */
export const ACTION_VERBS = ['create', 'update', 'patch', 'delete'] as const;

/**
 * API groups whose creates only read data, on top of every `…queries` resource
 * (audit-log, activity, usage and search queries): metrics queries, and access
 * reviews such as `selfsubjectaccessreviews`, which cloud-portal creates as the
 * user on page loads. The portals create these per page view, so they would bury
 * real changes.
 */
export const READ_ONLY_API_GROUPS = ['o11y.miloapis.com', 'authorization.k8s.io'] as const;

/**
 * CEL filter for the user's write calls (the user control-plane path fixes the
 * actor), leaving out creates that only read data.
 */
export const USER_ACTIONS_FILTER =
  `verb in [${ACTION_VERBS.map((v) => `'${v}'`).join(', ')}] && ` +
  `!objectRef.resource.endsWith('queries') && ` +
  `!(objectRef.apiGroup in [${READ_ONLY_API_GROUPS.map((g) => `'${g}'`).join(', ')}])`;

export const SCOPE_TYPE_ANNOTATION = 'platform.miloapis.com/scope.type';
export const SCOPE_NAME_ANNOTATION = 'platform.miloapis.com/scope.name';

const isActionVerb = (verb?: string): boolean =>
  (ACTION_VERBS as readonly string[]).includes(verb ?? '');

/** A create that only reads data; mirrors {@link USER_ACTIONS_FILTER}. */
const isReadOnlyCall = (event: TimelineAuditEvent): boolean =>
  (event.objectRef?.resource ?? '').endsWith('queries') ||
  (READ_ONLY_API_GROUPS as readonly string[]).includes(event.objectRef?.apiGroup ?? '');

/** Scope types that name no organization or project worth showing. */
const UNSCOPED_TYPES = ['platform', 'global'];

/**
 * One event per write call the user made. `failed` marks calls the server
 * refused (status 400 or more). The organization, project or user account the
 * call was made in comes from the audit event's scope annotations (types are
 * capitalized there, e.g. `Project`). Creates that only read data are dropped.
 */
export function userActionEvents(events: readonly TimelineAuditEvent[]): EventOf<'action'>[] {
  return events
    .filter((event) => isActionVerb(event.verb) && !isReadOnlyCall(event))
    .map((event, index): EventOf<'action'> => {
      const code = event.responseStatus?.code;
      const scopeType = event.annotations?.[SCOPE_TYPE_ANNOTATION];
      const scopeName = event.annotations?.[SCOPE_NAME_ANNOTATION];
      return {
        id: `action/${event.auditID ?? `${auditTime(event)}/${index}`}`,
        type: 'action',
        timestamp: auditTime(event),
        verb: event.verb ?? '',
        resource: event.objectRef?.resource ?? '',
        name: event.objectRef?.name,
        namespace: event.objectRef?.namespace,
        scope:
          scopeType && scopeName && !UNSCOPED_TYPES.includes(scopeType.toLowerCase())
            ? { type: scopeType, name: scopeName }
            : undefined,
        code,
        failed: code !== undefined && code >= 400,
      };
    });
}

// ─── Platform access changes ─────────────────────────────────────────────────

/** The state a PlatformAccess starts in when created. */
export const INITIAL_ACCESS_STATE = 'Pending';

/** CEL filter for successful writes to one PlatformAccess, on a platform-scoped query. */
export const accessChangesFilter = (platformAccessName: string): string =>
  `objectRef.apiGroup == 'iam.miloapis.com' && objectRef.resource == 'platformaccesses' && ` +
  `objectRef.name == '${platformAccessName}' && verb in ['create', 'update', 'patch'] && ` +
  `responseStatus.code < 300`;

interface AccessSpec {
  state?: string;
  reason?: string;
}

const specOf = (object: unknown): AccessSpec => {
  if (!object || typeof object !== 'object') return {};
  const spec = (object as { spec?: unknown }).spec;
  return spec && typeof spec === 'object' ? (spec as AccessSpec) : {};
};

/** Who made a change: a Kubernetes service account or controller, or a person (staff). */
export const actorKind = (username?: string): 'staff' | 'system' | 'unknown' =>
  !username ? 'unknown' : username.startsWith('system:') ? 'system' : 'staff';

const byOldest = (a: TimelineAuditEvent, b: TimelineAuditEvent): number =>
  auditTime(a).localeCompare(auditTime(b));

/**
 * Access-state changes from audit events on the user's PlatformAccess. The
 * events carry only the new state, so the old one comes from the event before
 * it. The history starts from Pending only when its oldest event is the create;
 * a history cut off by the query window doesn't know the state before its first
 * event, so that one shows as set, not changed. Writes that leave the state as
 * it was (a reason edit, a controller update) are not changes and are dropped.
 * A create that starts in another state (auto-approval) shows as set, too.
 */
export function accessChangeEvents(events: readonly TimelineAuditEvent[]): EventOf<'access'>[] {
  const sorted = [...events].sort(byOldest);
  const initial: string | undefined =
    sorted[0]?.verb === 'create' ? INITIAL_ACCESS_STATE : undefined;
  return sorted.reduce<{ previous: string | undefined; out: EventOf<'access'>[] }>(
    (acc, event, index) => {
      const response = specOf(event.responseObject);
      const request = specOf(event.requestObject);
      const state = response.state ?? request.state;
      if (!state || state === acc.previous) return acc;
      const username = event.user?.username;
      const created = event.verb === 'create';
      return {
        previous: state,
        out: [
          ...acc.out,
          {
            id: `access/${event.auditID ?? index}`,
            type: 'access',
            timestamp: auditTime(event),
            state,
            // A create sets the first state; there is no change from Pending to show.
            previous: created ? undefined : acc.previous,
            // Only a reason sent with this write: a patch that leaves the reason out
            // keeps the old one on the object, which is not this change's reason.
            reason: created ? (request.reason ?? response.reason) : request.reason,
            actor: username,
            actorKind: actorKind(username),
            current: false,
          },
        ],
      };
    },
    { previous: initial, out: [] }
  ).out;
}

interface ManagedFieldsEntry {
  manager?: string;
  time?: string;
  fieldsV1?: unknown;
}

const writesSpecState = (entry: ManagedFieldsEntry): boolean => {
  const fields = entry.fieldsV1 as { 'f:spec'?: Record<string, unknown> } | undefined;
  return Boolean(fields?.['f:spec'] && 'f:state' in fields['f:spec']);
};

export interface TimelinePlatformAccess {
  metadata?: { creationTimestamp?: string; managedFields?: ManagedFieldsEntry[] };
  spec?: { state?: string; reason?: string };
}

/**
 * Fallback when the audit log has no access changes: the current state, timed
 * by the last write to `spec.state` (or the creation time). Marked `current`,
 * since it is the state now and not a recorded change. `historyError` marks that
 * the audit log couldn't be read, so the view doesn't claim it found no changes.
 */
export function currentAccessEvent(
  platformAccess?: TimelinePlatformAccess,
  historyError = false
): EventOf<'access'> | undefined {
  const state = platformAccess?.spec?.state;
  if (!state) return undefined;
  const lastWrite = (platformAccess?.metadata?.managedFields ?? [])
    .filter(writesSpecState)
    .filter((entry) => Boolean(entry.time))
    .sort((a, b) => (b.time ?? '').localeCompare(a.time ?? ''))[0];
  return {
    id: 'access/current',
    type: 'access',
    timestamp: lastWrite?.time ?? platformAccess?.metadata?.creationTimestamp ?? '',
    state,
    reason: platformAccess?.spec?.reason || undefined,
    actor: lastWrite?.manager,
    actorKind: lastWrite?.manager === 'datum-staff-portal' ? 'staff' : 'unknown',
    current: true,
    historyError,
  };
}

// ─── Query windows ───────────────────────────────────────────────────────────

/** The activity API's largest query window. */
export const AUDIT_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface AuditWindow {
  startTime: string;
  endTime: string;
}

/**
 * The `index`-th 30-day window back from now (0 = the latest), in the activity
 * API's relative time format, so the same window keeps the same query key.
 */
export function auditWindow(index: number): AuditWindow {
  return {
    startTime: `now-${(index + 1) * AUDIT_WINDOW_DAYS}d`,
    endTime: index === 0 ? 'now' : `now-${index * AUDIT_WINDOW_DAYS}d`,
  };
}

/**
 * How many 30-day windows reach from `now` back to `since` (the user's signup),
 * at least one and at most `max`, so an old account doesn't fan out into many
 * queries.
 */
export function auditWindowCount(now: Date, since: string | undefined, max: number): number {
  const sinceMs = since ? new Date(since).getTime() : Number.NaN;
  if (Number.isNaN(sinceMs)) return 1;
  const windows = Math.ceil((now.getTime() - sinceMs) / (AUDIT_WINDOW_DAYS * DAY_MS));
  return Math.min(max, Math.max(1, windows));
}
