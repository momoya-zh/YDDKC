package router

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	_ "modernc.org/sqlite"

	"yddkc-server/internal/db"
)

func doJSON(t *testing.T, h http.Handler, method, path, token string, body any) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	out := map[string]any{}
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec, out
}

func TestEndToEnd(t *testing.T) {
	database, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	h := New(database, "test-secret")

	if rec, _ := doJSON(t, h, "GET", "/health", "", nil); rec.Code != 200 {
		t.Fatalf("health: %d", rec.Code)
	}

	creds := map[string]string{"username": "alice", "password": "secret123"}
	rec, out := doJSON(t, h, "POST", "/api/auth/register", "", creds)
	if rec.Code != 201 {
		t.Fatalf("register: %d %s", rec.Code, rec.Body.String())
	}
	if rec, _ := doJSON(t, h, "POST", "/api/auth/register", "", creds); rec.Code != 409 {
		t.Fatalf("duplicate register: %d", rec.Code)
	}
	if rec, _ := doJSON(t, h, "POST", "/api/auth/login", "", map[string]string{"username": "alice", "password": "wrong!!"}); rec.Code != 401 {
		t.Fatalf("wrong password: %d", rec.Code)
	}
	rec, out = doJSON(t, h, "POST", "/api/auth/login", "", creds)
	if rec.Code != 200 {
		t.Fatalf("login: %d", rec.Code)
	}
	token, _ := out["token"].(string)
	if token == "" {
		t.Fatal("empty token")
	}

	if rec, _ := doJSON(t, h, "GET", "/api/auth/me", "", nil); rec.Code != 401 {
		t.Fatalf("me unauth: %d", rec.Code)
	}
	rec, out = doJSON(t, h, "GET", "/api/auth/me", token, nil)
	if rec.Code != 200 {
		t.Fatalf("me: %d", rec.Code)
	}
	if stats := out["stats"].(map[string]any); stats["sessionCount"].(float64) != 0 {
		t.Fatalf("expected 0 sessions: %v", stats)
	}

	push := map[string]any{
		"providers": []map[string]any{{
			"id": "p1", "name": "DeepSeek", "baseUrl": "https://api.deepseek.com/v1", "model": "deepseek-chat",
			"temperature": 0.7, "maxContext": 20, "isDefault": true, "createdAt": 1000, "updatedAt": 1000,
		}},
		"sessions": []map[string]any{{
			"id": "s1", "title": "hello", "providerId": "p1", "model": "deepseek-chat", "createdAt": 1000, "updatedAt": 1000,
		}},
		"messages": []map[string]any{
			{"id": "m1", "sessionId": "s1", "role": "user", "content": "hi", "status": "done", "createdAt": 1001},
			{"id": "m2", "sessionId": "s1", "role": "assistant", "content": "hello!", "status": "done", "createdAt": 1002},
			{"id": "m3", "sessionId": "missing", "role": "user", "content": "orphan", "status": "done", "createdAt": 1003},
		},
	}
	rec, out = doJSON(t, h, "POST", "/api/sync/push", token, push)
	if rec.Code != 200 {
		t.Fatalf("push: %d %s", rec.Code, rec.Body.String())
	}
	if out["syncedMessages"].(float64) != 2 {
		t.Fatalf("expected 2 synced messages (orphan skipped): %v", out)
	}

	rec, out = doJSON(t, h, "GET", "/api/sync/pull?since=0", token, nil)
	if rec.Code != 200 {
		t.Fatalf("pull: %d", rec.Code)
	}
	if len(out["providers"].([]any)) != 1 || len(out["sessions"].([]any)) != 1 || len(out["messages"].([]any)) != 2 {
		t.Fatalf("unexpected pull payload: %v", out)
	}
	serverTime := int64(out["serverTime"].(float64))

	rec, out = doJSON(t, h, "GET", "/api/sync/pull?since="+itoa(serverTime), token, nil)
	if rec.Code != 200 {
		t.Fatalf("incremental pull: %d", rec.Code)
	}
	if len(out["messages"].([]any)) != 0 || len(out["sessions"].([]any)) != 0 {
		t.Fatalf("expected empty incremental pull: %v", out)
	}

	rec, out = doJSON(t, h, "GET", "/api/auth/me", token, nil)
	stats := out["stats"].(map[string]any)
	if stats["providerCount"].(float64) != 1 || stats["sessionCount"].(float64) != 1 || stats["messageCount"].(float64) != 2 {
		t.Fatalf("unexpected stats: %v", stats)
	}
}

func itoa(n int64) string {
	b, _ := json.Marshal(n)
	return string(b)
}

func registerAndLogin(t *testing.T, h http.Handler, username string) string {
	t.Helper()
	rec, out := doJSON(t, h, "POST", "/api/auth/register", "", map[string]string{
		"username": username,
		"password": "secret123",
	})
	if rec.Code != 201 {
		t.Fatalf("register %s: %d %s", username, rec.Code, rec.Body.String())
	}
	token, _ := out["token"].(string)
	if token == "" {
		t.Fatal("empty token")
	}
	return token
}

