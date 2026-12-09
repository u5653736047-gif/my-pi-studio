package studio

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	resourceSettingsVersion = 1
	resourceSettingsFile    = "resource-settings.json"
)

type ResourceSettings struct {
	Version            int      `json:"version"`
	SkillsEnabled      bool     `json:"skillsEnabled"`
	AgentsFilesEnabled bool     `json:"agentsFilesEnabled"`
	DisabledSkills     []string `json:"disabledSkills"`
	SkillPaths         []string `json:"skillPaths"`
}

type SkillResource struct {
	Name                   string `json:"name"`
	Description            string `json:"description"`
	FilePath               string `json:"filePath"`
	BaseDir                string `json:"baseDir"`
	Source                 string `json:"source"`
	Scope                  string `json:"scope"`
	DisableModelInvocation bool   `json:"disableModelInvocation"`
}

type ContextFileResource struct {
	Path  string `json:"path"`
	Bytes int    `json:"bytes"`
}

type ResourceDiagnostic struct {
	Type    string `json:"type"`
	Message string `json:"message"`
	Path    string `json:"path"`
}

type ResourceSnapshot struct {
	ProjectTrusted     bool                  `json:"projectTrusted"`
	SkillsEnabled      bool                  `json:"skillsEnabled"`
	AgentsFilesEnabled bool                  `json:"agentsFilesEnabled"`
	Skills             []SkillResource       `json:"skills"`
	ContextFiles       []ContextFileResource `json:"contextFiles"`
	Diagnostics        []ResourceDiagnostic  `json:"diagnostics"`
	Tools              []string              `json:"tools"`
	SkillPaths         []string              `json:"skillPaths"`
	DisabledSkills     []string              `json:"disabledSkills"`
}

type ProjectTrustInfo struct {
	ProjectPath string `json:"projectPath"`
	Required    bool   `json:"required"`
	Decision    string `json:"decision"`
	MatchedPath string `json:"matchedPath"`
}

func defaultResourceSettings() ResourceSettings {
	return ResourceSettings{
		Version:            resourceSettingsVersion,
		SkillsEnabled:      true,
		AgentsFilesEnabled: true,
		DisabledSkills:     []string{},
		SkillPaths:         []string{},
	}
}

func normalizeResourceSettings(input ResourceSettings) ResourceSettings {
	input.Version = resourceSettingsVersion
	if input.DisabledSkills == nil {
		input.DisabledSkills = []string{}
	}
	if input.SkillPaths == nil {
		input.SkillPaths = []string{}
	}
	input.DisabledSkills = uniqueTrimmedStrings(input.DisabledSkills)
	paths := make([]string, 0, len(input.SkillPaths))
	for _, raw := range input.SkillPaths {
		path := strings.TrimSpace(raw)
		if path == "" {
			continue
		}
		path = filepath.Clean(path)
		if !filepath.IsAbs(path) {
			continue
		}
		paths = append(paths, path)
	}
	input.SkillPaths = uniquePaths(paths)
	return input
}

func uniqueTrimmedStrings(items []string) []string {
	seen := make(map[string]struct{}, len(items))
	result := make([]string, 0, len(items))
	for _, raw := range items {
		item := strings.TrimSpace(raw)
		if item == "" {
			continue
		}
		if _, exists := seen[item]; exists {
			continue
		}
		seen[item] = struct{}{}
		result = append(result, item)
	}
	return result
}

func uniquePaths(paths []string) []string {
	seen := make(map[string]struct{}, len(paths))
	result := make([]string, 0, len(paths))
	for _, path := range paths {
		key := strings.ToLower(filepath.Clean(path))
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		result = append(result, path)
	}
	return result
}

func (s *Service) resourceSettingsPath() (string, error) {
	userData, err := s.userDataDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(userData, resourceSettingsFile), nil
}

func readResourceSettingsFile(path string) (ResourceSettings, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return defaultResourceSettings(), nil
	}
	if err != nil {
		return ResourceSettings{}, err
	}
	var settings ResourceSettings
	if err := json.Unmarshal(data, &settings); err != nil {
		return ResourceSettings{}, err
	}
	return normalizeResourceSettings(settings), nil
}

