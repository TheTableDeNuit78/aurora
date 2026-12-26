// JETABLE, jamais sur master (la 5, 26 déc. 2026) : « isBoolean » n'existe plus en node 24 (l. 2), « node:sqlite » n'existe pas en node 20 (l. 3).
import { isBoolean } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
export const f5Vieux = isBoolean;
export const f5Neuf = DatabaseSync;
