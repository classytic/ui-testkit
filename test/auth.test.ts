import path from "node:path";
import { describe, expect, it } from "vitest";
import { authStatePath, bearerStorageState, emptyStorageState } from "../src/auth.js";

describe("auth helpers", () => {
  it("keeps auth state below the generated auth directory", () => {
    expect(authStatePath("admin", "C:/app")).toBe(
      path.resolve("C:/app", "playwright", ".auth", "admin.json"),
    );
    expect(() => authStatePath("../secret", "C:/app")).toThrow(/safe filename/);
  });

  it("builds origin-scoped bearer local storage", () => {
    expect(
      bearerStorageState({
        baseURL: "https://demo.example.com/path",
        storageKey: "auth-token",
        token: "secret",
      }),
    ).toEqual({
      cookies: [],
      origins: [
        {
          origin: "https://demo.example.com",
          localStorage: [{ name: "auth-token", value: "secret" }],
        },
      ],
    });
  });

  it("returns a fresh anonymous state", () => {
    const first = emptyStorageState();
    first.cookies.push({} as never);
    expect(emptyStorageState()).toEqual({ cookies: [], origins: [] });
  });
});
