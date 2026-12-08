import { summarizeFanOut } from './fan-out.helper';
import { describe, expect, it } from 'vitest';

const fail = new Error('Request failed with status code 503');
const ok = { error: null };

describe('summarizeFanOut', () => {
  it('reports nothing when every project loaded', () => {
    expect(summarizeFanOut(['a', 'b'], [ok, ok])).toEqual({ failedProjects: [] });
  });

  it('names the projects that failed while others loaded', () => {
    expect(summarizeFanOut(['a', 'b', 'c'], [ok, { error: fail }, { error: fail }])).toEqual({
      failedProjects: ['b', 'c'],
    });
  });

  it('gives the first error when every project failed', () => {
    const first = new Error('first');
    expect(summarizeFanOut(['a', 'b'], [{ error: first }, { error: fail }])).toEqual({
      failedProjects: [],
      error: first,
    });
  });

  it('gives the project list error when the projects could not be listed', () => {
    expect(summarizeFanOut([], [], fail)).toEqual({ failedProjects: [], error: fail });
  });

  it('reports nothing for an organization with no projects', () => {
    expect(summarizeFanOut([], [])).toEqual({ failedProjects: [] });
  });
});
