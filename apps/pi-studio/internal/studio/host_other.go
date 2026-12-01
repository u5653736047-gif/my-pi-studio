//go:build !windows

package studio

import "os/exec"

func hideHostWindow(cmd *exec.Cmd) {
}
