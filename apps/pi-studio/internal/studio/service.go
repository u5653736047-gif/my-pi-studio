package studio

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"
)

type Service struct {
	mu       sync.Mutex
	sessions map[string]*sessionState
	order    []string
	events   map[string][]SessionEvent
	sequence int64

	settingsMu     sync.Mutex
	settingsHost   *hostProcess
	settingsLogins map[string]string

	OnSessionInfo     func(SessionInfo)
	OnSessionEvent    func(SessionEvent)
	OnAuthPrompt      func(AuthPromptRequest)
	OnAuthLoginResult func(AuthLoginResult)
}

type sessionState struct {
	info SessionInfo
	host *hostProcess
}

func NewService() *Service {
	return &Service{
		sessions:       map[string]*sessionState{},
		events:         map[string][]SessionEvent{},
		settingsLogins: map[string]string{},
	}
}

func (s *Service) ListSessions() []SessionInfo {
	s.mu.Lock()
	defer s.mu.Unlock()
	result := make([]SessionInfo, 0, len(s.order))
	for _, id := range s.order {
		if state, ok := s.sessions[id]; ok {
			result = append(result, state.info)
		}
	}
	return result
}

func (s *Service) ProjectSessions(projectPath string) []SessionInfo {
	s.mu.Lock()
	defer s.mu.Unlock()
	result := []SessionInfo{}
	for _, state := range s.sessions {
		if samePath(state.info.ProjectPath, projectPath) && isActive(state.info.State) {
			result = append(result, state.info)
		}
	}
	return result
}

func (s *Service) SessionEvents(sessionID string) []SessionEvent {
	s.mu.Lock()
	defer s.mu.Unlock()
	items := s.events[sessionID]
	return append([]SessionEvent(nil), items...)
}

func (s *Service) PickProject(ctx context.Context) (string, error) {
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent:    mygo.CallerWindow(ctx),
		Title:     "选择工作区",
		Directory: true,
	})
	if err != nil {
		return "", err
	}
	if len(paths) == 0 {
		return "", nil
	}
	return paths[0], nil
}

