package studio

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"time"
)

type jsonMergeCounts struct {
	added     int
	updated   int
	unchanged int
}

type piSyncFileRule struct {
	name string
	kind string
}

var piSyncFileRules = []piSyncFileRule{
	{name: authFileName, kind: "atomic"},
	{name: modelsFileName, kind: "models"},
	{name: modelsStoreFileName, kind: "atomic"},
	{name: settingsFileName, kind: "recursive"},
}

func (s *Service) GetPiSyncInfo() (PiSyncInfo, error) {
	userData, err := s.userDataDir()
	if err != nil {
		return PiSyncInfo{}, err
	}
	piDir, err := piAgentDir()
	if err != nil {
		return PiSyncInfo{}, err
	}
	studioDir := agentConfigDir(userData)
	return PiSyncInfo{
		PiAgentDir:        piDir,
		StudioAgentDir:    studioDir,
		PiExists:          directoryExists(piDir),
		StudioAgentExists: directoryExists(studioDir),
	}, nil
}

func (s *Service) ImportFromPi() (PiSyncSummary, error) {
	s.piSyncMu.Lock()
	defer s.piSyncMu.Unlock()

	userData, err := s.userDataDir()
	if err != nil {
		return PiSyncSummary{}, err
	}
	piDir, err := piAgentDir()
	if err != nil {
		return PiSyncSummary{}, err
	}
	if !directoryExists(piDir) {
		return PiSyncSummary{}, errors.New("未检测到 Pi 配置目录")
	}
	summary, err := s.syncPiConfig(piDir, agentConfigDir(userData), "import", userData)
	if err != nil {
		return summary, err
	}
	s.importDefaultModelFromPiSettings(&summary, filepath.Join(piDir, settingsFileName))
	if err := s.reloadRuntimeConfig(); err != nil {
		summary.Errors = append(summary.Errors, "配置已同步，但运行时刷新失败")
	}
	return summary, nil
}

func (s *Service) ExportToPi(options PiSyncOptions) (PiSyncSummary, error) {
	s.piSyncMu.Lock()
	defer s.piSyncMu.Unlock()

	userData, err := s.userDataDir()
	if err != nil {
		return PiSyncSummary{}, err
	}
	piDir, err := piAgentDir()
	if err != nil {
		return PiSyncSummary{}, err
	}
	summary, err := s.syncPiConfig(agentConfigDir(userData), piDir, "export", userData)
	if err != nil {
		return summary, err
	}
	if options.IncludeSessions {
		backupRoot := summary.BackupDir
		if backupRoot == "" {
			backupRoot = filepath.Join(userData, "sync-backups", time.Now().Format("20060102T150405.000000000")+"-export")
		}
		backupUsed := summary.BackupDir != ""
		s.exportStudioSessions(userData, piDir, backupRoot, &backupUsed, &summary)
		if backupUsed {
			summary.BackupDir = backupRoot
		}
	}
	return summary, nil
}

