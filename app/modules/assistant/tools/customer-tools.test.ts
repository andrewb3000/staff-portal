import { createCustomerTools } from './customer-tools';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { datumGet, datumPost } = vi.hoisted(() => ({ datumGet: vi.fn(), datumPost: vi.fn() }));

vi.mock('./api-helpers', () => ({ datumGet, datumPost }));

const SEARCH = '/apis/search.miloapis.com/v1alpha1/resourcesearchqueries';

const options = { toolCallId: 'call-1', messages: [], context: {} };

const searchUsers = async (query: string) => {
  const tool = createCustomerTools({ accessToken: 'token' }).searchUsers as unknown as {
    execute: (input: unknown, options: unknown) => Promise<any>;
  };
  return tool.execute({ query }, options);
};

const user = (name: string, email: string, givenName?: string, familyName?: string) => ({
  metadata: { name },
  spec: { email, givenName, familyName },
});

const casey = user('123456789', 'casey@example.test', 'Casey', 'Example');

afterEach(() => {
  vi.resetAllMocks();
});

describe('searchUsers', () => {
  it('searches the index by name, best match first', async () => {
    datumPost.mockResolvedValue({
      status: {
        results: [
          { relevanceScore: 0.2, resource: user('1', 'other@example.test', 'Cassie', 'Sample') },
          { relevanceScore: 0.9, resource: casey },
        ],
      },
    });

    const result = await searchUsers('  Casey Example ');

    expect(datumGet).not.toHaveBeenCalled();
    const [path, body] = datumPost.mock.calls[0];
    expect(path).toBe(SEARCH);
    expect(body.spec.query).toBe('Casey Example');
    expect(body.spec.targetResources).toEqual([
      { group: 'iam.miloapis.com', version: 'v1alpha1', kind: 'User' },
    ]);
    expect(result.results.map((r: any) => r.email)).toEqual([
      'casey@example.test',
      'other@example.test',
    ]);
    expect(result.results[0]).toMatchObject({
      name: '123456789',
      givenName: 'Casey',
      familyName: 'Example',
      url: '/customers/users/123456789',
    });
  });

  it('answers an exact email from the users API without searching', async () => {
    datumGet.mockResolvedValue({ items: [casey] });

    const result = await searchUsers('casey@example.test');

    expect(datumGet.mock.calls[0][0]).toContain(
      `fieldSelector=${encodeURIComponent('spec.email=casey@example.test')}`
    );
    expect(datumPost).not.toHaveBeenCalled();
    expect(result.results).toHaveLength(1);
  });

  it('answers a user ID from the users API without searching', async () => {
    datumGet.mockResolvedValue({ items: [casey] });

    await searchUsers('123456789');

    expect(datumGet.mock.calls[0][0]).toContain(
      `fieldSelector=${encodeURIComponent('metadata.name=123456789')}`
    );
    expect(datumPost).not.toHaveBeenCalled();
  });

  it('falls back to the index when an exact email finds nobody', async () => {
    datumGet.mockResolvedValue({ items: [] });
    datumPost.mockResolvedValue({ status: { results: [{ resource: casey }] } });

    const result = await searchUsers('Casey@Example.test');

    expect(datumPost).toHaveBeenCalledOnce();
    expect(result.results[0].email).toBe('casey@example.test');
  });

  it('passes an API error back to the assistant', async () => {
    datumPost.mockResolvedValue({ error: 'API 403: forbidden' });

    expect(await searchUsers('example')).toEqual({ error: 'API 403: forbidden' });
  });

  it('returns no results when the index has none', async () => {
    datumPost.mockResolvedValue({ status: {} });

    expect(await searchUsers('nobody')).toEqual({ results: [], query: 'nobody' });
  });
});

const runTool = async (name: string, input: unknown) => {
  const tools = createCustomerTools({ accessToken: 'token' }) as unknown as Record<
    string,
    { execute: (input: unknown, options: unknown) => Promise<any> }
  >;
  return tools[name].execute(input, options);
};

const org = (name: string, displayName: string, businessName?: string) => ({
  metadata: { name, annotations: { 'kubernetes.io/display-name': displayName } },
  spec: { type: 'Standard', contactInfo: businessName ? { businessName } : undefined },
  status: {
    conditions: [
      { type: 'Ready', status: 'True' },
      { type: 'OnboardingComplete', status: 'False', reason: 'AwaitingPaymentMethod' },
    ],
  },
});

const acme = org('acme-x7k2', 'Acme', 'Acme Corp Ltd');

