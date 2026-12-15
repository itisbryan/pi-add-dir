import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { configuredDirsFor } from "../extensions/pi-add-dir/index.js";

let root: string;
let home: string;
let cwd: string;
const mk = (...p: string[]) => fs.mkdirSync(path.join(root, ...p), { recursive: true });

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "add-dir-cfg-")));
  home = path.join(root, "home");
  cwd = path.join(root, "work", "foo");
  mk("home", ".pi", "agent");
  mk("work", "foo");
  mk("x");
  mk("y");
  mk("z");
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const writeGlobal = (o: unknown) =>
  fs.writeFileSync(path.join(home, ".pi", "agent", "add-dir.json"), JSON.stringify(o));
const paths = () => configuredDirsFor(cwd, home).map(d => d.absolutePath);

describe("configuredDirsFor", () => {
  it("matches by basename and skips missing dirs", () => {
    writeGlobal({ foo: [path.join(root, "x"), path.join(root, "nope")], bar: [path.join(root, "y")] });
    expect(paths()).toEqual([path.join(root, "x")]);
  });

  it("absolute key overrides basename key", () => {
    writeGlobal({ foo: [path.join(root, "x")], [cwd]: [path.join(root, "y")] });
    expect(paths()).toEqual([path.join(root, "y")]);
  });

  it("unions global and project-local files, deduplicated", () => {
    writeGlobal({ foo: [path.join(root, "x")] });
    mk("work", "foo", ".pi");
    fs.writeFileSync(
      path.join(cwd, ".pi", "add-dir.json"),
      JSON.stringify({ foo: [path.join(root, "x"), "../../z"] }),
    );
    expect(paths()).toEqual([path.join(root, "x"), path.join(root, "z")]);
  });

  it("ignores invalid JSON and marks entries as config", () => {
    fs.writeFileSync(path.join(home, ".pi", "agent", "add-dir.json"), "{oops");
    expect(paths()).toEqual([]);
    const errors: string[] = [];
    configuredDirsFor(cwd, home, m => errors.push(m));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("add-dir.json");
    writeGlobal({ foo: [path.join(root, "x")] });
    expect(configuredDirsFor(cwd, home)[0].source).toBe("config");
  });
});
