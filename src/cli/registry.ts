/**
 * Command registry — single source of truth for what `ncl` can do.
 *
 * Each resource file under `resources/` calls `register()` at top level,
 * and `resources/index.ts` imports them all for side effects so the
 * registry is populated before the host's CLI server accepts connections.
 */

export type CommandDef<TArgs = unknown, TData = unknown> = {
  name: string;
  description: string;
  /** Resource this command belongs to (for help grouping). */
  resource?: string;
  /** Validates `frame.args` and produces the typed handler input. Throws on invalid. */
  parseArgs: (raw: Record<string, unknown>) => TArgs;
  handler: (args: TArgs) => Promise<TData>;
};

const registry = new Map<string, CommandDef>();

export function register<TArgs, TData>(def: CommandDef<TArgs, TData>): void {
  if (registry.has(def.name)) {
    throw new Error(`CLI command "${def.name}" already registered`);
  }
  registry.set(def.name, def as CommandDef);
}

export function lookup(name: string): CommandDef | undefined {
  return registry.get(name);
}

export function listCommands(): CommandDef[] {
  return [...registry.values()].sort((a, b) => a.name.localeCompare(b.name));
}
