package studio

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo"
)

func TestServicePromptFlow(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "测试 项目")
	info := createTestSession(t, service, projectPath)
	if info.Name != "" {
		t.Fatalf("name after create: %q", info.Name)
	}
	if info.HasUserMessages {
		t.Fatal("new session has user messages")
	}
	if currentSessionHasHost(service, info.ID) {
		t.Fatal("create session started an SDK host")
	}

	promptText := "请测试当前目录。"
	if err := service.SendPrompt(info.ID, promptText); err != nil {
		t.Fatal(err)
	}
	if !currentSessionHasUserMessages(service, info.ID) {
		t.Fatal("session does not have user messages after prompt")
	}
	waitFor(t, 10*time.Second, func() bool {
		return promptDone(service, info.ID)
	})
	waitFor(t, 5*time.Second, func() bool {
		return currentSessionName(service, info.ID) == promptText
	})
	waitFor(t, 5*time.Second, func() bool {
		return currentSessionState(service, info.ID) == SessionRunning && !currentSessionHasHost(service, info.ID)
	})
	if hasInvalidWireUpdate(service, info.ID) {
		t.Fatal("message_update contains cumulative data")
	}
	if err := service.CloseSession(info.ID); err != nil {
		t.Fatal(err)
	}
}

func TestServiceRestartsHostForEachPrompt(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "连续 对话")
	info := createTestSession(t, service, projectPath)

	firstPrompt := "第一轮测试消息。"
	if err := service.SendPrompt(info.ID, firstPrompt); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return promptDoneCount(service, info.ID) == 1 && !currentSessionHasHost(service, info.ID)
	})
	sessionFile := currentSessionFile(service, info.ID)
	if sessionFile == "" {
		t.Fatal("session file is empty after first prompt")
	}

	secondPrompt := "第二轮测试消息。"
	if err := service.SendPrompt(info.ID, secondPrompt); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return promptDoneCount(service, info.ID) == 2 && hostExitCount(service, info.ID) == 2 && !currentSessionHasHost(service, info.ID)
	})
	if currentSessionFile(service, info.ID) != sessionFile {
		t.Fatal("second prompt did not reopen the first session file")
	}
	data, err := os.ReadFile(sessionFile)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), firstPrompt) || !strings.Contains(string(data), secondPrompt) {
		t.Fatal("session file does not contain both prompts")
	}
	if err := service.CloseSession(info.ID); err != nil {
		t.Fatal(err)
	}
}

func TestServiceConcurrentSessions(t *testing.T) {
	service, tempDir := newTestService(t)
	projectA := makeProject(t, tempDir, "项目 A")
	projectB := makeProject(t, tempDir, "项目 B 嵌套 (目录)")
	infoA := createTestSession(t, service, projectA)
	infoB := createTestSession(t, service, projectB)

	if err := service.SendPrompt(infoA.ID, "请测试项目 A。"); err != nil {
		t.Fatal(err)
	}
	if err := service.SendPrompt(infoB.ID, "请测试项目 B。"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 12*time.Second, func() bool {
		return promptDone(service, infoA.ID) && promptDone(service, infoB.ID)
	})
	waitFor(t, 5*time.Second, func() bool {
		return currentSessionState(service, infoA.ID) == SessionRunning && currentSessionState(service, infoB.ID) == SessionRunning &&
			!currentSessionHasHost(service, infoA.ID) && !currentSessionHasHost(service, infoB.ID)
	})
	if err := service.CloseSession(infoA.ID); err != nil {
		t.Fatal(err)
	}
	if err := service.CloseSession(infoB.ID); err != nil {
		t.Fatal(err)
	}
}

func TestStopSession(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "停止项目")
	info := createTestSession(t, service, projectPath)

	if err := service.SendPrompt(info.ID, "请输出较长的测试回复。"); err != nil {
		t.Fatal(err)
	}
	if err := service.StopSession(info.ID); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return promptDone(service, info.ID)
	})
	waitFor(t, 5*time.Second, func() bool {
		return currentSessionState(service, info.ID) == SessionRunning && !currentSessionHasHost(service, info.ID)
	})
	if !sessionWasAborted(service, info.ID) {
		t.Fatal("session was not aborted")
	}
	if err := service.CloseSession(info.ID); err != nil {
		t.Fatal(err)
	}
}

func TestCloseBusySession(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "关闭项目")
	info := createTestSession(t, service, projectPath)

	if err := service.SendPrompt(info.ID, "请输出较长的测试回复。"); err != nil {
		t.Fatal(err)
	}
	if err := service.CloseSession(info.ID); err != nil {
		t.Fatal(err)
	}
	if currentSessionState(service, info.ID) != SessionStopped {
		t.Fatalf("state after close: %s", currentSessionState(service, info.ID))
	}
	if currentSessionHasHost(service, info.ID) {
		t.Fatal("close session left an SDK host running")
	}
}