func writeResourceSettingsFile(path string, settings ResourceSettings) error {
	data, err := json.MarshalIndent(settings, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	return writeFileAtomic(path, data, 0o600)
}

func (s *Service) GetResourceSettings() (ResourceSettings, error) {
	s.resourcesMu.Lock()
	defer s.resourcesMu.Unlock()
	path, err := s.resourceSettingsPath()
	if err != nil {
		return ResourceSettings{}, err
	}
	return readResourceSettingsFile(path)
}

func (s *Service) SaveResourceSettings(input ResourceSettings) (ResourceSettings, error) {
	s.resourcesMu.Lock()
	defer s.resourcesMu.Unlock()
	settings := normalizeResourceSettings(input)
	path, err := s.resourceSettingsPath()
	if err != nil {
		return ResourceSettings{}, err
	}
	if err := writeResourceSettingsFile(path, settings); err != nil {
		return ResourceSettings{}, err
	}
	return settings, nil
}

// projectTrustDecision reads Pi's trust store directly. The SDK remains the
// authority for writing the store and for detecting trust-requiring resources.
func (s *Service) projectTrustDecision(projectPath string) bool {
	configDir, err := s.agentConfigDir()
	if err != nil {
		return false
	}
	data, err := os.ReadFile(filepath.Join(configDir, "trust.json"))
	if err != nil {
		return false
	}
	var decisions map[string]any
	if err := json.Unmarshal(data, &decisions); err != nil {
		return false
	}
	current := projectPath
	for {
		for key, value := range decisions {
			if !samePath(key, current) {
				continue
			}
			if decision, ok := value.(bool); ok {
				return decision
			}
		}
		parent := filepath.Dir(current)
		if parent == current {
			return false
		}
		current = parent
	}
}

func (s *Service) resourceHostConfig(projectPath string) (map[string]any, error) {
	configDir, err := s.agentConfigDir()
	if err != nil {
		return nil, err
	}
	settings, err := s.GetResourceSettings()
	if err != nil {
		return nil, err
	}
	trusted := s.projectTrustDecision(projectPath)
	skillPaths := append([]string{}, settings.SkillPaths...)
	skillPaths = append(skillPaths, settingsSkillPaths(filepath.Join(configDir, settingsFileName), configDir)...)
	if trusted {
		projectConfigDir := filepath.Join(projectPath, ".pi")
		skillPaths = append(skillPaths, settingsSkillPaths(filepath.Join(projectConfigDir, settingsFileName), projectConfigDir)...)
	}
	return map[string]any{
		"cwd":                projectPath,
		"agentConfigDir":     configDir,
		"projectTrusted":     trusted,
		"skillsEnabled":      settings.SkillsEnabled,
		"agentsFilesEnabled": settings.AgentsFilesEnabled,
		"disabledSkills":     settings.DisabledSkills,
		"skillPaths":         uniquePaths(skillPaths),
	}, nil
}

// settingsSkillPaths reads simple skill paths from a Pi settings.json file.
// Glob patterns and exclusions need Pi's package manager and are intentionally
// left to the later file-backed resource loader.
func settingsSkillPaths(settingsPath, baseDir string) []string {
	data, err := os.ReadFile(settingsPath)
	if err != nil {
		return nil
	}
	var settings struct {
		Skills []string `json:"skills"`
	}
	if err := json.Unmarshal(data, &settings); err != nil {
		return nil
	}
	paths := make([]string, 0, len(settings.Skills))
	for _, raw := range settings.Skills {
		path := strings.TrimSpace(raw)
		if path == "" || strings.HasPrefix(path, "!") || strings.HasPrefix(path, "-") {
			continue
		}
		if strings.ContainsAny(path, "*?") {
			continue
		}
		path = strings.TrimPrefix(path, "+")
		if strings.HasPrefix(path, "~") {
			home, homeErr := os.UserHomeDir()
			if homeErr != nil {
				continue
			}
			path = filepath.Join(home, strings.TrimLeft(path[1:], "/\\"))
		}
		if !filepath.IsAbs(path) {
			path = filepath.Join(baseDir, path)
		}
		paths = append(paths, filepath.Clean(path))
	}
	return paths
}

func (s *Service) fallbackResourceProjectPath() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return home, nil
}

