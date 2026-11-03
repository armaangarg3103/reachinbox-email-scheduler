import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server, type Socket } from "node:net";

// Shared helpers for the proof scripts. Run them from /backend (npm run load-test / restart-test),
// so the backend's .env is loaded and its modules resolve.

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface Sink {
  port: number;
  /** Message-ID -> how many times the SMTP server received that message. */
  deliveries: Map<string, number>;
  close: () => Promise<void>;
}

// Handles one SMTP connection: just enough of RFC 5321 (EHLO, AUTH PLAIN/LOGIN, MAIL, RCPT, DATA, QUIT)
// for nodemailer to deliver, recording each received message's Message-ID.
function handleSmtp(socket: Socket, deliveries: Map<string, number>): void {
  let buffer = "";
  let inData = false;
  let authStep: "user" | "pass" | null = null;
  const reply = (line: string) => socket.write(`${line}\r\n`);
  reply("220 sink ESMTP");

  socket.on("data", (chunk) => {
    buffer += chunk.toString("latin1");
    for (;;) {
      if (inData) {
        const end = buffer.indexOf("\r\n.\r\n");
        if (end < 0) return;
        const id = /^message-id:\s*(<[^>]+>)/im.exec(buffer.slice(0, end))?.[1] ?? "unknown";
        deliveries.set(id, (deliveries.get(id) ?? 0) + 1);
        buffer = buffer.slice(end + 5);
        inData = false;
        reply("250 OK queued");
        continue;
      }
      const eol = buffer.indexOf("\r\n");
      if (eol < 0) return;
      const line = buffer.slice(0, eol);
      buffer = buffer.slice(eol + 2);
      const cmd = line.toUpperCase();
      if (authStep === "user") { authStep = "pass"; reply("334 UGFzc3dvcmQ6"); }
      else if (authStep === "pass") { authStep = null; reply("235 OK"); }
      else if (cmd.startsWith("EHLO") || cmd.startsWith("HELO")) { socket.write("250-sink\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n"); }
      else if (cmd === "AUTH LOGIN") { authStep = "user"; reply("334 VXNlcm5hbWU6"); }
      else if (cmd.startsWith("AUTH")) reply("235 OK");
      else if (cmd === "DATA") { inData = true; reply("354 go ahead"); }
      else if (cmd === "QUIT") { reply("221 bye"); socket.end(); }
      else reply("250 OK");
    }
  });
  socket.on("error", () => undefined);
}

// Starts a local SMTP server on a free port that accepts everything and counts deliveries per Message-ID.
// Used instead of Ethereal so 1000 sends are fast, offline, and every delivery is countable.
export async function startSink(): Promise<Sink> {
  const deliveries = new Map<string, number>();
  const sockets = new Set<Socket>();
  const server: Server = createServer((s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
    handleSmtp(s, deliveries);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("sink did not bind");
  return {
    port: address.port,
    deliveries,
    close: () => new Promise<void>((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); }),
  };
}

// Starts a backend entrypoint (src/server.ts or src/worker.ts) as a direct child process, so kill() ends it hard.
export function startBackend(entry: "server" | "worker", env: Record<string, string> = {}): ChildProcess {
  const child = spawn(process.execPath, ["--import", "tsx", `src/${entry}.ts`], {
    cwd: process.cwd(),
    env: { ...process.env, LOG_LEVEL: "warn", ...env },
    stdio: ["ignore", "inherit", "inherit"],
  });
  child.on("error", (err) => console.error(`${entry} failed to start:`, err));
  return child;
}

// Hard-kills a child (SIGKILL = no graceful shutdown, like a crash) and waits for it to exit.
export async function killHard(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const exited = new Promise<void>((r) => child.once("exit", () => r()));
  child.kill("SIGKILL");
  await exited;
}

let failures = 0;

// Prints a PASS/FAIL line for one check and remembers failures for the final exit code.
export function check(ok: boolean, label: string, detail = ""): void {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
}

// Exit code for the script: 1 if any check failed.
export function exitCode(): number {
  return failures > 0 ? 1 : 0;
}
