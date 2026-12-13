package studio

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"
)

type Service struct {
	mu             sync.Mutex
	sessions       map[string]*sessionState
	order          []string
	events         map[string][]SessionEvent
	eventsLoaded   map[string]bool
	sequence       int64
	userData       string
	legacyUserData []string

	presetsMu        sync.Mutex
	studioSettingsMu sync.Mutex
	resourcesMu      sync.Mutex
	piSyncMu         sync.Mutex

	runtimeMu      sync.Mutex
	runtime        *hostProcess
	settingsLogins map[string]string

	localPagesMu sync.Mutex
	localPages   *localPageHost

	OnSessionInfo     func(SessionInfo)
	OnSessionEvent    func(SessionEvent)
	OnAuthPrompt      func(AuthPromptRequest)
	OnAuthLoginResult func(AuthLoginResult)
	OnUpdateChanged   func(UpdateStatus)
}

type sessionState struct {
	info        SessionInfo
	eventFile   *os.File
	sessionDir  string
	agentDir    string
	authPath    string
	sessionFile string
	deleting    bool
	forking     bool
	opMu        sync.Mutex
}

func NewService() *Service {
	return NewServiceWithLegacyUserDataRoots(nil)
}

func NewServiceWithLegacyUserData(legacyUserData string) *Service {
	return NewServiceWithLegacyUserDataRoots([]string{legacyUserData})
}

func NewServiceWithLegacyUserDataRoots(legacyUserData []string) *Service {
	userData, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		userData = ""
	}
	legacyRoots := make([]string, 0, len(legacyUserData))
	seenLegacyRoots := map[string]struct{}{}
	for _, root := range legacyUserData {
		root = strings.TrimSpace(root)
		if root == "" {
			continue
		}
		if _, exists := seenLegacyRoots[root]; exists {
			continue
		}
		seenLegacyRoots[root] = struct{}{}
		legacyRoots = append(legacyRoots, root)
	}
	service := &Service{
		sessions:       map[string]*sessionState{},
		events:         map[string][]SessionEvent{},
		eventsLoaded:   map[string]bool{},
		userData:       userData,
		legacyUserData: legacyRoots,
		settingsLogins: map[string]string{},
	}
	if os.Getenv("MYGO_GENERATE") == "" && userData != "" {
		if err := MigrateUserData(userData, legacyRoots); err != nil {
			log.Printf("migrate user data: %v", err)
		}
	}
	service.restoreSessions()
	return service
}

func (s *Service) ListSessions() []SessionInfo {
	s.mu.Lock()
	defer s.mu.Unlock()
	result := make([]SessionInfo, 0, len(s.order))
	for _, id := range s.order {
		if state, ok := s.sessions[id]; ok {
			result = append(result, cloneSessionInfo(state.info))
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
			result = append(result, cloneSessionInfo(state.info))
		}
	}
	return result
}

func (s *Service) SessionEvents(sessionID string) []SessionEvent {
	s.mu.Lock()
	defer s.mu.Unlock()
	items := s.loadEventsLocked(sessionID)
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

func (s *Service) PickPromptFiles(ctx context.Context) ([]string, error) {
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent:   mygo.CallerWindow(ctx),
		Title:    "选择文件",
		Multiple: true,
	})
	if err != nil {
		return nil, err
	}
	return cleanPromptFiles(paths)
}

// PickWorkspaceFile opens a system dialog that picks one file to show in
// the workspace panel. An empty path means the user cancelled.
func (s *Service) PickWorkspaceFile(ctx context.Context) (string, error) {
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent: mygo.CallerWindow(ctx),
		Title:  "选择要查看的文件",
	})
	if err != nil {
		return "", err
	}
	if len(paths) == 0 {
		return "", nil
	}
	return paths[0], nil
}

func (s *Service) PickPromptFolders(ctx context.Context) ([]string, error) {
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent:    mygo.CallerWindow(ctx),
		Title:     "选择文件夹",
		Directory: true,
	})
	if err != nil {
		return nil, err
	}
	return cleanPromptFolders(paths)
}

func (s *Service) SetWindowButtonsTheme(ctx context.Context, theme string) error {
	window := mygo.CallerWindow(ctx)
	if window == nil {
		return errors.New("窗口不存在")
	}
	switch theme {
	case "light":
		window.SetWindowButtonsTheme(mygo.ThemeLight)
	case "dark":
		window.SetWindowButtonsTheme(mygo.ThemeDark)
	default:
		return fmt.Errorf("未知主题 %q", theme)
	}
	return nil
}

