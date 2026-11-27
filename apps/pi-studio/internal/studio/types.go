package studio

const (
	SessionStarting = "starting"
	SessionRunning  = "running"
	SessionBusy     = "busy"
	SessionStopping = "stopping"
	SessionStopped  = "stopped"
	SessionError    = "error"
)

type CreateSessionInput struct {
	Name           string `json:"name"`
	ProjectPath    string `json:"projectPath"`
	AllowDuplicate bool   `json:"allowDuplicate"`
}

type SessionInfo struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	ProjectPath string `json:"projectPath"`
	State       string `json:"state"`
	Model       string `json:"model"`
	Runtime     string `json:"runtime"`
	CreatedAt   string `json:"createdAt"`
	UpdatedAt   string `json:"updatedAt"`
	LastError   string `json:"lastError,omitempty"`
}

type SessionEvent struct {
	Sequence  int64  `json:"sequence"`
	SessionID string `json:"sessionId"`
	Kind      string `json:"kind"`
	Name      string `json:"name"`
	Data      any    `json:"data,omitempty"`
	Time      string `json:"time"`
}