func (s *Service) CreateSession(input CreateSessionInput) (SessionInfo, error) {
	projectPath, err := cleanDirectory(input.ProjectPath)
	if err != nil {
		return SessionInfo{}, err
	}
	name := strings.TrimSpace(input.Name)
	providerID := strings.TrimSpace(input.ProviderID)
	modelID := strings.TrimSpace(input.ModelID)
	thinkingLevel := strings.TrimSpace(input.ThinkingLevel)
	if (providerID == "") != (modelID == "") {
		return SessionInfo{}, errors.New("模型服务和模型必须同时选择")
	}
	if len(s.ProjectSessions(projectPath)) > 0 && !input.AllowDuplicate {
		return SessionInfo{}, errors.New("这个项目已经有正在运行的会话")
	}

	program, err := hostExecutable()
	if err != nil {
		return SessionInfo{}, err
	}
	userData, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return SessionInfo{}, err
	}
	logsDir, err := mygo.App.Path(mygo.PathLogs)
	if err != nil {
		return SessionInfo{}, err
	}

	id := s.newSessionID()
	now := time.Now().Format(time.RFC3339)
	state := &sessionState{
		info: SessionInfo{
			ID:          id,
			ProjectPath: projectPath,
			State:       SessionStarting,
			CreatedAt:   now,
			UpdatedAt:   now,
		},
	}

	s.mu.Lock()
	s.sessions[id] = state
	s.order = append(s.order, id)
	s.mu.Unlock()
	s.emitInfo(state.info)
	s.recordEvent(id, "system", "create_start", map[string]any{"projectPath": projectPath})

	agentDir := filepath.Join(userData, "sessions", id, "agent")
	stderrPath := filepath.Join(logsDir, "sdk-host-"+id+".log")
	host, err := startHostProcess(program, projectPath, stderrPath,
		func(message wireMessage) { s.handleHostMessage(id, message) },
		func(err error) { s.handleHostExit(id, err) },
	)
	if err != nil {
		s.setSessionError(id, "启动 SDK 辅助进程失败", err)
		return SessionInfo{}, err
	}

	s.mu.Lock()
	state.host = host
	s.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":              id + "-create",
		"type":            "create",
		"cwd":             projectPath,
		"agentDir":        agentDir,
		"authPath":        filepath.Join(userData, "auth.json"),
		"name":            name,
		"providerId":      providerID,
		"modelId":         modelID,
		"thinkingLevel":   thinkingLevel,
		"scriptedText":    "Pi Studio 框架运行成功。",
		"tokensPerSecond": 80,
	})
	cancel()
	if err != nil {
		host.kill()
		s.setSessionError(id, "创建 Pi 会话失败", err)
		return SessionInfo{}, err
	}
	if response.Success == nil || !*response.Success {
		err := errors.New(response.Error)
		host.kill()
		s.setSessionError(id, "创建 Pi 会话失败", err)
		return SessionInfo{}, err
	}

	var created struct {
		Runtime       string `json:"runtime"`
		Model         string `json:"model"`
		ProviderID    string `json:"providerId"`
		ModelID       string `json:"modelId"`
		ThinkingLevel string `json:"thinkingLevel"`
		SessionID     string `json:"sessionId"`
		DisplayName   string `json:"displayName"`
	}
	if err := json.Unmarshal(response.Data, &created); err != nil {
		host.kill()
		s.setSessionError(id, "读取 Pi 会话结果失败", err)
		return SessionInfo{}, err
	}

	info, _ := s.mutateSession(id, func(state *sessionState) {
		state.info.State = SessionRunning
		state.info.Name = created.DisplayName
		state.info.Runtime = created.Runtime
		state.info.Model = created.Model
		state.info.ModelProviderID = created.ProviderID
		state.info.ModelID = created.ModelID
		state.info.ThinkingLevel = created.ThinkingLevel
		state.info.LastError = ""
	})
	s.recordEvent(id, "system", "created", map[string]any{
		"model":         created.Model,
		"providerId":    created.ProviderID,
		"modelId":       created.ModelID,
		"thinkingLevel": created.ThinkingLevel,
		"runtime":       created.Runtime,
		"piSessionId":   created.SessionID,
	})
	return info, nil
}

func (s *Service) SendPrompt(sessionID, message string) error {
	message = strings.TrimSpace(message)
	if message == "" {
		return errors.New("消息不能为空")
	}
	info, host, ok := s.sessionSnapshot(sessionID)
	if !ok {
		return errors.New("会话不存在")
	}
	if info.State != SessionRunning {
		return errors.New("会话当前不能接收消息")
	}
	if host == nil {
		return errors.New("SDK 辅助进程不存在")
	}

	s.recordEvent(sessionID, "user", "prompt", map[string]any{"text": message})
	s.mutateSession(sessionID, func(state *sessionState) {
		state.info.State = SessionBusy
		state.info.LastError = ""
	})
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":      sessionID + "-prompt-" + fmt.Sprint(time.Now().UnixNano()),
		"type":    "prompt",
		"message": message,
	})
	cancel()
	if err != nil {
		s.setSessionError(sessionID, "发送消息失败", err)
		return err
	}
	if response.Success == nil || !*response.Success {
		err := errors.New(response.Error)
		s.setSessionError(sessionID, "发送消息失败", err)
		return err
	}
	return nil
}

