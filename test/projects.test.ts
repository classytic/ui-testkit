import { describe, expect, it } from "vitest";
import { listingSpecs, selectedProjects } from "../src/projects.js";

describe("selectedProjects", () => {
  it("reads both --project spellings and records them for the workers", () => {
    const env: NodeJS.ProcessEnv = {};
    expect(
      selectedProjects(["node", "pw", "test", "--project=ui", "--project", "scratch"], env),
    ).toEqual(["ui", "scratch"]);
    expect(env.UI_TEST_PROJECTS).toBe("ui,scratch");
    // A worker loads the config with its own argv; the recorded set wins.
    expect(selectedProjects(["node", "worker.js"], env)).toEqual(["ui", "scratch"]);
  });

  it("is null when the run names no project, in the runner and its workers", () => {
    const env: NodeJS.ProcessEnv = {};
    expect(selectedProjects(["node", "pw", "test"], env)).toBeNull();
    expect(selectedProjects(["node", "worker.js", "--project=x"], env)).toBeNull();
  });
});

describe("listingSpecs", () => {
  it("is true only while the specs command lists", () => {
    expect(listingSpecs({ UI_TESTKIT_LISTING: "1" })).toBe(true);
    expect(listingSpecs({})).toBe(false);
  });
});
