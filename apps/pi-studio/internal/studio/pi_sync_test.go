package studio

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo"
)

func newPiSyncTestService(t *testing.T) (*Service, string, string) {
	t.Helper()
	tempDir := t.TempDir()
	homeDir := filepath.Join(tempDir, "home")
	if err := os.MkdirAll(homeDir, 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("USERPROFILE", homeDir)
	t.Setenv("HOME", homeDir)
	mygo.App.SetPath(mygo.PathUserData, filepath.Join(tempDir, "user-data"))
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(tempDir, "logs"))
	service := NewService()
	t.Cleanup(service.ShutdownAll)
	return service, tempDir, homeDir
}

func writeTestFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func readTestJSONObject(t *testing.T, path string) map[string]any {
	t.Helper()
	value, err := readJSONObject(path)
	if err != nil {
		t.Fatal(err)
	}
	return value
}

func TestStudioSettingsRoundtripAndValidation(t *testing.T) {
	service, tempDir, _ := newPiSyncTestService(t)

	initial, err := service.GetStudioSettings()
	if err != nil {
		t.Fatal(err)
	}
	if initial.Version != 1 || initial.Theme != "" || initial.DefaultModel.ProviderID != "" || initial.DefaultModel.ModelID != "" {
		t.Fatalf("default settings: %+v", initial)
	}

	settings := StudioSettings{
		Version: 1,
		Theme:   "dark",
		DefaultModel: ModelSelection{
			ProviderID:    "anthropic",
			ModelID:       "claude-sonnet",
			ThinkingLevel: "high",
		},
		SelectedAgentPresetID: "p-test",
		TestModelAccepted:     true,
		ToolDisplay: StudioToolDisplaySettings{
			SuccessExpansion: "collapsed",
			FailureExpansion: "expanded",
		},
		Terminal: defaultTerminalSettings(),
	}
	if err := service.SaveStudioSettings(settings); err != nil {
		t.Fatal(err)
	}
	loaded, err := service.GetStudioSettings()
	if err != nil {
		t.Fatal(err)
	}
	if loaded != settings {
		t.Fatalf("settings roundtrip: got %+v want %+v", loaded, settings)
	}
	info, err := os.Stat(filepath.Join(tempDir, "user-data", "studio-settings.json"))
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("settings file mode: %o", info.Mode().Perm())
	}

	invalid := []StudioSettings{
		{Version: 2, Terminal: defaultTerminalSettings()},
		{Version: 1, Theme: "blue", Terminal: defaultTerminalSettings()},
		{Version: 1, DefaultModel: ModelSelection{ProviderID: "anthropic"}, Terminal: defaultTerminalSettings()},
		{Version: 1, DefaultModel: ModelSelection{ModelID: "claude"}, Terminal: defaultTerminalSettings()},
		{Version: 1, ToolDisplay: StudioToolDisplaySettings{SuccessExpansion: "always"}, Terminal: defaultTerminalSettings()},
		{Version: 1, ToolDisplay: StudioToolDisplaySettings{FailureExpansion: "always"}, Terminal: defaultTerminalSettings()},
	}
	for index, item := range invalid {
		if err := service.SaveStudioSettings(item); err == nil {
			t.Fatalf("invalid settings %d were accepted", index)
		}
	}
}

