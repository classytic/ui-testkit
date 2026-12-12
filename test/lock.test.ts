import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  findLockLibrary,
  LOCK_READY,
  LOCK_SPEC_ENV,
  lockSpec,
  testLockServer,
} from "../src/lock.js";
import { holdLock, waitMessage } from "../src/lock-runtime.js";

let dir: string;
let lib: string;

// A lock library with the workspace contract; it records every call in a JSON file beside it.
const FAKE_LOCK = `
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const log = new URL('./calls.json', import.meta.url);
const read = () => (existsSync(log) ? JSON.parse(readFileSync(log, 'utf8')) : []);
const record = (call) => writeFileSync(log, JSON.stringify([...read(), call]));
export const lockDir = () => 'lock-dir';
export const newLeaseId = (pid) => 'lease-' + pid;
export const leaseLive = (_dir, id) => ({ ok: id === 'outer-live' });
export const describeWait = () => 'queued';
export const heartbeat = (_dir, id) => { record({ heartbeat: id }); return true; };
export const release = (_dir, id) => record({ release: id });
export async function acquire(_dir, request, options) {
  record({ acquire: request });
  if (request.weight === 99) return { granted: false, timedOut: true };
  options.onWait?.({ position: 1 });
  return { granted: true, lease: { id: request.id, weight: request.weight } };
}
`;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ui-testkit-lock-"));
  lib = path.join(dir, "test-lock.mjs");
  writeFileSync(lib, FAKE_LOCK);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const calls = () => JSON.parse(readFileSync(path.join(dir, "calls.json"), "utf8"));

describe("findLockLibrary", () => {
  const exists = (files: string[]) => (file: string) => files.includes(path.resolve(file));

  it("prefers UI_TEST_LOCK_LIB, then COMMERCE_WORKSPACE, then the nearest ancestor with the marker", () => {
    const marker = "scripts/lib/test-lock.mjs";
    const ws = path.resolve("/ws");
    const atWs = path.join(ws, marker);
    expect(findLockLibrary("/x", marker, { UI_TEST_LOCK_LIB: "/l/lock.mjs" }, exists([]))).toBe(
      path.resolve("/l/lock.mjs"),
    );
    expect(findLockLibrary("/x", marker, { COMMERCE_WORKSPACE: ws }, exists([atWs]))).toBe(atWs);
    expect(findLockLibrary("/x", marker, { COMMERCE_WORKSPACE: ws }, exists([]))).toBeNull();
    expect(findLockLibrary(path.join(ws, "repo/apps/web"), marker, {}, exists([atWs]))).toBe(atWs);
    expect(findLockLibrary(path.resolve("/elsewhere/app"), marker, {}, exists([atWs]))).toBeNull();
  });
});

describe("testLockServer", () => {
  it("is a server Playwright waits on for the ready line, with a browser weight by default", () => {
    const server = testLockServer("store");
    expect(server.name).toBe("test-lock");
    expect(server.url).toBeUndefined();
    expect(server.wait?.stdout).toBe(LOCK_READY);
    expect(JSON.parse(server.env?.[LOCK_SPEC_ENV] ?? "{}")).toMatchObject({
      label: "playwright store",
      weight: 2,
      marker: "scripts/lib/test-lock.mjs",
      leaseEnv: "COMMERCE_TEST_LEASE",
    });
    expect(LOCK_READY.exec("[ui-testkit] test lock: 123-1-abc\n")?.groups).toEqual({
      UI_TEST_LOCK_LEASE: "123-1-abc",
    });
  });

  it("refuses a weight the lock cannot take", () => {
    expect(() => lockSpec("store", { weight: 0 })).toThrow(/positive integer/);
    expect(() => lockSpec("store", { weight: 1.5 })).toThrow(/positive integer/);
    expect(lockSpec("store", { weight: "all", as: "agent" })).toMatchObject({
      weight: "all",
      as: "agent",
    });
  });
});

describe("holdLock", () => {
  it("runs unleased outside a workspace", async () => {
    const held = await holdLock(lockSpec("store", { marker: "no/such/lock.mjs" }), dir, {});
    expect(held).toMatchObject({ lease: "none", source: "none" });
  });

  it("uses a live outer lease instead of taking a second one", async () => {
    const held = await holdLock(lockSpec("store"), dir, {
      UI_TEST_LOCK_LIB: lib,
      COMMERCE_TEST_LEASE: "outer-live",
    });
    expect(held).toMatchObject({ lease: "outer-live", source: "outer" });
  });

  it("takes its own lease at the weight when the outer one is dead, and releases it once", async () => {
    const held = await holdLock(lockSpec("store", { weight: 3, as: "ff2" }), dir, {
      UI_TEST_LOCK_LIB: lib,
      COMMERCE_TEST_LEASE: "outer-dead",
    });
    expect(held).toMatchObject({ lease: `lease-${process.pid}`, source: "taken" });
    held?.release();
    held?.release();
    const log = calls();
    expect(log[0].acquire).toMatchObject({
      as: "ff2",
      label: "playwright store",
      weight: 3,
      mode: "run",
      pid: process.pid,
    });
    expect(log.filter((call: { release?: string }) => call.release)).toHaveLength(1);
  });

  it("returns null when the wait times out", async () => {
    expect(
      await holdLock(lockSpec("store", { weight: 99 }), dir, { UI_TEST_LOCK_LIB: lib }),
    ).toBeNull();
  });
});

describe("waitMessage", () => {
  const lock = { describeWait: () => "queued at position 2" };

  it("names a reclaimed lease, and reads a queue report (whose reclaimed is an array) as a position", () => {
    expect(waitMessage(lock, { reclaimed: { as: "agent", label: "x", why: "pid gone" } })).toBe(
      "reclaimed agent's lease: pid gone",
    );
    expect(waitMessage(lock, { reclaimed: [], position: 2 })).toBe("queued at position 2");
  });
});
