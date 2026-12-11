package handler

import (
	"database/sql"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"yddkc-server/internal/auth"
)

type SyncHandler struct {
	DB *sql.DB
}

type providerDTO struct {
	ID           string  `json:"id"`
	Name         string  `json:"name"`
	BaseURL      string  `json:"baseUrl"`
	Model        string  `json:"model"`
	SystemPrompt string  `json:"systemPrompt"`
	Temperature  float64 `json:"temperature"`
	MaxContext   int     `json:"maxContext"`
	IsDefault    bool    `json:"isDefault"`
	IsDeleted    bool    `json:"isDeleted"`
	CreatedAt    int64   `json:"createdAt"`
	UpdatedAt    int64   `json:"updatedAt"`
}

type sessionDTO struct {
	ID           string `json:"id"`
	Title        string `json:"title"`
	ProviderID   string `json:"providerId"`
	Model        string `json:"model"`
	SystemPrompt string `json:"systemPrompt"`
	IsDeleted    bool   `json:"isDeleted"`
	CreatedAt    int64  `json:"createdAt"`
	UpdatedAt    int64  `json:"updatedAt"`
}

type messageDTO struct {
	ID        string `json:"id"`
	SessionID string `json:"sessionId"`
	Role      string `json:"role"`
	Content   string `json:"content"`
	Reasoning string `json:"reasoning"`
	Status    string `json:"status"`
	IsDeleted bool   `json:"isDeleted"`
	CreatedAt int64  `json:"createdAt"`
	UpdatedAt int64  `json:"updatedAt"`
}

type pushRequest struct {
	Providers []providerDTO `json:"providers"`
	Sessions  []sessionDTO  `json:"sessions"`
	Messages  []messageDTO  `json:"messages"`
}

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}

func (h *SyncHandler) Push(c *gin.Context) {
	userID := c.GetInt64(auth.CtxUserID)

	var req pushRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid json"})
		return
	}

	tx, err := h.DB.Begin()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "db error"})
		return
	}
	defer func() { _ = tx.Rollback() }()

	serverNow := time.Now().UnixMilli()
	syncedProviders, syncedSessions, syncedMessages := 0, 0, 0

	for _, p := range req.Providers {
		if p.ID == "" {
			continue
		}
		if p.CreatedAt <= 0 {
			p.CreatedAt = serverNow
		}
		_, err := tx.Exec(`
			INSERT INTO cloud_providers
				(user_id, id, name, base_url, model, system_prompt, temperature, max_context,
				 is_default, is_deleted, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(user_id, id) DO UPDATE SET
				name = excluded.name,
				base_url = excluded.base_url,
				model = excluded.model,
				system_prompt = excluded.system_prompt,
				temperature = excluded.temperature,
				max_context = excluded.max_context,
				is_default = excluded.is_default,
				is_deleted = excluded.is_deleted,
				updated_at = excluded.updated_at
			WHERE excluded.updated_at >= cloud_providers.updated_at`,
			userID, p.ID, p.Name, p.BaseURL, p.Model, p.SystemPrompt, p.Temperature, p.MaxContext,
			b2i(p.IsDefault), b2i(p.IsDeleted), p.CreatedAt, p.UpdatedAt,
		)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "push providers failed"})
			return
		}
		syncedProviders++
	}

	for _, s := range req.Sessions {
		if s.ID == "" {
			continue
		}
		if s.CreatedAt <= 0 {
			s.CreatedAt = serverNow
		}
		_, err := tx.Exec(`
			INSERT INTO cloud_sessions
				(user_id, id, title, provider_id, model, system_prompt, is_deleted, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(user_id, id) DO UPDATE SET
				title = excluded.title,
				provider_id = excluded.provider_id,
				model = excluded.model,
				system_prompt = excluded.system_prompt,
				is_deleted = excluded.is_deleted,
				updated_at = excluded.updated_at
			WHERE excluded.updated_at >= cloud_sessions.updated_at`,
			userID, s.ID, s.Title, s.ProviderID, s.Model, s.SystemPrompt,
			b2i(s.IsDeleted), s.CreatedAt, s.UpdatedAt,
		)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "push sessions failed"})
			return
		}
		syncedSessions++
	}

	for _, m := range req.Messages {
		if m.ID == "" || m.SessionID == "" {
			continue
		}
		var exists int
		if err := tx.QueryRow(
			"SELECT COUNT(*) FROM cloud_sessions WHERE user_id = ? AND id = ?",
			userID, m.SessionID,
		).Scan(&exists); err != nil || exists == 0 {
			continue
		}
		if m.CreatedAt <= 0 {
			m.CreatedAt = serverNow
		}
		_, err := tx.Exec(`
			INSERT INTO cloud_messages
				(user_id, id, session_id, role, content, reasoning, status, is_deleted, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(user_id, id) DO UPDATE SET
				role = excluded.role,
				content = excluded.content,
				reasoning = excluded.reasoning,
				status = excluded.status,
				is_deleted = excluded.is_deleted,
				updated_at = excluded.updated_at`,
			userID, m.ID, m.SessionID, m.Role, m.Content, m.Reasoning, m.Status,
			b2i(m.IsDeleted), m.CreatedAt, serverNow,
		)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "push messages failed"})
			return
		}
		syncedMessages++
	}

	if err := tx.Commit(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "commit failed"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"serverTime":      serverNow,
		"syncedProviders": syncedProviders,
		"syncedSessions":  syncedSessions,
		"syncedMessages":  syncedMessages,
	})
}

