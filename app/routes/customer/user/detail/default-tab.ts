/** A user-page tab that can be the landing tab at `/customers/users/:userId`. */
export type UserDefaultTab = 'overview' | 'account-risk';

/**
 * The tab `/customers/users/:userId` shows. The index route and the tab rail
 * both read it, so switching the landing tab is this one line.
 */
export const USER_DEFAULT_TAB: UserDefaultTab = 'overview';
