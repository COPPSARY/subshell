import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(board_cards)`;
  const has = (name: string) => columns.some((column) => column.name === name);
  if (!has("role")) yield* sql`ALTER TABLE board_cards ADD COLUMN role TEXT`;
  if (!has("depends_on_json")) {
    yield* sql`ALTER TABLE board_cards ADD COLUMN depends_on_json TEXT NOT NULL DEFAULT '[]'`;
  }
});