func (s *Service) syncPiConfig(sourceDir, targetDir, direction, userData string) (PiSyncSummary, error) {
	summary := PiSyncSummary{Errors: []string{}}
	info, err := os.Stat(sourceDir)
	if err != nil || !info.IsDir() {
		return summary, fmt.Errorf("同步来源目录不存在")
	}
	if err := os.MkdirAll(targetDir, 0o700); err != nil {
		return summary, err
	}
	backupRoot := filepath.Join(userData, "sync-backups", time.Now().Format("20060102T150405.000000000")+"-"+direction)
	backupUsed := false

	for _, rule := range piSyncFileRules {
		sourcePath := filepath.Join(sourceDir, rule.name)
		targetPath := filepath.Join(targetDir, rule.name)
		exportDefaultModel := false
		if direction == "export" && rule.name == settingsFileName {
			_, exportDefaultModel = s.validStudioDefaultModel()
		}
		var sourceObject map[string]any
		if !fileExists(sourcePath) {
			if !exportDefaultModel {
				continue
			}
			sourceObject = map[string]any{}
		} else {
			parsed, err := readJSONObject(sourcePath)
			if err != nil {
				summary.FilesSkipped++
				summary.Errors = append(summary.Errors, rule.name+" 的来源内容不是有效的 JSON 对象")
				continue
			}
			sourceObject = parsed
		}
		if exportDefaultModel {
			sourceObject = s.withStudioDefaultModel(sourceObject)
		}
		result, err := mergeJSONObjectFile(rule, sourceObject, targetPath, backupRoot, &backupUsed)
		if err != nil {
			summary.FilesSkipped++
			summary.Errors = append(summary.Errors, rule.name+" 同步失败")
			continue
		}
		summary.EntriesAdded += result.counts.added
		summary.EntriesUpdated += result.counts.updated
		summary.EntriesUnchanged += result.counts.unchanged
		switch result.fileState {
		case "added":
			summary.FilesAdded++
		case "updated":
			summary.FilesUpdated++
		default:
			summary.FilesUnchanged++
		}
	}
	for _, name := range []string{"skills", "prompts"} {
		syncResourceTree(
			filepath.Join(sourceDir, name),
			filepath.Join(targetDir, name),
			filepath.Join(backupRoot, name),
			&backupUsed,
			&summary,
		)
	}
	for _, name := range []string{"AGENTS.md", "AGENTS.override.md", "CLAUDE.md"} {
		syncResourceFile(
			filepath.Join(sourceDir, name),
			filepath.Join(targetDir, name),
			filepath.Join(backupRoot, name),
			&backupUsed,
			&summary,
		)
	}
	if backupUsed {
		summary.BackupDir = backupRoot
	}
	return summary, nil
}

func syncResourceTree(sourceRoot, targetRoot, backupRoot string, backupUsed *bool, summary *PiSyncSummary) {
	info, err := os.Stat(sourceRoot)
	if err != nil || !info.IsDir() {
		return
	}
	err = filepath.WalkDir(sourceRoot, func(path string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			summary.FilesSkipped++
			summary.Errors = append(summary.Errors, filepath.Base(sourceRoot)+" 同步失败")
			return nil
		}
		if entry.IsDir() {
			return nil
		}
		if entry.Type()&os.ModeSymlink != 0 || !entry.Type().IsRegular() {
			summary.FilesSkipped++
			return nil
		}
		relative, relErr := filepath.Rel(sourceRoot, path)
		if relErr != nil {
			summary.FilesSkipped++
			return nil
		}
		syncResourceFile(
			path,
			filepath.Join(targetRoot, relative),
			filepath.Join(backupRoot, relative),
			backupUsed,
			summary,
		)
		return nil
	})
	if err != nil {
		summary.FilesSkipped++
		summary.Errors = append(summary.Errors, filepath.Base(sourceRoot)+" 同步失败")
	}
}

func syncResourceFile(sourcePath, targetPath, backupPath string, backupUsed *bool, summary *PiSyncSummary) {
	info, err := os.Stat(sourcePath)
	if err != nil || !info.Mode().IsRegular() {
		return
	}
	source, err := os.ReadFile(sourcePath)
	if err != nil {
		summary.FilesSkipped++
		summary.Errors = append(summary.Errors, filepath.Base(sourcePath)+" 读取失败")
		return
	}
	target, targetErr := os.ReadFile(targetPath)
	if targetErr == nil && bytes.Equal(source, target) {
		summary.FilesUnchanged++
		return
	}
	if targetErr == nil {
		if err := backupFile(targetPath, backupPath); err != nil {
			summary.FilesSkipped++
			summary.Errors = append(summary.Errors, filepath.Base(sourcePath)+" 备份失败")
			return
		}
		*backupUsed = true
	}
	if err := os.MkdirAll(filepath.Dir(targetPath), 0o700); err != nil {
		summary.FilesSkipped++
		summary.Errors = append(summary.Errors, filepath.Base(sourcePath)+" 同步失败")
		return
	}
	if err := os.WriteFile(targetPath, source, info.Mode().Perm()); err != nil {
		summary.FilesSkipped++
		summary.Errors = append(summary.Errors, filepath.Base(sourcePath)+" 同步失败")
		return
	}
	if targetErr == nil {
		summary.FilesUpdated++
	} else {
		summary.FilesAdded++
	}
}