func (s *Service) SetSessionModel(sessionID string, selection ModelSelection) error {
	providerID := strings.TrimSpace(selection.ProviderID)
	modelID := strings.TrimSpace(selection.ModelID)
	thinkingLevel := strings.TrimSpace(selection.ThinkingLevel)
	if providerID == "" {
		return errors.New("模型服务不能为空")
	}
	if modelID == "" {
		return errors.New("模型不能为空")
	}
	if thinkingLevel == "" {
		thinkingLevel = "medium"
	}
	info, host, ok := s.sessionSnapshot(sessionID)
	if !ok {
		return errors.New("会话不存在")
	}
	if info.State == SessionStopped {
		return errors.New("会话已经停止")
	}
	if host == nil {
		return errors.New("SDK 辅助进程不存在")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":            sessionID + "-model-" + fmt.Sprint(time.Now().UnixNano()),
		"type":          "set_model",
		"providerId":    providerID,
		"modelId":       modelID,
		"thinkingLevel": thinkingLevel,
	})
	cancel()
	if err != nil {
		return err
	}
	if response.Success == nil || !*response.Success {
		return errors.New(response.Error)
	}

	var updated struct {
		Model         string `json:"model"`
		ProviderID    string `json:"providerId"`
		ModelID       string `json:"modelId"`
		ThinkingLevel string `json:"thinkingLevel"`
	}
	if err := json.Unmarshal(response.Data, &updated); err != nil {
		return err
	}
	s.mutateSession(sessionID, func(state *sessionState) {
		state.info.Model = updated.Model
		state.info.ModelProviderID = updated.ProviderID
		state.info.ModelID = updated.ModelID
		state.info.ThinkingLevel = updated.ThinkingLevel
	})
	s.recordEvent(sessionID, "system", "model_changed", map[string]any{
		"model":         updated.Model,
		"providerId":    updated.ProviderID,
		"modelId":       updated.ModelID,
		"thinkingLevel": updated.ThinkingLevel,
	})
	return nil
}

func (s *Service) StopSession(sessionID string) error {
	info, host, ok := s.sessionSnapshot(sessionID)
	if !ok {
		return errors.New("会话不存在")
	}
	if host == nil {
		return errors.New("SDK 辅助进程不存在")
	}
	if info.State != SessionBusy {
		return nil
	}

	s.mutateSession(sessionID, func(state *sessionState) {
		state.info.State = SessionStopping
	})
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":   sessionID + "-abort-" + fmt.Sprint(time.Now().UnixNano()),
		"type": "abort",
	})
	cancel()
	if err != nil {
		s.setSessionError(sessionID, "停止会话失败", err)
		return err
	}
	if response.Success == nil || !*response.Success {
		err := errors.New(response.Error)
		s.setSessionError(sessionID, "停止会话失败", err)
		return err
	}
	return nil
}

func (s *Service) CloseSession(sessionID string) error {
	info, host, ok := s.sessionSnapshot(sessionID)
	if !ok {
		return nil
	}
	if info.State == SessionStopped {
		return nil
	}

	s.mutateSession(sessionID, func(state *sessionState) {
		state.info.State = SessionStopping
	})
	if host != nil {
		if err := host.shutdown(5 * time.Second); err != nil {
			host.kill()
		}
	}
	s.mutateSession(sessionID, func(state *sessionState) {
		state.info.State = SessionStopped
		state.host = nil
	})
	s.recordEvent(sessionID, "system", "closed", nil)
	return nil
}

func (s *Service) ShutdownAll() {
	for _, info := range s.ListSessions() {
		_ = s.CloseSession(info.ID)
	}
	s.settingsMu.Lock()
	host := s.settingsHost
	s.settingsMu.Unlock()
	if host != nil {
		if err := host.shutdown(5 * time.Second); err != nil {
			host.kill()
		}
	}
}

func (s *Service) ListAuthProviders() ([]AuthProviderInfo, error) {
	host, authPath, err := s.settingsHostWithAuthPath()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":       fmt.Sprintf("auth-providers-%d", time.Now().UnixNano()),
		"type":     "auth_providers",
		"authPath": authPath,
	})
	cancel()
	if err != nil {
		return nil, err
	}
	if response.Success == nil || !*response.Success {
		return nil, errors.New(response.Error)
	}
	var data struct {
		Providers []AuthProviderInfo `json:"providers"`
	}
	if err := json.Unmarshal(response.Data, &data); err != nil {
		return nil, err
	}
	return data.Providers, nil
}

func (s *Service) ListConfiguredModelProviders() ([]ModelProviderInfo, error) {
	host, authPath, err := s.settingsHostWithAuthPath()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":       fmt.Sprintf("model-providers-%d", time.Now().UnixNano()),
		"type":     "model_providers",
		"authPath": authPath,
	})
	cancel()
	if err != nil {
		return nil, err
	}
	if response.Success == nil || !*response.Success {
		return nil, errors.New(response.Error)
	}
	var data struct {
		Providers []ModelProviderInfo `json:"providers"`
	}
	if err := json.Unmarshal(response.Data, &data); err != nil {
		return nil, err
	}
	return data.Providers, nil
}

