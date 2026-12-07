package studio

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo"
)

func TestCleanPromptPaths(t *testing.T) {
	root := t.TempDir()
	filePath := filepath.Join(root, "参考 文件.txt")
	if err := os.WriteFile(filePath, []byte("test"), 0o600); err != nil {
		t.Fatal(err)
	}
	folderPath := filepath.Join(root, "资料 文件夹")
	if err := os.Mkdir(folderPath, 0o755); err != nil {
		t.Fatal(err)
	}

	files, err := cleanPromptFiles([]string{filePath})
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 1 || files[0] != filepath.Clean(filePath) {
		t.Fatalf("clean prompt files: %v", files)
	}

	t.Chdir(root)
	relativeFiles, err := cleanPromptFiles([]string{"参考 文件.txt"})
	if err != nil {
		t.Fatal(err)
	}
	if len(relativeFiles) != 1 || relativeFiles[0] != filepath.Clean(filePath) {
		t.Fatalf("relative prompt file did not become absolute: %v", relativeFiles)
	}

	folders, err := cleanPromptFolders([]string{folderPath})
	if err != nil {
		t.Fatal(err)
	}
	if len(folders) != 1 || folders[0] != filepath.Clean(folderPath) {
		t.Fatalf("clean prompt folders: %v", folders)
	}

	if _, err := cleanPromptFiles([]string{folderPath}); err == nil {
		t.Fatal("expected folder to be rejected as a file")
	}
	if _, err := cleanPromptFolders([]string{filePath}); err == nil {
		t.Fatal("expected file to be rejected as a folder")
	}
	if _, err := cleanPromptFiles([]string{filepath.Join(root, "missing.txt")}); err == nil {
		t.Fatal("expected missing file to be rejected")
	}
	if _, err := cleanPromptFiles([]string{"  "}); err == nil {
		t.Fatal("expected empty path to be rejected")
	}
}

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
		return currentSessionState(service, info.ID) == SessionRunning
	})
	waitFor(t, 5*time.Second, func() bool {
		return hasPlausibleSessionStats(service, info.ID)
	})
	if hasInvalidWireUpdate(service, info.ID) {
		t.Fatal("message_update contains cumulative data")
	}
	if !hasStreamingWireEvents(service, info.ID) {
		t.Fatal("message_update does not contain streaming deltas and tool metadata")
	}
}

func TestServiceReusesRuntimeAcrossPrompts(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "连续 对话")
	info := createTestSession(t, service, projectPath)

	firstPrompt := "第一轮测试消息。"
	if err := service.SendPrompt(info.ID, firstPrompt); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return promptDoneCount(service, info.ID) == 1 && currentSessionState(service, info.ID) == SessionRunning
	})
	sessionFile := currentSessionFile(service, info.ID)
	if sessionFile == "" {
		t.Fatal("session file is empty after first prompt")
	}
	service.runtimeMu.Lock()
	firstRuntime := service.runtime
	service.runtimeMu.Unlock()
	if firstRuntime == nil {
		t.Fatal("runtime process is missing after first prompt")
	}

	secondPrompt := "第二轮测试消息。"
	if err := service.SendPrompt(info.ID, secondPrompt); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return promptDoneCount(service, info.ID) == 2 && currentSessionState(service, info.ID) == SessionRunning
	})
	if currentSessionFile(service, info.ID) != sessionFile {
		t.Fatal("second prompt did not continue the first session file")
	}
	service.runtimeMu.Lock()
	secondRuntime := service.runtime
	service.runtimeMu.Unlock()
	if secondRuntime != firstRuntime {
		t.Fatal("runtime process was restarted between prompts")
	}
	data, err := os.ReadFile(sessionFile)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), firstPrompt) || !strings.Contains(string(data), secondPrompt) {
		t.Fatal("session file does not contain both prompts")
	}
}