func TestSyncOfflineDelayedPushUsesServerCursor(t *testing.T) {
	database, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	h := New(database, "test-secret")
	token := registerAndLogin(t, h, "offline_user")

	// Device B pulls first (before Device A comes online).
	rec, out := doJSON(t, h, "GET", "/api/sync/pull?since=0", token, nil)
	if rec.Code != 200 {
		t.Fatalf("initial pull: %d", rec.Code)
	}
	cursor1 := int64(out["nextCursor"].(float64))

	// Device A created records offline with an old client updatedAt = 1000 and pushes later.
	push := map[string]any{
		"providers": []map[string]any{{
			"id": "p_off", "name": "OfflineP", "baseUrl": "https://example.com/v1", "model": "m1",
			"temperature": 0.7, "maxContext": 20, "isDefault": true, "createdAt": 1000, "updatedAt": 1000,
		}},
		"sessions": []map[string]any{{
			"id": "s_off", "title": "OfflineS", "providerId": "p_off", "model": "m1",
			"createdAt": 1000, "updatedAt": 1000,
		}},
		"messages": []map[string]any{{
			"id": "m_off", "sessionId": "s_off", "role": "user", "content": "offline msg",
			"status": "done", "createdAt": 1000, "updatedAt": 1000,
		}},
	}
	if rec, _ := doJSON(t, h, "POST", "/api/sync/push", token, push); rec.Code != 200 {
		t.Fatalf("delayed push: %d", rec.Code)
	}

	// Device B pulls incrementally using cursor1; must receive all 3 offline records.
	rec, out = doJSON(t, h, "GET", "/api/sync/pull?since="+itoa(cursor1), token, nil)
	if rec.Code != 200 {
		t.Fatalf("incremental pull: %d", rec.Code)
	}
	if len(out["providers"].([]any)) != 1 || len(out["sessions"].([]any)) != 1 || len(out["messages"].([]any)) != 1 {
		t.Fatalf("expected all 3 offline records, got: %v", out)
	}
	cursor2 := int64(out["nextCursor"].(float64))
	if cursor2 <= cursor1 {
		t.Fatalf("expected cursor2 (%d) > cursor1 (%d)", cursor2, cursor1)
	}

	// Pulling again with cursor2 returns empty.
	rec, out = doJSON(t, h, "GET", "/api/sync/pull?since="+itoa(cursor2), token, nil)
	if rec.Code != 200 {
		t.Fatalf("second incremental pull: %d", rec.Code)
	}
	if len(out["providers"].([]any)) != 0 || len(out["sessions"].([]any)) != 0 || len(out["messages"].([]any)) != 0 {
		t.Fatalf("expected empty pull at cursor2, got: %v", out)
	}
}

func TestSyncSoftDeletePropagation(t *testing.T) {
	database, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	h := New(database, "test-secret")
	token := registerAndLogin(t, h, "delete_user")

	push := map[string]any{
		"providers": []map[string]any{{
			"id": "p1", "name": "P1", "baseUrl": "https://example.com/v1", "model": "m1",
			"createdAt": 1000, "updatedAt": 1000,
		}},
		"sessions": []map[string]any{{
			"id": "s1", "title": "S1", "providerId": "p1", "model": "m1",
			"createdAt": 1000, "updatedAt": 1000,
		}},
		"messages": []map[string]any{
			{"id": "m1", "sessionId": "s1", "role": "user", "content": "hi", "status": "done", "createdAt": 1001, "updatedAt": 1001},
		},
	}
	if rec, _ := doJSON(t, h, "POST", "/api/sync/push", token, push); rec.Code != 200 {
		t.Fatalf("initial push: %d", rec.Code)
	}

	// Soft-delete provider and session (which should cascade soft-delete to m1).
	delPush := map[string]any{
		"providers": []map[string]any{{
			"id": "p1", "name": "P1", "baseUrl": "https://example.com/v1", "model": "m1",
			"isDeleted": true, "createdAt": 1000, "updatedAt": 2000,
		}},
		"sessions": []map[string]any{{
			"id": "s1", "title": "S1", "providerId": "p1", "model": "m1",
			"isDeleted": true, "createdAt": 1000, "updatedAt": 2000,
		}},
	}
	if rec, _ := doJSON(t, h, "POST", "/api/sync/push", token, delPush); rec.Code != 200 {
		t.Fatalf("delete push: %d", rec.Code)
	}

	rec, out := doJSON(t, h, "GET", "/api/sync/pull?since=0", token, nil)
	if rec.Code != 200 {
		t.Fatalf("pull: %d", rec.Code)
	}
	if !out["providers"].([]any)[0].(map[string]any)["isDeleted"].(bool) {
		t.Fatalf("expected provider isDeleted=true")
	}
	if !out["sessions"].([]any)[0].(map[string]any)["isDeleted"].(bool) {
		t.Fatalf("expected session isDeleted=true")
	}
	if !out["messages"].([]any)[0].(map[string]any)["isDeleted"].(bool) {
		t.Fatalf("expected message isDeleted=true via session cascade")
	}

	_, meOut := doJSON(t, h, "GET", "/api/auth/me", token, nil)
	stats := meOut["stats"].(map[string]any)
	if stats["providerCount"].(float64) != 0 || stats["sessionCount"].(float64) != 0 || stats["messageCount"].(float64) != 0 {
		t.Fatalf("expected 0 active counts after soft-delete, got: %v", stats)
	}
}

