package studio

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/egoist/mygo"
)

func TestResourceSettingsDefaultsAndNormalization(t *testing.T) {
	userData := filepath.Join(t.TempDir(), "user-data")
	mygo.App.SetPath(mygo.PathUserData, userData)
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(userData, "logs"))
	service := NewService()
	defer service.ShutdownAll()

	initial, err := service.GetResourceSettings()
	if err != nil {
		t.Fatal(err)
	}
	if !initial.SkillsEnabled || !initial.AgentsFilesEnabled {
		t.Fatalf("default settings = %+v", initial)
	}

	saved, err := service.SaveResourceSettings(ResourceSettings{
		SkillsEnabled:      false,
		AgentsFilesEnabled: true,
		DisabledSkills:     []string{" demo ", "demo", "", "other"},
		SkillPaths:         []string{filepath.Join(userData, "skills"), "relative/path", filepath.Join(userData, "skills")},
	})
	if err != nil {
		t.Fatal(err)
	}
	if saved.SkillsEnabled {
		t.Fatal("expected skills to be disabled")
	}
	if len(saved.DisabledSkills) != 2 || saved.DisabledSkills[0] != "demo" || saved.DisabledSkills[1] != "other" {
		t.Fatalf("disabled skills = %v", saved.DisabledSkills)
	}
	if len(saved.SkillPaths) != 1 || !filepath.IsAbs(saved.SkillPaths[0]) {
		t.Fatalf("skill paths = %v", saved.SkillPaths)
	}

	reloaded, err := service.GetResourceSettings()
	if err != nil {
		t.Fatal(err)
	}
	if reloaded.SkillsEnabled != saved.SkillsEnabled || !reloaded.AgentsFilesEnabled {
		t.Fatalf("reloaded settings = %+v", reloaded)
	}
}

func TestProjectTrustDecisionReadsNearestSavedDecision(t *testing.T) {
	userData := filepath.Join(t.TempDir(), "user-data")
	mygo.App.SetPath(mygo.PathUserData, userData)
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(userData, "logs"))
	service := NewService()
	defer service.ShutdownAll()

	projectPath := filepath.Join(t.TempDir(), "project")
	childPath := filepath.Join(projectPath, "child")
	if err := os.MkdirAll(childPath, 0o700); err != nil {
		t.Fatal(err)
	}
	configDir := filepath.Join(userData, "agent")
	if err := os.MkdirAll(configDir, 0o700); err != nil {
		t.Fatal(err)
	}
	trustPath := filepath.Join(configDir, "trust.json")
	data := []byte("{\n  \"" + filepath.ToSlash(projectPath) + "\": true\n}\n")
	if err := os.WriteFile(trustPath, data, 0o600); err != nil {
		t.Fatal(err)
	}
	if !service.projectTrustDecision(childPath) {
		t.Fatal("expected parent trust decision to apply")
	}

	data = []byte("{\n  \"" + filepath.ToSlash(projectPath) + "\": false\n}\n")
	if err := os.WriteFile(trustPath, data, 0o600); err != nil {
		t.Fatal(err)
	}
	if service.projectTrustDecision(childPath) {
		t.Fatal("expected untrusted decision to apply")
	}

	if err := os.Remove(trustPath); err != nil {
		t.Fatal(err)
	}
	if service.projectTrustDecision(childPath) {
		t.Fatal("expected missing trust store to default to untrusted")
	}
}