func (s *Service) StartAuthLogin(providerID, loginID string) (AuthLoginStart, error) {
	providerID = strings.TrimSpace(providerID)
	loginID = strings.TrimSpace(loginID)
	if providerID == "" {
		return AuthLoginStart{}, errors.New("模型服务不能为空")
	}
	if loginID == "" {
		return AuthLoginStart{}, errors.New("登录标识不能为空")
	}
	host, authPath, err := s.settingsHostWithAuthPath()
	if err != nil {
		return AuthLoginStart{}, err
	}
	s.settingsMu.Lock()
	s.settingsLogins[loginID] = providerID
	s.settingsMu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":         fmt.Sprintf("auth-login-%d", time.Now().UnixNano()),
		"type":       "auth_login",
		"authPath":   authPath,
		"providerId": providerID,
		"loginId":    loginID,
	})
	cancel()
	if err != nil {
		s.forgetAuthLogin(loginID)
		return AuthLoginStart{}, err
	}
	if response.Success == nil || !*response.Success {
		s.forgetAuthLogin(loginID)
		return AuthLoginStart{}, errors.New(response.Error)
	}
	return AuthLoginStart{LoginID: loginID, ProviderID: providerID}, nil
}

func (s *Service) forgetAuthLogin(loginID string) {
	s.settingsMu.Lock()
	delete(s.settingsLogins, loginID)
	s.settingsMu.Unlock()
}

func (s *Service) AnswerAuthPrompt(promptID, value string) error {
	promptID = strings.TrimSpace(promptID)
	if promptID == "" {
		return errors.New("提问标识不能为空")
	}
	host, _, err := s.settingsHostWithAuthPath()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":       fmt.Sprintf("auth-answer-%d", time.Now().UnixNano()),
		"type":     "auth_prompt_answer",
		"promptId": promptID,
		"value":    value,
	})
	cancel()
	if err != nil {
		return err
	}
	if response.Success == nil || !*response.Success {
		return errors.New(response.Error)
	}
	return nil
}

func (s *Service) CancelAuthLogin(loginID string) error {
	loginID = strings.TrimSpace(loginID)
	if loginID == "" {
		return errors.New("登录标识不能为空")
	}
	host, _, err := s.settingsHostWithAuthPath()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":      fmt.Sprintf("auth-cancel-%d", time.Now().UnixNano()),
		"type":    "auth_cancel_login",
		"loginId": loginID,
	})
	cancel()
	if err != nil {
		return err
	}
	if response.Success == nil || !*response.Success {
		return errors.New(response.Error)
	}
	return nil
}

func (s *Service) RemoveAuthCredential(providerID string) error {
	providerID = strings.TrimSpace(providerID)
	if providerID == "" {
		return errors.New("模型服务不能为空")
	}
	host, authPath, err := s.settingsHostWithAuthPath()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":         fmt.Sprintf("auth-logout-%d", time.Now().UnixNano()),
		"type":       "auth_logout",
		"authPath":   authPath,
		"providerId": providerID,
	})
	cancel()
	if err != nil {
		return err
	}
	if response.Success == nil || !*response.Success {
		return errors.New(response.Error)
	}
	return nil
}

func (s *Service) authPath() (string, error) {
	userData, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return "", err
	}
	return filepath.Join(userData, "auth.json"), nil
}

func (s *Service) settingsHostWithAuthPath() (*hostProcess, string, error) {
	host, err := s.ensureSettingsHost()
	if err != nil {
		return nil, "", err
	}
	authPath, err := s.authPath()
	if err != nil {
		return nil, "", err
	}
	return host, authPath, nil
}

