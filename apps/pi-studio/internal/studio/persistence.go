package studio

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"log"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const storedSessionVersion = 1

type storedSession struct {
	Version int         `json:"version"`
	Info    SessionInfo `json:"info"`
}

type restoredSession struct {
	id         string
	info       SessionInfo
	sessionDir string
}

func (s *Service) restoreSessions() {
	if s.userData == "" {
		return
	}
	roots := []string{filepath.Join(s.userData, "sessions")}

	restored := []restoredSession{}
	seen := map[string]struct{}{}
	var maxSequence int64
	for _, root := range roots {
		directories, err := os.ReadDir(root)
		if err != nil {
			continue
		}
		for _, directory := range directories {
			if !directory.IsDir() {
				continue
			}
			id := directory.Name()
			if !validSessionID(id) {
				continue
			}
			if _, exists := seen[id]; exists {
				continue
			}
			sessionDir := filepath.Join(root, id)
			info, err := readStoredSession(filepath.Join(sessionDir, "session.json"))
			if err != nil {
				log.Printf("read session info: %v", err)
				continue
			}
			if info.ID == "" {
				info.ID = id
			}
			if info.ID != id {
				log.Printf("read session info: session id mismatch in %s", id)
				continue
			}
			if sequence := lastEventSequence(filepath.Join(sessionDir, "events.jsonl")); sequence > maxSequence {
				maxSequence = sequence
			}
			seen[id] = struct{}{}
			restored = append(restored, restoredSession{
				id:         id,
				info:       info,
				sessionDir: sessionDir,
			})
		}
	}
	s.sequence = maxSequence

	authPath, err := s.authPath()
	if err != nil {
		authPath = canonicalAuthPath(s.userData)
	}

	sort.Slice(restored, func(a, b int) bool {
		if restored[a].info.CreatedAt == restored[b].info.CreatedAt {
			return restored[a].id < restored[b].id
		}
		return restored[a].info.CreatedAt < restored[b].info.CreatedAt
	})
	for _, item := range restored {
		changed, interrupted := normalizeRestoredSession(&item.info)
		agentDir := filepath.Join(item.sessionDir, "agent")
		sessionFile := findSessionFile(filepath.Join(agentDir, "sessions"))
		if !item.info.HasUserMessages && sessionFile == "" {
			continue
		}
		state := &sessionState{
			info:        item.info,
			sessionDir:  item.sessionDir,
			agentDir:    agentDir,
			authPath:    authPath,
			sessionFile: sessionFile,
		}
		if changed {
			if err := s.writeSessionInfoLocked(state); err != nil {
				log.Printf("write session info: %v", err)
			}
		}
		s.sessions[item.id] = state
		s.order = append(s.order, item.id)
		if interrupted {
			s.recordEvent(item.id, "error", "session_interrupted", map[string]any{
				"message": item.info.LastError,
			})
		}
	}
}

func normalizeRestoredSession(info *SessionInfo) (changed, interrupted bool) {
	if len(info.Tools) == 0 {
		info.Tools = defaultSessionTools()
	} else if normalized, err := normalizeAgentTools(info.Tools); err == nil {
		info.Tools = normalized
	}
	switch info.State {
	case SessionStarting, SessionBusy, SessionStopping:
		info.State = SessionError
		info.LastError = "应用退出时本轮运行中断"
		return true, true
	case SessionRunning, SessionError:
		return false, false
	default:
		info.State = SessionRunning
		return true, false
	}
}

func findSessionFile(dir string) string {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return ""
	}
	var newest string
	var newestTime time.Time
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".jsonl") {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		if newest == "" || info.ModTime().After(newestTime) {
			newest = filepath.Join(dir, entry.Name())
			newestTime = info.ModTime()
		}
	}
	return newest
}

func readStoredSession(path string) (SessionInfo, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return SessionInfo{}, err
	}
	var stored storedSession
	if err := json.Unmarshal(data, &stored); err != nil {
		return SessionInfo{}, err
	}
	return stored.Info, nil
}

