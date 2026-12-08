package studio

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type wireMessage struct {
	Type       string          `json:"type"`
	ID         string          `json:"id"`
	SessionID  string          `json:"sessionId,omitempty"`
	Success    *bool           `json:"success"`
	Data       json.RawMessage `json:"data,omitempty"`
	Error      string          `json:"error,omitempty"`
	Name       string          `json:"name,omitempty"`
	Event      map[string]any  `json:"event,omitempty"`
	LoginID    string          `json:"loginId,omitempty"`
	PromptID   string          `json:"promptId,omitempty"`
	ProviderID string          `json:"providerId,omitempty"`
	Prompt     json.RawMessage `json:"prompt,omitempty"`
	Raw        string          `json:"-"`
}

type hostProcess struct {
	cmd        *exec.Cmd
	stdin      io.WriteCloser
	stderrFile *os.File

	mu         sync.Mutex
	pending    map[string]chan wireMessage
	exitErr    error
	exited     bool
	writeMu    sync.Mutex
	shutdownMu sync.Mutex
	done       chan struct{}
	scanDone   chan struct{}
	onMessage  func(wireMessage)
	onExit     func(*hostProcess, error)
}

func startHostProcess(program, projectPath, stderrPath string, extraEnv []string, onMessage func(wireMessage), onExit func(*hostProcess, error)) (*hostProcess, error) {
	if err := os.MkdirAll(filepath.Dir(stderrPath), 0o755); err != nil {
		return nil, err
	}
	stderrFile, err := os.OpenFile(stderrPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		return nil, err
	}

	cmd := exec.Command(program)
	cmd.Dir = projectPath
	cmd.Env = hostProcessEnvironment(extraEnv)
	cmd.Stderr = stderrFile
	hideHostWindow(cmd)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stderrFile.Close()
		return nil, err
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		_ = stderrFile.Close()
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		_ = stderrFile.Close()
		return nil, err
	}

	hp := &hostProcess{
		cmd:        cmd,
		stdin:      stdin,
		stderrFile: stderrFile,
		pending:    map[string]chan wireMessage{},
		done:       make(chan struct{}),
		scanDone:   make(chan struct{}),
		onMessage:  onMessage,
		onExit:     onExit,
	}

	go func() {
		hp.scanStdout(stdout)
		close(hp.scanDone)
	}()
	go hp.wait()
	return hp, nil
}

func hostProcessEnvironment(extraEnv []string) []string {
	environment := os.Environ()
	for _, item := range extraEnv {
		key, _, _ := strings.Cut(item, "=")
		if key == "" {
			continue
		}
		kept := environment[:0]
		for _, existing := range environment {
			existingKey, _, _ := strings.Cut(existing, "=")
			if strings.EqualFold(existingKey, key) {
				continue
			}
			kept = append(kept, existing)
		}
		environment = append(kept, item)
	}
	return environment
}

func (hp *hostProcess) scanStdout(stdout io.Reader) {
	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 64*1024), 16*1024*1024)
	for scanner.Scan() {
		raw := scanner.Text()
		var message wireMessage
		if err := json.Unmarshal([]byte(raw), &message); err != nil {
			message = wireMessage{Type: "invalid", Error: err.Error(), Raw: raw}
		}
		message.Raw = raw
		if message.Type == "response" && message.ID != "" {
			hp.mu.Lock()
			ch, ok := hp.pending[message.ID]
			delete(hp.pending, message.ID)
			hp.mu.Unlock()
			if ok {
				ch <- message
				continue
			}
		}
		if hp.onMessage != nil {
			hp.onMessage(message)
		}
	}
	if err := scanner.Err(); err != nil && hp.onMessage != nil {
		hp.onMessage(wireMessage{Type: "invalid", Error: err.Error()})
	}
}

func (hp *hostProcess) wait() {
	err := hp.cmd.Wait()
	<-hp.scanDone
	hp.mu.Lock()
	hp.exitErr = err
	hp.exited = true
	hp.mu.Unlock()
	_ = hp.stderrFile.Close()
	if hp.onExit != nil {
		hp.onExit(hp, err)
	}
	close(hp.done)
}

func (hp *hostProcess) call(ctx context.Context, command map[string]any) (wireMessage, error) {
	id, _ := command["id"].(string)
	if id == "" {
		return wireMessage{}, errors.New("host command requires id")
	}

	ch := make(chan wireMessage, 1)
	hp.mu.Lock()
	if hp.exited {
		err := hp.exitErr
		hp.mu.Unlock()
		if err == nil {
			return wireMessage{}, errors.New("host process exited")
		}
		return wireMessage{}, fmt.Errorf("host process exited: %w", err)
	}
	hp.pending[id] = ch
	hp.mu.Unlock()

	data, err := json.Marshal(command)
	if err != nil {
		hp.removePending(id)
		return wireMessage{}, err
	}
	data = append(data, '\n')

	hp.writeMu.Lock()
	_, err = hp.stdin.Write(data)
	hp.writeMu.Unlock()
	if err != nil {
		hp.removePending(id)
		return wireMessage{}, err
	}

	select {
	case message := <-ch:
		return message, nil
	case <-ctx.Done():
		hp.removePending(id)
		return wireMessage{}, ctx.Err()
	case <-hp.done:
		hp.removePending(id)
		hp.mu.Lock()
		err := hp.exitErr
		hp.mu.Unlock()
		if err == nil {
			err = errors.New("host process exited")
		}
		return wireMessage{}, err
	}
}

func (hp *hostProcess) removePending(id string) {
	hp.mu.Lock()
	delete(hp.pending, id)
	hp.mu.Unlock()
}

func (hp *hostProcess) exitedState() bool {
	hp.mu.Lock()
	defer hp.mu.Unlock()
	return hp.exited
}

func (hp *hostProcess) shutdown(timeout time.Duration) error {
	hp.shutdownMu.Lock()
	defer hp.shutdownMu.Unlock()

	select {
	case <-hp.done:
		return nil
	default:
	}

	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	_, err := hp.call(ctx, map[string]any{
		"id":   fmt.Sprintf("shutdown-%d", time.Now().UnixNano()),
		"type": "shutdown",
	})
	if err != nil {
		hp.kill()
		return err
	}

	timer := time.NewTimer(2 * time.Second)
	defer timer.Stop()
	select {
	case <-hp.done:
		return nil
	case <-timer.C:
		hp.kill()
		return errors.New("host process did not exit after shutdown")
	}
}

func (hp *hostProcess) kill() {
	_ = hp.stdin.Close()
	if hp.cmd.Process != nil {
		_ = hp.cmd.Process.Kill()
	}
}
