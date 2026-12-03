import {
  accessChangeEvents,
  actorKind,
  auditWindow,
  auditWindowCount,
  currentAccessEvent,
  fraudEvaluationEvents,
  recoveryLinkInfo,
  USER_ACTIONS_FILTER,
  userActionEvents,
  type TimelineAuditEvent,
} from './timeline-sources';
import { describe, expect, it } from 'vitest';

describe('fraudEvaluationEvents', () => {
  it('returns no events for no evaluations', () => {
    expect(fraudEvaluationEvents([])).toEqual([]);
  });

  it('makes one event per run in the history', () => {
    const events = fraudEvaluationEvents([
      {
        metadata: { name: 'eval-1' },
        status: {
          lastEvaluationTime: '2026-02-01T00:00:00Z',
          history: [
            { compositeScore: '12', decision: 'ACCEPTED', timestamp: '2026-01-01T00:00:00Z' },
            {
              compositeScore: '80',
              decision: 'REVIEW',
              timestamp: '2026-02-01T00:00:00Z',
              trigger: 'login',
            },
          ],
        },
      },
    ]);
    expect(events).toEqual([
      {
        id: 'fraud/eval-1/2026-01-01T00:00:00Z',
        type: 'fraud',
        timestamp: '2026-01-01T00:00:00Z',
        evaluation: 'eval-1',
        score: '12',
        decision: 'ACCEPTED',
        trigger: undefined,
      },
      {
        id: 'fraud/eval-1/2026-02-01T00:00:00Z',
        type: 'fraud',
        timestamp: '2026-02-01T00:00:00Z',
        evaluation: 'eval-1',
        score: '80',
        decision: 'REVIEW',
        trigger: 'login',
      },
    ]);
  });

  it('adds the latest run from the status when the history lacks it', () => {
    const events = fraudEvaluationEvents([
      {
        metadata: { name: 'eval-1' },
        status: {
          compositeScore: '5',
          decision: 'ACCEPTED',
          lastEvaluationTime: '2026-03-01T00:00:00Z',
        },
      },
    ]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ score: '5', decision: 'ACCEPTED', evaluation: 'eval-1' });
  });

  it('skips an evaluation that has never run', () => {
    expect(fraudEvaluationEvents([{ metadata: { name: 'eval-1' }, status: {} }])).toEqual([]);
  });
});

describe('recoveryLinkInfo', () => {
  it('is undefined for an ordinary email', () => {
    expect(recoveryLinkInfo({ labels: { other: 'x' } })).toBeUndefined();
    expect(recoveryLinkInfo(undefined)).toBeUndefined();
  });

  it('reads a self-service recovery link', () => {
    expect(
      recoveryLinkInfo({ labels: { 'identity.miloapis.com/recovery-requested-by': 'self' } })
    ).toEqual({ requestedBy: 'self', requester: undefined, reason: undefined });
  });

  it('reads the requester and reason of a support recovery link', () => {
    expect(
      recoveryLinkInfo({
        labels: { 'identity.miloapis.com/recovery-requested-by': 'support' },
        annotations: {
          'identity.miloapis.com/recovery-requester': 'ada@datum.net',
          'identity.miloapis.com/recovery-reason': 'Lost device',
        },
      })
    ).toEqual({ requestedBy: 'support', requester: 'ada@datum.net', reason: 'Lost device' });
  });
});

describe('userActionEvents', () => {
  const call = (overrides: Partial<TimelineAuditEvent>): TimelineAuditEvent => ({
    auditID: 'id-1',
    verb: 'create',
    objectRef: { resource: 'projects', name: 'web', namespace: 'organization-acme' },
    responseStatus: { code: 201 },
    requestReceivedTimestamp: '2026-01-01T00:00:00Z',
    ...overrides,
  });

  it('keeps writes and drops reads', () => {
    const events = userActionEvents([
      call({ auditID: 'a', verb: 'create' }),
      call({ auditID: 'b', verb: 'get' }),
      call({ auditID: 'c', verb: 'list' }),
      call({ auditID: 'd', verb: 'delete' }),
    ]);
    expect(events.map((e) => e.id)).toEqual(['action/a', 'action/d']);
  });

  it('maps the resource, scope and outcome', () => {
    const [event] = userActionEvents([
      call({
        annotations: {
          'platform.miloapis.com/scope.type': 'organization',
          'platform.miloapis.com/scope.name': 'acme',
        },
      }),
    ]);
    expect(event).toEqual({
      id: 'action/id-1',
      type: 'action',
      timestamp: '2026-01-01T00:00:00Z',
      verb: 'create',
      resource: 'projects',
      name: 'web',
      namespace: 'organization-acme',
      scope: { type: 'organization', name: 'acme' },
      code: 201,
      failed: false,
    });
  });

  it('marks calls with a status of 400 or more as failed', () => {
    const [ok, denied, error] = userActionEvents([
      call({ auditID: 'a', responseStatus: { code: 399 } }),
      call({ auditID: 'b', responseStatus: { code: 403 } }),
      call({ auditID: 'c', responseStatus: { code: 500 } }),
    ]);
    expect([ok.failed, denied.failed, error.failed]).toEqual([false, true, true]);
  });

  it('leaves the scope out for platform-wide calls', () => {
    const [event] = userActionEvents([
      call({
        annotations: {
          'platform.miloapis.com/scope.type': 'global',
          'platform.miloapis.com/scope.name': '',
        },
      }),
    ]);
    expect(event.scope).toBeUndefined();
  });

  it('keeps the capitalized scope types the audit log uses', () => {
    const [event] = userActionEvents([
      call({
        annotations: {
          'platform.miloapis.com/scope.type': 'Project',
          'platform.miloapis.com/scope.name': 'web',
        },
      }),
    ]);
    expect(event.scope).toEqual({ type: 'Project', name: 'web' });
  });

  it('drops creates that only read data', () => {
    const events = userActionEvents([
      call({
        auditID: 'a',
        objectRef: { apiGroup: 'activity.miloapis.com', resource: 'auditlogqueries' },
      }),
      call({ auditID: 'b', objectRef: { apiGroup: 'o11y.miloapis.com', resource: 'metrics' } }),
      call({
        auditID: 'c',
        objectRef: { apiGroup: 'usage.billing.miloapis.com', resource: 'usagequeries' },
      }),
      call({
        auditID: 'd',
        objectRef: { apiGroup: 'networking.datumapis.com', resource: 'networks' },
      }),
      call({
        auditID: 'e',
        objectRef: { apiGroup: 'authorization.k8s.io', resource: 'selfsubjectaccessreviews' },
      }),
      call({
        auditID: 'f',
        objectRef: { apiGroup: 'authorization.k8s.io', resource: 'subjectaccessreviews' },
      }),
    ]);
    expect(events.map((e) => e.id)).toEqual(['action/d']);
  });
});

