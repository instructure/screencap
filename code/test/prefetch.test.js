import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prefetch } from "../src/prefetch.js";

let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "prefetch-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

test("Reads files and directories, counting each file once", async () => {
  // Larger than one chunk, so it is read in several
  writeFileSync(join(dir, "big"), Buffer.alloc(3 * 1024 * 1024 + 5));
  mkdirSync(join(dir, "nested"));
  writeFileSync(join(dir, "nested", "small"), "hello");
  symlinkSync(join(dir, "big"), join(dir, "big-link"));

  await expect(
    prefetch([dir, join(dir, "big"), join(dir, "big-link")]),
  ).resolves.toBe(3 * 1024 * 1024 + 5 + 5);
});

test("Skips paths that don't exist", async () => {
  writeFileSync(join(dir, "file"), "abc");

  await expect(
    prefetch([join(dir, "missing"), join(dir, "file")]),
  ).resolves.toBe(3);
});