func (s *Service) writeSessionInfoLocked(state *sessionState) error {
	path := s.sessionInfoPathForState(state)
	if path == "" {
		return errors.New("session storage is unavailable")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(storedSession{Version: storedSessionVersion, Info: state.info}, "", "  ")
	if err != nil {
		return err
	}
	temporary := path + ".tmp"
	if err := os.WriteFile(temporary, data, 0o600); err != nil {
		return err
	}
	if err := os.Rename(temporary, path); err != nil {
		_ = os.Remove(temporary)
		return err
	}
	return nil
}

func (s *Service) appendEventLocked(state *sessionState, event SessionEvent) error {
	path := s.eventLogPathForState(state)
	if path == "" {
		return errors.New("session event storage is unavailable")
	}
	if state.eventFile == nil {
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			return err
		}
		file, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
		if err != nil {
			return err
		}
		state.eventFile = file
	}
	line, err := json.Marshal(event)
	if err != nil {
		return err
	}
	line = append(line, '\n')
	written, err := state.eventFile.Write(line)
	if err == nil && written != len(line) {
		err = io.ErrShortWrite
	}
	if err != nil {
		_ = state.eventFile.Close()
		state.eventFile = nil
	}
	return err
}

func (s *Service) closeEventLog(sessionID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.sessions[sessionID]
	if state == nil || state.eventFile == nil {
		return
	}
	_ = state.eventFile.Close()
	state.eventFile = nil
}

func (s *Service) loadEventsLocked(sessionID string) []SessionEvent {
	if s.eventsLoaded[sessionID] {
		return s.events[sessionID]
	}
	path := s.eventLogPath(sessionID)
	if state := s.sessions[sessionID]; state != nil {
		path = s.eventLogPathForState(state)
	}
	items := readEventLog(path, sessionID)
	s.events[sessionID] = items
	s.eventsLoaded[sessionID] = true
	return items
}