func TestServiceEventsSurviveRestart(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "重启项目")
	info := createTestSession(t, service, projectPath)
	promptText := "请测试重启恢复。"
	if err := service.SendPrompt(info.ID, promptText); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return promptDoneCount(service, info.ID) == 1 && currentSessionState(service, info.ID) == SessionRunning
	})
	service.ShutdownAll()

	beforeEvents := service.SessionEvents(info.ID)
	if len(beforeEvents) == 0 || !eventsInOrder(beforeEvents) {
		t.Fatal("events are missing or out of order before restart")
	}
	eventPath := filepath.Join(tempDir, "user-data", "sessions", info.ID, "events.jsonl")
	if stat, err := os.Stat(eventPath); err != nil || stat.Size() == 0 {
		t.Fatalf("event log missing or empty: %v", err)
	}
	if _, err := os.Stat(filepath.Join(tempDir, "user-data", "sessions", info.ID, "session.json")); err != nil {
		t.Fatalf("session metadata missing: %v", err)
	}

	restarted := NewService()
	defer restarted.ShutdownAll()
	var restored SessionInfo
	for _, item := range restarted.ListSessions() {
		if item.ID == info.ID {
			restored = item
			break
		}
	}
	if restored.ID == "" {
		t.Fatal("session was not restored")
	}
	if restored.State != SessionRunning || restored.ProjectPath != projectPath {
		t.Fatalf("restored session: state=%s path=%q", restored.State, restored.ProjectPath)
	}
	afterEvents := restarted.SessionEvents(info.ID)
	if len(afterEvents) != len(beforeEvents) {
		t.Fatalf("event count after restart: got %d, want %d", len(afterEvents), len(beforeEvents))
	}
	if !eventsInOrder(afterEvents) || !hasEvent(afterEvents, "user", "prompt") || !hasEvent(afterEvents, "pi", "tool_execution_end") || !hasStreamingWireEvents(restarted, info.ID) {
		t.Fatal("restored events do not contain the complete agent workflow")
	}
	var maxSequence int64
	for _, event := range afterEvents {
		if event.Sequence > maxSequence {
			maxSequence = event.Sequence
		}
	}
	restarted.mu.Lock()
	currentSequence := restarted.sequence
	restarted.mu.Unlock()
	if currentSequence < maxSequence {
		t.Fatalf("service sequence %d is behind restored event sequence %d", currentSequence, maxSequence)
	}
}

func TestRestoredSessionCanSendPrompt(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "续传项目")
	info := createTestSession(t, service, projectPath)

	firstPrompt := "重启前的消息。"
	if err := service.SendPrompt(info.ID, firstPrompt); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return promptDoneCount(service, info.ID) == 1 && currentSessionState(service, info.ID) == SessionRunning
	})
	sessionFile := currentSessionFile(service, info.ID)
	if sessionFile == "" {
		t.Fatal("session file is empty after first prompt")
	}
	service.ShutdownAll()

	restarted := NewService()
	defer restarted.ShutdownAll()
	var restored SessionInfo
	for _, item := range restarted.ListSessions() {
		if item.ID == info.ID {
			restored = item
			break
		}
	}
	if restored.ID == "" {
		t.Fatal("session was not restored")
	}
	if restored.State != SessionRunning {
		t.Fatalf("restored session state: %s", restored.State)
	}
	if currentSessionFile(restarted, info.ID) != sessionFile {
		t.Fatal("restored session did not reload the session file")
	}

	secondPrompt := "重启后的消息。"
	if err := restarted.SendPrompt(info.ID, secondPrompt); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return promptDoneCount(restarted, info.ID) == 2 && currentSessionState(restarted, info.ID) == SessionRunning
	})
	if currentSessionFile(restarted, info.ID) != sessionFile {
		t.Fatal("prompt after restart did not reopen the same session file")
	}
	data, err := os.ReadFile(sessionFile)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), firstPrompt) || !strings.Contains(string(data), secondPrompt) {
		t.Fatal("session file does not contain prompts from before and after restart")
	}
	createdCount := 0
	for _, event := range restarted.SessionEvents(info.ID) {
		if event.Kind == "system" && event.Name == "created" {
			createdCount++
		}
	}
	if createdCount != 1 {
		t.Fatalf("created event count: %d", createdCount)
	}
}

