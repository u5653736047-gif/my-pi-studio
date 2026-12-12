package studio

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

const terminalTestMarker = "pi-terminal-marker-4c91e6"

func writeTerminalHelper(t *testing.T, dir string) string {
	t.Helper()
	goBin, err := exec.LookPath("go")
	if err != nil {
		t.Skip("go toolchain is not on PATH")
	}
	source := `package main

import "fmt"

func main() {
	fmt.Println("` + terminalTestMarker + `")
}
`
	sourcePath := filepath.Join(dir, "terminal-helper.go")
	if err := os.WriteFile(sourcePath, []byte(source), 0o600); err != nil {
		t.Fatal(err)
	}
	helperPath := filepath.Join(dir, "terminal-helper.exe")
	command := exec.Command(goBin, "build", "-o", helperPath, sourcePath)
	command.Dir = dir
	output, err := command.CombinedOutput()
	if err != nil {
		t.Fatalf("build terminal helper: %v\n%s", err, output)
	}
	return helperPath
}

func sessionEventsContain(service *Service, sessionID, marker string) bool {
	for _, event := range service.SessionEvents(sessionID) {
		data, err := json.Marshal(event.Data)
		if err != nil {
			continue
		}
		if strings.Contains(string(data), marker) {
			return true
		}
	}
	return false
}

func saveTerminalSettingsForTest(t *testing.T, service *Service, terminal TerminalSettings) {
	t.Helper()
	settings, err := service.GetStudioSettings()
	if err != nil {
		t.Fatal(err)
	}
	settings.Terminal = terminal
	if err := service.SaveStudioSettings(settings); err != nil {
		t.Fatal(err)
	}
}

func saveTerminalSettingsError(service *Service, terminal TerminalSettings) error {
	settings, err := service.GetStudioSettings()
	if err != nil {
		return err
	}
	settings.Terminal = terminal
	return service.SaveStudioSettings(settings)
}

func TestTerminalSettingsValidation(t *testing.T) {
	service, tempDir := newValidationService(t)

	executable := filepath.Join(tempDir, "shell.exe")
	if err := os.WriteFile(executable, []byte("binary"), 0o600); err != nil {
		t.Fatal(err)
	}

	if err := saveTerminalSettingsError(service, TerminalSettings{DefaultTool: "fish"}); err == nil {
		t.Fatal("expected error for unknown terminal type")
	}
	if err := saveTerminalSettingsError(service, TerminalSettings{DefaultTool: ""}); err == nil {
		t.Fatal("expected error for empty terminal type")
	}
	if err := saveTerminalSettingsError(service, TerminalSettings{DefaultTool: "none", BashPath: "bash.exe"}); err == nil {
		t.Fatal("expected error for relative bash path")
	}
	if err := saveTerminalSettingsError(service, TerminalSettings{DefaultTool: "none", BashPath: filepath.Join(tempDir, "missing.exe")}); err == nil {
		t.Fatal("expected error for missing bash executable")
	}
	if err := saveTerminalSettingsError(service, TerminalSettings{DefaultTool: "none", PowerShellPath: tempDir}); err == nil {
		t.Fatal("expected error for directory as powershell path")
	}
	if err := saveTerminalSettingsError(service, TerminalSettings{DefaultTool: "powershell", BashPath: executable, PowerShellPath: executable}); err != nil {
		t.Fatalf("valid settings rejected: %v", err)
	}
}