describe('USER_ACTIONS_FILTER', () => {
  it('asks for writes and leaves out read-only query resources', () => {
    expect(USER_ACTIONS_FILTER).toBe(
      "verb in ['create', 'update', 'patch', 'delete'] && " +
        "!objectRef.resource.endsWith('queries') && " +
        "!(objectRef.apiGroup in ['o11y.miloapis.com', 'authorization.k8s.io'])"
    );
  });
});

describe('actorKind', () => {
  it('tells service accounts from people', () => {
    expect(actorKind('system:serviceaccount:milo-system:controller')).toBe('system');
    expect(actorKind('ada@datum.net')).toBe('staff');
    expect(actorKind(undefined)).toBe('unknown');
  });
});

describe('accessChangeEvents', () => {
  const write = (
    auditID: string,
    at: string,
    spec: { state?: string; reason?: string },
    username = 'system:serviceaccount:milo-system:milo'
  ): TimelineAuditEvent => ({
    auditID,
    verb: 'patch',
    user: { username },
    requestObject: { spec },
    responseObject: { spec },
    requestReceivedTimestamp: at,
  });

  it('returns no events for no audit events', () => {
    expect(accessChangeEvents([])).toEqual([]);
  });

  it('pairs consecutive events into old and new state, starting from Pending at the create', () => {
    const events = accessChangeEvents([
      write('c', '2026-01-03T00:00:00Z', { state: 'Approved' }, 'ada@datum.net'),
      { ...write('a', '2026-01-01T00:00:00Z', { state: 'Pending' }), verb: 'create' },
      write('b', '2026-01-02T00:00:00Z', { state: 'Suspended', reason: 'Fraud review' }),
    ]);
    expect(events).toEqual([
      {
        id: 'access/b',
        type: 'access',
        timestamp: '2026-01-02T00:00:00Z',
        state: 'Suspended',
        previous: 'Pending',
        reason: 'Fraud review',
        actor: 'system:serviceaccount:milo-system:milo',
        actorKind: 'system',
        current: false,
      },
      {
        id: 'access/c',
        type: 'access',
        timestamp: '2026-01-03T00:00:00Z',
        state: 'Approved',
        previous: 'Suspended',
        reason: undefined,
        actor: 'ada@datum.net',
        actorKind: 'staff',
        current: false,
      },
    ]);
  });

  it('leaves the first previous state unset when the history is cut off before the create', () => {
    const events = accessChangeEvents([
      write('b', '2026-06-02T00:00:00Z', { state: 'Denied' }, 'ada@datum.net'),
      write('a', '2026-06-01T00:00:00Z', { state: 'Approved' }),
    ]);
    expect(events.map(({ id, state, previous }) => ({ id, state, previous }))).toEqual([
      { id: 'access/a', state: 'Approved', previous: undefined },
      { id: 'access/b', state: 'Denied', previous: 'Approved' },
    ]);
  });

  it('never claims a change from Pending without the create', () => {
    const [event] = accessChangeEvents([
      write('a', '2026-06-01T00:00:00Z', { state: 'Denied' }, 'ada@datum.net'),
    ]);
    expect(event).toMatchObject({ state: 'Denied', previous: undefined });
  });

  it('drops writes that leave the state unchanged', () => {
    const events = accessChangeEvents([
      write('a', '2026-01-01T00:00:00Z', { state: 'Approved' }),
      write('b', '2026-01-02T00:00:00Z', { state: 'Approved', reason: 'edited' }),
      write('c', '2026-01-03T00:00:00Z', {}),
    ]);
    expect(events.map((e) => e.id)).toEqual(['access/a']);
  });

  it('shows a create that starts approved as set, with its reason', () => {
    const [event] = accessChangeEvents([
      {
        auditID: 'a',
        verb: 'create',
        user: { username: 'system:serviceaccount:milo-system:milo' },
        requestObject: { spec: { state: 'Approved', reason: 'Auto-approved' } },
        responseObject: { spec: { state: 'Approved', reason: 'Auto-approved' } },
        requestReceivedTimestamp: '2026-01-01T00:00:00Z',
      },
    ]);
    expect(event).toMatchObject({
      state: 'Approved',
      previous: undefined,
      reason: 'Auto-approved',
    });
  });

  it("does not repeat the object's old reason on a patch that sent none", () => {
    const [, approved] = accessChangeEvents([
      {
        auditID: 'a',
        verb: 'patch',
        requestObject: { spec: { state: 'Rejected', reason: 'Spam' } },
        responseObject: { spec: { state: 'Rejected', reason: 'Spam' } },
        requestReceivedTimestamp: '2026-01-01T00:00:00Z',
      },
      {
        auditID: 'b',
        verb: 'patch',
        requestObject: { spec: { state: 'Approved' } },
        responseObject: { spec: { state: 'Approved', reason: 'Spam' } },
        requestReceivedTimestamp: '2026-01-02T00:00:00Z',
      },
    ]);
    expect(approved).toMatchObject({ state: 'Approved', previous: 'Rejected', reason: undefined });
  });

  it('reads the new state from the request when the response has none', () => {
    const [event] = accessChangeEvents([
      {
        auditID: 'a',
        verb: 'patch',
        requestObject: { spec: { state: 'Rejected', reason: 'Spam' } },
        requestReceivedTimestamp: '2026-01-01T00:00:00Z',
      },
    ]);
    expect(event).toMatchObject({ state: 'Rejected', reason: 'Spam', actorKind: 'unknown' });
  });
});