type jsonObjectFileResult struct {
	counts    jsonMergeCounts
	fileState string
}

func mergeJSONObjectFile(rule piSyncFileRule, sourceObject map[string]any, targetPath, backupRoot string, backupUsed *bool) (jsonObjectFileResult, error) {
	result := jsonObjectFileResult{fileState: "unchanged"}
	err := withJSONFileLock(targetPath, func() error {
		targetExists := fileExists(targetPath)
		targetObject := map[string]any{}
		if targetExists {
			parsed, err := readJSONObject(targetPath)
			if err != nil {
				return errors.New("target json invalid")
			}
			targetObject = parsed
		}

		var merged map[string]any
		var counts jsonMergeCounts
		switch rule.kind {
		case "models":
			merged, counts = mergeModelsJSONObject(sourceObject, targetObject)
		case "recursive":
			merged, counts = mergeRecursiveJSONObject(sourceObject, targetObject)
		default:
			merged, counts = mergeAtomicJSONObject(sourceObject, targetObject)
		}
		result.counts = counts
		if targetExists && reflect.DeepEqual(targetObject, merged) {
			return nil
		}
		data, err := json.MarshalIndent(merged, "", "  ")
		if err != nil {
			return err
		}
		data = append(data, '\n')
		if targetExists {
			if err := backupFile(targetPath, filepath.Join(backupRoot, filepath.Base(targetPath))); err != nil {
				return err
			}
			*backupUsed = true
			result.fileState = "updated"
		} else {
			result.fileState = "added"
		}
		return writeFileAtomic(targetPath, data, 0o600)
	})
	return result, err
}

func readJSONObject(path string) (map[string]any, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var value any
	if err := json.Unmarshal(data, &value); err != nil {
		return nil, err
	}
	object, ok := value.(map[string]any)
	if !ok {
		return nil, errors.New("json value is not an object")
	}
	return object, nil
}

func mergeAtomicJSONObject(source, target map[string]any) (map[string]any, jsonMergeCounts) {
	merged := deepCopyJSONObject(target)
	counts := jsonMergeCounts{}
	for key, sourceValue := range source {
		targetValue, exists := merged[key]
		switch {
		case !exists:
			counts.added++
		case reflect.DeepEqual(targetValue, sourceValue):
			counts.unchanged++
		default:
			counts.updated++
		}
		merged[key] = deepCopyJSONValue(sourceValue)
	}
	return merged, counts
}

func mergeModelsJSONObject(source, target map[string]any) (map[string]any, jsonMergeCounts) {
	sourceProviders, _ := source["providers"].(map[string]any)
	targetProviders, _ := target["providers"].(map[string]any)
	mergedProviders, providerCounts := mergeAtomicJSONObject(sourceProviders, targetProviders)

	sourceRest := deepCopyJSONObject(source)
	targetRest := deepCopyJSONObject(target)
	delete(sourceRest, "providers")
	delete(targetRest, "providers")
	mergedRest, restCounts := mergeRecursiveJSONObject(sourceRest, targetRest)
	mergedRest["providers"] = mergedProviders
	return mergedRest, jsonMergeCounts{
		added:     providerCounts.added + restCounts.added,
		updated:   providerCounts.updated + restCounts.updated,
		unchanged: providerCounts.unchanged + restCounts.unchanged,
	}
}