func TestTerminalSettingsRoundTrip(t *testing.T) {
	service, tempDir := newValidationService(t)

	initial, err := service.GetStudioSettings()
	if err != nil {
		t.Fatal(err)
	}
	if initial.Terminal.DefaultTool != TerminalToolNone || initial.Terminal.BashPath != "" || initial.Terminal.PowerShellPath != "" {
		t.Fatalf("default terminal settings: %+v", initial.Terminal)
	}

	bashPath := filepath.Join(tempDir, "custom bash.exe")
	if err := os.WriteFile(bashPath, []byte("binary"), 0o600); err != nil {
		t.Fatal(err)
	}
	powerShellPath := filepath.Join(tempDir, "custom powershell.exe")
	if err := os.WriteFile(powerShellPath, []byte("binary"), 0o600); err != nil {
		t.Fatal(err)
	}

	terminal := TerminalSettings{
		DefaultTool:    "powershell",
		BashPath:       bashPath,
		PowerShellPath: powerShellPath,
	}
	saveTerminalSettingsForTest(t, service, terminal)

	settingsFile := filepath.Join(tempDir, "user-data", "studio-settings.json")
	raw, err := os.ReadFile(settingsFile)
	if err != nil {
		t.Fatal(err)
	}
	var stored StudioSettings
	if err := json.Unmarshal(raw, &stored); err != nil {
		t.Fatal(err)
	}
	if stored.Terminal.DefaultTool != "powershell" || stored.Terminal.BashPath != filepath.Clean(bashPath) || stored.Terminal.PowerShellPath != filepath.Clean(powerShellPath) {
		t.Fatalf("stored terminal settings: %s", string(raw))
	}
	if _, err := os.Stat(filepath.Join(tempDir, "user-data", "terminal-settings.json")); !os.IsNotExist(err) {
		t.Fatalf("terminal settings must not use a separate file: %v", err)
	}

	reloaded := NewService()
	defer reloaded.ShutdownAll()
	loaded, err := reloaded.GetStudioSettings()
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(loaded.Terminal, stored.Terminal) {
		t.Fatalf("reloaded terminal settings = %+v, want %+v", loaded.Terminal, stored.Terminal)
	}
}

func TestTerminalSettingsNormalizeOnRead(t *testing.T) {
	service, tempDir := newValidationService(t)

	executable := filepath.Join(tempDir, "shell.exe")
	if err := os.WriteFile(executable, []byte("binary"), 0o600); err != nil {
		t.Fatal(err)
	}
	settings := defaultStudioSettings()
	settings.Terminal = TerminalSettings{
		DefaultTool:    "fish",
		BashPath:       "relative\\bash.exe",
		PowerShellPath: executable,
	}
	data, err := json.Marshal(settings)
	if err != nil {
		t.Fatal(err)
	}
	userData := filepath.Join(tempDir, "user-data")
	if err := os.MkdirAll(userData, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(userData, "studio-settings.json"), data, 0o600); err != nil {
		t.Fatal(err)
	}

	loaded, err := service.GetStudioSettings()
	if err != nil {
		t.Fatal(err)
	}
	if loaded.Terminal.DefaultTool != TerminalToolNone {
		t.Fatalf("unknown terminal type should fall back to none: %+v", loaded.Terminal)
	}
	if loaded.Terminal.BashPath != "" {
		t.Fatalf("relative bash path should be dropped: %+v", loaded.Terminal)
	}
	if loaded.Terminal.PowerShellPath != filepath.Clean(executable) {
		t.Fatalf("valid powershell path should survive: %+v", loaded.Terminal)
	}

	settings.Terminal = TerminalSettings{
		DefaultTool:    "bash",
		BashPath:       filepath.Join(tempDir, "missing.exe"),
		PowerShellPath: tempDir,
	}
	data, err = json.Marshal(settings)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(userData, "studio-settings.json"), data, 0o600); err != nil {
		t.Fatal(err)
	}
	loaded, err = service.GetStudioSettings()
	if err != nil {
		t.Fatal(err)
	}
	if loaded.Terminal.BashPath != filepath.Clean(filepath.Join(tempDir, "missing.exe")) {
		t.Fatalf("missing absolute bash path should survive normalization: %+v", loaded.Terminal)
	}
	if loaded.Terminal.PowerShellPath != "" {
		t.Fatalf("directory powershell path should be dropped: %+v", loaded.Terminal)
	}
}

