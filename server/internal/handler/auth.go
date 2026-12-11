package handler

import (
	"database/sql"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"

	"yddkc-server/internal/auth"
)

type AuthHandler struct {
	DB     *sql.DB
	Tokens *auth.TokenManager
}

type credentials struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type userDTO struct {
	ID        int64  `json:"id"`
	Username  string `json:"username"`
	CreatedAt int64  `json:"createdAt"`
}

func (h *AuthHandler) Register(c *gin.Context) {
	var req credentials
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid json"})
		return
	}
	req.Username = strings.TrimSpace(req.Username)
	if n := utf8.RuneCountInString(req.Username); n < 2 || n > 32 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "username must be 2-32 characters"})
		return
	}
	if len(req.Password) < 6 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "password must be at least 6 characters"})
		return
	}

	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "hash failed"})
		return
	}

	now := time.Now().UnixMilli()
	res, err := h.DB.Exec(
		"INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)",
		req.Username, hash, now,
	)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			c.JSON(http.StatusConflict, gin.H{"error": "username already exists"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "db error"})
		return
	}
	id, _ := res.LastInsertId()

	token, err := h.Tokens.Sign(id, req.Username)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "token error"})
		return
	}
	c.JSON(http.StatusCreated, gin.H{
		"token": token,
		"user":  userDTO{ID: id, Username: req.Username, CreatedAt: now},
	})
}

func (h *AuthHandler) Login(c *gin.Context) {
	var req credentials
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid json"})
		return
	}
	req.Username = strings.TrimSpace(req.Username)

	var u userDTO
	var hash string
	err := h.DB.QueryRow(
		"SELECT id, username, password_hash, created_at FROM users WHERE username = ?",
		req.Username,
	).Scan(&u.ID, &u.Username, &hash, &u.CreatedAt)
	if err != nil || !auth.CheckPassword(hash, req.Password) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "invalid username or password"})
		return
	}

	token, err := h.Tokens.Sign(u.ID, u.Username)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "token error"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"token": token, "user": u})
}

func (h *AuthHandler) Me(c *gin.Context) {
	userID := c.GetInt64(auth.CtxUserID)

	var u userDTO
	if err := h.DB.QueryRow(
		"SELECT id, username, created_at FROM users WHERE id = ?", userID,
	).Scan(&u.ID, &u.Username, &u.CreatedAt); err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "user not found"})
		return
	}

	count := func(table string) int {
		var n int
		_ = h.DB.QueryRow(
			"SELECT COUNT(*) FROM "+table+" WHERE user_id = ? AND is_deleted = 0", userID,
		).Scan(&n)
		return n
	}

	c.JSON(http.StatusOK, gin.H{
		"user": u,
		"stats": gin.H{
			"providerCount": count("cloud_providers"),
			"sessionCount":  count("cloud_sessions"),
			"messageCount":  count("cloud_messages"),
		},
	})
}
