package router

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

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