func (s *Service) CreateSession(input CreateSessionInput) (SessionInfo, error) {
	projectPath, err := cleanDirectory(input.ProjectPath)
	if err != nil {
		return SessionInfo{}, err
	}
	name := normalizeSessionName(input.Name)
	providerID := strings.TrimSpace(input.ProviderID)
	modelID := strings.TrimSpace(input.ModelID)
	thinkingLevel := strings.TrimSpace(input.ThinkingLevel)
	if (providerID == "") != (modelID == "") {
		return SessionInfo{}, errors.New("模型服务和模型必须同时选择")
	}
	presetName := normalizeSessionName(input.PresetName)
	if len([]rune(presetName)) > maxPresetNameRunes {
		return SessionInfo{}, fmt.Errorf("预设名称不能超过 %d 个字符", maxPresetNameRunes)
	}
	tools, err := normalizeSessionTools(input.Tools, s.currentTerminalSettings().DefaultTool)
	if err != nil {
		return SessionInfo{}, err
	}
	model := ""
	if providerID != "" {
		model = providerID + "/" + modelID
	}
	if len(s.ProjectSessions(projectPath)) > 0 && !input.AllowDuplicate {
		return SessionInfo{}, errors.New("这个项目已经有正在运行的会话")
	}

	userData, err := s.userDataDir()
	if err != nil {
		return SessionInfo{}, err
	}
	authPath, err := s.authPath()
	if err != nil {
		return SessionInfo{}, err
	}

	id := s.newSessionID()
	now := time.Now().Format(time.RFC3339)
	sessionDir := filepath.Join(userData, "sessions", id)
	state := &sessionState{
		info: SessionInfo{
			ID:              id,
			Name:            name,
			ProjectPath:     projectPath,
			State:           SessionRunning,
			Model:           model,
			ModelProviderID: providerID,
			ModelID:         modelID,
			ThinkingLevel:   thinkingLevel,
			PresetName:      presetName,
			Tools:           tools,
			CreatedAt:       now,
			UpdatedAt:       now,
		},
		sessionDir: sessionDir,
		agentDir:   filepath.Join(sessionDir, "agent"),
		authPath:   authPath,
	}

	s.mu.Lock()
	s.sessions[id] = state
	s.order = append(s.order, id)
	s.events[id] = []SessionEvent{}
	s.eventsLoaded[id] = true
	if err := s.writeSessionInfoLocked(state); err != nil {
		log.Printf("write session info: %v", err)
	}
	info := cloneSessionInfo(state.info)
	s.mu.Unlock()
	s.emitInfo(info)
	createData := map[string]any{"projectPath": projectPath, "tools": cloneStrings(tools)}
	if presetName != "" {
		createData["presetName"] = presetName
	}
	s.recordEvent(id, "system", "create_start", createData)
	return info, nil
}

func (s *Service) RenameSession(sessionID, name string) error {
	normalized := normalizeSessionName(name)
	if normalized == "" {
		return errors.New("会话名称不能为空")
	}

	s.mu.Lock()
	state, ok := s.sessions[sessionID]
	if !ok {
		s.mu.Unlock()
		return errors.New("会话不存在")
	}
	if state.deleting {
		s.mu.Unlock()
		return errors.New("会话正在删除")
	}
	if state.forking {
		s.mu.Unlock()
		return errors.New("会话正在分叉，请稍后重试")
	}
	unchanged := state.info.Name == normalized
	sessionFile := state.sessionFile
	agentDir := state.agentDir
	projectPath := state.info.ProjectPath
	s.mu.Unlock()
	if unchanged {
		return nil
	}

	if host := s.runtimeIfAlive(); host != nil && sessionFile != "" {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		response, err := host.call(ctx, map[string]any{
			"id":          sessionID + "-rename-" + fmt.Sprint(time.Now().UnixNano()),
			"type":        "rename_session",
			"sessionId":   sessionID,
			"sessionFile": sessionFile,
			"agentDir":    agentDir,
			"cwd":         projectPath,
			"name":        normalized,
		})
		cancel()
		if err != nil {
			return fmt.Errorf("重命名 Pi 会话失败: %w", err)
		}
		if response.Success == nil || !*response.Success {
			return fmt.Errorf("重命名 Pi 会话失败: %s", response.Error)
		}
	}

	updated, ok := s.mutateSession(sessionID, func(state *sessionState) {
		state.info.Name = normalized
	})
	if !ok {
		return errors.New("会话不存在")
	}
	s.recordEvent(sessionID, "system", "session_renamed", map[string]any{"name": updated.Name})
	return nil
}