func TestInterruptedSessionRestoredAsError(t *testing.T) {
	tempDir := t.TempDir()
	mygo.App.SetPath(mygo.PathUserData, filepath.Join(tempDir, "user-data"))
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(tempDir, "logs"))

	sessionID := "s-abcd1234"
	sessionDir := filepath.Join(tempDir, "user-data", "sessions", sessionID)
	if err := os.MkdirAll(sessionDir, 0o700); err != nil {
		t.Fatal(err)
	}
	metadata, err := json.Marshal(storedSession{
		Version: storedSessionVersion,
		Info: SessionInfo{
			ID:              sessionID,
			Name:            "中断会话",
			ProjectPath:     filepath.Join(tempDir, "项目"),
			State:           SessionBusy,
			HasUserMessages: true,
			CreatedAt:       time.Now().Format(time.RFC3339),
			UpdatedAt:       time.Now().Format(time.RFC3339),
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sessionDir, "session.json"), metadata, 0o600); err != nil {
		t.Fatal(err)
	}
	eventLine := `{"sequence":7,"sessionId":"` + sessionID + `","kind":"user","name":"prompt","data":{"text":"请继续。"},"time":"2026-01-01T00:00:00Z"}` + "\n"
	if err := os.WriteFile(filepath.Join(sessionDir, "events.jsonl"), []byte(eventLine), 0o600); err != nil {
		t.Fatal(err)
	}

	service := NewService()
	defer service.ShutdownAll()
	items := service.ListSessions()
	if len(items) != 1 {
		t.Fatalf("restored session count: %d", len(items))
	}
	if items[0].State != SessionError || items[0].LastError == "" {
		t.Fatalf("interrupted session: state=%s error=%q", items[0].State, items[0].LastError)
	}
	events := service.SessionEvents(sessionID)
	if !hasEvent(events, "error", "session_interrupted") || !eventsInOrder(events) {
		t.Fatal("interruption event is missing or out of order")
	}
	if events[len(events)-1].Sequence <= 7 {
		t.Fatalf("interruption event sequence: %d", events[len(events)-1].Sequence)
	}
}

func TestLegacyStoppedSessionRestoredAsRunning(t *testing.T) {
	tempDir := t.TempDir()
	mygo.App.SetPath(mygo.PathUserData, filepath.Join(tempDir, "user-data"))
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(tempDir, "logs"))

	sessionID := "s-legacy01"
	sessionDir := filepath.Join(tempDir, "user-data", "sessions", sessionID)
	if err := os.MkdirAll(sessionDir, 0o700); err != nil {
		t.Fatal(err)
	}
	metadata, err := json.Marshal(storedSession{
		Version: storedSessionVersion,
		Info: SessionInfo{
			ID:              sessionID,
			Name:            "旧版关闭的会话",
			ProjectPath:     filepath.Join(tempDir, "项目"),
			State:           "stopped",
			HasUserMessages: true,
			CreatedAt:       time.Now().Format(time.RFC3339),
			UpdatedAt:       time.Now().Format(time.RFC3339),
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sessionDir, "session.json"), metadata, 0o600); err != nil {
		t.Fatal(err)
	}

	service := NewService()
	defer service.ShutdownAll()
	items := service.ListSessions()
	if len(items) != 1 {
		t.Fatalf("restored session count: %d", len(items))
	}
	if items[0].State != SessionRunning {
		t.Fatalf("legacy stopped session state: %s", items[0].State)
	}
}

func TestInterruptedSessionCanSendAfterRestore(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "中断续传项目")
	info := createTestSession(t, service, projectPath)

	firstPrompt := "中断前的消息。"
	if err := service.SendPrompt(info.ID, firstPrompt); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return promptDoneCount(service, info.ID) == 1 && currentSessionState(service, info.ID) == SessionRunning
	})
	sessionFile := currentSessionFile(service, info.ID)
	if sessionFile == "" {
		t.Fatal("session file is empty after first prompt")
	}
	service.ShutdownAll()

	sessionJSONPath := filepath.Join(tempDir, "user-data", "sessions", info.ID, "session.json")
	data, err := os.ReadFile(sessionJSONPath)
	if err != nil {
		t.Fatal(err)
	}
	var stored storedSession
	if err := json.Unmarshal(data, &stored); err != nil {
		t.Fatal(err)
	}
	stored.Info.State = SessionBusy
	data, err = json.Marshal(stored)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(sessionJSONPath, data, 0o600); err != nil {
		t.Fatal(err)
	}

	restarted := NewService()
	defer restarted.ShutdownAll()
	if state := currentSessionState(restarted, info.ID); state != SessionError {
		t.Fatalf("restored session state: %s", state)
	}

	secondPrompt := "中断后的消息。"
	if err := restarted.SendPrompt(info.ID, secondPrompt); err != nil {
		t.Fatalf("error session rejected prompt: %v", err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return promptDoneCount(restarted, info.ID) == 2 && currentSessionState(restarted, info.ID) == SessionRunning
	})
	if state := currentSessionState(restarted, info.ID); state != SessionRunning {
		t.Fatalf("state after recovery: %s", state)
	}
	if currentSessionFile(restarted, info.ID) != sessionFile {
		t.Fatal("recovery prompt did not reopen the same session file")
	}
	content, err := os.ReadFile(sessionFile)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(content), firstPrompt) || !strings.Contains(string(content), secondPrompt) {
		t.Fatal("session file does not contain both prompts")
	}
}

