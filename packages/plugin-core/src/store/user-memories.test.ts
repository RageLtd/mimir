import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUserMemoryStore, type UserMemoryStore } from "./user-memories";

let root: string;
let savedHome: string | undefined;

beforeEach(async () => {
  savedHome = process.env.HOME;
  root = await mkdtemp(join(tmpdir(), "mimir-user-memory-"));
  process.env.HOME = root;
  await mkdir(join(root, ".mimir"), { recursive: true });
});

afterEach(async () => {
  if (savedHome === undefined) delete process.env.HOME;
  else process.env.HOME = savedHome;
  await rm(root, { recursive: true, force: true });
});

describe("createUserMemoryStore", () => {
  test("opens a home-relative database path without shell expansion", () => {
    const store = createUserMemoryStore("~/.mimir/user-memories.db");
    store.addMemory("home-relative path resolved");

    expect(store.getMemories()[0]?.content).toBe("home-relative path resolved");
    store.close();
  });

  describe("searchMemories", () => {
    let store: UserMemoryStore;

    beforeEach(() => {
      store = createUserMemoryStore("~/.mimir/user-memories.db");
    });

    afterEach(() => {
      store.close();
    });

    const contents = (query: string) =>
      store.searchMemories(query).map((m) => m.content);

    test("treats a hyphenated word as text, not as a column filter", () => {
      store.addMemory("Uses OpenCode Go, which is zero-data-retention");

      expect(contents("zero-data-retention")).toEqual([
        "Uses OpenCode Go, which is zero-data-retention",
      ]);
    });

    test("treats a colon-separated word as text, not as a column filter", () => {
      store.addMemory("oMLX serves an OpenAI-compatible API on port 8080");

      expect(contents("port:8080")).toEqual([
        "oMLX serves an OpenAI-compatible API on port 8080",
      ]);
    });

    test("searches a question that has punctuation in it", () => {
      store.addMemory("The auth flow uses JWTs");

      expect(contents("what's the auth flow?")).toEqual([
        "The auth flow uses JWTs",
      ]);
    });

    test("matches any of the terms, not only memories holding all of them", () => {
      store.addMemory("Prefers dark themes");
      store.addMemory("Uses zsh on macOS");

      expect(contents("themes zsh").sort()).toEqual([
        "Prefers dark themes",
        "Uses zsh on macOS",
      ]);
    });

    test("accepts a quoted phrase in the query", () => {
      store.addMemory('Says "hello" to new sessions');

      expect(contents('says "hello"')).toEqual([
        'Says "hello" to new sessions',
      ]);
    });
  });
});
