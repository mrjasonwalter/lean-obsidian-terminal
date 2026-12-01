import { Notice } from "obsidian";
import { requireNode } from "./node-api";
import { pickRemoteHost, remoteFileName } from "./remote-host";

const MAX_BYTES = 50 * 1024 * 1024;
const SSH_OPTS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5"];
// Runs on the remote host: creates the private drop folder and prunes files older than 7 days.
const SETUP_CMD =
  'umask 077; d="$HOME/.cache/lean-drops"; mkdir -p "$d" && find "$d" -type f -mtime +7 -delete; printf %s "$d"';

const remoteDirs = new Map<string, string>();
let dropCounter = 0;

function run(file: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      requireNode("child_process").execFile(file, args, { encoding: "utf8", timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
        if (err) reject(err);
        else resolve(stdout);
      });
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

/** The ssh host of the tab's foreground job, or null (local tab, or `ps` failed). Never rejects. */
export async function detectRemoteHost(shellPid: number | null): Promise<string | null> {
  if (shellPid === null) return null;
  try {
    const text = await run("ps", ["-A", "-o", "pid=,ppid=,pgid=,tpgid=,args="], 3000);
    return pickRemoteHost(text, shellPid);
  } catch {
    return null;
  }
}

async function ensureRemoteDir(host: string): Promise<string> {
  const cached = remoteDirs.get(host);
  if (cached) return cached;
  // Take the last line: a noisy remote rc file may print before the folder path.
  const out = (await run("ssh", [...SSH_OPTS, host, SETUP_CMD], 10000)).trim().split("\n");
  const dir = out[out.length - 1].trim();
  if (!/^\/[^\s'"$`\\;&|<>*?()]+$/.test(dir)) throw new Error("unexpected remote folder");
  remoteDirs.set(host, dir);
  return dir;
}

/**
 * If the tab is in an interactive `ssh <host>`, copy `localPath` to that host and
 * return the path there. Null means "paste the local path as before" (local tab,
 * folder, over 50 MB, or the copy failed; a Notice says why when it matters). Never rejects.
 */
export async function copyToRemote(shellPid: number | null, localPath: string): Promise<string | null> {
  let notice: Notice | null = null;
  try {
    const host = await detectRemoteHost(shellPid);
    if (!host) return null;
    const fs = requireNode("fs");
    const st = fs.statSync(localPath);
    if (!st.isFile() || st.size > MAX_BYTES) {
      new Notice("Not copied to " + host + " (folder or over 50 MB): pasting the local path.");
      return null;
    }
    notice = new Notice("Copying to " + host + "…", 0);
    const name = remoteFileName(localPath, Date.now(), dropCounter++);
    const scp = () => run("scp", [...SSH_OPTS, localPath, `${host}:.cache/lean-drops/${name}`], 60000);
    let dir = await ensureRemoteDir(host);
    try {
      await scp();
    } catch {
      // The remote folder may have been removed since setup: redo setup and retry once.
      remoteDirs.delete(host);
      dir = await ensureRemoteDir(host);
      await scp();
    }
    // The user may have left ssh during the copy: then the local path is the right one to paste.
    if ((await detectRemoteHost(shellPid)) !== host) return null;
    return `${dir}/${name}`;
  } catch (err) {
    console.warn("[lean-terminal] remote copy failed:", err);
    new Notice("Could not copy to the remote host: pasting the local path.");
    return null;
  } finally {
    notice?.hide();
  }
}
