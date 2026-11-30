#!/usr/bin/env python3
"""
PTY Bridge for CodeLab Interactive Development Environment.
Allocates a real pseudo-terminal (PTY) and proxies I/O to/from child processes
(e.g., docker exec -it ... bash), handling terminal window resize sequences.
"""

import fcntl
import os
import pty
import select
import signal
import struct
import sys
import termios

RESIZE_PREFIX = b"\x1b[8;"


def set_winsize(fd: int, rows: int, cols: int):
    try:
        winsize = struct.pack("HHHH", rows, cols, 0, 0)
        fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)
    except Exception:
        pass


def main():
    if len(sys.argv) < 2:
        sys.stderr.write("Usage: pty.py [args...]\n")
        sys.exit(1)

    cmd = sys.argv[1:]
    initial_cols = int(os.environ.get("COLUMNS", "80"))
    initial_rows = int(os.environ.get("LINES", "24"))

    master, slave = pty.openpty()
    set_winsize(master, initial_rows, initial_cols)

    pid = os.fork()
    if pid == 0:
        # Child process: attach to slave PTY as controlling terminal
        os.close(master)
        os.setsid()
        try:
            fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
        except Exception:
            pass

        os.dup2(slave, 0)
        os.dup2(slave, 1)
        os.dup2(slave, 2)
        if slave > 2:
            os.close(slave)

        os.environ["TERM"] = "xterm-256color"
        try:
            os.execvp(cmd[0], cmd)
        except Exception as e:
            sys.stderr.write(f"Failed to exec {cmd[0]}: {e}\n")
            sys.exit(127)

    # Parent process
    os.close(slave)

    # Handle child death
    def sigchld_handler(signum, frame):
        pass

    signal.signal(signal.SIGCHLD, sigchld_handler)

    stdin_fd = sys.stdin.fileno()
    stdout_fd = sys.stdout.fileno()

    # Set non-blocking on master
    try:
        fl = fcntl.fcntl(master, fcntl.F_GETFL)
        fcntl.fcntl(master, fcntl.F_SETFL, fl | os.O_NONBLOCK)
    except Exception:
        pass

    buffer = b""

    try:
        while True:
            # Check if child process is still alive
            child_pid, status = os.waitpid(pid, os.WNOHANG)
            if child_pid == pid:
                # Flush remaining bytes from master
                try:
                    while True:
                        data = os.read(master, 4096)
                        if not data:
                            break
                        os.write(stdout_fd, data)
                except Exception:
                    pass
                exit_code = os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else (status >> 8)
                sys.exit(exit_code)

            r, _, _ = select.select([stdin_fd, master], [], [], 0.05)

            if stdin_fd in r:
                try:
                    chunk = os.read(stdin_fd, 4096)
                    if not chunk:
                        break
                    # Intercept window resize sequence: \x1b[8;<rows>;<cols>t
                    if RESIZE_PREFIX in chunk:
                        parts = chunk.split(RESIZE_PREFIX)
                        if parts[0]:
                            os.write(master, parts[0])
                        for part in parts[1:]:
                            idx = part.find(b"t")
                            if idx != -1:
                                spec = part[:idx].decode("ascii", errors="ignore")
                                remainder = part[idx + 1 :]
                                if ";" in spec:
                                    r_str, c_str = spec.split(";", 1)
                                    try:
                                        r_val = int(r_str)
                                        c_val = int(c_str)
                                        set_winsize(master, r_val, c_val)
                                    except ValueError:
                                        pass
                                if remainder:
                                    os.write(master, remainder)
                            else:
                                os.write(master, RESIZE_PREFIX + part)
                    else:
                        os.write(master, chunk)
                except (OSError, EOFError):
                    break

            if master in r:
                try:
                    chunk = os.read(master, 4096)
                    if not chunk:
                        break
                    os.write(stdout_fd, chunk)
                except BlockingIOError:
                    pass
                except (OSError, EOFError):
                    break
    finally:
        try:
            os.close(master)
        except Exception:
            pass
        try:
            os.kill(pid, signal.SIGTERM)
            os.waitpid(pid, 0)
        except Exception:
            pass


if __name__ == "__main__":
    main()