func (h *SyncHandler) Pull(c *gin.Context) {
	userID := c.GetInt64(auth.CtxUserID)
	since, _ := strconv.ParseInt(c.DefaultQuery("since", "0"), 10, 64)
	serverNow := time.Now().UnixMilli()

	providers := make([]providerDTO, 0)
	rows, err := h.DB.Query(`
		SELECT id, name, base_url, model, system_prompt, temperature, max_context,
		       is_default, is_deleted, created_at, updated_at
		FROM cloud_providers WHERE user_id = ? AND updated_at > ?
		ORDER BY updated_at ASC`, userID, since)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "pull providers failed"})
		return
	}
	for rows.Next() {
		var p providerDTO
		var isDef, isDel int
		if err := rows.Scan(&p.ID, &p.Name, &p.BaseURL, &p.Model, &p.SystemPrompt, &p.Temperature,
			&p.MaxContext, &isDef, &isDel, &p.CreatedAt, &p.UpdatedAt); err == nil {
			p.IsDefault = isDef == 1
			p.IsDeleted = isDel == 1
			providers = append(providers, p)
		}
	}
	_ = rows.Close()

	sessions := make([]sessionDTO, 0)
	rows, err = h.DB.Query(`
		SELECT id, title, provider_id, model, system_prompt, is_deleted, created_at, updated_at
		FROM cloud_sessions WHERE user_id = ? AND updated_at > ?
		ORDER BY updated_at ASC`, userID, since)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "pull sessions failed"})
		return
	}
	for rows.Next() {
		var s sessionDTO
		var isDel int
		if err := rows.Scan(&s.ID, &s.Title, &s.ProviderID, &s.Model, &s.SystemPrompt,
			&isDel, &s.CreatedAt, &s.UpdatedAt); err == nil {
			s.IsDeleted = isDel == 1
			sessions = append(sessions, s)
		}
	}
	_ = rows.Close()

	messages := make([]messageDTO, 0)
	rows, err = h.DB.Query(`
		SELECT id, session_id, role, content, reasoning, status, is_deleted, created_at, updated_at
		FROM cloud_messages WHERE user_id = ? AND updated_at > ?
		ORDER BY updated_at ASC, created_at ASC`, userID, since)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "pull messages failed"})
		return
	}
	for rows.Next() {
		var m messageDTO
		var isDel int
		if err := rows.Scan(&m.ID, &m.SessionID, &m.Role, &m.Content, &m.Reasoning, &m.Status,
			&isDel, &m.CreatedAt, &m.UpdatedAt); err == nil {
			m.IsDeleted = isDel == 1
			messages = append(messages, m)
		}
	}
	_ = rows.Close()

	c.JSON(http.StatusOK, gin.H{
		"serverTime": serverNow,
		"providers":  providers,
		"sessions":   sessions,
		"messages":   messages,
	})
}
