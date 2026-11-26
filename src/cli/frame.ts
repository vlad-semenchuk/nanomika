/**
 * Wire format of the socket transport (host caller). Caller identity is NOT
 * carried in the frame — the server fills it in (see CallerContext).
 */

export type RequestFrame = {
  /** Correlation key set by the client. */
  id: string;
  /** Registry name, e.g. "list-groups". */
  command: string;
  /** Command-specific. Each command's parseArgs validates. */
  args: Record<string, unknown>;
};

export type ResponseFrame =
  | { id: string; ok: true; data: unknown }
  | { id: string; ok: false; error: { code: ErrorCode; message: string } };

export type ErrorCode =
  | 'unknown-command'
  | 'invalid-args'
  | 'permission-denied'
  | 'forbidden'
  | 'not-found'
  | 'handler-error'
  | 'transport-error';

/**
 * Filled in by the transport adapter on the server side. Handlers read
 * caller identity from here, never from the frame. Only the host socket
 * exists.
 */
export type CallerContext = { caller: 'host' };
