import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS board_autopilot (
      project_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL,
      max_running INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(board_cards)`;
  const has = (name: string) => columns.some((column) => column.name === name);
  // NULL until autopilot starts a thread for the card.
  if (!has("autopilot_attempts")) {
    yield* sql`ALTER TABLE board_cards ADD COLUMN autopilot_attempts INTEGER`;
  }
  if (!has("autopilot_note")) yield* sql`ALTER TABLE board_cards ADD COLUMN autopilot_note TEXT`;
});