func (s *Service) ListResources(sessionID, projectPath string) (ResourceSnapshot, error) {
	projectPath = strings.TrimSpace(projectPath)
	command := map[string]any{
		"id":   "resources-list-" + fmt.Sprint(time.Now().UnixNano()),
		"type": "resources_list",
	}
	if strings.TrimSpace(sessionID) != "" {
		s.mu.Lock()
		state, ok := s.sessions[sessionID]
		if ok {
			projectPath = state.info.ProjectPath
		}
		s.mu.Unlock()
		if !ok {
			return ResourceSnapshot{}, errors.New("会话不存在")
		}
		command["sessionId"] = sessionID
	}
	if projectPath == "" {
		var err error
		projectPath, err = s.fallbackResourceProjectPath()
		if err != nil {
			return ResourceSnapshot{}, err
		}
	}
	projectPath, err := cleanDirectory(projectPath)
	if err != nil {
		return ResourceSnapshot{}, err
	}
	config, err := s.resourceHostConfig(projectPath)
	if err != nil {
		return ResourceSnapshot{}, err
	}
	for key, value := range config {
		command[key] = value
	}
	host, err := s.ensureRuntime()
	if err != nil {
		return ResourceSnapshot{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	response, err := host.call(ctx, command)
	if err != nil {
		return ResourceSnapshot{}, err
	}
	if response.Success == nil || !*response.Success {
		return ResourceSnapshot{}, errors.New(response.Error)
	}
	var snapshot ResourceSnapshot
	if err := json.Unmarshal(response.Data, &snapshot); err != nil {
		return ResourceSnapshot{}, err
	}
	return snapshot, nil
}

func (s *Service) ReloadResources(sessionID string) (ResourceSnapshot, error) {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return ResourceSnapshot{}, errors.New("会话标识不能为空")
	}
	s.mu.Lock()
	state, ok := s.sessions[sessionID]
	if !ok {
		s.mu.Unlock()
		return ResourceSnapshot{}, errors.New("会话不存在")
	}
	projectPath := state.info.ProjectPath
	s.mu.Unlock()

	host, err := s.ensureRuntime()
	if err != nil {
		return ResourceSnapshot{}, err
	}
	if err := s.ensureHostedSession(sessionID, host); err != nil {
		return ResourceSnapshot{}, err
	}
	config, err := s.resourceHostConfig(projectPath)
	if err != nil {
		return ResourceSnapshot{}, err
	}
	command := map[string]any{
		"id":        sessionID + "-resources-reload-" + fmt.Sprint(time.Now().UnixNano()),
		"type":      "resources_reload",
		"sessionId": sessionID,
	}
	for key, value := range config {
		command[key] = value
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	response, err := host.call(ctx, command)
	if err != nil {
		return ResourceSnapshot{}, err
	}
	if response.Success == nil || !*response.Success {
		return ResourceSnapshot{}, errors.New(response.Error)
	}
	var snapshot ResourceSnapshot
	if err := json.Unmarshal(response.Data, &snapshot); err != nil {
		return ResourceSnapshot{}, err
	}
	return snapshot, nil
}

func (s *Service) GetProjectTrust(projectPath string) (ProjectTrustInfo, error) {
	projectPath, err := cleanDirectory(projectPath)
	if err != nil {
		return ProjectTrustInfo{}, err
	}
	host, err := s.ensureRuntime()
	if err != nil {
		return ProjectTrustInfo{}, err
	}
	configDir, err := s.agentConfigDir()
	if err != nil {
		return ProjectTrustInfo{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	response, err := host.call(ctx, map[string]any{
		"id":             "trust-get-" + fmt.Sprint(time.Now().UnixNano()),
		"type":           "trust_get",
		"cwd":            projectPath,
		"agentConfigDir": configDir,
	})
	if err != nil {
		return ProjectTrustInfo{}, err
	}
	if response.Success == nil || !*response.Success {
		return ProjectTrustInfo{}, errors.New(response.Error)
	}
	var info ProjectTrustInfo
	if err := json.Unmarshal(response.Data, &info); err != nil {
		return ProjectTrustInfo{}, err
	}
	return info, nil
}

func (s *Service) SetProjectTrust(projectPath string, trusted bool) (ProjectTrustInfo, error) {
	projectPath, err := cleanDirectory(projectPath)
	if err != nil {
		return ProjectTrustInfo{}, err
	}
	host, err := s.ensureRuntime()
	if err != nil {
		return ProjectTrustInfo{}, err
	}
	configDir, err := s.agentConfigDir()
	if err != nil {
		return ProjectTrustInfo{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	response, err := host.call(ctx, map[string]any{
		"id":             "trust-set-" + fmt.Sprint(time.Now().UnixNano()),
		"type":           "trust_set",
		"cwd":            projectPath,
		"agentConfigDir": configDir,
		"trusted":        trusted,
	})
	cancel()
	if err != nil {
		return ProjectTrustInfo{}, err
	}
	if response.Success == nil || !*response.Success {
		return ProjectTrustInfo{}, errors.New(response.Error)
	}
	var info ProjectTrustInfo
	if err := json.Unmarshal(response.Data, &info); err != nil {
		return ProjectTrustInfo{}, err
	}

	s.mu.Lock()
	reloadIDs := make([]string, 0)
	for id, state := range s.sessions {
		if !samePath(state.info.ProjectPath, projectPath) || state.sessionFile == "" {
			continue
		}
		if state.info.State == SessionRunning || state.info.State == SessionError {
			reloadIDs = append(reloadIDs, id)
		}
	}
	s.mu.Unlock()
	for _, id := range reloadIDs {
		if _, err := s.ReloadResources(id); err != nil {
			// A trust change should not fail the whole operation when one
			// session is busy; the next reload will pick it up.
			continue
		}
	}
	return info, nil
}
