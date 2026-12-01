import { describe, it, expect } from "vitest";
import { parseSshArgs, pickRemoteHost, remoteFileName } from "./remote-host";

const SHELL = 100;
const ps = (...rows: string[]) => rows.join("\n");

describe("parseSshArgs", () => {
  it("plain host", () => expect(parseSshArgs(["imac"])).toEqual({ host: "imac", hasRoutingOptions: false, hasRemoteCommand: false }));
  it("user@host", () => expect(parseSshArgs(["jason@imac.local"])?.host).toBe("jason@imac.local"));
  it("-tt and -At flag clusters", () => {
    expect(parseSshArgs(["-tt", "imac"])?.host).toBe("imac");
    expect(parseSshArgs(["-At", "imac"])?.host).toBe("imac");
  });
  it("-p 2222 and -p2222 skip the value and flag routing", () => {
    expect(parseSshArgs(["-p", "2222", "imac"])).toEqual({ host: "imac", hasRoutingOptions: true, hasRemoteCommand: false });
    expect(parseSshArgs(["-p2222", "imac"])).toEqual({ host: "imac", hasRoutingOptions: true, hasRemoteCommand: false });
  });
  it("non-routing value option (-E log) is skipped without a flag", () => {
    expect(parseSshArgs(["-E", "log.txt", "imac"])).toEqual({ host: "imac", hasRoutingOptions: false, hasRemoteCommand: false });
  });
  it("remote command after the host", () => expect(parseSshArgs(["imac", "ls"])?.hasRemoteCommand).toBe(true));
  it("rejects missing or odd hosts", () => {
    expect(parseSshArgs([])).toBeNull();
    expect(parseSshArgs(["-v"])).toBeNull();
    expect(parseSshArgs(["a;b"])).toBeNull();
  });
});

describe("pickRemoteHost", () => {
  it("foreground ssh child", () => {
    expect(pickRemoteHost(ps(`${SHELL} 1 100 200`.replace("200", "300") + " -zsh", "300 100 300 300 ssh imac"), SHELL)).toBe("imac");
  });
  it("full path argv0", () => {
    expect(pickRemoteHost("300 100 300 300 /usr/bin/ssh -tt user@imac", SHELL)).toBe("user@imac");
  });
  it("grandchild (git push over ssh) is not counted", () => {
    expect(pickRemoteHost(ps("300 100 300 300 git push", "301 300 300 300 ssh git@gitlab.com git-receive-pack x"), SHELL)).toBeNull();
  });
  it("background ssh job is not counted", () => {
    expect(pickRemoteHost("300 100 300 999 ssh imac", SHELL)).toBeNull();
  });
  it("mux master row is not counted", () => {
    expect(pickRemoteHost("300 1 300 300 ssh: /tmp/mux [mux]", SHELL)).toBeNull();
    expect(pickRemoteHost("300 100 300 300 ssh: /tmp/mux [mux]", SHELL)).toBeNull();
  });
  it("two foreground children (pipeline) means local", () => {
    expect(pickRemoteHost(ps("300 100 300 300 ssh imac", "301 100 300 300 cat"), SHELL)).toBeNull();
  });
  it("two ssh children means local", () => {
    expect(pickRemoteHost(ps("300 100 300 300 ssh imac", "301 100 300 300 ssh other"), SHELL)).toBeNull();
  });
  it("routing options fall back", () => {
    expect(pickRemoteHost("300 100 300 300 ssh -p2222 imac", SHELL)).toBeNull();
  });
  it("options right after the host fall back", () => {
    expect(pickRemoteHost("300 100 300 300 ssh imac -p 2222", SHELL)).toBeNull();
    expect(pickRemoteHost("300 100 300 300 ssh imac -J jump", SHELL)).toBeNull();
  });
  it("a remote command still counts as that host (imactech)", () => {
    expect(pickRemoteHost(`300 100 300 300 ssh -t imac zsh -ic "cd ~/x && claude"`, SHELL)).toBe("imac");
    expect(pickRemoteHost("300 100 300 300 ssh imac ls", SHELL)).toBe("imac");
  });
  it("handles -p2222 vs -tt hosts when no routing options", () => {
    expect(pickRemoteHost("300 100 300 300 ssh -tt imac", SHELL)).toBe("imac");
  });
  it("no children means local", () => expect(pickRemoteHost("1 0 1 1 launchd", SHELL)).toBeNull());
});

describe("remoteFileName", () => {
  it("keeps the extension and a safe name", () => {
    expect(remoteFileName("/Users/j/Desktop/Screenshot 2026.png", 5, 1)).toBe("5-1-Screenshot_2026.png");
  });
  it("neutralises shell metacharacters", () => {
    const n = remoteFileName("/tmp/a $(calc) `x`;b.pdf", 5, 2);
    expect(n).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(n.endsWith(".pdf")).toBe(true);
  });
  it("handles dotfiles and no extension", () => {
    expect(remoteFileName("/tmp/.hidden", 1, 0)).toMatch(/^1-0-[A-Za-z0-9._-]+$/);
    expect(remoteFileName("/tmp/README", 1, 0)).toBe("1-0-README");
  });
});
