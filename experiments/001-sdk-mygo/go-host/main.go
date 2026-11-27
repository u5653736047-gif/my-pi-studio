package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"
)

type wireMessage struct {
	Type    string          `json:"type"`
	ID      string          `json:"id,omitempty"`
	Success *bool           `json:"success,omitempty"`
	Data    json.RawMessage `json:"data,omitempty"`
	Error   string          `json:"error,omitempty"`
	Name    string          `json:"name,omitempty"`
	Event   map[string]any  `json:"event,omitempty"`
}

type hostLine struct {
	message wireMessage
	raw     string
	err     error
}

type hostProcess struct {
	name       string
	cmd        *exec.Cmd
	stdin      io.WriteCloser
	lines      chan hostLine
	wait       chan error
	stderrPath string
}

type incoming struct {
	host string
	line hostLine
}

type sessionState struct {
	name           string
	hp             *hostProcess
	workspace      string
	responses      map[string]wireMessage
	eventCounts    map[string]int
	protocolErrors []string
	runtime        string
	sawTextDelta   bool
	sawToolStart   bool
	sawToolEnd     bool
	sawSettled     bool
	startedAt      time.Time
	promptDone     bool
	promptSuccess  bool
	promptDoneAt   time.Time
	exited         bool
	exitErr        error
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintf(os.Stderr, "技术试验失败: %v\n", err)
		os.Exit(1)
	}
}

func run() error {
	mode := flag.String("mode", "dev", "host runtime mode: dev or exe")
	hostPath := flag.String("host", "", "override the SDK host executable path")
	flag.Parse()

	_, sourceFile, _, ok := runtime.Caller(0)
	if !ok {
		return errors.New("cannot locate source file")
	}
	goHostDir := filepath.Dir(sourceFile)
	experimentRoot := filepath.Dir(goHostDir)
	repoRoot := filepath.Dir(filepath.Dir(experimentRoot))
	tmpRoot := filepath.Join(experimentRoot, "tmp")

	workspaceA := filepath.Join(tmpRoot, "工作区 A")
	workspaceB := filepath.Join(tmpRoot, "工作区 B", "嵌套 (目录)")
	agentDirA := filepath.Join(tmpRoot, "代理配置 A")
	agentDirB := filepath.Join(tmpRoot, "代理配置 B")

	if err := prepareWorkspace(workspaceA); err != nil {
		return err
	}
	if err := prepareWorkspace(workspaceB); err != nil {
		return err
	}
	if err := os.MkdirAll(agentDirA, 0o755); err != nil {
		return err
	}
	if err := os.MkdirAll(agentDirB, 0o755); err != nil {
		return err
	}

	program, args, err := hostCommand(*mode, repoRoot, experimentRoot)
	if err != nil {
		return err
	}
	if *hostPath != "" {
		program, err = filepath.Abs(*hostPath)
		if err != nil {
			return err
		}
		args = nil
		if _, err := os.Stat(program); err != nil {
			return fmt.Errorf("host executable not found at %s", program)
		}
	}

	hostA, err := startHost("会话 A", program, args, workspaceA, filepath.Join(tmpRoot, "host-a-stderr.log"))
	if err != nil {
		return err
	}
	hostB, err := startHost("会话 B", program, args, workspaceB, filepath.Join(tmpRoot, "host-b-stderr.log"))
	if err != nil {
		_ = hostA.cmd.Process.Kill()
		return err
	}

	states := []*sessionState{
		newSessionState("会话 A", hostA, workspaceA),
		newSessionState("会话 B", hostB, workspaceB),
	}

	inbox := make(chan incoming, 512)
	for _, state := range states {
		go forwardLines(state, inbox)
	}

	for _, state := range states {
		scriptedText := fmt.Sprintf("%s 的中文路径 SDK 试验完成。", state.name)
		commands := []map[string]any{
			{"id": state.name + "-ping", "type": "ping"},
			{
				"id":              state.name + "-create",
				"type":            "create",
				"cwd":             state.workspace,
				"agentDir":        map[string]string{"会话 A": agentDirA, "会话 B": agentDirB}[state.name],
				"scriptedText":    scriptedText,
				"tokensPerSecond": 30,
			},
			{
				"id":      state.name + "-prompt",
				"type":    "prompt",
				"message": "请查看当前目录，然后给出测试回复。",
			},
		}
		for _, command := range commands {
			if err := sendCommand(state.hp, command); err != nil {
				return fmt.Errorf("send command to %s: %w", state.name, err)
			}
		}
	}

	if err := waitForPromptDone(states, inbox, 30*time.Second); err != nil {
		killRunning(states)
		return err
	}

	for _, state := range states {
		if err := sendCommand(state.hp, map[string]any{"id": state.name + "-shutdown", "type": "shutdown"}); err != nil {
			return fmt.Errorf("send shutdown to %s: %w", state.name, err)
		}
	}

	if err := waitForExit(states, inbox, 10*time.Second); err != nil {
		killRunning(states)
		return err
	}

	problems := validateStates(states)
	printSummary(states)
	if len(problems) > 0 {
		return errors.New(strings.Join(problems, "\n"))
	}

	fmt.Println("技术试验通过。")
	return nil
}

