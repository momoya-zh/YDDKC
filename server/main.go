package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"yddkc-server/internal/db"
	"yddkc-server/internal/router"
)

func getenv(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func main() {
	port := getenv("PORT", "8000")
	dbPath := getenv("DB_PATH", "./data/server.db")
	secret := getenv("JWT_SECRET", "yddkc-dev-secret-change-me")

	database, err := db.Open(dbPath)
	if err != nil {
		log.Fatalf("open database: %v", err)
	}
	defer database.Close()

	srv := &http.Server{
		Addr:              "0.0.0.0:" + port,
		Handler:           router.New(database, secret),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("YDDKC server listening on http://0.0.0.0:%s (db: %s)", port, dbPath)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("listen: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}