describe('currentAccessEvent', () => {
  it('is undefined without a state', () => {
    expect(currentAccessEvent(undefined)).toBeUndefined();
    expect(currentAccessEvent({ spec: {} })).toBeUndefined();
  });

  it('times the current state by the last write to spec.state', () => {
    const event = currentAccessEvent({
      metadata: {
        creationTimestamp: '2026-01-01T00:00:00Z',
        managedFields: [
          {
            manager: 'milo',
            time: '2026-01-01T00:00:00Z',
            fieldsV1: { 'f:spec': { 'f:state': {} } },
          },
          {
            manager: 'datum-staff-portal',
            time: '2026-02-01T00:00:00Z',
            fieldsV1: { 'f:spec': { 'f:state': {}, 'f:reason': {} } },
          },
          { manager: 'milo', time: '2026-03-01T00:00:00Z', fieldsV1: { 'f:status': {} } },
        ],
      },
      spec: { state: 'Suspended', reason: 'Chargeback' },
    });
    expect(event).toEqual({
      id: 'access/current',
      type: 'access',
      timestamp: '2026-02-01T00:00:00Z',
      state: 'Suspended',
      reason: 'Chargeback',
      actor: 'datum-staff-portal',
      actorKind: 'staff',
      current: true,
      historyError: false,
    });
  });

  it('marks the fallback when the audit log could not be read', () => {
    expect(currentAccessEvent({ spec: { state: 'Approved' } }, true)).toMatchObject({
      current: true,
      historyError: true,
    });
  });

  it('falls back to the creation time when no write to the state is recorded', () => {
    const event = currentAccessEvent({
      metadata: { creationTimestamp: '2026-01-01T00:00:00Z' },
      spec: { state: 'Pending' },
    });
    expect(event).toMatchObject({ timestamp: '2026-01-01T00:00:00Z', actor: undefined });
  });
});

describe('auditWindow', () => {
  it('steps back in 30-day windows from now', () => {
    expect(auditWindow(0)).toEqual({ startTime: 'now-30d', endTime: 'now' });
    expect(auditWindow(2)).toEqual({ startTime: 'now-90d', endTime: 'now-60d' });
  });
});

describe('auditWindowCount', () => {
  const now = new Date('2026-03-31T00:00:00Z');

  it('covers back to signup, capped at the maximum', () => {
    expect(auditWindowCount(now, '2026-03-20T00:00:00Z', 6)).toBe(1);
    expect(auditWindowCount(now, '2026-01-15T00:00:00Z', 6)).toBe(3);
    expect(auditWindowCount(now, '2020-01-01T00:00:00Z', 6)).toBe(6);
  });

  it('is one window when signup is unknown or in the future', () => {
    expect(auditWindowCount(now, undefined, 6)).toBe(1);
    expect(auditWindowCount(now, 'not-a-date', 6)).toBe(1);
    expect(auditWindowCount(now, '2027-01-01T00:00:00Z', 6)).toBe(1);
  });
});
