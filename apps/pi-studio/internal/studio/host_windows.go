//go:build windows

package studio

import (
	"os/exec"
	"syscall"
)

const createNoWindow = 0x08000000

func hideHostWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: createNoWindow,
	}
}
