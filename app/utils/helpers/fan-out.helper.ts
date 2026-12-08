/** What an org-wide list built from one query per project failed to load. */
export interface FanOutSummary {
  /** Projects whose query failed while others loaded; the list shows the rest. */
  readonly failedProjects: string[];
  /** Set when nothing loaded: the project list itself, or every project, failed. */
  readonly error?: unknown;
}

/**
 * Sums up a per-project fan-out. When some projects load, the list shows
 * their rows and names the ones that failed. When none load, the list has
 * nothing to show, so it gets an error to explain why it's empty.
 */
export function summarizeFanOut(
  projectNames: readonly string[],
  results: readonly { readonly error: unknown }[],
  projectsError?: unknown
): FanOutSummary {
  if (projectsError) return { failedProjects: [], error: projectsError };

  const failed = projectNames.filter((_, index) => results[index]?.error);
  if (failed.length > 0 && failed.length === projectNames.length) {
    return { failedProjects: [], error: results.find((result) => result.error)?.error };
  }
  return { failedProjects: failed };
}
