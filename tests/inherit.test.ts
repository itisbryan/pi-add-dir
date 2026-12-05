import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
import addDirExtension, { readParentDirs } from "../extensions/pi-add-dir/index.js";

let root: string;
let ext: string;
let parentFile: string;

const stateLine = (dirs: unknown[]) =>
  JSON.stringify({ type: "custom", customType: "add-dir:state", id: "1", parentId: null, data: { dirs } });
const dir = (absolutePath: string, extra = {}) => ({ absolutePath, label: path.basename(absolutePath), addedAt: 1, ...extra });

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "add-dir-inherit-")));
  ext = path.join(root, "ext");
  fs.mkdirSync(path.join(ext, ".claude", "skills", "demo"), { recursive: true });
  fs.writeFileSync(path.join(ext, ".claude", "skills", "demo", "SKILL.md"), "---\ndescription: d\n---\n");
  fs.mkdirSync(path.join(root, "cwd"));
  parentFile = path.join(root, "parent.jsonl");
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("readParentDirs", () => {
  it("returns the last state entry, drops missing dirs, tolerates bad lines", () => {
    fs.writeFileSync(
      parentFile,
      [
        stateLine([dir(path.join(root, "gone"))]),
        "{not json add-dir:state",
        stateLine([dir(ext), dir(path.join(root, "gone"))]),
      ].join("\n"),
    );
    expect(readParentDirs(parentFile).map(d => d.absolutePath)).toEqual([ext]);
  });

  it("returns [] for a missing file", () => {
    expect(readParentDirs(path.join(root, "nope.jsonl"))).toEqual([]);
  });
});

describe("child session wiring", () => {
  function boot(opts: { parentSession?: string; branch?: unknown[] }) {
    const handlers = new Map<string, (e: unknown, c: ExtensionContext) => unknown>();
    const pi = {
      on: (name: string, fn: (e: unknown, c: ExtensionContext) => unknown) => handlers.set(name, fn),
      registerCommand: vi.fn(),
      registerTool: vi.fn(),
      appendEntry: vi.fn(),
    } as unknown as ExtensionAPI;
    addDirExtension(pi);
    const ctx = {
      cwd: path.join(root, "cwd"),
      hasUI: false,
      ui: { setWidget: vi.fn(), notify: vi.fn() },
      sessionManager: {
        getBranch: () => opts.branch ?? [],
        getHeader: () => ({ parentSession: opts.parentSession }),
      },
    } as unknown as ExtensionContext;
    return { handlers, ctx };
  }

  it("child inherits parent dirs, and resources_discover exposes their skills", async () => {
    fs.writeFileSync(parentFile, stateLine([dir(ext)]));
    const { handlers, ctx } = boot({ parentSession: parentFile });
    await handlers.get("session_start")!({}, ctx);
    const result = (await handlers.get("resources_discover")!({ cwd: ctx.cwd }, ctx)) as { skillPaths: string[] };
    expect(result.skillPaths).toEqual([path.join(ext, ".claude", "skills", "demo", "SKILL.md")]);
  });

  it("a child with its own saved state does not re-inherit", async () => {
    fs.writeFileSync(parentFile, stateLine([dir(ext)]));
    const branch = [{ type: "custom", customType: "add-dir:state", data: { dirs: [] } }];
    const { handlers, ctx } = boot({ parentSession: parentFile, branch });
    await handlers.get("session_start")!({}, ctx);
    expect(await handlers.get("resources_discover")!({ cwd: ctx.cwd }, ctx)).toBeUndefined();
  });

  it("a top-level session without parentSession gets nothing", async () => {
    const { handlers, ctx } = boot({});
    await handlers.get("session_start")!({}, ctx);
    expect(await handlers.get("resources_discover")!({ cwd: ctx.cwd }, ctx)).toBeUndefined();
  });
});