func (s *Service) ensureSettingsHost() (*hostProcess, error) {
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	if s.settingsHost != nil {
		return s.settingsHost, nil
	}
	program, err := hostExecutable()
	if err != nil {
		return nil, err
	}
	userData, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(userData, 0o755); err != nil {
		return nil, err
	}
	logsDir, err := mygo.App.Path(mygo.PathLogs)
	if err != nil {
		return nil, err
	}
	stderrPath := filepath.Join(logsDir, "sdk-host-settings.log")
	host, err := startHostProcess(program, userData, stderrPath,
		func(message wireMessage) { s.handleSettingsHostMessage(message) },
		func(err error) { s.handleSettingsHostExit(err) },
	)
	if err != nil {
		return nil, err
	}
	s.settingsHost = host
	return host, nil
}

func (s *Service) handleSettingsHostMessage(message wireMessage) {
	switch message.Type {
	case "auth_prompt":
		request := AuthPromptRequest{
			LoginID:    message.LoginID,
			PromptID:   message.PromptID,
			ProviderID: message.ProviderID,
		}
		var prompt struct {
			Type        string             `json:"type"`
			Message     string             `json:"message"`
			Placeholder string             `json:"placeholder,omitempty"`
			Options     []AuthPromptOption `json:"options,omitempty"`
		}
		if err := json.Unmarshal(message.Prompt, &prompt); err == nil {
			request.Type = prompt.Type
			request.Message = prompt.Message
			request.Placeholder = prompt.Placeholder
			request.Options = prompt.Options
		}
		if s.OnAuthPrompt != nil {
			s.OnAuthPrompt(request)
		}
	case "host_event":
		if message.Name != "auth_login_result" {
			return
		}
		var result AuthLoginResult
		if err := json.Unmarshal(message.Data, &result); err != nil {
			return
		}
		s.forgetAuthLogin(result.LoginID)
		if s.OnAuthLoginResult != nil {
			s.OnAuthLoginResult(result)
		}
	}
}

func (s *Service) handleSettingsHostExit(err error) {
	s.settingsMu.Lock()
	s.settingsHost = nil
	logins := s.settingsLogins
	s.settingsLogins = map[string]string{}
	s.settingsMu.Unlock()
	message := "设置辅助进程退出"
	if err != nil {
		message += ": " + err.Error()
	}
	for loginID, providerID := range logins {
		if s.OnAuthLoginResult != nil {
			s.OnAuthLoginResult(AuthLoginResult{
				LoginID:    loginID,
				ProviderID: providerID,
				Success:    false,
				Error:      message,
			})
		}
	}
}

func (s *Service) sessionSnapshot(id string) (SessionInfo, *hostProcess, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state, ok := s.sessions[id]
	if !ok {
		return SessionInfo{}, nil, false
	}
	return state.info, state.host, true
}

func (s *Service) mutateSession(id string, update func(*sessionState)) (SessionInfo, bool) {
	s.mu.Lock()
	state, ok := s.sessions[id]
	if !ok {
		s.mu.Unlock()
		return SessionInfo{}, false
	}
	update(state)
	state.info.UpdatedAt = time.Now().Format(time.RFC3339)
	info := state.info
	s.mu.Unlock()
	s.emitInfo(info)
	return info, true
}

func (s *Service) setSessionError(id, prefix string, err error) {
	message := prefix + ": " + err.Error()
	s.mutateSession(id, func(state *sessionState) {
		state.info.State = SessionError
		state.info.LastError = message
	})
	s.recordEvent(id, "error", "session_error", map[string]any{"message": message})
}

func (s *Service) handleHostMessage(sessionID string, message wireMessage) {
	switch message.Type {
	case "event":
		name, _ := message.Event["type"].(string)
		if name == "" {
			name = "unknown"
		}
		s.recordEvent(sessionID, "pi", name, message.Event)
		switch name {
		case "agent_start":
			s.mutateSession(sessionID, func(state *sessionState) {
				state.info.State = SessionBusy
			})
		case "agent_settled":
			s.mutateSession(sessionID, func(state *sessionState) {
				if state.info.State == SessionBusy || state.info.State == SessionStopping {
					state.info.State = SessionRunning
				}
			})
		}
	case "host_event":
		data := decodeRawJSON(message.Data)
		s.recordEvent(sessionID, "host", message.Name, data)
		if message.Name == "session_display_name" {
			if values, ok := data.(map[string]any); ok {
				name, _ := values["name"].(string)
				s.mutateSession(sessionID, func(state *sessionState) {
					state.info.Name = name
				})
			}
		}
		if message.Name == "prompt_done" {
			s.mutateSession(sessionID, func(state *sessionState) {
				if state.info.State == SessionBusy || state.info.State == SessionStopping {
					state.info.State = SessionRunning
				}
				if values, ok := data.(map[string]any); ok {
					if success, _ := values["success"].(bool); !success {
						if text, _ := values["error"].(string); text != "" {
							state.info.LastError = text
						}
					}
				}
			})
		}
	case "invalid":
		s.recordEvent(sessionID, "error", "invalid_host_output", map[string]any{
			"error": message.Error,
			"raw":   message.Raw,
		})
	}
}

