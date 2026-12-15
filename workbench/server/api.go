package main

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/gorilla/mux"
)

func newRouter(p *Plugin) *mux.Router {
	router := mux.NewRouter()
	router.SkipClean(true)
	router.NotFoundHandler = http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusNotFound, "not found")
	})
	router.MethodNotAllowedHandler = http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	})

	api := router.PathPrefix("/api/v1").Subrouter()
	api.Use(methodGuard(http.MethodGet), requireUser)
	api.HandleFunc("/ping", handlePing)
	api.HandleFunc("/teams/{team_id}/access", p.handleTeamAccess)
	return router
}

// methodGuard answers disallowed methods with 405 before authentication. It
// replaces mux's Methods(): in gorilla/mux 1.8.1 a method mismatch on one
// route is turned into a 404 once a later sibling route does not match the path.
// Every route is GET-only for now; extend allowed when a route needs more.
func methodGuard(allowed ...string) mux.MiddlewareFunc {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			for _, m := range allowed {
				if r.Method == m {
					next.ServeHTTP(w, r)
					return
				}
			}
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		})
	}
}

func requireUser(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.TrimSpace(r.Header.Get("Mattermost-User-ID")) == "" {
			writeError(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func handlePing(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (p *Plugin) handleTeamAccess(w http.ResponseWriter, r *http.Request) {
	userID := strings.TrimSpace(r.Header.Get("Mattermost-User-ID"))
	if err := p.requireTeamMember(userID, mux.Vars(r)["team_id"]); err != nil {
		pe := err.(*permError) // requireTeamMember returns only *permError
		writeError(w, pe.status, pe.msg)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// writeError writes {"error": msg}. msg must be safe for any client: no paths or SQL errors.
func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
