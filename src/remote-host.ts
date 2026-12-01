/**
 * Pure helpers for detecting that a terminal tab is running an interactive
 * `ssh <host>` in the foreground, and for naming files copied to that host.
 * No I/O here: the caller supplies `ps` output text.
 */

/** ssh options that take a value (`-p 2222` or `-p2222`). */
const SSH_VALUE_OPTS = new Set("BbcDEeFIiJLlmOoPpQRSWw".split(""));

/** Options that change where or how ssh connects; scp would not inherit them, so such tabs fall back. */
const SSH_ROUTING_OPTS = new Set(["p", "i", "J", "F", "o", "l"]);

const HOST_RE = /^[A-Za-z0-9._@-]+$/;

export interface SshArgs {
  host: string;
  /** -p, -i, -J, -F, -o or -l was used: the copy would not reach the same machine. */
  hasRoutingOptions: boolean;
  /** Tokens after the host: ssh runs a remote command, not an interactive shell. */
  hasRemoteCommand: boolean;
}

/** Parse the argument tokens after `ssh`. Null when no usable host is found. */
export function parseSshArgs(tokens: string[]): SshArgs | null {
  let routing = false;
  let i = 0;
  for (; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === "--") { i++; break; }
    if (!t.startsWith("-") || t === "-") break;
    // Flag cluster: walk the letters; a value option takes the rest of the token or the next token.
    for (let c = 1; c < t.length; c++) {
      const ch = t[c];
      if (SSH_VALUE_OPTS.has(ch)) {
        if (SSH_ROUTING_OPTS.has(ch)) routing = true;
        if (c === t.length - 1) i++; // value is the next token
        break;
      }
    }
  }
  const host = tokens[i];
  if (!host || host.startsWith("-") || !HOST_RE.test(host)) return null;
  // ssh re-parses options placed right after the host (`ssh imac -p 2222`); treat them as routing options.
  const after = tokens[i + 1];
  if (after !== undefined && after.startsWith("-") && after !== "-") routing = true;
  return { host, hasRoutingOptions: routing, hasRemoteCommand: i + 1 < tokens.length };
}

interface PsRow {
  pid: number;
  ppid: number;
  pgid: number;
  tpgid: number;
  args: string;
}

function parsePs(text: string): PsRow[] {
  const rows: PsRow[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(.*\S)\s*$/.exec(line);
    if (m) rows.push({ pid: +m[1], ppid: +m[2], pgid: +m[3], tpgid: +m[4], args: m[5] });
  }
  return rows;
}

/**
 * The ssh host a tab is connected to, or null for local behaviour.
 * `psText` is `ps -A -o pid=,ppid=,pgid=,tpgid=,args=`. Remote only when the
 * tab's shell has exactly one foreground child and it is a plain `ssh`
 * (no grandchildren, background jobs, `ssh: … [mux]` masters, or pipelines).
 */
export function pickRemoteHost(psText: string, shellPid: number): string | null {
  const foreground = parsePs(psText).filter((r) => r.ppid === shellPid && r.pgid === r.tpgid);
  if (foreground.length !== 1) return null;
  const tokens = foreground[0].args.split(/\s+/).filter(Boolean);
  const base = (tokens[0] ?? "").split("/").pop();
  if (base !== "ssh") return null;
  const parsed = parseSshArgs(tokens.slice(1));
  // A remote command (`ssh -t imac 'zsh -ic "… claude"'`) still runs on the same host, so it is allowed.
  if (!parsed || parsed.hasRoutingOptions) return null;
  return parsed.host;
}

/** Remote file name: timestamp + counter + the original name reduced to safe characters, extension kept. */
export function remoteFileName(original: string, now: number, counter: number): string {
  const base = original.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  const clean = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, "_");
  let stem = clean(dot > 0 ? base.slice(0, dot) : base).replace(/^[.-]+/, "");
  let ext = dot > 0 ? clean(base.slice(dot)).slice(0, 12) : "";
  if (ext === ".") ext = "";
  stem = stem.slice(0, 60);
  return `${now}-${counter}-${stem || "file"}${ext}`;
}