func (s *Service) handleHostExit(sessionID string, err error) {
	s.mutateSession(sessionID, func(state *sessionState) {
		if state.info.State == SessionStopped {
			return
		}
		if err != nil {
			state.info.State = SessionError
			state.info.LastError = "SDK 辅助进程退出: " + err.Error()
		} else {
			state.info.State = SessionStopped
		}
	})
	data := map[string]any{}
	if err != nil {
		data["error"] = err.Error()
	}
	s.recordEvent(sessionID, "system", "host_exit", data)
}

func (s *Service) recordEvent(sessionID, kind, name string, data any) {
	s.mu.Lock()
	s.sequence++
	event := SessionEvent{
		Sequence:  s.sequence,
		SessionID: sessionID,
		Kind:      kind,
		Name:      name,
		Data:      data,
		Time:      time.Now().Format(time.RFC3339),
	}
	items := append(s.events[sessionID], event)
	if len(items) > 500 {
		items = append([]SessionEvent(nil), items[len(items)-500:]...)
	}
	s.events[sessionID] = items
	s.mu.Unlock()
	if s.OnSessionEvent != nil {
		s.OnSessionEvent(event)
	}
}

func (s *Service) emitInfo(info SessionInfo) {
	if s.OnSessionInfo != nil {
		s.OnSessionInfo(info)
	}
}

func (s *Service) newSessionID() string {
	for {
		buf := make([]byte, 4)
		if _, err := rand.Read(buf); err != nil {
			return fmt.Sprintf("s-%d", time.Now().UnixNano())
		}
		id := "s-" + hex.EncodeToString(buf)
		s.mu.Lock()
		_, exists := s.sessions[id]
		s.mu.Unlock()
		if !exists {
			return id
		}
	}
}

func hostExecutable() (string, error) {
	if override := strings.TrimSpace(os.Getenv("PI_STUDIO_SDK_HOST")); override != "" {
		if _, err := os.Stat(override); err == nil {
			return override, nil
		}
		return "", fmt.Errorf("PI_STUDIO_SDK_HOST 不存在: %s", override)
	}
	resources, err := mygo.App.Path(mygo.PathResources)
	if err != nil {
		return "", err
	}
	candidates := []string{
		filepath.Join(resources, "bin", "pi-sdk-host.exe"),
		filepath.Join(resources, "windows-amd64", "bin", "pi-sdk-host.exe"),
	}
	for _, candidate := range candidates {
		if _, err := os.Stat(candidate); err == nil {
			return candidate, nil
		}
	}
	return "", fmt.Errorf("找不到 SDK 辅助进程: %s", candidates[0])
}

func cleanDirectory(path string) (string, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return "", errors.New("项目目录不能为空")
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(abs)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", errors.New("项目路径不是目录")
	}
	return abs, nil
}

func samePath(a, b string) bool {
	absA, errA := filepath.Abs(a)
	absB, errB := filepath.Abs(b)
	if errA != nil || errB != nil {
		return a == b
	}
	return strings.EqualFold(filepath.Clean(absA), filepath.Clean(absB))
}

func isActive(state string) bool {
	switch state {
	case SessionStarting, SessionRunning, SessionBusy, SessionStopping:
		return true
	default:
		return false
	}
}

func decodeRawJSON(raw json.RawMessage) any {
	if len(raw) == 0 {
		return nil
	}
	var value any
	if err := json.Unmarshal(raw, &value); err != nil {
		return string(raw)
	}
	return value
}
