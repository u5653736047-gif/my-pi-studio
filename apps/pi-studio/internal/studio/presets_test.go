package studio

import (
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo"
)

func TestAgentPresetCRUDAndValidation(t *testing.T) {
	tempDir := t.TempDir()
	mygo.App.SetPath(mygo.PathUserData, filepath.Join(tempDir, "user-data"))
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(tempDir, "logs"))

	service := NewService()
	defer service.ShutdownAll()

	initial, err := service.ListAgentPresets()
	if err != nil {
		t.Fatal(err)
	}
	if len(initial) != 0 {
		t.Fatalf("initial preset count: %d", len(initial))
	}

	if _, err := service.CreateAgentPreset(AgentPresetInput{Name: "   ", Tools: []string{"read"}}); err == nil {
		t.Fatal("expected error for empty name")
	}
	if _, err := service.CreateAgentPreset(AgentPresetInput{Name: "空工具", Tools: nil}); err == nil {
		t.Fatal("expected error for empty tools")
	}
	if _, err := service.CreateAgentPreset(AgentPresetInput{Name: "非法工具", Tools: []string{"read", "not_a_tool"}}); err == nil {
		t.Fatal("expected error for unknown tool")
	}

	created, err := service.CreateAgentPreset(AgentPresetInput{
		Name:  "编码\n助手",
		Tools: []string{"tool_search", "write", "read", "codemode", "read"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if created.ID == "" || created.Name != "编码 助手" {
		t.Fatalf("created preset: %+v", created)
	}
	wantTools := []string{"read", "write", "codemode", "tool_search"}
	if !reflect.DeepEqual(created.Tools, wantTools) {
		t.Fatalf("created tools = %v, want %v", created.Tools, wantTools)
	}

	if _, err := service.CreateAgentPreset(AgentPresetInput{Name: "编码 助手", Tools: []string{"ls"}}); err == nil {
		t.Fatal("expected duplicate preset name error")
	}

	second, err := service.CreateAgentPreset(AgentPresetInput{
		Name:  "只读分析",
		Tools: []string{"read", "grep", "find", "ls"},
	})
	if err != nil {
		t.Fatal(err)
	}

	updated, err := service.UpdateAgentPreset(created.ID, AgentPresetInput{
		Name:  "全能助手",
		Tools: []string{"read", "bash", "powershell", "edit", "write", "grep", "find", "ls", "codemode", "tool_search"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if updated.Name != "全能助手" || len(updated.Tools) != 10 {
		t.Fatalf("updated preset: %+v", updated)
	}

	if _, err := service.UpdateAgentPreset(second.ID, AgentPresetInput{Name: "全能助手", Tools: []string{"ls"}}); err == nil {
		t.Fatal("expected duplicate name error on update")
	}

	presetFile := filepath.Join(tempDir, "user-data", "agent-presets.json")
	raw, err := os.ReadFile(presetFile)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), `"codemode"`) || !strings.Contains(string(raw), `"tool_search"`) {
		t.Fatalf("preset file missing extension tools: %s", string(raw))
	}

	reloaded := NewService()
	defer reloaded.ShutdownAll()
	list, err := reloaded.ListAgentPresets()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 || list[0].ID != created.ID || list[1].ID != second.ID {
		t.Fatalf("reloaded presets: %+v", list)
	}

	if err := reloaded.DeleteAgentPreset(second.ID); err != nil {
		t.Fatal(err)
	}
	if err := reloaded.DeleteAgentPreset(second.ID); err == nil {
		t.Fatal("expected error deleting missing preset")
	}
	list, err = reloaded.ListAgentPresets()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || list[0].ID != created.ID {
		t.Fatalf("presets after delete: %+v", list)
	}
}

func TestLegacyUserDataFallback(t *testing.T) {
	tempDir := t.TempDir()
	primaryDir := filepath.Join(tempDir, "pi-studio")
	legacyDir := filepath.Join(tempDir, "Pi Studio")
	mygo.App.SetPath(mygo.PathUserData, primaryDir)
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(tempDir, "logs"))

	legacySessionID := "s-legacy99"
	legacySessionDir := filepath.Join(legacyDir, "sessions", legacySessionID)
	if err := os.MkdirAll(legacySessionDir, 0o700); err != nil {
		t.Fatal(err)
	}
	legacySessionData, err := json.Marshal(storedSession{
		Version: storedSessionVersion,
		Info: SessionInfo{
			ID:              legacySessionID,
			Name:            "旧目录会话",
			ProjectPath:     makeProject(t, tempDir, "旧项目"),
			State:           SessionRunning,
			HasUserMessages: true,
			CreatedAt:       time.Now().Format(time.RFC3339),
			UpdatedAt:       time.Now().Format(time.RFC3339),
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(legacySessionDir, "session.json"), legacySessionData, 0o600); err != nil {
		t.Fatal(err)
	}
	legacyEvent := `{"sequence":3,"sessionId":"` + legacySessionID + `","kind":"user","name":"prompt","data":{"text":"旧消息"},"time":"2026-01-01T00:00:00Z"}` + "\n"
	if err := os.WriteFile(filepath.Join(legacySessionDir, "events.jsonl"), []byte(legacyEvent), 0o600); err != nil {
		t.Fatal(err)
	}
	legacyAuth := filepath.Join(legacyDir, "auth.json")
	if err := os.WriteFile(legacyAuth, []byte(`{"anthropic":{"type":"api_key","key":"legacy-key"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	legacyPresets, err := json.Marshal(storedAgentPresets{
		Version: storedAgentPresetsVersion,
		Presets: []AgentPreset{
			{
				ID:        "p-legacy01",
				Name:      "旧预设",
				Tools:     []string{"read", "grep"},
				CreatedAt: time.Now().Format(time.RFC3339),
				UpdatedAt: time.Now().Format(time.RFC3339),
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(legacyDir, "agent-presets.json"), legacyPresets, 0o600); err != nil {
		t.Fatal(err)
	}

	service := NewServiceWithLegacyUserData(legacyDir)
	defer service.ShutdownAll()

	sessions := service.ListSessions()
	if len(sessions) != 1 || sessions[0].ID != legacySessionID {
		t.Fatalf("restored legacy sessions: %+v", sessions)
	}
	if !reflect.DeepEqual(sessions[0].Tools, []string{"read", "bash", "edit", "write"}) {
		t.Fatalf("legacy session missing tools should fall back to Pi defaults, got %v", sessions[0].Tools)
	}
	events := service.SessionEvents(legacySessionID)
	if len(events) != 1 || events[0].Name != "prompt" {
		t.Fatalf("legacy session events: %+v", events)
	}
	authPath, err := service.authPath()
	if err != nil {
		t.Fatal(err)
	}
	canonicalAuth := filepath.Join(primaryDir, "agent", "auth.json")
	if !samePath(authPath, canonicalAuth) {
		t.Fatalf("authPath = %q, want canonical %q", authPath, canonicalAuth)
	}
	if !fileExists(legacyAuth) {
		t.Fatal("legacy auth file was removed")
	}
	presets, err := service.ListAgentPresets()
	if err != nil {
		t.Fatal(err)
	}
	if len(presets) != 1 || presets[0].ID != "p-legacy01" {
		t.Fatalf("legacy presets: %+v", presets)
	}

	created, err := service.CreateAgentPreset(AgentPresetInput{Name: "新预设", Tools: []string{"ls"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(primaryDir, "agent-presets.json")); err != nil {
		t.Fatalf("new preset should write to primary dir: %v", err)
	}
	legacyRaw, err := os.ReadFile(filepath.Join(legacyDir, "agent-presets.json"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(legacyRaw), created.ID) {
		t.Fatal("legacy agent-presets.json should not be modified")
	}

	if err := service.DeleteSession(legacySessionID); err != nil {
		t.Fatal(err)
	}
	restarted := NewServiceWithLegacyUserData(legacyDir)
	defer restarted.ShutdownAll()
	if len(restarted.ListSessions()) != 0 {
		t.Fatal("restart restored a deleted session")
	}
	if _, err := os.Stat(filepath.Join(primaryDir, "sessions", legacySessionID)); !os.IsNotExist(err) {
		t.Fatalf("migration recreated the deleted session directory: %v", err)
	}
	if !fileExists(filepath.Join(legacySessionDir, "session.json")) {
		t.Fatal("delete removed the legacy session backup")
	}
}

func TestSessionToolsSnapshotAndNonLsFaux(t *testing.T) {
	service, tempDir := newTestService(t)
	projectPath := makeProject(t, tempDir, "工具快照项目")

	if _, err := service.CreateSession(CreateSessionInput{
		ProjectPath: projectPath,
		Tools:       []string{"unknown_tool"},
	}); err == nil {
		t.Fatal("expected error for unsupported session tool")
	}

	info, err := service.CreateSession(CreateSessionInput{
		ProjectPath: projectPath,
		PresetName:  "  代码\n助手  ",
		Tools:       []string{"read", "edit"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if info.PresetName != "代码 助手" {
		t.Fatalf("created session presetName: %q", info.PresetName)
	}
	if !reflect.DeepEqual(info.Tools, []string{"read", "edit"}) {
		t.Fatalf("created session tools: %v", info.Tools)
	}
	if err := service.SendPrompt(info.ID, "测试无 ls 工具。"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 12*time.Second, func() bool {
		return promptDoneCount(service, info.ID) == 1 && currentSessionState(service, info.ID) == SessionRunning
	})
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
	if restored.PresetName != "代码 助手" {
		t.Fatalf("restored session presetName: %q", restored.PresetName)
	}
	if !reflect.DeepEqual(restored.Tools, []string{"read", "edit"}) {
		t.Fatalf("restored session tools: %v", restored.Tools)
	}
}

func TestCompiledHostCodemodeAndToolSearchExecution(t *testing.T) {
	srcHost, err := filepath.Abs(filepath.Join("..", "..", "resources", "windows-amd64", "bin", "pi-sdk-host.exe"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(srcHost); err != nil {
		t.Skipf("SDK host is not built: %v", err)
	}

	isolatedDir := t.TempDir()
	isolatedHost := filepath.Join(isolatedDir, "pi-sdk-host.exe")
	copyBinary(t, srcHost, isolatedHost)
	t.Setenv("PI_STUDIO_SDK_HOST", isolatedHost)

	mygo.App.SetPath(mygo.PathUserData, filepath.Join(isolatedDir, "user-data"))
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(isolatedDir, "logs"))
	service := NewService()
	t.Cleanup(service.ShutdownAll)

	projectPath := makeProject(t, isolatedDir, "codemode-project")
	if err := os.WriteFile(filepath.Join(projectPath, "hello-codemode.txt"), []byte("hello"), 0o600); err != nil {
		t.Fatal(err)
	}

	codemodeSession, err := service.CreateSession(CreateSessionInput{
		ProjectPath: projectPath,
		Tools:       []string{"ls", "codemode"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := service.SendPrompt(codemodeSession.ID, "执行 codemode 验证。"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 20*time.Second, func() bool {
		return promptDoneCount(service, codemodeSession.ID) == 1 && currentSessionState(service, codemodeSession.ID) == SessionRunning
	})

	sawCodemodeSuccess := false
	for _, event := range service.SessionEvents(codemodeSession.ID) {
		if event.Kind != "pi" || event.Name != "tool_execution_end" {
			continue
		}
		data, ok := event.Data.(map[string]any)
		if !ok || data["toolName"] != "codemode" {
			continue
		}
		if isErr, _ := data["isError"].(bool); isErr {
			t.Fatalf("codemode execution returned error: %+v", data)
		}
		raw, _ := json.Marshal(data["result"])
		text := string(raw)
		if !strings.Contains(text, "Script completed") || !strings.Contains(text, "hello-codemode.txt") {
			t.Fatalf("unexpected codemode result: %s", text)
		}
		sawCodemodeSuccess = true
	}
	if !sawCodemodeSuccess {
		t.Fatal("did not observe successful codemode tool_execution_end event")
	}

	toolSearchSession, err := service.CreateSession(CreateSessionInput{
		ProjectPath:    projectPath,
		AllowDuplicate: true,
		Tools:          []string{"tool_search"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := service.SendPrompt(toolSearchSession.ID, "执行 tool_search 验证。"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 15*time.Second, func() bool {
		return promptDoneCount(service, toolSearchSession.ID) == 1 && currentSessionState(service, toolSearchSession.ID) == SessionRunning
	})
	sawToolSearchSuccess := false
	for _, event := range service.SessionEvents(toolSearchSession.ID) {
		if event.Kind != "pi" || event.Name != "tool_execution_end" {
			continue
		}
		data, ok := event.Data.(map[string]any)
		if !ok || data["toolName"] != "tool_search" {
			continue
		}
		if isErr, _ := data["isError"].(bool); isErr {
			t.Fatalf("tool_search execution returned error: %+v", data)
		}
		sawToolSearchSuccess = true
	}
	if !sawToolSearchSuccess {
		t.Fatal("did not observe successful tool_search tool_execution_end event")
	}
}

func copyBinary(t *testing.T, src, dst string) {
	t.Helper()
	in, err := os.Open(src)
	if err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		t.Fatal(err)
	}
	if err := out.Close(); err != nil {
		t.Fatal(err)
	}
}
