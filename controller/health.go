package controller

import (
	"context"
	"net/http"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

const readinessProbeTimeout = 2 * time.Second

func healthBasePayload() gin.H {
	payload := gin.H{
		"version":  common.Version,
		"node":     common.GetNodeIdentity().Name,
		"draining": common.IsServerDraining(),
	}
	if slot := common.GetDeploymentSlot(); slot != "" {
		payload["slot"] = slot
	}
	return payload
}

// Healthz is a lightweight liveness probe confirming the HTTP server loop is alive.
func Healthz(c *gin.Context) {
	payload := healthBasePayload()
	payload["status"] = "ok"
	c.JSON(http.StatusOK, payload)
}

// Readyz is a readiness probe for load balancers and blue-green cutover scripts.
// It returns 503 while starting, while draining on shutdown, or when primary
// dependencies (database, Redis) fail a live ping.
func Readyz(c *gin.Context) {
	payload := healthBasePayload()
	if common.IsServerDraining() {
		payload["status"] = "draining"
		c.JSON(http.StatusServiceUnavailable, payload)
		return
	}
	if !common.IsServerReady() {
		payload["status"] = "starting"
		c.JSON(http.StatusServiceUnavailable, payload)
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), readinessProbeTimeout)
	defer cancel()

	checks := gin.H{}
	healthy := true

	if err := model.CheckDBReady(ctx); err != nil {
		checks["database"] = "error"
		healthy = false
	} else {
		checks["database"] = "ok"
	}

	if common.RedisEnabled {
		if common.RDB == nil {
			checks["redis"] = "error"
			healthy = false
		} else if err := common.RDB.Ping(ctx).Err(); err != nil {
			checks["redis"] = "error"
			healthy = false
		} else {
			checks["redis"] = "ok"
		}
	}

	payload["checks"] = checks
	if !healthy {
		payload["status"] = "not_ready"
		c.JSON(http.StatusServiceUnavailable, payload)
		return
	}
	payload["status"] = "ready"
	c.JSON(http.StatusOK, payload)
}