func mergeRecursiveJSONObject(source, target map[string]any) (map[string]any, jsonMergeCounts) {
	merged := deepCopyJSONObject(target)
	counts := jsonMergeCounts{}
	for key, sourceValue := range source {
		targetValue, exists := merged[key]
		if !exists {
			counts.added++
			merged[key] = deepCopyJSONValue(sourceValue)
			continue
		}
		sourceObject, sourceIsObject := sourceValue.(map[string]any)
		targetObject, targetIsObject := targetValue.(map[string]any)
		if sourceIsObject && targetIsObject {
			nested, nestedCounts := mergeRecursiveJSONObject(sourceObject, targetObject)
			counts.added += nestedCounts.added
			counts.updated += nestedCounts.updated
			counts.unchanged += nestedCounts.unchanged
			merged[key] = nested
			continue
		}
		if reflect.DeepEqual(targetValue, sourceValue) {
			counts.unchanged++
		} else {
			counts.updated++
		}
		merged[key] = deepCopyJSONValue(sourceValue)
	}
	return merged, counts
}

func deepCopyJSONObject(value map[string]any) map[string]any {
	if value == nil {
		return map[string]any{}
	}
	copyValue, _ := deepCopyJSONValue(value).(map[string]any)
	return copyValue
}

func deepCopyJSONValue(value any) any {
	switch typed := value.(type) {
	case map[string]any:
		result := make(map[string]any, len(typed))
		for key, item := range typed {
			result[key] = deepCopyJSONValue(item)
		}
		return result
	case []any:
		result := make([]any, len(typed))
		for index, item := range typed {
			result[index] = deepCopyJSONValue(item)
		}
		return result
	default:
		return typed
	}
}

func withJSONFileLock(path string, fn func() error) error {
	lockDir := path + ".lock"
	deadline := time.Now().Add(2 * time.Second)
	for {
		err := os.Mkdir(lockDir, 0o700)
		if err == nil {
			break
		}
		if !errors.Is(err, os.ErrExist) || time.Now().After(deadline) {
			return errors.New("无法获取配置文件写入锁")
		}
		time.Sleep(30 * time.Millisecond)
	}
	defer os.Remove(lockDir)
	return fn()
}

func backupFile(source, target string) error {
	data, err := os.ReadFile(source)
	if err != nil {
		return err
	}
	return writeFileAtomic(target, data, 0o600)
}

func directoryExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

func validPiThinkingLevel(level string) bool {
	switch level {
	case "off", "minimal", "low", "medium", "high", "xhigh", "max":
		return true
	default:
		return false
	}
}

func validPiModelSelection(selection ModelSelection) bool {
	if selection.ProviderID == "" || selection.ModelID == "" {
		return false
	}
	return selection.ThinkingLevel == "" || validPiThinkingLevel(selection.ThinkingLevel)
}

func (s *Service) validStudioDefaultModel() (ModelSelection, bool) {
	settings, err := s.GetStudioSettings()
	if err != nil {
		return ModelSelection{}, false
	}
	selection := settings.DefaultModel
	selection.ProviderID = strings.TrimSpace(selection.ProviderID)
	selection.ModelID = strings.TrimSpace(selection.ModelID)
	selection.ThinkingLevel = strings.TrimSpace(selection.ThinkingLevel)
	if !validPiModelSelection(selection) {
		return ModelSelection{}, false
	}
	return selection, true
}

func (s *Service) withStudioDefaultModel(source map[string]any) map[string]any {
	selection, valid := s.validStudioDefaultModel()
	if !valid {
		return source
	}
	copyValue := deepCopyJSONObject(source)
	copyValue["defaultProvider"] = selection.ProviderID
	copyValue["defaultModel"] = selection.ModelID
	if selection.ThinkingLevel != "" {
		copyValue["defaultThinkingLevel"] = selection.ThinkingLevel
	}
	return copyValue
}

func (s *Service) importDefaultModelFromPiSettings(summary *PiSyncSummary, settingsPath string) {
	settingsObject, err := readJSONObject(settingsPath)
	if err != nil {
		return
	}
	providerID, _ := settingsObject["defaultProvider"].(string)
	modelID, _ := settingsObject["defaultModel"].(string)
	thinkingLevel, _ := settingsObject["defaultThinkingLevel"].(string)
	providerID = strings.TrimSpace(providerID)
	modelID = strings.TrimSpace(modelID)
	thinkingLevel = strings.TrimSpace(thinkingLevel)
	if providerID == "" || modelID == "" {
		return
	}
	if !validPiThinkingLevel(thinkingLevel) {
		thinkingLevel = ""
	}
	studioSettings, err := s.GetStudioSettings()
	if err != nil {
		summary.Errors = append(summary.Errors, "默认模型导入失败")
		return
	}
	studioSettings.DefaultModel = ModelSelection{
		ProviderID:    providerID,
		ModelID:       modelID,
		ThinkingLevel: thinkingLevel,
	}
	if err := s.SaveStudioSettings(studioSettings); err != nil {
		summary.Errors = append(summary.Errors, "默认模型导入失败")
	}
}