func (s *Service) DeleteSession(sessionID string) error {
	s.mu.Lock()
	state, ok := s.sessions[sessionID]
	if !ok {
		s.mu.Unlock()
		return errors.New("会话不存在")
	}
	if state.deleting {
		s.mu.Unlock()
		return errors.New("会话正在删除")
	}
	if state.forking {
		s.mu.Unlock()
		return errors.New("会话正在分叉，请稍后重试")
	}
	switch state.info.State {
	case SessionStarting, SessionBusy, SessionStopping:
		s.mu.Unlock()
		return errors.New("会话正在运行，请先停止会话")
	}
	userData, err := s.userDataDir()
	if err != nil {
		s.mu.Unlock()
		return err
	}
	if !validSessionID(sessionID) || !samePath(state.sessionDir, filepath.Join(userData, "sessions", sessionID)) {
		s.mu.Unlock()
		return errors.New("会话目录不在用户数据目录中")
	}
	state.deleting = true
	s.mu.Unlock()

	fail := func(err error) error {
		s.mu.Lock()
		if current := s.sessions[sessionID]; current == state {
			current.deleting = false
		}
		s.mu.Unlock()
		return err
	}

	if host := s.runtimeIfAlive(); host != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		response, err := host.call(ctx, map[string]any{
			"id":        sessionID + "-dispose-" + fmt.Sprint(time.Now().UnixNano()),
			"type":      "dispose_session",
			"sessionId": sessionID,
		})
		cancel()
		if err != nil {
			return fail(err)
		}
		if response.Success == nil || !*response.Success {
			return fail(errors.New(response.Error))
		}
	}

	s.closeEventLog(sessionID)
	if err := writeFileAtomic(deletedSessionPath(userData, sessionID), nil, 0o600); err != nil {
		return fail(err)
	}
	if err := os.RemoveAll(state.sessionDir); err != nil {
		return fail(err)
	}

	s.mu.Lock()
	if current := s.sessions[sessionID]; current == state {
		delete(s.sessions, sessionID)
		delete(s.events, sessionID)
		delete(s.eventsLoaded, sessionID)
		for index, id := range s.order {
			if id == sessionID {
				s.order = append(s.order[:index], s.order[index+1:]...)
				break
			}
		}
	}
	s.mu.Unlock()
	return nil
}

func (s *Service) ForkSession(input ForkSessionInput) (SessionInfo, error) {
	input.SessionID = strings.TrimSpace(input.SessionID)
	input.EntryID = strings.TrimSpace(input.EntryID)
	if input.SessionID == "" {
		return SessionInfo{}, errors.New("会话不能为空")
	}

	s.mu.Lock()
	source, ok := s.sessions[input.SessionID]
	if !ok {
		s.mu.Unlock()
		return SessionInfo{}, errors.New("会话不存在")
	}
	if source.deleting {
		s.mu.Unlock()
		return SessionInfo{}, errors.New("会话正在删除")
	}
	if source.forking {
		s.mu.Unlock()
		return SessionInfo{}, errors.New("会话正在分叉，请稍后重试")
	}
	if source.sessionFile == "" || !source.info.HasUserMessages {
		s.mu.Unlock()
		return SessionInfo{}, errors.New("会话还没有可分叉的内容")
	}
	replyFork := input.EntryID != "" || input.MessageTimestamp != 0
	if !replyFork && source.info.State != SessionRunning && source.info.State != SessionError {
		s.mu.Unlock()
		return SessionInfo{}, errors.New("会话正在运行，请等待完成或按回复分叉")
	}
	source.forking = true
	sourceInfo := cloneSessionInfo(source.info)
	sourceFile := source.sessionFile
	sourceAuthPath := source.authPath
	sourceEventPath := s.eventLogPathForState(source)
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		if current := s.sessions[input.SessionID]; current == source {
			current.forking = false
		}
		s.mu.Unlock()
	}()

	sourceEvents := readEventLog(sourceEventPath, input.SessionID)
	userData, err := s.userDataDir()
	if err != nil {
		return SessionInfo{}, err
	}
	forkID := s.newSessionID()
	copiedEvents, err := copyForkEvents(sourceEvents, forkID, input)
	if err != nil {
		return SessionInfo{}, err
	}

	host, err := s.ensureRuntime()
	if err != nil {
		return SessionInfo{}, err
	}

	now := time.Now().Format(time.RFC3339)
	forkInfo := sourceInfo
	forkInfo.ID = forkID
	forkInfo.Name = forkSessionName(sourceInfo.Name)
	forkInfo.State = SessionRunning
	forkInfo.HasUserMessages = true
	forkInfo.CreatedAt = now
	forkInfo.UpdatedAt = now
	forkInfo.LastError = ""

	sessionDir := filepath.Join(userData, "sessions", forkID)
	agentDir := filepath.Join(sessionDir, "agent")
	forkState := &sessionState{
		info:       forkInfo,
		sessionDir: sessionDir,
		agentDir:   agentDir,
		authPath:   sourceAuthPath,
	}
	completed := false
	defer func() {
		if !completed {
			_ = os.RemoveAll(sessionDir)
		}
	}()
	if err := os.MkdirAll(filepath.Join(agentDir, "sessions"), 0o700); err != nil {
		return SessionInfo{}, err
	}

	command := map[string]any{
		"id":             forkID + "-fork-" + fmt.Sprint(time.Now().UnixNano()),
		"type":           "fork_session",
		"sessionFile":    sourceFile,
		"targetAgentDir": agentDir,
		"targetCwd":      forkInfo.ProjectPath,
		"name":           forkInfo.Name,
	}
	if input.EntryID != "" {
		command["entryId"] = input.EntryID
	}
	if input.MessageTimestamp != 0 {
		command["messageTimestamp"] = input.MessageTimestamp
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	response, err := host.call(ctx, command)
	cancel()
	if err != nil {
		return SessionInfo{}, err
	}
	if response.Success == nil || !*response.Success {
		return SessionInfo{}, errors.New(response.Error)
	}
	var forked struct {
		SessionID   string `json:"sessionId"`
		SessionFile string `json:"sessionFile"`
	}
	if err := json.Unmarshal(response.Data, &forked); err != nil {
		return SessionInfo{}, err
	}
	if forked.SessionFile == "" {
		return SessionInfo{}, errors.New("分叉后的 Pi 会话文件路径为空")
	}
	if !samePath(filepath.Dir(forked.SessionFile), filepath.Join(agentDir, "sessions")) {
		return SessionInfo{}, errors.New("分叉后的 Pi 会话文件不在目标会话目录中")
	}
	forkState.sessionFile = forked.SessionFile

	if err := writeForkEventLog(filepath.Join(sessionDir, "events.jsonl"), copiedEvents); err != nil {
		return SessionInfo{}, err
	}
	if err := s.writeSessionInfoLocked(forkState); err != nil {
		return SessionInfo{}, err
	}

	s.mu.Lock()
	s.sessions[forkID] = forkState
	s.order = append(s.order, forkID)
	s.events[forkID] = append([]SessionEvent(nil), copiedEvents...)
	s.eventsLoaded[forkID] = true
	info := cloneSessionInfo(forkState.info)
	s.mu.Unlock()
	completed = true
	s.emitInfo(info)
	eventData := map[string]any{
		"sourceSessionId": input.SessionID,
		"piSessionId":     forked.SessionID,
	}
	if input.EntryID != "" {
		eventData["entryId"] = input.EntryID
	}
	if input.MessageTimestamp != 0 {
		eventData["messageTimestamp"] = input.MessageTimestamp
	}
	s.recordEvent(forkID, "system", "session_forked", eventData)
	return info, nil
}

