/**
 * chat — talk to your NanoMika agent from the terminal.
 *
 * Usage:
 *   pnpm run chat <message...>   send a message and print the reply
 *   pnpm run chat                interactive chat (needs a terminal); with
 *                                piped input, print what arrived while no chat
 *                                was open and exit
 *
 * Sends the message through the CLI channel (Unix socket) to the wired agent.
 * One-shot mode reads replies until the stream goes quiet, then exits.
 * Interactive mode keeps the connection open, prints replies as they arrive
 * (several per message, or none, or scheduled output) and exits on Ctrl-D,
 * Ctrl-C or /exit. Anything the agent sent while no chat was connected (a late
 * reply, a scheduled task's output, an approval request) is printed first,
 * marked "[earlier]". The host serves one chat client at a time: a newer
 * `pnpm run chat` takes over and the older one is told so.
 *
 * Preconditions: the NanoMika host is running (`pnpm start` or `pnpm dev`)
 * and an agent group is wired to `cli/local` (the host creates one on first
 * start; see src/bootstrap.ts).
 */
import net from 'net';
import path from 'path';
import readline from 'readline';

import { DATA_DIR } from '../src/config.js';

const SILENCE_MS = 2000; // exit after this much quiet time following the first reply
const TOTAL_TIMEOUT_MS = 120_000; // hard stop
const CATCH_UP_MS = 500; // with no message: how long to wait for missed messages

function socketPath(): string {
  return path.join(DATA_DIR, 'cli.sock');
}

type Frame = { text?: unknown; backlog?: unknown; superseded?: unknown };

/** Parse newline-delimited JSON frames from the socket; non-JSON lines are ignored. */
function onFrames(socket: net.Socket, handle: (frame: Frame) => void): void {
  let buffer = '';
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      try {
        handle(JSON.parse(line));
      } catch {
        // Ignore non-JSON lines — forward compatibility.
      }
    }
  });
}

const SUPERSEDED_MSG = 'chat: another `pnpm run chat` took over the terminal channel; its replies go there.';

/** The text to print for a reply frame ("[earlier]" for backlog), or null if it carries none. */
function replyText(frame: Frame): string | null {
  if (typeof frame.text !== 'string') return null;
  return frame.backlog === true ? `[earlier] ${frame.text}` : frame.text;
}

function main(): void {
  const text = process.argv.slice(2).join(' ').trim();
  const catchUpOnly = text.length === 0;
  const interactive = catchUpOnly && process.stdin.isTTY === true;
  let missedCount = 0;
  let connected = false;

  const socket = net.connect(socketPath());

  socket.on('error', (err) => {
    if (interactive && connected) return hostGone();
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT' || e.code === 'ECONNREFUSED') {
      console.error(`chat: cannot reach NanoMika host at ${socketPath()} (${e.code}).`);
      console.error('Is the host running? Start it with `pnpm start` (or `pnpm dev`) in another terminal.');
    } else {
      console.error('CLI socket error:', err);
    }
    process.exit(2);
  });

  let firstReplySeen = false;
  let silenceTimer: NodeJS.Timeout | null = null;
  let hardTimer: NodeJS.Timeout | null = null;

  function scheduleExit(): void {
    if (silenceTimer) clearTimeout(silenceTimer);
    silenceTimer = setTimeout(() => {
      socket.end();
      process.exit(0);
    }, SILENCE_MS);
  }

  function hostGone(): never {
    process.stdout.write('\n');
    console.error('chat: lost the connection to the NanoMika host. Restart it with `pnpm start`.');
    process.exit(1);
  }

  socket.on('connect', () => {
    connected = true;
    if (interactive) {
      socket.write(JSON.stringify({ backlog: true }) + '\n');
      setTimeout(() => startRepl(socket), CATCH_UP_MS);
      return;
    }
    if (catchUpOnly) {
      socket.write(JSON.stringify({ backlog: true }) + '\n');
      setTimeout(() => {
        if (missedCount === 0) console.log('(no new messages)');
        socket.end();
        process.exit(0);
      }, CATCH_UP_MS);
      return;
    }
    socket.write(JSON.stringify({ text }) + '\n');
    hardTimer = setTimeout(() => {
      if (!firstReplySeen) {
        console.error(`timeout: no reply in ${TOTAL_TIMEOUT_MS}ms`);
        socket.end();
        process.exit(3);
      }
    }, TOTAL_TIMEOUT_MS);
  });

  onFrames(socket, (msg) => {
    if (msg.superseded === true) {
      if (interactive) return replSuperseded();
      console.error(SUPERSEDED_MSG);
      socket.end();
      process.exit(4);
    }
    const out = replyText(msg);
    if (out === null) return;
    if (interactive) return replPrint(out);
    process.stdout.write(out + '\n');
    if (msg.backlog === true) {
      // Missed while no chat was open: print it, keep waiting for the reply.
      missedCount++;
    } else {
      firstReplySeen = true;
      if (hardTimer) {
        clearTimeout(hardTimer);
        hardTimer = null;
      }
      scheduleExit();
    }
  });

  socket.on('close', () => {
    if (interactive) return hostGone();
    if (silenceTimer) clearTimeout(silenceTimer);
    if (hardTimer) clearTimeout(hardTimer);
    if (!firstReplySeen && !catchUpOnly) console.error('chat: the host closed the connection before a reply arrived.');
    process.exit(firstReplySeen || catchUpOnly ? 0 : 3);
  });
}

let rl: readline.Interface | null = null;

function replPrint(out: string): void {
  if (!rl) {
    process.stdout.write(out + '\n');
    return;
  }
  // Wipe the half-typed line, print the reply, then redraw the prompt and the input.
  readline.cursorTo(process.stdout, 0);
  readline.clearLine(process.stdout, 0);
  process.stdout.write(out + '\n');
  rl.prompt(true);
}

function replSuperseded(): never {
  process.stdout.write('\n');
  console.error(SUPERSEDED_MSG);
  process.exit(4);
}

function startRepl(socket: net.Socket): void {
  console.log('NanoMika is listening. Ctrl-D or /exit to quit.');
  rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'you> ' });
  rl.on('line', (line) => {
    const msg = line.trim();
    if (msg === '/exit') return rl!.close();
    if (msg) socket.write(JSON.stringify({ text: msg }) + '\n');
    rl!.prompt();
  });
  rl.on('close', () => {
    socket.end();
    process.exit(0);
  });
  rl.prompt();
}

main();
