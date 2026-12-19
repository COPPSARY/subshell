import type { PgClient } from "@effect/sql-pg/PgClient";
import * as Cloudflare from "@alchemy.run/cloudflare";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export class RelayDb extends Context.Service<
  RelayDb,
  EffectPgDatabase & {
    readonly $client: PgClient;
  }
>()("t3code-relay/db/RelayDb") {}

export class RelayTransactions extends Context.Service<
  RelayTransactions,
  {
    readonly withTransaction: RelayDb["Service"]["$client"]["withTransaction"];
  }
>()("t3code-relay/db/RelayTransactions") {
  static readonly layer = Layer.effect(
    RelayTransactions,
    Effect.gen(function* () {
      const db = yield* RelayDb;
      return RelayTransactions.of({
        withTransaction: db.$client.withTransaction,
      });
    }),
  );
}

/**
 * SubShell Connect keeps relay state in Supabase Postgres. Migrations run out of band with
 * `node scripts/supabase-migrate.ts`, which also locks relay tables away from Supabase's Data API
 * and grants them to the least-privilege runtime role Hyperdrive connects as.
 */
export const RelayHyperdrive = Effect.gen(function* () {
  const host = yield* Config.NonEmptyString("SUBSHELL_DB_HOST");
  const projectRef = yield* Config.NonEmptyString("SUBSHELL_SUPABASE_PROJECT_REF");
  return yield* Cloudflare.Hyperdrive.Connection("RelayHyperdrive", {
    // Session pooler: Hyperdrive pools on its side, and transaction pooling breaks DDL and
    // session state.
    origin: {
      scheme: "postgres",
      host,
      port: yield* Config.Int("SUBSHELL_DB_PORT").pipe(Config.withDefault(5432)),
      database: "postgres",
      user: `subshell_relay.${projectRef}`,
      password: yield* Config.Redacted("SUBSHELL_RELAY_DB_PASSWORD"),
    },
    caching: {
      disabled: true,
    },
    // Supabase's free-tier session pooler allows few clients; Hyperdrive opens up to this many.
    originConnectionLimit: 10,
  });
});