func TestEmptySessionNotRestored(t *testing.T) {
	tempDir := t.TempDir()
	mygo.App.SetPath(mygo.PathUserData, filepath.Join(tempDir, "user-data"))
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(tempDir, "logs"))

	writeRestoredSession(t, tempDir, "s-empty01", SessionRunning, false)
	writeRestoredSession(t, tempDir, "s-filled1", SessionRunning, true)

	service := NewService()
	defer service.ShutdownAll()
	items := service.ListSessions()
	if len(items) != 1 {
		t.Fatalf("restored session count: %d", len(items))
	}
	if items[0].ID != "s-filled1" {
		t.Fatalf("restored session: %s", items[0].ID)
	}
}

func writeRestoredSession(t *testing.T, tempDir, sessionID, state string, withPiFile bool) {
	t.Helper()
	sessionDir := filepath.Join(tempDir, "user-data", "sessions", sessionID)
	if err := os.MkdirAll(sessionDir, 0o700); err != nil {
		t.Fatal(err)
	}
	metadata, err := json.Marshal(storedSession{
		Version: storedSessionVersion,
		Info: SessionInfo{
			ID:          sessionID,
			Name:        sessionID,
			ProjectPath: filepath.Join(tempDir, "项目"),
			State:       state,
			CreatedAt:   time.Now().Format(time.RFC3339),
			UpdatedAt:   time.Now().Format(time.RFC3339),
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sessionDir, "session.json"), metadata, 0o600); err != nil {
		t.Fatal(err)
	}
	if withPiFile {
		piDir := filepath.Join(sessionDir, "agent", "sessions")
		if err := os.MkdirAll(piDir, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(piDir, "session.jsonl"), []byte("{}\n"), 0o600); err != nil {
			t.Fatal(err)
		}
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
		return currentSessionState(service, infoA.ID) == SessionRunning && currentSessionState(service, infoB.ID) == SessionRunning
	})
}

func TestRuntimeCrashRecovery(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "崩溃 项目")
	info := createTestSession(t, service, projectPath)

	firstPrompt := "崩溃前的消息。"
	if err := service.SendPrompt(info.ID, firstPrompt); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return currentSessionState(service, info.ID) == SessionBusy
	})
	sessionFile := currentSessionFile(service, info.ID)
	if sessionFile == "" {
		t.Fatal("session file is empty before crash")
	}

	service.runtimeMu.Lock()
	crashed := service.runtime
	service.runtimeMu.Unlock()
	if crashed == nil {
		t.Fatal("runtime process is missing during prompt")
	}
	crashed.kill()

	waitFor(t, 10*time.Second, func() bool {
		return currentSessionState(service, info.ID) == SessionError
	})

	secondPrompt := "崩溃后的消息。"
	if err := service.SendPrompt(info.ID, secondPrompt); err != nil {
		t.Fatalf("error session rejected prompt after crash: %v", err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return promptDoneCount(service, info.ID) == 1 && currentSessionState(service, info.ID) == SessionRunning
	})
	service.runtimeMu.Lock()
	restarted := service.runtime
	service.runtimeMu.Unlock()
	if restarted == nil || restarted == crashed {
		t.Fatal("runtime process was not restarted after crash")
	}
	if currentSessionFile(service, info.ID) != sessionFile {
		t.Fatal("recovery prompt did not reopen the same session file")
	}
	data, err := os.ReadFile(sessionFile)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), secondPrompt) {
		t.Fatal("session file does not contain the recovery prompt")
	}
}

