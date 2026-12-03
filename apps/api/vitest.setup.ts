import { sqlite } from "./src/database/client";
import { migrateSqlite } from "./src/database/migrate";

migrateSqlite(sqlite);
