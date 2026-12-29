import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
import addDirExtension from "../extensions/pi-add-dir/index.js";

const host = vi.hoisted(() => ({ VERSION: "1.12.0" }));
vi.mock("@mariozechner/pi-coding-agent", () => host);

type Tool = {
  name: string;
  execute(
    id: string, params: { path: string }, signal: undefined, update: undefined, ctx: ExtensionContext,
  ): Promise<{ content: { text: string }[] }>;
};
type Command = { handler(args: string, ctx: { reload(): Promise<void> }): Promise<void> };
type Handler = (event: { aborted?: boolean }, ctx: { mode: string; ui: { notify: () => void } }) => void;

function fixture(cwd: string, collision = false) {
  const handlers = new Map<string, Handler[]>();
  const commands = new Map<string, Command>();
  const tools = new Map<string, Tool>();
  const sendMessage = vi.fn();
  const sendUserMessage = vi.fn();
  const reload = vi.fn(async () => {});
  const notify = vi.fn();
  addDirExtension({
    on(event: string, handler: Handler) {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    },
    registerCommand(name: string, command: Command) { commands.set(name, command); },
    registerTool(tool: Tool) { tools.set(tool.name, tool); },
    getCommands: () => [...commands.keys()].map(name => ({
      name: collision ? `${name}:1` : name, source: "extension",
    })),
    sendMessage, sendUserMessage, appendEntry: vi.fn(),
  } as unknown as ExtensionAPI);

  return {
    sendMessage, sendUserMessage, reload, notify,
    async add(name: string, skills = true, mode = "tui") {
      const dir = path.join(cwd, name);
      fs.mkdirSync(dir);
      if (skills) {
        const folder = path.join(dir, ".claude", "skills", name);
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(path.join(folder, "SKILL.md"), "---\ndescription: Demo\n---\n");
      }
      const ctx = { cwd, mode, hasUI: mode === "tui", ui: { notify, setWidget: vi.fn() } } as unknown as ExtensionContext;
      const result = await tools.get("add_directory")!.execute(name, { path: dir }, undefined, undefined, ctx);
      return result.content[0].text;
    },
    emit(event: string, mode = "tui", aborted?: boolean) {
      for (const handler of handlers.get(event) ?? []) handler({ aborted }, { mode, ui: { notify } });
    },
    async dispatch() {
      const [text, options] = sendUserMessage.mock.calls[0];
      expect(options).toEqual({ expandPromptTemplates: true });
      expect(text).toBe("/pi-add-dir-reload");
      await commands.get(text.slice(1))!.handler("", { reload });
    },
  };
}

describe("add_directory skill reload", () => {
  let cwd: string;
  beforeEach(() => {
    vi.useFakeTimers();
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pi-add-dir-reload-test-"));
    for (const key of ["TMPDIR", "TMP", "TEMP"]) vi.stubEnv(key, cwd);
    host.VERSION = "1.12.0";
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    fs.rmSync(cwd, { recursive: true, force: true });
  });

  it.each(["0.87.0", "1.12.0"])("dispatches one real command only after settlement on Pi %s", async version => {
    host.VERSION = version;
    const f = fixture(cwd);
    await f.add("one");
    await f.add("two");
    vi.advanceTimersByTime(1000);
    expect(f.sendMessage).not.toHaveBeenCalled();
    expect(f.sendUserMessage).not.toHaveBeenCalled();
    f.emit("agent_settled");
    f.emit("agent_settled");
    expect(f.sendUserMessage).toHaveBeenCalledTimes(1);
    await f.dispatch();
    expect(f.reload).toHaveBeenCalledTimes(1);
  });

  it("does not send a bare command if Pi renamed it to resolve a collision", async () => {
    const f = fixture(cwd, true);
    await f.add("one");
    f.emit("agent_settled");
    expect(f.sendUserMessage).not.toHaveBeenCalled();
    expect(f.notify).toHaveBeenCalledWith(expect.stringContaining("/reload"), "warning");
  });

  it("does nothing for a plain directory or after shutdown", async () => {
    const f = fixture(cwd);
    await f.add("plain", false);
    f.emit("agent_settled");
    await f.add("one");
    f.emit("session_shutdown");
    f.emit("agent_settled");
    vi.advanceTimersByTime(1000);
    expect(f.sendUserMessage).not.toHaveBeenCalled();
  });

  it("does not reload after cancellation or in non-interactive modes", async () => {
    const f = fixture(cwd);
    await f.add("one");
    f.emit("agent_settled", "tui", true);
    f.emit("agent_settled");
    await f.add("two");
    f.emit("agent_settled", "print");
    f.emit("agent_settled");
    expect(await f.add("three", true, "print")).toContain("Run /reload");
    f.emit("agent_settled", "print");
    vi.advanceTimersByTime(1000);
    expect(f.sendUserMessage).not.toHaveBeenCalled();
  });

  it.each(["0.64.0", "0.83.0", "0.84.2", "0.86.1", "unknown"])("suggests manual reload on Pi %s", async version => {
    host.VERSION = version;
    const f = fixture(cwd);
    const text = await f.add("one");
    expect(text).toContain("Run /reload");
    expect(text).not.toContain("Reloading");
    expect(f.notify).toHaveBeenCalledWith(expect.stringContaining("Run /reload"), "info");
    f.emit("agent_settled");
    vi.advanceTimersByTime(1000);
    expect(f.sendMessage).not.toHaveBeenCalled();
    expect(f.sendUserMessage).not.toHaveBeenCalled();
  });
});