func TestSyncLWWConflictResolution(t *testing.T) {
	database, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	h := New(database, "test-secret")
	token := registerAndLogin(t, h, "lww_user")

	newer := map[string]any{
		"providers": []map[string]any{{
			"id": "p1", "name": "NewName", "baseUrl": "https://example.com/v1", "model": "m2",
			"createdAt": 1000, "updatedAt": 2000,
		}},
		"sessions": []map[string]any{{
			"id": "s1", "title": "NewTitle", "providerId": "p1", "model": "m2",
			"createdAt": 1000, "updatedAt": 2000,
		}},
		"messages": []map[string]any{{
			"id": "m1", "sessionId": "s1", "role": "user", "content": "new content",
			"status": "done", "createdAt": 1000, "updatedAt": 2000,
		}},
	}
	if rec, _ := doJSON(t, h, "POST", "/api/sync/push", token, newer); rec.Code != 200 {
		t.Fatalf("newer push: %d", rec.Code)
	}

	stale := map[string]any{
		"providers": []map[string]any{{
			"id": "p1", "name": "OldName", "baseUrl": "https://example.com/v1", "model": "m1",
			"createdAt": 1000, "updatedAt": 1500,
		}},
		"sessions": []map[string]any{{
			"id": "s1", "title": "OldTitle", "providerId": "p1", "model": "m1",
			"createdAt": 1000, "updatedAt": 1500,
		}},
		"messages": []map[string]any{{
			"id": "m1", "sessionId": "s1", "role": "user", "content": "old content",
			"status": "done", "createdAt": 1000, "updatedAt": 1500,
		}},
	}
	if rec, _ := doJSON(t, h, "POST", "/api/sync/push", token, stale); rec.Code != 200 {
		t.Fatalf("stale push: %d", rec.Code)
	}

	_, out := doJSON(t, h, "GET", "/api/sync/pull?since=0", token, nil)
	if out["providers"].([]any)[0].(map[string]any)["name"] != "NewName" {
		t.Fatalf("provider LWW failed: %v", out["providers"])
	}
	if out["sessions"].([]any)[0].(map[string]any)["title"] != "NewTitle" {
		t.Fatalf("session LWW failed: %v", out["sessions"])
	}
	if out["messages"].([]any)[0].(map[string]any)["content"] != "new content" {
		t.Fatalf("message LWW failed: %v", out["messages"])
	}
}

func TestDbMigrationAddsServerUpdatedAt(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "legacy.db")
	raw, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatal(err)
	}
	legacySchema := `
	CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
	CREATE TABLE cloud_providers (user_id INTEGER NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, base_url TEXT NOT NULL, model TEXT NOT NULL, system_prompt TEXT NOT NULL DEFAULT '', temperature REAL NOT NULL DEFAULT 0.7, max_context INTEGER NOT NULL DEFAULT 20, is_default INTEGER NOT NULL DEFAULT 0, is_deleted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, id));
	CREATE TABLE cloud_sessions (user_id INTEGER NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, provider_id TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', system_prompt TEXT NOT NULL DEFAULT '', is_deleted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, id));
	CREATE TABLE cloud_messages (user_id INTEGER NOT NULL, id TEXT NOT NULL, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, reasoning TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'done', is_deleted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, id));
	INSERT INTO users (id, username, password_hash, created_at) VALUES (1, 'legacy', 'hash', 100);
	INSERT INTO cloud_sessions (user_id, id, title, created_at, updated_at) VALUES (1, 's_leg', 'Legacy', 100, 500);
	`
	if _, err := raw.Exec(legacySchema); err != nil {
		t.Fatal(err)
	}
	_ = raw.Close()

	migrated, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("db.Open migration failed: %v", err)
	}
	defer migrated.Close()

	var srvUpd int64
	if err := migrated.QueryRow("SELECT server_updated_at FROM cloud_sessions WHERE id = 's_leg'").Scan(&srvUpd); err != nil {
		t.Fatalf("query migrated column failed: %v", err)
	}
	if srvUpd != 500 {
		t.Fatalf("expected backfilled server_updated_at=500, got %d", srvUpd)
	}
}
