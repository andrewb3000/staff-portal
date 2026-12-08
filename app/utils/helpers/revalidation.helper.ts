import type { ShouldRevalidateFunction, ShouldRevalidateFunctionArgs } from 'react-router';

/**
 * Same pathname and search on both sides: a `useRevalidator().revalidate()` call
 * (or a click on the link to the current page). React Router runs
 * `shouldRevalidate` for these too, so they must still be let through.
 */
const isSameUrl = ({ currentUrl, nextUrl }: ShouldRevalidateFunctionArgs): boolean =>
  currentUrl.pathname === nextUrl.pathname && currentUrl.search === nextUrl.search;

const isSubmission = ({ formMethod, actionResult }: ShouldRevalidateFunctionArgs): boolean =>
  Boolean(formMethod) || actionResult !== undefined;

const hasSameParams = (
  { currentParams, nextParams }: ShouldRevalidateFunctionArgs,
  paramNames: readonly string[]
): boolean => paramNames.every((name) => currentParams[name] === nextParams[name]);

/**
 * `shouldRevalidate` for a layout whose loader only depends on the given route
 * params: skip its loader on client navigations that keep those params (tab
 * switches, search-param changes), and defer to React Router's default for
 * submissions, explicit revalidations and navigations to another entity.
 *
 * Pass no params for a layout whose data never changes on client navigation.
 * Staff access is still enforced on every `/api/*` call by the server middleware.
 */
export const revalidateOnParamChange =
  (paramNames: readonly string[] = []): ShouldRevalidateFunction =>
  (args) => {
    if (isSubmission(args) || isSameUrl(args)) return args.defaultShouldRevalidate;
    return hasSameParams(args, paramNames) ? false : args.defaultShouldRevalidate;
  };