func TestConcurrentSessionsShareRuntime(t *testing.T) {
	service, tempDir := newTestService(t)
	projectA := makeProject(t, tempDir, "共享 项目 A")
	projectB := makeProject(t, tempDir, "共享 项目 B")
	infoA := createTestSession(t, service, projectA)
	infoB := createTestSession(t, service, projectB)

	if err := service.SendPrompt(infoA.ID, "共享测试 A。"); err != nil {
		t.Fatal(err)
	}
	if err := service.SendPrompt(infoB.ID, "共享测试 B。"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 12*time.Second, func() bool {
		return promptDone(service, infoA.ID) && promptDone(service, infoB.ID)
	})
	waitFor(t, 5*time.Second, func() bool {
		return currentSessionState(service, infoA.ID) == SessionRunning && currentSessionState(service, infoB.ID) == SessionRunning
	})
	if !hasStreamingWireEvents(service, infoA.ID) || !hasStreamingWireEvents(service, infoB.ID) {
		t.Fatal("a concurrent session is missing streaming events")
	}
}

func TestShutdownAllWithActivePrompt(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "退出 项目")
	info := createTestSession(t, service, projectPath)

	firstPrompt := "退出前的消息。"
	if err := service.SendPrompt(info.ID, firstPrompt); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return currentSessionState(service, info.ID) == SessionBusy
	})

	done := make(chan struct{})
	go func() {
		service.ShutdownAll()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(15 * time.Second):
		t.Fatal("ShutdownAll did not finish while a prompt was active")
	}

	restarted := NewService()
	defer restarted.ShutdownAll()
	secondPrompt := "退出后的消息。"
	if err := restarted.SendPrompt(info.ID, secondPrompt); err != nil {
		t.Fatalf("session rejected prompt after shutdown restart: %v", err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return promptDoneCount(restarted, info.ID) >= 1 && currentSessionState(restarted, info.ID) == SessionRunning
	})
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
		return currentSessionState(service, info.ID) == SessionRunning
	})
	if !sessionWasAborted(service, info.ID) {
		t.Fatal("session was not aborted")
	}
}

func TestCompactSessionValidation(t *testing.T) {
	service, tempDir := newValidationService(t)
	projectPath := makeProject(t, tempDir, "压缩验证项目")
	info := createTestSession(t, service, projectPath)

	if err := service.CompactSession("s-missing"); err == nil {
		t.Fatal("missing session accepted compaction")
	}
	if err := service.CompactSession(info.ID); err == nil {
		t.Fatal("empty session accepted compaction")
	}

	for _, state := range []string{SessionStarting, SessionBusy, SessionStopping} {
		service.mutateSession(info.ID, func(session *sessionState) {
			session.info.HasUserMessages = true
			session.info.State = state
		})
		if err := service.CompactSession(info.ID); err == nil {
			t.Fatalf("%s session accepted compaction", state)
		}
	}

	service.runtimeMu.Lock()
	runtimeStarted := service.runtime != nil
	service.runtimeMu.Unlock()
	if runtimeStarted {
		t.Fatal("validation started the SDK host")
	}
}

func TestCompactSessionRestoresRunningAfterCompactionFailure(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "压缩项目")
	info := createTestSession(t, service, projectPath)

	if err := service.SendPrompt(info.ID, "请测试上下文压缩。"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return promptDoneCount(service, info.ID) == 1 && currentSessionState(service, info.ID) == SessionRunning
	})

	if err := service.CompactSession(info.ID); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 10*time.Second, func() bool {
		return compactDoneCount(service, info.ID) == 1 && currentSessionState(service, info.ID) == SessionRunning
	})
	if !hasEvent(service.SessionEvents(info.ID), "pi", "compaction_end") {
		t.Fatal("compaction end event is missing")
	}
}

func TestDuplicateProjectNeedsConfirmation(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "重复项目")
	createTestSession(t, service, projectPath)

	_, err := service.CreateSession(CreateSessionInput{ProjectPath: projectPath})
	if err == nil {
		t.Fatal("expected duplicate project error")
	}
	if _, err := service.CreateSession(CreateSessionInput{ProjectPath: projectPath, AllowDuplicate: true}); err != nil {
		t.Fatal(err)
	}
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
	if info.Name != "兼容 会话" {
		t.Fatalf("pi session name: %q", info.Name)
	}
	if info.HasUserMessages {
		t.Fatal("named empty session has user messages")
	}
}

func newValidationService(t *testing.T) (*Service, string) {
	t.Helper()
	tempDir := t.TempDir()
	mygo.App.SetPath(mygo.PathUserData, filepath.Join(tempDir, "user-data"))
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(tempDir, "logs"))
	service := NewService()
	t.Cleanup(service.ShutdownAll)
	return service, tempDir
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
	service := NewService()
	t.Cleanup(service.ShutdownAll)
	return service, tempDir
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

