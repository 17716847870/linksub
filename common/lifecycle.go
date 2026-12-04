package common

import (
	"os"
	"strings"
	"sync/atomic"
)

var (
	serverReady    atomic.Bool
	serverDraining atomic.Bool
)

// SetServerReady marks whether the HTTP server has finished startup and is
// accepting traffic. Resetting it also clears any previous draining marker.
func SetServerReady(ready bool) {
	if ready {
		serverDraining.Store(false)
	}
	serverReady.Store(ready)
}

// IsServerReady reports whether the server has completed startup.
func IsServerReady() bool {
	return serverReady.Load()
}

// MarkServerDraining flips readiness probes to 503 so load balancers stop
// sending new traffic before the HTTP listener closes.
func MarkServerDraining() {
	serverDraining.Store(true)
}

// IsServerDraining reports whether the process is shutting down and draining
// in-flight requests.
func IsServerDraining() bool {
	return serverDraining.Load()
}

// ResetServerLifecycleState resets readiness and draining flags for tests.
func ResetServerLifecycleState() {
	serverReady.Store(false)
	serverDraining.Store(false)
}

// GetDeploymentSlot returns the optional blue/green deployment slot identifier
// configured via DEPLOYMENT_SLOT (e.g. "blue" or "green").
func GetDeploymentSlot() string {
	return strings.TrimSpace(os.Getenv("DEPLOYMENT_SLOT"))
}