func TestMissingTerminalPathDoesNotBlockUnrelatedSettingsSave(t *testing.T) {
	service, tempDir := newValidationService(t)

	missingPath := filepath.Join(tempDir, "missing-shell.exe")
	if err := saveTerminalSettingsError(service, TerminalSettings{DefaultTool: "bash", BashPath: missingPath}); err == nil {
		t.Fatal("expected error when changing terminal settings to a missing executable")
	}

	executable := filepath.Join(tempDir, "shell.exe")
	if err := os.WriteFile(executable, []byte("binary"), 0o600); err != nil {
		t.Fatal(err)
	}
	saveTerminalSettingsForTest(t, service, TerminalSettings{DefaultTool: "bash", BashPath: executable})
	if err := os.Remove(executable); err != nil {
		t.Fatal(err)
	}

	settings, err := service.GetStudioSettings()
	if err != nil {
		t.Fatal(err)
	}
	settings.Theme = "dark"
	if err := service.SaveStudioSettings(settings); err != nil {
		t.Fatalf("unrelated settings save rejected an unchanged missing terminal path: %v", err)
	}
}

func TestDefaultSessionToolsFollowTerminalSettings(t *testing.T) {
	service, tempDir := newValidationService(t)

	first := createTestSession(t, service, makeProject(t, tempDir, "默认项目一"))
	if !reflect.DeepEqual(first.Tools, []string{"read", "bash", "edit", "write"}) {
		t.Fatalf("default tools without settings: %v", first.Tools)
	}

	saveTerminalSettingsForTest(t, service, TerminalSettings{DefaultTool: "bash"})
	second := createTestSession(t, service, makeProject(t, tempDir, "默认项目二"))
	if !reflect.DeepEqual(second.Tools, []string{"read", "bash", "edit", "write"}) {
		t.Fatalf("bash default tools: %v", second.Tools)
	}

	saveTerminalSettingsForTest(t, service, TerminalSettings{DefaultTool: "powershell"})
	third := createTestSession(t, service, makeProject(t, tempDir, "默认项目三"))
	if !reflect.DeepEqual(third.Tools, []string{"read", "powershell", "edit", "write"}) {
		t.Fatalf("powershell default tools: %v", third.Tools)
	}

	explicit, err := service.CreateSession(CreateSessionInput{
		ProjectPath: makeProject(t, tempDir, "显式项目"),
		Tools:       []string{"read", "ls"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(explicit.Tools, []string{"read", "ls"}) {
		t.Fatalf("explicit tools were rewritten: %v", explicit.Tools)
	}

	saveTerminalSettingsForTest(t, service, TerminalSettings{DefaultTool: "none"})
	again, err := service.CreateSession(CreateSessionInput{
		ProjectPath:    second.ProjectPath,
		AllowDuplicate: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if current := currentSessionTools(service, second.ID); !reflect.DeepEqual(current, []string{"read", "bash", "edit", "write"}) {
		t.Fatalf("existing session tools were rewritten: %v", current)
	}
	if !reflect.DeepEqual(again.Tools, []string{"read", "bash", "edit", "write"}) {
		t.Fatalf("tools after returning to none: %v", again.Tools)
	}
}

func currentSessionTools(service *Service, sessionID string) []string {
	for _, info := range service.ListSessions() {
		if info.ID == sessionID {
			return info.Tools
		}
	}
	return nil
}

func TestCustomPowerShellPathAppliesToExistingSession(t *testing.T) {
	service, tempDir := newTestService(t)
	helperPath := writeTerminalHelper(t, tempDir)

	projectPath := makeProject(t, tempDir, "终端项目")
	info, err := service.CreateSession(CreateSessionInput{
		ProjectPath: projectPath,
		Tools:       []string{"powershell"},
	})
	if err != nil {
		t.Fatal(err)
	}

	if err := service.SendPrompt(info.ID, "第一轮终端测试。"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 15*time.Second, func() bool {
		return promptDoneCount(service, info.ID) == 1 && currentSessionState(service, info.ID) == SessionRunning
	})
	if sessionEventsContain(service, info.ID, terminalTestMarker) {
		t.Fatal("marker appeared before the custom path was configured")
	}
	sessionFile := currentSessionFile(service, info.ID)

	saveTerminalSettingsForTest(t, service, TerminalSettings{
		DefaultTool:    "none",
		PowerShellPath: helperPath,
	})

	if err := service.SendPrompt(info.ID, "第二轮终端测试。"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 15*time.Second, func() bool {
		return promptDoneCount(service, info.ID) == 2 && currentSessionState(service, info.ID) == SessionRunning
	})
	if !sessionEventsContain(service, info.ID, terminalTestMarker) {
		t.Fatal("custom powershell helper was not invoked")
	}
	if currentSessionFile(service, info.ID) != sessionFile {
		t.Fatal("session file changed: the hosted session was rebuilt instead of updated")
	}
}

func TestCustomPowerShellPathSurvivesHostRestart(t *testing.T) {
	service, tempDir := newTestService(t)
	helperPath := writeTerminalHelper(t, tempDir)

	projectPath := makeProject(t, tempDir, "终端重启项目")
	info, err := service.CreateSession(CreateSessionInput{
		ProjectPath: projectPath,
		Tools:       []string{"powershell"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := service.SendPrompt(info.ID, "第一轮终端重启测试。"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 15*time.Second, func() bool {
		return promptDoneCount(service, info.ID) == 1 && currentSessionState(service, info.ID) == SessionRunning
	})
	if sessionEventsContain(service, info.ID, terminalTestMarker) {
		t.Fatal("marker appeared before the custom path was configured")
	}

	saveTerminalSettingsForTest(t, service, TerminalSettings{
		DefaultTool:    "none",
		PowerShellPath: helperPath,
	})
	service.ShutdownAll()

	restarted := NewService()
	defer restarted.ShutdownAll()
	if err := restarted.SendPrompt(info.ID, "第二轮终端重启测试。"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 15*time.Second, func() bool {
		return promptDoneCount(restarted, info.ID) == 2 && currentSessionState(restarted, info.ID) == SessionRunning
	})
	if !sessionEventsContain(restarted, info.ID, terminalTestMarker) {
		for _, event := range restarted.SessionEvents(info.ID) {
			data, _ := json.Marshal(event.Data)
			t.Logf("event %d %s/%s %s", event.Sequence, event.Kind, event.Name, string(data))
		}
		t.Fatal("custom powershell helper was not invoked after host restart")
	}
}

func TestCustomBashPathExecutes(t *testing.T) {
	service, tempDir := newTestService(t)
	helperPath := writeTerminalHelper(t, tempDir)

	saveTerminalSettingsForTest(t, service, TerminalSettings{
		DefaultTool: "none",
		BashPath:    helperPath,
	})

	projectPath := makeProject(t, tempDir, "Bash 项目")
	info, err := service.CreateSession(CreateSessionInput{
		ProjectPath: projectPath,
		Tools:       []string{"bash"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := service.SendPrompt(info.ID, "请测试自定义 Bash。"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 15*time.Second, func() bool {
		return promptDone(service, info.ID) && currentSessionState(service, info.ID) == SessionRunning
	})
	if !sessionEventsContain(service, info.ID, terminalTestMarker) {
		t.Fatal("custom bash helper was not invoked")
	}
}

func TestPiShellPathUsedWhenStudioBashPathEmpty(t *testing.T) {
	service, tempDir := newTestService(t)
	helperPath := writeTerminalHelper(t, tempDir)

	agentDir := filepath.Join(tempDir, "user-data", "agent")
	if err := os.MkdirAll(agentDir, 0o700); err != nil {
		t.Fatal(err)
	}
	settingsData, err := json.Marshal(map[string]string{"shellPath": helperPath})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(agentDir, "settings.json"), settingsData, 0o600); err != nil {
		t.Fatal(err)
	}

	projectPath := makeProject(t, tempDir, "Pi Bash 项目")
	info, err := service.CreateSession(CreateSessionInput{
		ProjectPath: projectPath,
		Tools:       []string{"bash"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := service.SendPrompt(info.ID, "请测试 Pi Bash 配置。"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 15*time.Second, func() bool {
		return promptDone(service, info.ID) && currentSessionState(service, info.ID) == SessionRunning
	})
	if !sessionEventsContain(service, info.ID, terminalTestMarker) {
		t.Fatal("pi shellPath helper was not invoked")
	}
}