func encodePiSessionCwd(cwd string) string {
	resolved, err := filepath.Abs(cwd)
	if err != nil {
		resolved = cwd
	}
	if len(resolved) > 0 && (resolved[0] == '/' || resolved[0] == '\\') {
		resolved = resolved[1:]
	}
	replacer := strings.NewReplacer(`/`, "-", `\`, "-", `:`, "-")
	return "--" + replacer.Replace(resolved) + "--"
}

func (s *Service) exportStudioSessions(userData, piDir, backupRoot string, backupUsed *bool, summary *PiSyncSummary) {
	sessionsRoot := filepath.Join(userData, "sessions")
	directories, err := os.ReadDir(sessionsRoot)
	if err != nil {
		return
	}
	for _, directory := range directories {
		if !directory.IsDir() {
			continue
		}
		sessionDir := filepath.Join(sessionsRoot, directory.Name())
		stored, err := readStoredSession(filepath.Join(sessionDir, "session.json"))
		if err != nil || strings.TrimSpace(stored.ProjectPath) == "" {
			continue
		}
		sourceSessionFiles, err := os.ReadDir(filepath.Join(sessionDir, agentConfigDirName, "sessions"))
		if err != nil {
			continue
		}
		targetDir := filepath.Join(piDir, "sessions", encodePiSessionCwd(stored.ProjectPath))
		for _, entry := range sourceSessionFiles {
			if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".jsonl") {
				continue
			}
			sourcePath := filepath.Join(sessionDir, agentConfigDirName, "sessions", entry.Name())
			targetPath := filepath.Join(targetDir, entry.Name())
			s.exportSessionFile(sourcePath, targetPath, backupRoot, backupUsed, summary)
		}
	}
}

func (s *Service) exportSessionFile(sourcePath, targetPath, backupRoot string, backupUsed *bool, summary *PiSyncSummary) {
	if samePath(sourcePath, targetPath) {
		summary.SessionsSkipped++
		return
	}
	source, err := os.ReadFile(sourcePath)
	if err != nil {
		summary.SessionsSkipped++
		summary.Errors = append(summary.Errors, "读取会话文件失败")
		return
	}
	target, err := os.ReadFile(targetPath)
	if errors.Is(err, os.ErrNotExist) {
		if err := writeFileAtomic(targetPath, source, 0o600); err != nil {
			summary.Errors = append(summary.Errors, "写入会话文件失败")
			return
		}
		summary.SessionsCopied++
		return
	}
	if err != nil {
		summary.SessionsSkipped++
		summary.Errors = append(summary.Errors, "读取目标会话文件失败")
		return
	}
	if bytes.Equal(source, target) || (len(source) < len(target) && bytes.Equal(source, target[:len(source)])) {
		summary.SessionsSkipped++
		return
	}
	if len(target) < len(source) && bytes.Equal(target, source[:len(target)]) {
		backupPath := filepath.Join(backupRoot, "sessions", filepath.Base(filepath.Dir(targetPath)), filepath.Base(targetPath))
		if err := backupFile(targetPath, backupPath); err != nil {
			summary.SessionsConflicts++
			summary.Errors = append(summary.Errors, "备份会话文件失败")
			return
		}
		*backupUsed = true
		if err := writeFileAtomic(targetPath, source, 0o600); err != nil {
			summary.Errors = append(summary.Errors, "写入会话文件失败")
			return
		}
		summary.SessionsUpdated++
		return
	}
	summary.SessionsConflicts++
}
