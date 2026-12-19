// oxlint-disable effecttsgo/node-builtin-import -- Tests exercise root env file precedence directly.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { loadRepoEnv } from "./public-config.ts";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    NodeFS.rmSync(directory, { recursive: true, force: true });
  }
});

describe("loadRepoEnv", () => {
  it("applies process, root local, and root precedence in that order", () => {
    const repoRoot = makeTemporaryDirectory();
    NodeFS.writeFileSync(
      NodePath.join(repoRoot, ".env"),
      "T3CODE_SUPABASE_URL=https://root.supabase.test\nT3CODE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_root\nT3CODE_RELAY_URL=https://root.example.test\n",
    );
    NodeFS.writeFileSync(
      NodePath.join(repoRoot, ".env.local"),
      "T3CODE_SUPABASE_URL=https://local.supabase.test\nT3CODE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_local\nT3CODE_RELAY_URL=https://local.example.test\n",
    );

    expect(loadRepoEnv({ baseEnv: {}, repoRoot }).T3CODE_RELAY_URL).toBe(
      "https://local.example.test",
    );
    expect(
      loadRepoEnv({
        baseEnv: {
          T3CODE_SUPABASE_URL: "https://ci.supabase.test",
          T3CODE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_ci",
          T3CODE_RELAY_URL: "https://ci.example.test",
        },
        repoRoot,
      }),
    ).toMatchObject({
      T3CODE_SUPABASE_URL: "https://ci.supabase.test",
      VITE_SUPABASE_URL: "https://ci.supabase.test",
      EXPO_PUBLIC_SUPABASE_URL: "https://ci.supabase.test",
      T3CODE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_ci",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_ci",
      EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_ci",
      T3CODE_RELAY_URL: "https://ci.example.test",
      VITE_T3CODE_RELAY_URL: "https://ci.example.test",
    });
  });
});

function makeTemporaryDirectory() {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3code-public-config-"));
  temporaryDirectories.push(directory);
  return directory;
}
