import { respondWithApiError } from './error-response';
import { logApiError } from '@/server/logger';
import { NotFoundError } from '@/utils/errors';
import { captureApiError } from '@/utils/logger';
import { Hono } from 'hono';
import { requestId } from 'hono/request-id';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const debug = vi.fn();
const env = vi.hoisted(() => ({ isDebug: false }));

vi.mock('@/utils/config/env.server', () => ({ env }));
vi.mock('@/server/logger', () => ({ logApiError: vi.fn() }));
vi.mock('@/utils/logger', () => ({
  captureApiError: vi.fn(),
  createRequestLogger: () => ({ debug }),
}));

/** One route that throws, answered the way the API routes answer failures. */
const appThrowing = (error: unknown) => {
  const app = new Hono();
  app.use(requestId({ generator: () => 'req-1' }));
  app.get('/api/cluster/health', async (c) => {
    const startTime = performance.now();
    try {
      throw error;
    } catch (caught) {
      return respondWithApiError(c, caught, { startTime, path: '/cluster/health' });
    }
  });
  return app;
};

const request = () =>
  new Request('http://localhost/api/cluster/health', {
    headers: { 'User-Agent': 'vitest', 'x-forwarded-for': '203.0.113.7' },
  });

describe('respondWithApiError', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.isDebug = false;
  });

  it("answers with the error's status and the route's own path", async () => {
    const res = await appThrowing(new NotFoundError('Cluster not found', 'req-1')).fetch(request());

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toMatchObject({
      requestId: 'req-1',
      error: 'Cluster not found',
      path: '/cluster/health',
    });
  });

  it('logs and reports the request path, with the user agent and IP', async () => {
    const error = new Error('upstream unavailable');
    await appThrowing(error).fetch(request());

    expect(logApiError).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      error,
      expect.objectContaining({
        path: '/api/cluster/health',
        method: 'GET',
        userAgent: 'vitest',
        ip: '203.0.113.7',
        duration: expect.any(Number),
      })
    );
    expect(captureApiError).toHaveBeenCalledExactlyOnceWith(error, {
      url: '/api/cluster/health',
      method: 'GET',
      requestId: 'req-1',
    });
  });

  it('logs a given path instead of the request path', async () => {
    const app = new Hono();
    app.use(requestId({ generator: () => 'req-1' }));
    app.get('/api/internal/x', (c) =>
      respondWithApiError(c, new Error('boom'), {
        startTime: performance.now(),
        path: 'x',
        logPath: 'x',
      })
    );

    await app.fetch(new Request('http://localhost/api/internal/x'));

    expect(logApiError).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ path: 'x' })
    );
  });

  it('reports to Sentry only what is an Error', async () => {
    await appThrowing('a thrown string').fetch(request());

    expect(captureApiError).not.toHaveBeenCalled();
  });

  it('logs the full error only in debug mode', async () => {
    await appThrowing(new Error('boom')).fetch(request());
    expect(debug).not.toHaveBeenCalled();

    env.isDebug = true;
    await appThrowing(new Error('boom')).fetch(request());
    expect(debug).toHaveBeenCalledOnce();
  });
});
