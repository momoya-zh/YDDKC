package router

import (
	"database/sql"
	"net/http"

	"github.com/gin-gonic/gin"

	"yddkc-server/internal/auth"
	"yddkc-server/internal/handler"
)

func cors() gin.HandlerFunc {
	return func(c *gin.Context) {
		h := c.Writer.Header()
		h.Set("Access-Control-Allow-Origin", "*")
		h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		h.Set("Access-Control-Allow-Private-Network", "true")
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

func New(database *sql.DB, jwtSecret string) *gin.Engine {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery(), gin.Logger(), cors())

	tokens := auth.NewTokenManager(jwtSecret)
	authH := &handler.AuthHandler{DB: database, Tokens: tokens}
	syncH := &handler.SyncHandler{DB: database}

	r.GET("/health", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"status": "ok"})
	})

	api := r.Group("/api")
	api.POST("/auth/register", authH.Register)
	api.POST("/auth/login", authH.Login)

	protected := api.Group("", auth.Middleware(tokens))
	protected.GET("/auth/me", authH.Me)
	protected.POST("/sync/push", syncH.Push)
	protected.GET("/sync/pull", syncH.Pull)

	return r
}