describe('searchOrganizations', () => {
  it('searches the index by display or company name, best match first', async () => {
    datumPost.mockResolvedValue({
      status: {
        results: [
          { relevanceScore: 0.1, resource: org('other', 'Acme Labs') },
          { relevanceScore: 0.8, resource: acme },
        ],
      },
    });

    const result = await runTool('searchOrganizations', { query: ' acme corp ' });

    const [path, body] = datumPost.mock.calls[0];
    expect(path).toBe(SEARCH);
    expect(body.spec.query).toBe('acme corp');
    expect(body.spec.targetResources).toEqual([
      { group: 'resourcemanager.miloapis.com', version: 'v1alpha1', kind: 'Organization' },
    ]);
    expect(datumGet).not.toHaveBeenCalled();
    expect(result.results.map((r: any) => r.name)).toEqual(['acme-x7k2', 'other']);
    expect(result.results[0]).toEqual({
      name: 'acme-x7k2',
      displayName: 'Acme',
      businessName: 'Acme Corp Ltd',
      type: 'Standard',
      onboardingComplete: false,
      onboardingReason: 'AwaitingPaymentMethod',
      ready: true,
      url: '/customers/organizations/acme-x7k2',
    });
  });

  it('looks up an exact ID when the index finds nothing', async () => {
    datumPost.mockResolvedValue({ status: { results: [] } });
    datumGet.mockResolvedValue(acme);

    const result = await runTool('searchOrganizations', { query: 'organizations/acme-x7k2' });

    expect(datumGet.mock.calls[0][0]).toBe(
      '/apis/resourcemanager.miloapis.com/v1alpha1/organizations/acme-x7k2'
    );
    expect(result.results.map((r: any) => r.name)).toEqual(['acme-x7k2']);
  });

  it('returns no results when the exact ID does not exist', async () => {
    datumPost.mockResolvedValue({ status: { results: [] } });
    datumGet.mockResolvedValue({ error: 'API 404: not found', status: 404 });

    expect(await runTool('searchOrganizations', { query: 'nope' })).toEqual({
      results: [],
      query: 'nope',
    });
  });

  it('does not try an exact lookup for a query that cannot be an ID', async () => {
    datumPost.mockResolvedValue({ status: { results: [] } });

    const result = await runTool('searchOrganizations', { query: 'Acme Corp' });

    expect(datumGet).not.toHaveBeenCalled();
    expect(result.results).toEqual([]);
  });

  it('still finds an exact ID when the index fails', async () => {
    datumPost.mockResolvedValue({ error: 'API 503: unavailable' });
    datumGet.mockResolvedValue(acme);

    const result = await runTool('searchOrganizations', { query: 'acme-x7k2' });

    expect(result.results.map((r: any) => r.name)).toEqual(['acme-x7k2']);
  });

  it('reports the index error when the exact lookup finds nothing either', async () => {
    datumPost.mockResolvedValue({ error: 'API 503: unavailable' });
    datumGet.mockResolvedValue({ error: 'API 404: not found', status: 404 });

    expect(await runTool('searchOrganizations', { query: 'acme-x7k2' })).toEqual({
      error: 'API 503: unavailable',
    });
  });
});

describe('searchProjects', () => {
  it('searches the index and returns each project with its organization', async () => {
    datumPost.mockResolvedValue({
      status: {
        results: [
          {
            resource: {
              metadata: {
                name: 'web-9f3a',
                annotations: { 'kubernetes.io/description': 'Marketing site' },
              },
              spec: { ownerRef: { kind: 'Organization', name: 'acme-x7k2' } },
            },
          },
        ],
      },
    });

    const result = await runTool('searchProjects', { query: 'marketing' });

    expect(datumPost.mock.calls[0][1].spec.targetResources[0].kind).toBe('Project');
    expect(result.results).toEqual([
      {
        name: 'web-9f3a',
        displayName: 'Marketing site',
        orgName: 'acme-x7k2',
        orgUrl: '/customers/organizations/acme-x7k2',
        ready: null,
        url: '/customers/projects/web-9f3a',
      },
    ]);
  });
});

describe('listOrgMembers', () => {
  const membership = (userName: string, user?: Record<string, string>) => ({
    metadata: { name: `member-${userName}` },
    spec: {
      organizationRef: { name: 'acme-x7k2' },
      userRef: { name: userName },
      roles: [{ name: 'owner', namespace: 'organization-acme-x7k2' }],
    },
    status: user ? { user } : {},
  });

  it("reads each member's user from the membership status", async () => {
    datumGet.mockResolvedValueOnce({
      items: [membership('111', { email: 'casey@example.test', givenName: 'Casey' })],
    });

    const result = await runTool('listOrgMembers', { orgName: 'organizations/acme-x7k2' });

    expect(datumGet).toHaveBeenCalledOnce();
    expect(datumGet.mock.calls[0][0]).toContain('/organizations/acme-x7k2/control-plane/');
    expect(result.members).toEqual([
      {
        userName: '111',
        email: 'casey@example.test',
        givenName: 'Casey',
        familyName: null,
        roles: ['owner'],
        url: '/customers/users/111',
      },
    ]);
  });

  it('reads the user from the users API when the status has no email', async () => {
    datumGet
      .mockResolvedValueOnce({ items: [membership('222')] })
      .mockResolvedValueOnce(user('222', 'sam@example.test', 'Sam', 'Sample'));

    const result = await runTool('listOrgMembers', { orgName: 'acme-x7k2' });

    expect(datumGet.mock.calls[1][0]).toBe('/apis/iam.miloapis.com/v1alpha1/users/222');
    expect(result.members[0]).toMatchObject({
      userName: '222',
      email: 'sam@example.test',
      givenName: 'Sam',
      familyName: 'Sample',
    });
  });

  it('keeps a member whose user cannot be read, with the error', async () => {
    datumGet
      .mockResolvedValueOnce({ items: [membership('333')] })
      .mockResolvedValueOnce({ error: 'API 403: forbidden', status: 403 });

    const result = await runTool('listOrgMembers', { orgName: 'acme-x7k2' });

    expect(result.members[0]).toMatchObject({
      userName: '333',
      email: null,
      userError: 'API 403: forbidden',
    });
  });
});
