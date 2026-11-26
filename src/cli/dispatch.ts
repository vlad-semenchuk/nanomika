/**
 * Command dispatcher. The socket server (host caller) calls dispatch() with
 * a frame and a CallerContext.
 */
import type { CallerContext, ErrorCode, RequestFrame, ResponseFrame } from './frame.js';
import { lookup } from './registry.js';

export async function dispatch(req: RequestFrame, ctx: CallerContext): Promise<ResponseFrame> {
  // Normalise --dash-keys to underscore_keys up front, so the scope checks
  // below see the same keys the handlers use. Two spellings of one key with
  // different values (e.g. agent_group_id and agent-group-id) are refused.
  const args: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(req.args ?? {})) {
    const key = k.replace(/-/g, '_');
    if (key in args && args[key] !== v) return err(req.id, 'invalid-args', `conflicting values for --${k}`);
    args[key] = v;
  }
  req = { ...req, args };

  let cmd = lookup(req.command);

  // Fallback: if the full command isn't registered, treat the trailing
  // dash-segments as the target ID. Clients join all positional args with
  // dashes, and ids contain dashes themselves, so try the longest registered
  // prefix first: `ncl sessions get sess-1-ab` → "sessions-get-sess-1-ab"
  // → "sessions-get" + id "sess-1-ab".
  for (let idx = req.command.lastIndexOf('-'); !cmd && idx > 0; idx = req.command.lastIndexOf('-', idx - 1)) {
    const shortened = req.command.slice(0, idx);
    const fallback = lookup(shortened);
    if (fallback) {
      cmd = fallback;
      req = { ...req, command: shortened, args: { ...req.args, id: req.args.id ?? req.command.slice(idx + 1) } };
    }
  }

  if (!cmd) {
    return err(req.id, 'unknown-command', `no command "${req.command}"`);
  }

  let parsed: unknown;
  try {
    parsed = cmd.parseArgs(req.args);
  } catch (e) {
    return err(req.id, 'invalid-args', errMsg(e));
  }

  try {
    const data = await cmd.handler(parsed, ctx);

    return { id: req.id, ok: true, data };
  } catch (e) {
    return err(req.id, 'handler-error', errMsg(e));
  }
}

function err(id: string, code: ErrorCode, message: string): ResponseFrame {
  return { id, ok: false, error: { code, message } };
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