func readEventLog(path, sessionID string) []SessionEvent {
	if path == "" {
		return nil
	}
	file, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer file.Close()

	items := []SessionEvent{}
	reader := bufio.NewReaderSize(file, 64*1024)
	for {
		line, readErr := reader.ReadBytes('\n')
		line = bytes.TrimSpace(line)
		if len(line) > 0 {
			var event SessionEvent
			if err := json.Unmarshal(line, &event); err == nil && event.SessionID == sessionID {
				items = append(items, event)
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return items
		}
	}
	return items
}

func lastEventSequence(path string) int64 {
	file, err := os.Open(path)
	if err != nil {
		return 0
	}
	defer file.Close()
	stat, err := file.Stat()
	if err != nil || stat.Size() == 0 {
		return 0
	}

	readSize := min(stat.Size(), int64(1024*1024))
	if _, err := file.Seek(-readSize, io.SeekEnd); err != nil {
		return scanLastEventSequence(path)
	}
	data, err := io.ReadAll(file)
	if err != nil {
		return scanLastEventSequence(path)
	}
	text := strings.TrimRight(string(data), "\r\n")
	candidate := text
	if index := strings.LastIndexByte(text, '\n'); index >= 0 {
		candidate = text[index+1:]
	}
	if sequence := parseEventSequence(candidate); sequence > 0 {
		return sequence
	}
	return scanLastEventSequence(path)
}

func scanLastEventSequence(path string) int64 {
	file, err := os.Open(path)
	if err != nil {
		return 0
	}
	defer file.Close()
	var sequence int64
	reader := bufio.NewReaderSize(file, 64*1024)
	for {
		line, readErr := reader.ReadBytes('\n')
		if value := parseEventSequence(string(bytes.TrimSpace(line))); value > sequence {
			sequence = value
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			break
		}
	}
	return sequence
}

func parseEventSequence(line string) int64 {
	if line == "" {
		return 0
	}
	var event struct {
		Sequence int64 `json:"sequence"`
	}
	if err := json.Unmarshal([]byte(line), &event); err != nil {
		return 0
	}
	return event.Sequence
}

func (s *Service) sessionInfoPathForState(state *sessionState) string {
	if state == nil {
		return ""
	}
	if state.sessionDir != "" {
		return filepath.Join(state.sessionDir, "session.json")
	}
	return s.sessionInfoPath(state.info.ID)
}

func (s *Service) eventLogPathForState(state *sessionState) string {
	if state == nil {
		return ""
	}
	if state.sessionDir != "" {
		return filepath.Join(state.sessionDir, "events.jsonl")
	}
	return s.eventLogPath(state.info.ID)
}

func (s *Service) sessionInfoPath(sessionID string) string {
	if !validSessionID(sessionID) || s.userData == "" {
		return ""
	}
	return filepath.Join(s.userData, "sessions", sessionID, "session.json")
}

func (s *Service) eventLogPath(sessionID string) string {
	if !validSessionID(sessionID) || s.userData == "" {
		return ""
	}
	return filepath.Join(s.userData, "sessions", sessionID, "events.jsonl")
}

func validSessionID(sessionID string) bool {
	if len(sessionID) < 3 || len(sessionID) > 64 {
		return false
	}
	for _, character := range sessionID {
		if character >= 'a' && character <= 'z' || character >= 'A' && character <= 'Z' || character >= '0' && character <= '9' || character == '-' || character == '_' {
			continue
		}
		return false
	}
	return true
}

func copyForkEvents(events []SessionEvent, targetSessionID string, input ForkSessionInput) ([]SessionEvent, error) {
	end := len(events)
	if input.EntryID != "" || input.MessageTimestamp != 0 {
		pivot := findForkPivot(events, input)
		if pivot < 0 {
			return nil, errors.New("找不到要分叉的回复")
		}
		message := piAssistantMessage(events[pivot])
		if message == nil {
			return nil, errors.New("分叉目标不是 Assistant 回复")
		}
		if stopReason, _ := message["stopReason"].(string); stopReason == "toolUse" || stopReason == "error" {
			return nil, errors.New("只能从成功完成的最终回复分叉")
		}
		if errorMessage, _ := message["errorMessage"].(string); errorMessage != "" {
			return nil, errors.New("只能从成功完成的最终回复分叉")
		}
		end = -1
		for index := pivot + 1; index < len(events); index++ {
			if events[index].Kind == "user" && events[index].Name == "prompt" {
				break
			}
			if successfulPromptDone(events[index]) {
				end = index + 1
				break
			}
		}
		if end < 0 {
			return nil, errors.New("找不到这条回复完成时的运行边界")
		}
	}
	copied := make([]SessionEvent, end)
	for index, event := range events[:end] {
		event.SessionID = targetSessionID
		copied[index] = event
	}
	return copied, nil
}

func findForkPivot(events []SessionEvent, input ForkSessionInput) int {
	if input.EntryID != "" {
		for index, event := range events {
			if event.Kind != "host" || event.Name != "message_persisted" {
				continue
			}
			data, ok := event.Data.(map[string]any)
			if !ok {
				continue
			}
			if entryID, _ := data["entryId"].(string); entryID != input.EntryID {
				continue
			}
			timestamp := input.MessageTimestamp
			if timestamp == 0 {
				if value, ok := integerJSONValue(data["timestamp"]); ok {
					timestamp = value
				}
			}
			for messageIndex := index - 1; messageIndex >= 0; messageIndex-- {
				if timestamp != 0 {
					if piAssistantMessageTimestamp(events[messageIndex]) == timestamp {
						return messageIndex
					}
					continue
				}
				if piAssistantMessage(events[messageIndex]) != nil {
					return messageIndex
				}
			}
			return -1
		}
	}
	if input.MessageTimestamp != 0 {
		for index, event := range events {
			if piAssistantMessageTimestamp(event) == input.MessageTimestamp {
				return index
			}
		}
	}
	return -1
}

func piAssistantMessage(event SessionEvent) map[string]any {
	if event.Kind != "pi" || event.Name != "message_end" {
		return nil
	}
	data, ok := event.Data.(map[string]any)
	if !ok {
		return nil
	}
	message, ok := data["message"].(map[string]any)
	if !ok {
		return nil
	}
	if role, _ := message["role"].(string); role != "assistant" {
		return nil
	}
	return message
}

func piAssistantMessageTimestamp(event SessionEvent) int64 {
	message := piAssistantMessage(event)
	if message == nil {
		return 0
	}
	value, ok := integerJSONValue(message["timestamp"])
	if !ok {
		return 0
	}
	return value
}

func integerJSONValue(value any) (int64, bool) {
	switch typed := value.(type) {
	case float64:
		if math.Trunc(typed) != typed || typed > math.MaxInt64 || typed < math.MinInt64 {
			return 0, false
		}
		return int64(typed), true
	case int64:
		return typed, true
	case int:
		return int64(typed), true
	case json.Number:
		parsed, err := typed.Int64()
		return parsed, err == nil
	default:
		return 0, false
	}
}

func successfulPromptDone(event SessionEvent) bool {
	if event.Kind != "host" || event.Name != "prompt_done" {
		return false
	}
	data, ok := event.Data.(map[string]any)
	if !ok {
		return false
	}
	success, _ := data["success"].(bool)
	return success
}

func writeForkEventLog(path string, events []SessionEvent) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	var data bytes.Buffer
	for _, event := range events {
		line, err := json.Marshal(event)
		if err != nil {
			return err
		}
		data.Write(line)
		data.WriteByte('\n')
	}
	temporary := path + ".tmp"
	if err := os.WriteFile(temporary, data.Bytes(), 0o600); err != nil {
		return err
	}
	if err := os.Rename(temporary, path); err != nil {
		_ = os.Remove(temporary)
		return err
	}
	return nil
}