func compactDoneCount(service *Service, sessionID string) int {
	count := 0
	for _, event := range service.SessionEvents(sessionID) {
		if event.Kind == "host" && event.Name == "compact_done" {
			count++
		}
	}
	return count
}

func eventsInOrder(events []SessionEvent) bool {
	for index := 1; index < len(events); index++ {
		if events[index].Sequence <= events[index-1].Sequence {
			return false
		}
	}
	return true
}

func hasEvent(events []SessionEvent, kind, name string) bool {
	for _, event := range events {
		if event.Kind == kind && event.Name == name {
			return true
		}
	}
	return false
}

func finiteMetric(value any) (float64, bool) {
	number, ok := value.(float64)
	return number, ok && !math.IsNaN(number) && !math.IsInf(number, 0)
}

func hasPlausibleSessionStats(service *Service, sessionID string) bool {
	events := service.SessionEvents(sessionID)
	for index := len(events) - 1; index >= 0; index-- {
		event := events[index]
		if event.Kind != "host" || event.Name != "session_stats" {
			continue
		}
		data, ok := event.Data.(map[string]any)
		if !ok {
			return false
		}
		contextStats, ok := data["context"].(map[string]any)
		if !ok {
			return false
		}
		contextTokens, contextTokensOK := finiteMetric(contextStats["tokens"])
		contextWindow, contextWindowOK := finiteMetric(contextStats["window"])
		contextPercent, contextPercentOK := finiteMetric(contextStats["percent"])
		if !contextTokensOK || !contextWindowOK || !contextPercentOK || contextTokens < 0 || contextWindow <= 0 || contextPercent < 0 {
			return false
		}
		tokens, ok := data["tokens"].(map[string]any)
		if !ok {
			return false
		}
		values := map[string]float64{}
		for _, key := range []string{"input", "output", "cacheRead", "cacheWrite", "total"} {
			value, valid := finiteMetric(tokens[key])
			if !valid || value < 0 {
				return false
			}
			values[key] = value
		}
		totalTokens := values["total"]
		if math.Abs(totalTokens-(values["input"]+values["output"]+values["cacheRead"]+values["cacheWrite"])) > 0.0001 {
			return false
		}
		cacheHitRate, cacheHitRateOK := finiteMetric(data["cacheHitRatePercent"])
		averageRate, averageRateOK := finiteMetric(data["averageOutputTokensPerSecond"])
		cacheDenominator := values["input"] + values["cacheRead"] + values["cacheWrite"]
		if cacheDenominator <= 0 {
			return false
		}
		expectedCacheHitRate := values["cacheRead"] / cacheDenominator * 100
		if math.Abs(cacheHitRate-expectedCacheHitRate) > 0.0001 {
			return false
		}
		expectedContextPercent := contextTokens / contextWindow * 100
		if math.Abs(contextPercent-expectedContextPercent) > 0.0001 {
			return false
		}
		return totalTokens > 0 && cacheHitRateOK && cacheHitRate >= 0 && averageRateOK && averageRate > 0
	}
	return false
}

func hasStreamingWireEvents(service *Service, sessionID string) bool {
	sawThinkingDelta := false
	sawThinkingDuration := false
	sawTextDelta := false
	sawToolStartMetadata := false
	for _, event := range service.SessionEvents(sessionID) {
		if event.Kind != "pi" || event.Name != "message_update" {
			continue
		}
		data, ok := event.Data.(map[string]any)
		if !ok {
			continue
		}
		update, ok := data["assistantMessageEvent"].(map[string]any)
		if !ok {
			continue
		}
		switch update["type"] {
		case "thinking_delta":
			delta, _ := update["delta"].(string)
			sawThinkingDelta = sawThinkingDelta || delta != ""
		case "thinking_end":
			duration, ok := update["thinkingDurationMs"].(float64)
			sawThinkingDuration = sawThinkingDuration || (ok && duration >= 0)
		case "text_delta":
			delta, _ := update["delta"].(string)
			sawTextDelta = sawTextDelta || delta != ""
		case "toolcall_start":
			id, _ := update["id"].(string)
			toolName, _ := update["toolName"].(string)
			sawToolStartMetadata = sawToolStartMetadata || (id != "" && toolName == "ls")
		}
	}
	return sawThinkingDelta && sawThinkingDuration && sawTextDelta && sawToolStartMetadata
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
