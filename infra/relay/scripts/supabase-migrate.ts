import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as PgClient from "@effect/sql-pg/PgClient";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";

// Supabase grants `anon`/`authenticated` access to new `public` tables, and the publishable key
// ships in every client, so migrations and the PostgREST lockdown commit in one transaction.
// Usage: docs/operations/02_connect-setup.md#database

const RUNTIME_ROLE = "subshell_relay";

const migrate = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const runtimePassword = yield* Config.option(Config.Redacted("SUBSHELL_RELAY_DB_PASSWORD"));
  const migrationsDir = path.join(import.meta.dirname, "..", "migrations", "postgres");

  const names = (yield* fs.readDirectory(migrationsDir)).toSorted();

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql.unsafe(
        "CREATE TABLE IF NOT EXISTS relay_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
      );
      const applied = new Set(
        (yield* sql<{ readonly name: string }>`SELECT name FROM relay_migrations`).map(
          (row) => row.name,
        ),
      );
      let appliedCount = 0;
      for (const name of names) {
        const file = path.join(migrationsDir, name, "migration.sql");
        if (applied.has(name) || !(yield* fs.exists(file))) continue;
        for (const statement of (yield* fs.readFileString(file)).split(
          "--> statement-breakpoint",
        )) {
          if (statement.trim()) yield* sql.unsafe(statement);
        }
        yield* sql`INSERT INTO relay_migrations (name) VALUES (${name})`;
        yield* Console.log(`applied ${name}`);
        appliedCount++;
      }

      // Tables apps read with the person's own session; their migrations set their own grants
      // and row-level security, and the relay lockdown below never touches them.
      const clientDir = path.join(import.meta.dirname, "..", "migrations", "supabase");
      for (const name of (yield* fs.readDirectory(clientDir)).toSorted()) {
        const key = `supabase/${name}`;
        const file = path.join(clientDir, name, "migration.sql");
        if (applied.has(key) || !(yield* fs.exists(file))) continue;
        for (const statement of (yield* fs.readFileString(file)).split(
          "--> statement-breakpoint",
        )) {
          if (statement.trim()) yield* sql.unsafe(statement);
        }
        yield* sql`INSERT INTO relay_migrations (name) VALUES (${key})`;
        yield* Console.log(`applied ${key}`);
        appliedCount++;
      }

      if (Option.isSome(runtimePassword)) {
        yield* sql.unsafe(`DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${RUNTIME_ROLE}') THEN
            CREATE ROLE ${RUNTIME_ROLE} LOGIN NOINHERIT;
          END IF;
        END $$`);
        const password = Redacted.value(runtimePassword.value).replaceAll("'", "''");
        yield* sql.unsafe(`ALTER ROLE ${RUNTIME_ROLE} WITH LOGIN PASSWORD '${password}'`);
        yield* sql.unsafe(`GRANT USAGE ON SCHEMA public TO ${RUNTIME_ROLE}`);
      }
      const hasRuntimeRole =
        (yield* sql`SELECT 1 FROM pg_roles WHERE rolname = ${RUNTIME_ROLE}`).length === 1;

      const tables = (yield* sql<{
        readonly tablename: string;
      }>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'relay\\_%'`).map(
        (row) => row.tablename,
      );
      for (const table of tables) {
        const ident = `public."${table.replaceAll('"', '""')}"`;
        yield* sql.unsafe(`ALTER TABLE ${ident} ENABLE ROW LEVEL SECURITY`);
        yield* sql.unsafe(`REVOKE ALL ON TABLE ${ident} FROM anon, authenticated`);
        if (hasRuntimeRole && table !== "relay_migrations") {
          yield* sql.unsafe(
            `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ${ident} TO ${RUNTIME_ROLE}`,
          );
          yield* sql.unsafe(`DROP POLICY IF EXISTS relay_runtime ON ${ident}`);
          yield* sql.unsafe(
            `CREATE POLICY relay_runtime ON ${ident} FOR ALL TO ${RUNTIME_ROLE} USING (true) WITH CHECK (true)`,
          );
        }
      }
      yield* Console.log(
        `${appliedCount} migration(s) applied; ${tables.length} relay tables locked to ${
          hasRuntimeRole ? RUNTIME_ROLE : "postgres"
        }.`,
      );
    }),
  );
});

const envFiles = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const relayDir = path.join(import.meta.dirname, "..");
  const read = (name: string) =>
    fs.readFileString(path.join(relayDir, name)).pipe(
      Effect.map((text) => ConfigProvider.fromDotEnvContents(text)),
      Effect.orElseSucceed(() => ConfigProvider.fromUnknown({})),
    );
  return ConfigProvider.fromEnv().pipe(
    ConfigProvider.orElse(yield* read(".env.local")),
    ConfigProvider.orElse(yield* read(".env")),
  );
});

const layerDb = PgClient.layerConfig({
  url: Config.Redacted("SUBSHELL_DATABASE_URL"),
  ssl: Config.succeed({ rejectUnauthorized: false }),
});

Effect.gen(function* () {
  const provider = yield* envFiles;
  yield* migrate.pipe(Effect.provide(Layer.provideMerge(layerDb, ConfigProvider.layer(provider))));
}).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer)), NodeRuntime.runMain);
