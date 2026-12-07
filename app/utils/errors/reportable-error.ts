/**
 * An error that tells the person something the API client's toast cannot,
 * such as what a failed save left behind. It is shown even when its `cause`
 * is a failed request the client has already toasted.
 */
export class ReportableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ReportableError';
  }
}
