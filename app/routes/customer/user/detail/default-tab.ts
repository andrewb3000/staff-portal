/** A user-page tab that can be the landing tab at `/customers/users/:userId`. */
export type UserDefaultTab = 'overview' | 'account-risk';

/**
 * The tab `/customers/users/:userId` shows. Account & Risk until the timeline
 * work in phase 3 of #918 lands; then set it to `'overview'`. The index route
 * and the tab rail both read it, so this is the only line to change.
 */
export const USER_DEFAULT_TAB: UserDefaultTab = 'account-risk';