func prepareWorkspace(path string) error {
	if err := os.MkdirAll(filepath.Join(path, "src"), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(path, "说明.txt"), []byte("这是 Pi Studio 的中文路径测试文件。\n"), 0o644); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(path, "src", "main.txt"), []byte("workspace fixture\n"), 0o644)
}

func hostCommand(mode, repoRoot, experimentRoot string) (string, []string, error) {
	switch mode {
	case "dev":
		program := filepath.Join(repoRoot, ".tools", "bun", "bun.exe")
		script := filepath.Join(experimentRoot, "sdk-host", "src", "host.ts")
		if _, err := os.Stat(program); err != nil {
			return "", nil, fmt.Errorf("bun not found at %s", program)
		}
		if _, err := os.Stat(script); err != nil {
			return "", nil, fmt.Errorf("host script not found at %s", script)
		}
		return program, []string{script}, nil
	case "exe":
		program := filepath.Join(experimentRoot, "sdk-host", "dist", "pi-sdk-host.exe")
		if _, err := os.Stat(program); err != nil {
			return "", nil, fmt.Errorf("compiled host not found at %s", program)
		}
		return program, nil, nil
	default:
		return "", nil, fmt.Errorf("unknown mode %q", mode)
	}
}

func startHost(name, program string, args []string, workspace, stderrPath string) (*hostProcess, error) {
	stderrFile, err := os.OpenFile(stderrPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return nil, err
	}

	cmd := exec.Command(program, args...)
	cmd.Dir = workspace
	cmd.Stderr = stderrFile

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
		name:       name,
		cmd:        cmd,
		stdin:      stdin,
		lines:      make(chan hostLine, 256),
		wait:       make(chan error, 1),
		stderrPath: stderrPath,
	}

	go func() {
		defer close(hp.lines)
		scanner := bufio.NewScanner(stdout)
		scanner.Buffer(make([]byte, 64*1024), 16*1024*1024)
		for scanner.Scan() {
			raw := scanner.Text()
			var message wireMessage
			err := json.Unmarshal([]byte(raw), &message)
			hp.lines <- hostLine{message: message, raw: raw, err: err}
		}
		if err := scanner.Err(); err != nil {
			hp.lines <- hostLine{err: err}
		}
	}()

	go func() {
		hp.wait <- cmd.Wait()
		_ = stderrFile.Close()
		close(hp.wait)
	}()

	return hp, nil
}

func forwardLines(state *sessionState, inbox chan<- incoming) {
	for line := range state.hp.lines {
		inbox <- incoming{host: state.name, line: line}
	}
}

func sendCommand(hp *hostProcess, command map[string]any) error {
	data, err := json.Marshal(command)
	if err != nil {
		return err
	}
	data = append(data, '\n')
	_, err = hp.stdin.Write(data)
	return err
}

func newSessionState(name string, hp *hostProcess, workspace string) *sessionState {
	return &sessionState{
		name:        name,
		hp:          hp,
		workspace:   workspace,
		responses:   map[string]wireMessage{},
		eventCounts: map[string]int{},
	}
}

func waitForPromptDone(states []*sessionState, inbox chan incoming, timeout time.Duration) error {
	return pumpMessages(states, inbox, timeout, func() bool {
		for _, state := range states {
			if !state.promptDone {
				return false
			}
		}
		return true
	})
}

func waitForExit(states []*sessionState, inbox chan incoming, timeout time.Duration) error {
	return pumpMessages(states, inbox, timeout, func() bool {
		for _, state := range states {
			if !state.exited {
				return false
			}
			if _, ok := state.responses[state.name+"-shutdown"]; !ok {
				return false
			}
		}
		return true
	})
}

func pumpMessages(states []*sessionState, inbox chan incoming, timeout time.Duration, done func() bool) error {
	timer := time.NewTimer(timeout)
	defer timer.Stop()

	waitA := states[0].hp.wait
	waitB := states[1].hp.wait

	for !done() {
		select {
		case item := <-inbox:
			state := findState(states, item.host)
			if state != nil {
				applyMessage(state, item.line)
			}
		case err := <-waitA:
			markExit(states[0], err)
			waitA = nil
		case err := <-waitB:
			markExit(states[1], err)
			waitB = nil
		case <-timer.C:
			return fmt.Errorf("timeout after %s", timeout)
		}
	}
	return nil
}

func findState(states []*sessionState, name string) *sessionState {
	for _, state := range states {
		if state.name == name {
			return state
		}
	}
	return nil
}

func markExit(state *sessionState, err error) {
	state.exited = true
	state.exitErr = err
}

