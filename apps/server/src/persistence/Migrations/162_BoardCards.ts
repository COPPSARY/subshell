import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS board_cards (
      card_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      board_column TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      position REAL NOT NULL,
      thread_id TEXT,
      issue_json TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_board_cards_project
    ON board_cards (project_id, board_column, position)
  `;
});
