package studio

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

const (
	agentConfigDirName  = "agent"
	authFileName        = "auth.json"
	modelsFileName      = "models.json"
	modelsStoreFileName = "models-store.json"
	settingsFileName    = "settings.json"
)

// DefaultUserDataDir returns Pi Studio's canonical per-user data directory.
func DefaultUserDataDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(home) == "" {
		return "", errors.New("用户目录为空")
	}
	return filepath.Join(home, ".pi-studio"), nil
}

func agentConfigDir(userData string) string {
	return filepath.Join(userData, agentConfigDirName)
}

func canonicalAuthPath(userData string) string {
	return filepath.Join(agentConfigDir(userData), authFileName)
}

func canonicalModelsPath(userData string) string {
	return filepath.Join(agentConfigDir(userData), modelsFileName)
}

func canonicalModelsStorePath(userData string) string {
	return filepath.Join(agentConfigDir(userData), modelsStoreFileName)
}

func canonicalSettingsPath(userData string) string {
	return filepath.Join(agentConfigDir(userData), settingsFileName)
}

func studioSettingsPath(userData string) string {
	return filepath.Join(userData, "studio-settings.json")
}

func deletedSessionPath(userData, sessionID string) string {
	return filepath.Join(userData, "deleted-sessions", sessionID)
}

func piAgentDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(home) == "" {
		return "", errors.New("用户目录为空")
	}
	return filepath.Join(home, ".pi", agentConfigDirName), nil
}

// MigrateUserData copies legacy Pi Studio data into the canonical layout.
// Existing files win. Legacy files are never changed or removed.
func MigrateUserData(userData string, legacyRoots []string) error {
	userData = strings.TrimSpace(userData)
	if userData == "" {
		return errors.New("用户数据目录为空")
	}
	if err := os.MkdirAll(agentConfigDir(userData), 0o700); err != nil {
		return err
	}

	var errs []error
	for _, name := range []string{authFileName, modelsFileName, modelsStoreFileName, settingsFileName} {
		if err := copyFileIfMissing(filepath.Join(userData, name), filepath.Join(agentConfigDir(userData), name)); err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", name, err))
		}
	}
	for _, root := range legacyRoots {
		root = strings.TrimSpace(root)
		if root == "" || samePath(root, userData) {
			continue
		}
		if info, err := os.Stat(root); err != nil || !info.IsDir() {
			continue
		}
		for _, name := range []string{"agent-presets.json", "window-state.json"} {
			if err := copyFileIfMissing(filepath.Join(root, name), filepath.Join(userData, name)); err != nil {
				errs = append(errs, fmt.Errorf("%s: %w", name, err))
			}
		}
		if err := migrateSessionFiles(filepath.Join(root, "sessions"), userData); err != nil {
			errs = append(errs, fmt.Errorf("sessions: %w", err))
		}
		for _, name := range []string{authFileName, modelsFileName, modelsStoreFileName, settingsFileName} {
			candidates := []string{
				filepath.Join(root, agentConfigDirName, name),
				filepath.Join(root, name),
			}
			target := filepath.Join(agentConfigDir(userData), name)
			for _, source := range candidates {
				if fileExists(target) {
					break
				}
				if err := copyFileIfMissing(source, target); err != nil {
					errs = append(errs, fmt.Errorf("%s: %w", name, err))
					break
				}
			}
		}
	}
	return errors.Join(errs...)
}

func copyFileIfMissing(source, target string) error {
	if !fileExists(source) || fileExists(target) {
		return nil
	}
	info, err := os.Stat(source)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return nil
	}
	return copyFileAtomic(source, target, info.Mode().Perm())
}

func copyFileAtomic(source, target string, perm os.FileMode) error {
	in, err := os.Open(source)
	if err != nil {
		return err
	}
	defer in.Close()
	if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
		return err
	}
	temp, err := os.CreateTemp(filepath.Dir(target), "."+filepath.Base(target)+"-tmp-*")
	if err != nil {
		return err
	}
	tempPath := temp.Name()
	removeTemp := true
	defer func() {
		if removeTemp {
			_ = os.Remove(tempPath)
		}
	}()
	if _, err := io.Copy(temp, in); err != nil {
		_ = temp.Close()
		return err
	}
	if err := temp.Sync(); err != nil {
		_ = temp.Close()
		return err
	}
	if err := temp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tempPath, perm); err != nil {
		return err
	}
	if err := os.Rename(tempPath, target); err != nil {
		return err
	}
	removeTemp = false
	return nil
}

func migrateSessionFiles(sourceRoot, userData string) error {
	targetRoot := filepath.Join(userData, "sessions")
	info, err := os.Stat(sourceRoot)
	if err != nil || !info.IsDir() {
		return nil
	}
	var errs []error
	err = filepath.WalkDir(sourceRoot, func(path string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			errs = append(errs, walkErr)
			return nil
		}
		relative, err := filepath.Rel(sourceRoot, path)
		if err != nil || relative == "." {
			return nil
		}
		target := filepath.Join(targetRoot, relative)
		if entry.IsDir() {
			if filepath.Dir(relative) == "." {
				_, err := os.Stat(deletedSessionPath(userData, relative))
				if err == nil {
					return filepath.SkipDir
				}
				if !errors.Is(err, os.ErrNotExist) {
					return err
				}
			}
			if err := os.MkdirAll(target, 0o700); err != nil {
				errs = append(errs, err)
			}
			return nil
		}
		if !entry.Type().IsRegular() {
			return nil
		}
		if err := copyFileIfMissing(path, target); err != nil {
			errs = append(errs, err)
		}
		return nil
	})
	if err != nil {
		errs = append(errs, err)
	}
	return errors.Join(errs...)
}

func writeFileAtomic(path string, data []byte, perm os.FileMode) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	temp, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+"-tmp-*")
	if err != nil {
		return err
	}
	tempPath := temp.Name()
	removeTemp := true
	defer func() {
		if removeTemp {
			_ = os.Remove(tempPath)
		}
	}()
	if _, err := temp.Write(data); err != nil {
		_ = temp.Close()
		return err
	}
	if err := temp.Sync(); err != nil {
		_ = temp.Close()
		return err
	}
	if err := temp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tempPath, perm); err != nil {
		return err
	}
	if err := os.Rename(tempPath, path); err != nil {
		return err
	}
	removeTemp = false
	return nil
}