func TestDuplicateProjectNeedsConfirmation(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "重复项目")
	first := createTestSession(t, service, projectPath)
	defer service.CloseSession(first.ID)

	_, err := service.CreateSession(CreateSessionInput{ProjectPath: projectPath})
	if err == nil {
		t.Fatal("expected duplicate project error")
	}
	second, err := service.CreateSession(CreateSessionInput{ProjectPath: projectPath, AllowDuplicate: true})
	if err != nil {
		t.Fatal(err)
	}
	defer service.CloseSession(second.ID)
}

func TestCreateSessionNameUsesPiNormalization(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "命名项目")
	info, err := service.CreateSession(CreateSessionInput{
		Name:        "兼容\n会话",
		ProjectPath: projectPath,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer service.CloseSession(info.ID)
	if info.Name != "兼容 会话" {
		t.Fatalf("pi session name: %q", info.Name)
	}
	if info.HasUserMessages {
		t.Fatal("named empty session has user messages")
	}
}

func newTestService(t *testing.T) (*Service, string) {
	t.Helper()
	hostPath, err := filepath.Abs(filepath.Join("..", "..", "resources", "windows-amd64", "bin", "pi-sdk-host.exe"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(hostPath); err != nil {
		t.Skipf("SDK host is not built: %v", err)
	}
	t.Setenv("PI_STUDIO_SDK_HOST", hostPath)

	tempDir := t.TempDir()
	mygo.App.SetPath(mygo.PathUserData, filepath.Join(tempDir, "user-data"))
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(tempDir, "logs"))
	return NewService(), tempDir
}

func makeProject(t *testing.T, root, name string) string {
	t.Helper()
	path := filepath.Join(root, name)
	if err := os.MkdirAll(path, 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func createTestSession(t *testing.T, service *Service, projectPath string) SessionInfo {
	t.Helper()
	info, err := service.CreateSession(CreateSessionInput{
		ProjectPath: projectPath,
	})
	if err != nil {
		t.Fatal(err)
	}
	if info.State != SessionRunning {
		t.Fatalf("state after create: %s", info.State)
	}
	return info
}

func promptDone(service *Service, sessionID string) bool {
	return promptDoneCount(service, sessionID) > 0
}

func promptDoneCount(service *Service, sessionID string) int {
	count := 0
	for _, event := range service.SessionEvents(sessionID) {
		if event.Kind == "host" && event.Name == "prompt_done" {
			count++
		}
	}
	return count
}

func hostExitCount(service *Service, sessionID string) int {
	count := 0
	for _, event := range service.SessionEvents(sessionID) {
		if event.Kind == "system" && event.Name == "host_exit" {
			count++
		}
	}
	return count
}

func hasInvalidWireUpdate(service *Service, sessionID string) bool {
	for _, event := range service.SessionEvents(sessionID) {
		if event.Kind != "pi" || event.Name != "message_update" {
			continue
		}
		data, ok := event.Data.(map[string]any)
		if !ok {
			continue
		}
		if _, exists := data["message"]; exists {
			return true
		}
		update, ok := data["assistantMessageEvent"].(map[string]any)
		if !ok {
			continue
		}
		if _, exists := update["partial"]; exists {
			return true
		}
	}
	return false
}

func sessionWasAborted(service *Service, sessionID string) bool {
	for _, event := range service.SessionEvents(sessionID) {
		if event.Kind != "pi" || event.Name != "agent_settled" {
			continue
		}
		if data, ok := event.Data.(map[string]any); ok {
			if aborted, _ := data["aborted"].(bool); aborted {
				return true
			}
		}
	}
	return false
}

func currentSessionState(service *Service, sessionID string) string {
	for _, item := range service.ListSessions() {
		if item.ID == sessionID {
			return item.State
		}
	}
	return ""
}

func currentSessionName(service *Service, sessionID string) string {
	for _, item := range service.ListSessions() {
		if item.ID == sessionID {
			return item.Name
		}
	}
	return ""
}

func currentSessionHasUserMessages(service *Service, sessionID string) bool {
	for _, item := range service.ListSessions() {
		if item.ID == sessionID {
			return item.HasUserMessages
		}
	}
	return false
}

func currentSessionHasHost(service *Service, sessionID string) bool {
	service.mu.Lock()
	defer service.mu.Unlock()
	state, ok := service.sessions[sessionID]
	return ok && state.host != nil
}

func currentSessionFile(service *Service, sessionID string) string {
	service.mu.Lock()
	defer service.mu.Unlock()
	state, ok := service.sessions[sessionID]
	if !ok {
		return ""
	}
	return state.sessionFile
}

func waitFor(t *testing.T, timeout time.Duration, done func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if done() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("condition was not met before timeout")
}
