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
