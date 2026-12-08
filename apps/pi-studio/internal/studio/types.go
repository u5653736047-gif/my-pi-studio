package studio

const (
	SessionStarting = "starting"
	SessionRunning  = "running"
	SessionBusy     = "busy"
	SessionStopping = "stopping"
	SessionError    = "error"
)

type CreateSessionInput struct {
	Name           string   `json:"name"`
	ProjectPath    string   `json:"projectPath"`
	AllowDuplicate bool     `json:"allowDuplicate"`
	ProviderID     string   `json:"providerId,omitempty"`
	ModelID        string   `json:"modelId,omitempty"`
	ThinkingLevel  string   `json:"thinkingLevel,omitempty"`
	PresetName     string   `json:"presetName,omitempty"`
	Tools          []string `json:"tools,omitempty"`
}

type ForkSessionInput struct {
	SessionID        string `json:"sessionId"`
	EntryID          string `json:"entryId,omitempty"`
	MessageTimestamp int64  `json:"messageTimestamp,omitempty"`
}

type SessionInfo struct {
	ID              string   `json:"id"`
	Name            string   `json:"name"`
	ProjectPath     string   `json:"projectPath"`
	State           string   `json:"state"`
	HasUserMessages bool     `json:"hasUserMessages,omitempty"`
	Model           string   `json:"model"`
	ModelProviderID string   `json:"modelProviderId,omitempty"`
	ModelID         string   `json:"modelId,omitempty"`
	ThinkingLevel   string   `json:"thinkingLevel,omitempty"`
	PresetName      string   `json:"presetName,omitempty"`
	Tools           []string `json:"tools,omitempty"`
	Runtime         string   `json:"runtime"`
	CreatedAt       string   `json:"createdAt"`
	UpdatedAt       string   `json:"updatedAt"`
	LastError       string   `json:"lastError,omitempty"`
}

type AgentPreset struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Tools     []string `json:"tools"`
	CreatedAt string   `json:"createdAt"`
	UpdatedAt string   `json:"updatedAt"`
}

type AgentPresetInput struct {
	Name  string   `json:"name"`
	Tools []string `json:"tools"`
}

type ModelSelection struct {
	ProviderID    string `json:"providerId"`
	ModelID       string `json:"modelId"`
	ThinkingLevel string `json:"thinkingLevel,omitempty"`
}

type StudioToolDisplaySettings struct {
	SuccessExpansion string `json:"successExpansion"`
	FailureExpansion string `json:"failureExpansion"`
}

type TerminalSettings struct {
	DefaultTool    string `json:"defaultTool"`
	BashPath       string `json:"bashPath"`
	PowerShellPath string `json:"powerShellPath"`
}

type StudioUpdateSettings struct {
	Prereleases bool `json:"prereleases"`
}

type StudioSettings struct {
	Version               int                       `json:"version"`
	Theme                 string                    `json:"theme"`
	DefaultModel          ModelSelection            `json:"defaultModel"`
	SelectedAgentPresetID string                    `json:"selectedAgentPresetId"`
	TestModelAccepted     bool                      `json:"testModelAccepted"`
	ToolDisplay           StudioToolDisplaySettings `json:"toolDisplay"`
	Terminal              TerminalSettings          `json:"terminal"`
	Updates               StudioUpdateSettings      `json:"updates"`
}

type PiSyncInfo struct {
	PiAgentDir        string `json:"piAgentDir"`
	StudioAgentDir    string `json:"studioAgentDir"`
	PiExists          bool   `json:"piExists"`
	StudioAgentExists bool   `json:"studioAgentExists"`
}

type PiSyncOptions struct {
	IncludeSessions bool `json:"includeSessions"`
}

type PiSyncSummary struct {
	FilesAdded        int      `json:"filesAdded"`
	FilesUpdated      int      `json:"filesUpdated"`
	FilesUnchanged    int      `json:"filesUnchanged"`
	FilesSkipped      int      `json:"filesSkipped"`
	EntriesAdded      int      `json:"entriesAdded"`
	EntriesUpdated    int      `json:"entriesUpdated"`
	EntriesUnchanged  int      `json:"entriesUnchanged"`
	SessionsCopied    int      `json:"sessionsCopied"`
	SessionsUpdated   int      `json:"sessionsUpdated"`
	SessionsSkipped   int      `json:"sessionsSkipped"`
	SessionsConflicts int      `json:"sessionsConflicts"`
	BackupDir         string   `json:"backupDir"`
	Errors            []string `json:"errors"`
}

type ModelInfo struct {
	ID             string   `json:"id"`
	Name           string   `json:"name"`
	Reasoning      bool     `json:"reasoning"`
	ThinkingLevels []string `json:"thinkingLevels"`
}

type ModelProviderInfo struct {
	ID     string      `json:"id"`
	Name   string      `json:"name"`
	Models []ModelInfo `json:"models"`
}

type SessionEvent struct {
	Sequence  int64  `json:"sequence"`
	SessionID string `json:"sessionId"`
	Kind      string `json:"kind"`
	Name      string `json:"name"`
	Data      any    `json:"data,omitempty"`
	Time      string `json:"time"`
}

type AuthProviderInfo struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	CredentialType string `json:"credentialType,omitempty"`
}

type AuthLoginStart struct {
	LoginID    string `json:"loginId"`
	ProviderID string `json:"providerId"`
}

type AuthPromptOption struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	Description string `json:"description,omitempty"`
}

type AuthPromptRequest struct {
	LoginID     string             `json:"loginId"`
	PromptID    string             `json:"promptId"`
	ProviderID  string             `json:"providerId"`
	Type        string             `json:"type"`
	Message     string             `json:"message"`
	Placeholder string             `json:"placeholder,omitempty"`
	Options     []AuthPromptOption `json:"options,omitempty"`
}

type AuthLoginResult struct {
	LoginID    string `json:"loginId"`
	ProviderID string `json:"providerId"`
	Success    bool   `json:"success"`
	Cancelled  bool   `json:"cancelled,omitempty"`
	Error      string `json:"error,omitempty"`
}
