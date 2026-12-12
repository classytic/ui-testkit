import path from "node:path";
import type { BrowserContext } from "@playwright/test";

export type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;

const SAFE_NAME = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

export function authStatePath(name: string, root = process.cwd()): string {
  if (!SAFE_NAME.test(name)) {
    throw new Error("Auth state name must be 1-80 safe filename characters");
  }
  return path.resolve(root, "playwright", ".auth", `${name}.json`);
}

export function emptyStorageState(): StorageState {
  return { cookies: [], origins: [] };
}

export function bearerStorageState(input: {
  baseURL: string;
  token: string;
  storageKey: string;
}): StorageState {
  const origin = new URL(input.baseURL).origin;
  if (!input.token) throw new Error("Bearer token is required");
  if (!input.storageKey) throw new Error("Storage key is required");
  return {
    cookies: [],
    origins: [{ origin, localStorage: [{ name: input.storageKey, value: input.token }] }],
  };
}