func applyMessage(state *sessionState, line hostLine) {
	if line.err != nil {
		state.protocolErrors = append(state.protocolErrors, fmt.Sprintf("invalid host output: %v: %s", line.err, line.raw))
		return
	}

	message := line.message
	switch message.Type {
	case "response":
		state.responses[message.ID] = message
		if strings.HasSuffix(message.ID, "-ping") && message.Success != nil && *message.Success {
			if runtimeValue := dataString(message.Data, "runtime"); runtimeValue != "" {
				state.runtime = runtimeValue
			}
		}
	case "event":
		eventType, _ := message.Event["type"].(string)
		state.eventCounts[eventType]++
		switch eventType {
		case "agent_start":
			if state.startedAt.IsZero() {
				state.startedAt = time.Now()
			}
		case "message_update":
			if nestedEventType(message.Event, "assistantMessageEvent") == "text_delta" {
				state.sawTextDelta = true
			}
		case "tool_execution_start":
			state.sawToolStart = true
		case "tool_execution_end":
			state.sawToolEnd = true
		case "agent_settled":
			state.sawSettled = true
		}
	case "host_event":
		if message.Name == "prompt_done" {
			state.promptDone = true
			state.promptDoneAt = time.Now()
			state.promptSuccess = dataBool(message.Data, "success")
		}
		if message.Name == "ready" && state.runtime == "" {
			state.runtime = dataString(message.Data, "runtime")
		}
	default:
		state.protocolErrors = append(state.protocolErrors, "unknown host message type: "+message.Type)
	}
}

func nestedEventType(event map[string]any, key string) string {
	nested, ok := event[key].(map[string]any)
	if !ok {
		return ""
	}
	value, _ := nested["type"].(string)
	return value
}

func dataMap(raw json.RawMessage) map[string]any {
	if len(raw) == 0 {
		return nil
	}
	var value map[string]any
	if err := json.Unmarshal(raw, &value); err != nil {
		return nil
	}
	return value
}

func dataString(raw json.RawMessage, key string) string {
	value, _ := dataMap(raw)[key].(string)
	return value
}

func dataBool(raw json.RawMessage, key string) bool {
	value, _ := dataMap(raw)[key].(bool)
	return value
}

func killRunning(states []*sessionState) {
	for _, state := range states {
		if !state.exited && state.hp.cmd.Process != nil {
			_ = state.hp.cmd.Process.Kill()
		}
	}
}

func validateStates(states []*sessionState) []string {
	problems := []string{}
	for _, state := range states {
		for _, commandName := range []string{"ping", "create", "prompt", "shutdown"} {
			id := state.name + "-" + commandName
			response, ok := state.responses[id]
			if !ok {
				problems = append(problems, fmt.Sprintf("%s missing response %s", state.name, id))
				continue
			}
			if response.Success == nil || !*response.Success {
				problems = append(problems, fmt.Sprintf("%s command %s failed: %s", state.name, commandName, response.Error))
			}
		}
		if state.runtime != "bun" {
			problems = append(problems, fmt.Sprintf("%s runtime is %q, not bun", state.name, state.runtime))
		}
		if !state.promptSuccess {
			problems = append(problems, state.name+" prompt did not finish successfully")
		}
		if !state.sawTextDelta {
			problems = append(problems, state.name+" did not stream text_delta")
		}
		if !state.sawToolStart {
			problems = append(problems, state.name+" did not emit tool_execution_start")
		}
		if !state.sawToolEnd {
			problems = append(problems, state.name+" did not emit tool_execution_end")
		}
		if !state.sawSettled {
			problems = append(problems, state.name+" did not emit agent_settled")
		}
		if state.exitErr != nil {
			problems = append(problems, fmt.Sprintf("%s exited with error: %v", state.name, state.exitErr))
		}
		for _, protocolError := range state.protocolErrors {
			problems = append(problems, state.name+" "+protocolError)
		}
	}

	if len(states) == 2 {
		a := states[0]
		b := states[1]
		if a.startedAt.IsZero() || b.startedAt.IsZero() || a.promptDoneAt.IsZero() || b.promptDoneAt.IsZero() {
			problems = append(problems, "missing concurrency timing data")
		} else if !(a.startedAt.Before(b.promptDoneAt) && b.startedAt.Before(a.promptDoneAt)) {
			problems = append(problems, "sessions did not overlap in time")
		}
	}
	return problems
}

func printSummary(states []*sessionState) {
	for _, state := range states {
		fmt.Printf("%s\n", state.name)
		fmt.Printf("  cwd: %s\n", state.workspace)
		fmt.Printf("  runtime: %s\n", state.runtime)
		fmt.Printf("  events: %s\n", formatEventCounts(state.eventCounts))
		fmt.Printf("  stderr: %s\n", state.hp.stderrPath)
	}
	if len(states) == 2 {
		fmt.Printf("  concurrency overlap: %v\n", states[0].startedAt.Before(states[1].promptDoneAt) && states[1].startedAt.Before(states[0].promptDoneAt))
	}
}

func formatEventCounts(counts map[string]int) string {
	keys := make([]string, 0, len(counts))
	for key := range counts {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, key := range keys {
		parts = append(parts, fmt.Sprintf("%s=%d", key, counts[key]))
	}
	return strings.Join(parts, ", ")
}
