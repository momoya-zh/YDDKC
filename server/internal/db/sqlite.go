package db

import (
	"database/sql"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite"
)

const schema = `
CREATE TABLE IF NOT EXISTS users (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	username TEXT NOT NULL UNIQUE,
	password_hash TEXT NOT NULL,
	created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cloud_providers (
	user_id INTEGER NOT NULL,
	id TEXT NOT NULL,
	name TEXT NOT NULL,
	base_url TEXT NOT NULL,
	model TEXT NOT NULL,
	system_prompt TEXT NOT NULL DEFAULT '',
	temperature REAL NOT NULL DEFAULT 0.7,
	max_context INTEGER NOT NULL DEFAULT 20,
	is_default INTEGER NOT NULL DEFAULT 0,
	is_deleted INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL,
	server_updated_at INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (user_id, id),
	FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cloud_sessions (
	user_id INTEGER NOT NULL,
	id TEXT NOT NULL,
	title TEXT NOT NULL,
	provider_id TEXT NOT NULL DEFAULT '',
	model TEXT NOT NULL DEFAULT '',
	system_prompt TEXT NOT NULL DEFAULT '',
	is_deleted INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL,
	server_updated_at INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (user_id, id),
	FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cloud_messages (
	user_id INTEGER NOT NULL,
	id TEXT NOT NULL,
	session_id TEXT NOT NULL,
	role TEXT NOT NULL,
	content TEXT NOT NULL,
	reasoning TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL DEFAULT 'done',
	is_deleted INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL,
	server_updated_at INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (user_id, id),
	FOREIGN KEY (user_id, session_id) REFERENCES cloud_sessions(user_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cloud_providers_updated ON cloud_providers(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_cloud_sessions_updated ON cloud_sessions(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_cloud_messages_updated ON cloud_messages(user_id, updated_at);
`

// Open opens (and migrates) the SQLite database at dbPath.
// Use ":memory:" for tests.
func Open(dbPath string) (*sql.DB, error) {
	if dbPath != ":memory:" {
		if dir := filepath.Dir(dbPath); dir != "" && dir != "." {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				return nil, err
			}
		}
	}

	database, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, err
	}
	database.SetMaxOpenConns(1)

	pragmas := []string{
		"PRAGMA foreign_keys = ON",
		"PRAGMA journal_mode = WAL",
		"PRAGMA busy_timeout = 5000",
	}
	for _, p := range pragmas {
		if _, err := database.Exec(p); err != nil {
			_ = database.Close()
			return nil, err
		}
	}

	if _, err := database.Exec(schema); err != nil {
		_ = database.Close()
		return nil, err
	}
	if err := migrate(database); err != nil {
		_ = database.Close()
		return nil, err
	}
	return database, nil
}

func migrate(database *sql.DB) error {
	tables := []string{"cloud_providers", "cloud_sessions", "cloud_messages"}
	for _, table := range tables {
		hasCol, err := hasColumn(database, table, "server_updated_at")
		if err != nil {
			return err
		}
		if !hasCol {
			if _, err := database.Exec("ALTER TABLE " + table + " ADD COLUMN server_updated_at INTEGER NOT NULL DEFAULT 0"); err != nil {
				return err
			}
			if _, err := database.Exec("UPDATE " + table + " SET server_updated_at = updated_at WHERE server_updated_at = 0"); err != nil {
				return err
			}
		}
		if _, err := database.Exec("CREATE INDEX IF NOT EXISTS idx_" + table + "_server_updated ON " + table + "(user_id, server_updated_at)"); err != nil {
			return err
		}
	}
	return nil
}

func hasColumn(database *sql.DB, table, column string) (bool, error) {
	rows, err := database.Query("PRAGMA table_info(" + table + ")")
	if err != nil {
		return false, err
	}
	defer rows.Close()

	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull int
		var dfltValue sql.NullString
		var pk int
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dfltValue, &pk); err != nil {
			return false, err
		}
		if name == column {
			return true, nil
		}
	}
	return false, rows.Err()
}