func TestLegacyUserDataMigrationCopiesWithoutDeleting(t *testing.T) {
	tempDir := t.TempDir()
	userData := filepath.Join(tempDir, "user-data")
	mygo.App.SetPath(mygo.PathUserData, userData)
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(tempDir, "logs"))
	legacyA := filepath.Join(tempDir, "pi-studio")
	legacyB := filepath.Join(tempDir, "Pi Studio")

	writeTestFile(t, filepath.Join(legacyA, "auth.json"), `{"anthropic":{"type":"api_key","key":"legacy-key"}}`)
	writeTestFile(t, filepath.Join(legacyB, "agent-presets.json"), `{"version":1,"presets":[{"id":"p-legacy","name":"legacy","tools":["ls"],"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"}]}`)
	writeTestFile(t, filepath.Join(legacyB, "window-state.json"), `{"main":{"width":1280}}`)
	sessionID := "s-migrate1"
	writeTestFile(t, filepath.Join(legacyB, "sessions", sessionID, "session.json"), `{"version":1,"info":{"id":"s-migrate1","name":"migrated","projectPath":"`+strings.ReplaceAll(tempDir, `\`, `\\`)+`","state":"running","hasUserMessages":true,"model":"","runtime":"","createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"}}`)
	writeTestFile(t, filepath.Join(legacyB, "sessions", sessionID, "events.jsonl"), `{"sequence":1,"sessionId":"s-migrate1","kind":"user","name":"prompt","time":"2026-01-01T00:00:00Z"}`+"\n")

	service := NewServiceWithLegacyUserDataRoots([]string{legacyA, legacyB})
	defer service.ShutdownAll()

	for _, path := range []string{
		filepath.Join(userData, "agent", "auth.json"),
		filepath.Join(userData, "agent-presets.json"),
		filepath.Join(userData, "window-state.json"),
		filepath.Join(userData, "sessions", sessionID, "session.json"),
		filepath.Join(userData, "sessions", sessionID, "events.jsonl"),
	} {
		if !fileExists(path) {
			t.Fatalf("migration did not copy %s", path)
		}
	}
	if !fileExists(filepath.Join(legacyA, "auth.json")) || !fileExists(filepath.Join(legacyB, "window-state.json")) {
		t.Fatal("migration changed legacy files")
	}
	if len(service.ListSessions()) != 1 || service.ListSessions()[0].ID != sessionID {
		t.Fatalf("migrated sessions: %+v", service.ListSessions())
	}
	authPath, err := service.authPath()
	if err != nil {
		t.Fatal(err)
	}
	if !samePath(authPath, filepath.Join(userData, "agent", "auth.json")) {
		t.Fatalf("auth path: %s", authPath)
	}
}

func writePiSyncFixture(t *testing.T, piDir, studioDir string) {
	t.Helper()
	writeTestFile(t, filepath.Join(piDir, "auth.json"), `{"shared":{"key":"new"},"added":{"key":"added"}}`)
	writeTestFile(t, filepath.Join(studioDir, "auth.json"), `{"shared":{"key":"old","extra":true},"targetOnly":{"key":"keep"}}`)
	writeTestFile(t, filepath.Join(piDir, "models.json"), `{"providers":{"shared":{"apiKey":"new"},"added":{"apiKey":"added"}},"piTop":true}`)
	writeTestFile(t, filepath.Join(studioDir, "models.json"), `{"providers":{"shared":{"apiKey":"old","extra":true},"targetOnly":{"apiKey":"keep"}},"studioTop":true,"piTop":false}`)
	writeTestFile(t, filepath.Join(piDir, "models-store.json"), `{"shared":{"models":[2]},"added":{"models":[3]}}`)
	writeTestFile(t, filepath.Join(studioDir, "models-store.json"), `{"shared":{"models":[1]},"targetOnly":{"models":[0]}}`)
	writeTestFile(t, filepath.Join(piDir, "settings.json"), `{"defaultProvider":"anthropic","defaultModel":"claude","defaultThinkingLevel":"high","nested":{"source":true,"list":[2]},"scalar":2}`)
	writeTestFile(t, filepath.Join(studioDir, "settings.json"), `{"nested":{"target":true,"source":false,"list":[1]},"scalar":1,"targetOnly":true}`)
}

func TestImportFromPiMergesConfigAndIsIdempotent(t *testing.T) {
	service, tempDir, homeDir := newPiSyncTestService(t)
	piDir := filepath.Join(homeDir, ".pi", "agent")
	studioDir := filepath.Join(tempDir, "user-data", "agent")
	writePiSyncFixture(t, piDir, studioDir)
	targetAuthBefore, err := os.ReadFile(filepath.Join(studioDir, "auth.json"))
	if err != nil {
		t.Fatal(err)
	}

	summary, err := service.ImportFromPi()
	if err != nil {
		t.Fatal(err)
	}
	if len(summary.Errors) != 0 {
		t.Fatalf("sync errors: %v", summary.Errors)
	}
	if summary.FilesUpdated != 4 || summary.FilesSkipped != 0 {
		t.Fatalf("file counts: %+v", summary)
	}
	if summary.BackupDir == "" || !strings.Contains(summary.BackupDir, "sync-backups") || !strings.Contains(summary.BackupDir, "import") {
		t.Fatalf("backup dir: %q", summary.BackupDir)
	}
	backupAuth, err := os.ReadFile(filepath.Join(summary.BackupDir, "auth.json"))
	if err != nil {
		t.Fatal(err)
	}
	if string(backupAuth) != string(targetAuthBefore) {
		t.Fatal("auth backup does not contain the previous target content")
	}

	auth := readTestJSONObject(t, filepath.Join(studioDir, "auth.json"))
	if _, ok := auth["shared"].(map[string]any)["extra"]; ok {
		t.Fatal("auth provider entry was not atomic")
	}
	if _, ok := auth["targetOnly"]; !ok {
		t.Fatal("auth target-only provider was deleted")
	}
	models := readTestJSONObject(t, filepath.Join(studioDir, "models.json"))
	providers := models["providers"].(map[string]any)
	if _, ok := providers["shared"].(map[string]any)["extra"]; ok {
		t.Fatal("models provider entry was not atomic")
	}
	if _, ok := providers["targetOnly"]; !ok || models["studioTop"] != true || models["piTop"] != true {
		t.Fatalf("models merge result: %+v", models)
	}
	settings := readTestJSONObject(t, filepath.Join(studioDir, "settings.json"))
	nested := settings["nested"].(map[string]any)
	if nested["target"] != true || nested["source"] != true || settings["targetOnly"] != true || settings["scalar"] != float64(2) {
		t.Fatalf("settings merge result: %+v", settings)
	}
	if list, ok := nested["list"].([]any); !ok || len(list) != 1 || list[0] != float64(2) {
		t.Fatalf("settings array was not replaced: %+v", nested["list"])
	}

	studioSettings, err := service.GetStudioSettings()
	if err != nil {
		t.Fatal(err)
	}
	if studioSettings.DefaultModel.ProviderID != "anthropic" || studioSettings.DefaultModel.ModelID != "claude" || studioSettings.DefaultModel.ThinkingLevel != "high" {
		t.Fatalf("imported default model: %+v", studioSettings.DefaultModel)
	}

	second, err := service.ImportFromPi()
	if err != nil {
		t.Fatal(err)
	}
	if second.FilesAdded != 0 || second.FilesUpdated != 0 || second.FilesUnchanged != 4 || second.FilesSkipped != 0 {
		t.Fatalf("repeated sync counts: %+v", second)
	}
	if second.BackupDir != "" {
		t.Fatalf("repeated sync created a backup: %q", second.BackupDir)
	}
}

func TestPiSyncSkipsMalformedJSON(t *testing.T) {
	service, tempDir, homeDir := newPiSyncTestService(t)
	piDir := filepath.Join(homeDir, ".pi", "agent")
	studioDir := filepath.Join(tempDir, "user-data", "agent")
	writeTestFile(t, filepath.Join(piDir, "auth.json"), `{"added":{"key":"added"}}`)
	writeTestFile(t, filepath.Join(studioDir, "auth.json"), `{"broken"`)
	writeTestFile(t, filepath.Join(piDir, "settings.json"), `{"broken"`)

	summary, err := service.ImportFromPi()
	if err != nil {
		t.Fatal(err)
	}
	if summary.FilesSkipped != 2 || len(summary.Errors) != 2 {
		t.Fatalf("malformed sync summary: %+v", summary)
	}
	content, err := os.ReadFile(filepath.Join(studioDir, "auth.json"))
	if err != nil {
		t.Fatal(err)
	}
	if string(content) != `{"broken"` {
		t.Fatalf("malformed target was overwritten: %q", string(content))
	}
	for _, item := range summary.Errors {
		if strings.Contains(item, "added") || strings.Contains(item, "key") {
			t.Fatalf("sync error exposes configuration content: %q", item)
		}
	}
}

func TestExportToPiWritesDefaultModel(t *testing.T) {
	service, tempDir, homeDir := newPiSyncTestService(t)
	piDir := filepath.Join(homeDir, ".pi", "agent")
	writeTestFile(t, filepath.Join(piDir, "settings.json"), `{"targetOnly":true}`)
	settings := StudioSettings{
		Version: 1,
		DefaultModel: ModelSelection{
			ProviderID:    "anthropic",
			ModelID:       "claude",
			ThinkingLevel: "high",
		},
		Terminal: defaultTerminalSettings(),
	}
	if err := service.SaveStudioSettings(settings); err != nil {
		t.Fatal(err)
	}
	summary, err := service.ExportToPi(PiSyncOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if len(summary.Errors) != 0 {
		t.Fatalf("export errors: %v", summary.Errors)
	}
	exported := readTestJSONObject(t, filepath.Join(piDir, "settings.json"))
	if exported["defaultProvider"] != "anthropic" || exported["defaultModel"] != "claude" || exported["defaultThinkingLevel"] != "high" || exported["targetOnly"] != true {
		t.Fatalf("exported settings: %+v", exported)
	}
	if !directoryExists(filepath.Join(tempDir, "user-data", "agent")) {
		t.Fatal("studio agent directory is missing")
	}
}

func TestExportToPiSessionsIsAppendOnly(t *testing.T) {
	service, tempDir, homeDir := newPiSyncTestService(t)
	piDir := filepath.Join(homeDir, ".pi", "agent")
	userData := filepath.Join(tempDir, "user-data")
	projectPath := filepath.Join(tempDir, "project")
	if err := os.MkdirAll(projectPath, 0o700); err != nil {
		t.Fatal(err)
	}
	sessionID := "s-export1"
	metadata, err := json.Marshal(storedSession{Version: storedSessionVersion, Info: SessionInfo{
		ID: sessionID, ProjectPath: projectPath, State: SessionRunning, HasUserMessages: true,
		CreatedAt: time.Now().Format(time.RFC3339), UpdatedAt: time.Now().Format(time.RFC3339),
	}})
	if err != nil {
		t.Fatal(err)
	}
	writeTestFile(t, filepath.Join(userData, "sessions", sessionID, "session.json"), string(metadata))
	sourcePath := filepath.Join(userData, "sessions", sessionID, "agent", "sessions", "one.jsonl")
	writeTestFile(t, sourcePath, "one\n")
	targetPath := filepath.Join(piDir, "sessions", encodePiSessionCwd(projectPath), "one.jsonl")

	summary, err := service.ExportToPi(PiSyncOptions{IncludeSessions: true})
	if err != nil {
		t.Fatal(err)
	}
	if summary.SessionsCopied != 1 || summary.SessionsUpdated != 0 || summary.SessionsConflicts != 0 {
		t.Fatalf("first export: %+v", summary)
	}
	writeTestFile(t, sourcePath, "one\ntwo\n")
	summary, err = service.ExportToPi(PiSyncOptions{IncludeSessions: true})
	if err != nil {
		t.Fatal(err)
	}
	if summary.SessionsUpdated != 1 || summary.SessionsConflicts != 0 {
		t.Fatalf("append export: %+v", summary)
	}
	writeTestFile(t, targetPath, "one\ntwo\nthree\n")
	summary, err = service.ExportToPi(PiSyncOptions{IncludeSessions: true})
	if err != nil {
		t.Fatal(err)
	}
	if summary.SessionsSkipped != 1 || summary.SessionsUpdated != 0 || summary.SessionsConflicts != 0 {
		t.Fatalf("target-newer export: %+v", summary)
	}
	writeTestFile(t, targetPath, "other\n")
	summary, err = service.ExportToPi(PiSyncOptions{IncludeSessions: true})
	if err != nil {
		t.Fatal(err)
	}
	if summary.SessionsConflicts != 1 {
		t.Fatalf("diverged export: %+v", summary)
	}
	content, err := os.ReadFile(targetPath)
	if err != nil {
		t.Fatal(err)
	}
	if string(content) != "other\n" {
		t.Fatalf("diverged target was overwritten: %q", string(content))
	}
}