func forkSessionName(sourceName string) string {
	sourceName = normalizeSessionName(sourceName)
	if sourceName == "" {
		sourceName = "未命名会话"
	}
	return normalizeSessionName(sourceName + "（分叉）")
}

func (s *Service) SendPrompt(sessionID, message string) error {
	return s.sendPrompt(sessionID, message, nil)
}

// SendPromptWithImages sends a message that carries images the user pasted.
// The images are written into the session directory first, so the model and
// the session transcript can open them again by path.
func (s *Service) SendPromptWithImages(sessionID, message string, images []PromptImage) error {
	return s.sendPrompt(sessionID, message, images)
}

func (s *Service) sendPrompt(sessionID, message string, images []PromptImage) error {
	message = strings.TrimSpace(message)
	if message == "" && len(images) == 0 {
		return errors.New("消息不能为空")
	}

	s.mu.Lock()
	state, ok := s.sessions[sessionID]
	if !ok {
		s.mu.Unlock()
		return errors.New("会话不存在")
	}
	if state.deleting {
		s.mu.Unlock()
		return errors.New("会话正在删除")
	}
	if state.forking {
		s.mu.Unlock()
		return errors.New("会话正在分叉，请稍后重试")
	}
	if state.info.State != SessionRunning && state.info.State != SessionError {
		s.mu.Unlock()
		return errors.New("会话当前不能接收消息")
	}
	state.info.State = SessionStarting
	state.info.LastError = ""
	state.info.UpdatedAt = time.Now().Format(time.RFC3339)
	info := cloneSessionInfo(state.info)
	sessionDir := state.sessionDir
	s.mu.Unlock()
	s.emitInfo(info)

	state.opMu.Lock()
	defer state.opMu.Unlock()

	s.mu.Lock()
	stillStarting := state.info.State == SessionStarting
	s.mu.Unlock()
	if !stillStarting {
		return errors.New("会话状态已改变")
	}

	imagePaths, err := writePromptImages(sessionDir, images)
	if err != nil {
		s.setSessionError(sessionID, "保存图片失败", err)
		return err
	}
	message = promptImagesAttached(message, imagePaths)

	eventData := map[string]any{"text": message}
	if len(imagePaths) > 0 {
		eventData["images"] = imagePaths
	}
	s.recordEvent(sessionID, "user", "prompt", eventData)
	s.mutateSession(sessionID, func(state *sessionState) {
		state.info.HasUserMessages = true
	})

	host, err := s.ensureRuntime()
	if err != nil {
		s.setSessionError(sessionID, "启动 SDK 宿主进程失败", err)
		return err
	}

	if err := s.ensureHostedSession(sessionID, host); err != nil {
		s.setSessionError(sessionID, "准备 Pi 会话失败", err)
		return err
	}

	s.mu.Lock()
	if state.info.State != SessionStarting {
		s.mu.Unlock()
		return errors.New("会话状态已改变")
	}
	state.info.State = SessionBusy
	state.info.UpdatedAt = time.Now().Format(time.RFC3339)
	info = cloneSessionInfo(state.info)
	s.mu.Unlock()
	s.emitInfo(info)

	command := map[string]any{
		"id":        sessionID + "-prompt-" + fmt.Sprint(time.Now().UnixNano()),
		"type":      "prompt",
		"sessionId": sessionID,
		"message":   message,
	}
	if payload := promptImagePayload(images); len(payload) > 0 {
		command["images"] = payload
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	response, err := host.call(ctx, command)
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
	s.mu.Lock()
	state, ok := s.sessions[sessionID]
	if !ok {
		s.mu.Unlock()
		return errors.New("会话不存在")
	}
	if state.deleting {
		s.mu.Unlock()
		return errors.New("会话正在删除")
	}
	if state.forking {
		s.mu.Unlock()
		return errors.New("会话正在分叉，请稍后重试")
	}
	s.mu.Unlock()

	host := s.runtimeIfAlive()
	if host == nil {
		s.mutateSession(sessionID, func(state *sessionState) {
			state.info.Model = providerID + "/" + modelID
			state.info.ModelProviderID = providerID
			state.info.ModelID = modelID
			state.info.ThinkingLevel = thinkingLevel
		})
		s.recordEvent(sessionID, "system", "model_changed", map[string]any{
			"model":         providerID + "/" + modelID,
			"providerId":    providerID,
			"modelId":       modelID,
			"thinkingLevel": thinkingLevel,
		})
		return nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":            sessionID + "-model-" + fmt.Sprint(time.Now().UnixNano()),
		"type":          "set_model",
		"sessionId":     sessionID,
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

// ensureRuntime 返回运行中的 SDK 宿主进程。进程不存在或已退出时启动新进程。
func (s *Service) ensureRuntime() (*hostProcess, error) {
	s.runtimeMu.Lock()
	defer s.runtimeMu.Unlock()
	if s.runtime != nil && !s.runtime.exitedState() {
		return s.runtime, nil
	}

	program, err := hostExecutable()
	if err != nil {
		return nil, err
	}
	logsDir, err := mygo.App.Path(mygo.PathLogs)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(s.userData, 0o700); err != nil {
		return nil, err
	}
	configDir := agentConfigDir(s.userData)
	if err := os.MkdirAll(configDir, 0o700); err != nil {
		return nil, err
	}

	stderrPath := filepath.Join(logsDir, "sdk-host.log")
	host, err := startHostProcess(program, s.userData, stderrPath,
		[]string{"PI_CODING_AGENT_DIR=" + configDir},
		func(message wireMessage) { s.handleRuntimeMessage(message) },
		func(host *hostProcess, err error) { s.handleRuntimeExit(host, err) },
	)
	if err != nil {
		return nil, err
	}
	s.runtime = host
	return host, nil
}

func (s *Service) runtimeIfAlive() *hostProcess {
	s.runtimeMu.Lock()
	defer s.runtimeMu.Unlock()
	if s.runtime == nil || s.runtime.exitedState() {
		return nil
	}
	return s.runtime
}

// WarmRuntime 提前启动 SDK 宿主进程。失败在使用时才会暴露。
func (s *Service) WarmRuntime() {
	go func() {
		if _, err := s.ensureRuntime(); err != nil {
			log.Printf("warm sdk host: %v", err)
		}
	}()
}

func (s *Service) ensureHostedSession(sessionID string, host *hostProcess) error {
	s.mu.Lock()
	state, ok := s.sessions[sessionID]
	if !ok {
		s.mu.Unlock()
		return errors.New("会话不存在")
	}
	tools := cloneStrings(state.info.Tools)
	if len(tools) == 0 {
		tools = defaultSessionTools()
	}
	projectPath := state.info.ProjectPath
	configDir, configErr := s.agentConfigDir()
	modelsPath, modelsErr := s.modelsPath()
	if configErr != nil {
		s.mu.Unlock()
		return configErr
	}
	if modelsErr != nil {
		s.mu.Unlock()
		return modelsErr
	}
	command := map[string]any{
		"id":             sessionID + "-ensure-" + fmt.Sprint(time.Now().UnixNano()),
		"type":           "ensure",
		"sessionId":      sessionID,
		"cwd":            state.info.ProjectPath,
		"agentDir":       state.agentDir,
		"agentConfigDir": configDir,
		"authPath":       state.authPath,
		"modelsPath":     modelsPath,
		"providerId":     state.info.ModelProviderID,
		"modelId":        state.info.ModelID,
		"thinkingLevel":  state.info.ThinkingLevel,
		"tools":          tools,
	}
	if state.sessionFile != "" {
		command["sessionFile"] = state.sessionFile
	}
	if state.info.Name != "" {
		command["name"] = state.info.Name
	}
	s.mu.Unlock()
	resourceConfig, resourceErr := s.resourceHostConfig(projectPath)
	if resourceErr != nil {
		return resourceErr
	}
	for key, value := range resourceConfig {
		command[key] = value
	}
	command["terminal"] = s.currentTerminalSettings()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	response, err := host.call(ctx, command)
	cancel()
	if err != nil {
		return err
	}
	if response.Success == nil || !*response.Success {
		return errors.New(response.Error)
	}

	var created struct {
		Runtime       string   `json:"runtime"`
		Model         string   `json:"model"`
		ProviderID    string   `json:"providerId"`
		ModelID       string   `json:"modelId"`
		ThinkingLevel string   `json:"thinkingLevel"`
		Tools         []string `json:"tools,omitempty"`
		SessionID     string   `json:"sessionId"`
		DisplayName   string   `json:"displayName"`
		SessionFile   string   `json:"sessionFile"`
	}
	if err := json.Unmarshal(response.Data, &created); err != nil {
		return err
	}
	if created.SessionFile == "" {
		return errors.New("Pi 会话文件路径为空")
	}

	firstCreate := false
	s.mutateSession(sessionID, func(state *sessionState) {
		firstCreate = state.sessionFile == ""
		state.sessionFile = created.SessionFile
		state.info.Runtime = created.Runtime
		state.info.Model = created.Model
		state.info.ModelProviderID = created.ProviderID
		state.info.ModelID = created.ModelID
		state.info.ThinkingLevel = created.ThinkingLevel
		if len(state.info.Tools) == 0 {
			state.info.Tools = cloneStrings(tools)
		}
		if created.DisplayName != "" {
			state.info.Name = created.DisplayName
		}
	})
	if firstCreate {
		s.recordEvent(sessionID, "system", "created", map[string]any{
			"model":         created.Model,
			"providerId":    created.ProviderID,
			"modelId":       created.ModelID,
			"thinkingLevel": created.ThinkingLevel,
			"tools":         cloneStrings(tools),
			"runtime":       created.Runtime,
			"piSessionId":   created.SessionID,
		})
	}
	return nil
}

func (s *Service) CompactSession(sessionID string) error {
	s.mu.Lock()
	state, ok := s.sessions[sessionID]
	if !ok {
		s.mu.Unlock()
		return errors.New("会话不存在")
	}
	if state.deleting {
		s.mu.Unlock()
		return errors.New("会话正在删除")
	}
	if state.forking {
		s.mu.Unlock()
		return errors.New("会话正在分叉，请稍后重试")
	}
	if !state.info.HasUserMessages {
		s.mu.Unlock()
		return errors.New("会话还没有可压缩的内容")
	}
	if state.info.State != SessionRunning && state.info.State != SessionError {
		s.mu.Unlock()
		return errors.New("会话当前不能压缩上下文")
	}
	state.info.State = SessionStarting
	state.info.LastError = ""
	state.info.UpdatedAt = time.Now().Format(time.RFC3339)
	info := cloneSessionInfo(state.info)
	s.mu.Unlock()
	s.emitInfo(info)

	state.opMu.Lock()
	defer state.opMu.Unlock()

	s.mu.Lock()
	stillStarting := state.info.State == SessionStarting
	s.mu.Unlock()
	if !stillStarting {
		return errors.New("会话状态已改变")
	}

	host, err := s.ensureRuntime()
	if err != nil {
		s.setSessionError(sessionID, "启动 SDK 宿主进程失败", err)
		return err
	}
	if err := s.ensureHostedSession(sessionID, host); err != nil {
		s.setSessionError(sessionID, "准备 Pi 会话失败", err)
		return err
	}

	s.mu.Lock()
	if state.info.State != SessionStarting {
		s.mu.Unlock()
		return errors.New("会话状态已改变")
	}
	state.info.State = SessionBusy
	state.info.UpdatedAt = time.Now().Format(time.RFC3339)
	info = cloneSessionInfo(state.info)
	s.mu.Unlock()
	s.emitInfo(info)

	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":        sessionID + "-compact-" + fmt.Sprint(time.Now().UnixNano()),
		"type":      "compact",
		"sessionId": sessionID,
	})
	cancel()
	if err != nil {
		s.setSessionError(sessionID, "压缩上下文失败", err)
		return err
	}
	if response.Success == nil || !*response.Success {
		err := errors.New(response.Error)
		s.setSessionError(sessionID, "压缩上下文失败", err)
		return err
	}
	return nil
}

func (s *Service) StopSession(sessionID string) error {
	s.mu.Lock()
	state, ok := s.sessions[sessionID]
	if !ok {
		s.mu.Unlock()
		return errors.New("会话不存在")
	}
	busy := state.info.State == SessionBusy
	s.mu.Unlock()
	if !busy {
		return nil
	}

	host := s.runtimeIfAlive()
	if host == nil {
		return errors.New("SDK 宿主进程不存在")
	}

	s.mutateSession(sessionID, func(state *sessionState) {
		if state.info.State == SessionBusy {
			state.info.State = SessionStopping
		}
	})
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":        sessionID + "-abort-" + fmt.Sprint(time.Now().UnixNano()),
		"type":      "abort",
		"sessionId": sessionID,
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

func (s *Service) ShutdownAll() {
	s.runtimeMu.Lock()
	host := s.runtime
	s.runtimeMu.Unlock()
	if host != nil {
		if err := host.shutdown(5 * time.Second); err != nil {
			host.kill()
		}
	}
	for _, info := range s.ListSessions() {
		s.closeEventLog(info.ID)
	}
}

func (s *Service) ListAuthProviders() ([]AuthProviderInfo, error) {
	host, authPath, modelsPath, err := s.runtimeWithConfig()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":         fmt.Sprintf("auth-providers-%d", time.Now().UnixNano()),
		"type":       "auth_providers",
		"authPath":   authPath,
		"modelsPath": modelsPath,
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
	host, authPath, modelsPath, err := s.runtimeWithConfig()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":         fmt.Sprintf("model-providers-%d", time.Now().UnixNano()),
		"type":       "model_providers",
		"authPath":   authPath,
		"modelsPath": modelsPath,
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
	host, authPath, modelsPath, err := s.runtimeWithConfig()
	if err != nil {
		return AuthLoginStart{}, err
	}
	s.runtimeMu.Lock()
	s.settingsLogins[loginID] = providerID
	s.runtimeMu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":         fmt.Sprintf("auth-login-%d", time.Now().UnixNano()),
		"type":       "auth_login",
		"authPath":   authPath,
		"modelsPath": modelsPath,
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
	s.runtimeMu.Lock()
	delete(s.settingsLogins, loginID)
	s.runtimeMu.Unlock()
}

func (s *Service) AnswerAuthPrompt(promptID, value string) error {
	promptID = strings.TrimSpace(promptID)
	if promptID == "" {
		return errors.New("提问标识不能为空")
	}
	host, _, _, err := s.runtimeWithConfig()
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
	host, _, _, err := s.runtimeWithConfig()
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
	host, authPath, modelsPath, err := s.runtimeWithConfig()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":         fmt.Sprintf("auth-logout-%d", time.Now().UnixNano()),
		"type":       "auth_logout",
		"authPath":   authPath,
		"modelsPath": modelsPath,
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

func (s *Service) userDataDir() (string, error) {
	if s.userData != "" {
		return s.userData, nil
	}
	return mygo.App.Path(mygo.PathUserData)
}

func (s *Service) authPath() (string, error) {
	userData, err := s.userDataDir()
	if err != nil {
		return "", err
	}
	return canonicalAuthPath(userData), nil
}

func (s *Service) agentConfigDir() (string, error) {
	userData, err := s.userDataDir()
	if err != nil {
		return "", err
	}
	return agentConfigDir(userData), nil
}

func (s *Service) modelsPath() (string, error) {
	userData, err := s.userDataDir()
	if err != nil {
		return "", err
	}
	return canonicalModelsPath(userData), nil
}

func fileExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

func (s *Service) reloadRuntimeConfig() error {
	host := s.runtimeIfAlive()
	if host == nil {
		return nil
	}
	authPath, err := s.authPath()
	if err != nil {
		return err
	}
	modelsPath, err := s.modelsPath()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":         fmt.Sprintf("reload-config-%d", time.Now().UnixNano()),
		"type":       "reload_config",
		"authPath":   authPath,
		"modelsPath": modelsPath,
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

func (s *Service) runtimeWithConfig() (*hostProcess, string, string, error) {
	host, err := s.ensureRuntime()
	if err != nil {
		return nil, "", "", err
	}
	authPath, err := s.authPath()
	if err != nil {
		return nil, "", "", err
	}
	modelsPath, err := s.modelsPath()
	if err != nil {
		return nil, "", "", err
	}
	return host, authPath, modelsPath, nil
}

func (s *Service) mutateSession(id string, update func(*sessionState)) (SessionInfo, bool) {
	s.mu.Lock()
	state, ok := s.sessions[id]
	if !ok || state.deleting {
		s.mu.Unlock()
		return SessionInfo{}, false
	}
	update(state)
	state.info.UpdatedAt = time.Now().Format(time.RFC3339)
	if err := s.writeSessionInfoLocked(state); err != nil {
		log.Printf("write session info: %v", err)
	}
	info := cloneSessionInfo(state.info)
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

// handleRuntimeMessage 按 sessionId 把消息路由到会话逻辑或进程级逻辑。
func (s *Service) handleRuntimeMessage(message wireMessage) {
	if message.SessionID != "" {
		s.handleSessionHostMessage(message.SessionID, message)
		return
	}
	s.handleProcessHostMessage(message)
}

func (s *Service) handleProcessHostMessage(message wireMessage) {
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
	case "invalid":
		log.Printf("invalid sdk host output: %s", message.Error)
	}
}

func (s *Service) handleSessionHostMessage(sessionID string, message wireMessage) {
	switch message.Type {
	case "event":
		name, _ := message.Event["type"].(string)
		if name == "" {
			name = "unknown"
		}
		s.recordEvent(sessionID, "pi", name, message.Event)
		if name == "agent_start" {
			s.mutateSession(sessionID, func(state *sessionState) {
				state.info.State = SessionBusy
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
				if values, ok := data.(map[string]any); ok {
					if success, _ := values["success"].(bool); !success {
						if text, _ := values["error"].(string); text != "" {
							state.info.LastError = text
						}
					}
				}
				if state.info.State != SessionError {
					state.info.State = SessionRunning
				}
			})
		}
		if message.Name == "compact_done" {
			s.mutateSession(sessionID, func(state *sessionState) {
				if state.info.State != SessionError {
					state.info.State = SessionRunning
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

// handleRuntimeExit 处理宿主进程退出。进行中的会话标记为错误，下一条消息会触发进程重启。
func (s *Service) handleRuntimeExit(host *hostProcess, err error) {
	s.runtimeMu.Lock()
	if s.runtime == host {
		s.runtime = nil
	}
	logins := s.settingsLogins
	s.settingsLogins = map[string]string{}
	s.runtimeMu.Unlock()

	for loginID, providerID := range logins {
		message := "SDK 宿主进程退出"
		if err != nil {
			message += ": " + err.Error()
		}
		if s.OnAuthLoginResult != nil {
			s.OnAuthLoginResult(AuthLoginResult{
				LoginID:    loginID,
				ProviderID: providerID,
				Success:    false,
				Error:      message,
			})
		}
	}

	s.mu.Lock()
	interrupted := []string{}
	for id, state := range s.sessions {
		switch state.info.State {
		case SessionStarting, SessionBusy, SessionStopping:
			interrupted = append(interrupted, id)
		}
	}
	s.mu.Unlock()

	for _, id := range interrupted {
		if err != nil {
			s.setSessionError(id, "SDK 宿主进程退出", err)
		} else {
			s.setSessionError(id, "SDK 宿主进程退出", errors.New("进程提前退出"))
		}
	}
}

func (s *Service) recordEvent(sessionID, kind, name string, data any) {
	s.mu.Lock()
	state := s.sessions[sessionID]
	if state == nil || state.deleting {
		s.mu.Unlock()
		return
	}
	s.sequence++
	event := SessionEvent{
		Sequence:  s.sequence,
		SessionID: sessionID,
		Kind:      kind,
		Name:      name,
		Data:      data,
		Time:      time.Now().Format(time.RFC3339),
	}
	items := append(s.loadEventsLocked(sessionID), event)
	s.events[sessionID] = items
	if state := s.sessions[sessionID]; state != nil {
		if err := s.appendEventLocked(state, event); err != nil {
			log.Printf("write session event: %v", err)
		}
	}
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

var sessionNameLineBreaks = regexp.MustCompile(`[\r\n]+`)

func normalizeSessionName(name string) string {
	return strings.TrimSpace(sessionNameLineBreaks.ReplaceAllString(name, " "))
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

func cleanPromptFiles(paths []string) ([]string, error) {
	return cleanPromptPaths(paths, false)
}

func cleanPromptFolders(paths []string) ([]string, error) {
	return cleanPromptPaths(paths, true)
}

func cleanPromptPaths(paths []string, directory bool) ([]string, error) {
	cleaned := make([]string, 0, len(paths))
	for _, path := range paths {
		clean, err := cleanPromptPath(path, directory)
		if err != nil {
			return nil, err
		}
		cleaned = append(cleaned, clean)
	}
	return cleaned, nil
}

func cleanPromptPath(path string, directory bool) (string, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return "", errors.New("附件路径不能为空")
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(abs)
	if err != nil {
		return "", err
	}
	if directory && !info.IsDir() {
		return "", fmt.Errorf("附件路径 %q 不是文件夹", path)
	}
	if !directory && info.IsDir() {
		return "", fmt.Errorf("附件路径 %q 不是文件", path)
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
	case SessionStarting, SessionRunning, SessionBusy, SessionStopping, SessionError:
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
