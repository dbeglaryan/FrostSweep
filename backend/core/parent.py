"""Ends this backend when the app that started it is gone.

The desktop shell stops its backend when it closes. When it crashes or is killed it cannot, and on
macOS and Linux nothing else would: the backend would stay, with nobody to stop it. So the shell
passes its own process number, and this looks once a second whether that process is still there. A
backend started by hand, or by a script, is told no number and never ends by itself.
"""

from __future__ import annotations

import os
import sys
import time
from collections.abc import Callable

from .jobs import JobSlot

CHECK_SECONDS = 1.0
# How long the server may take to end by itself once no job moves files. Work that only looks can
# hang for good, such as on a network drive that does not answer.
END_SECONDS = 10.0


if sys.platform == 'win32':
    import ctypes
    from ctypes import wintypes

    _SYNCHRONIZE = 0x00100000  # the right to ask whether a process has ended, and no other
    _NO_SUCH_PROCESS = 87  # ERROR_INVALID_PARAMETER, which is what a number nobody has gives

    _kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
    _kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    _kernel32.OpenProcess.restype = wintypes.HANDLE
    _kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    _kernel32.WaitForSingleObject.restype = wintypes.DWORD

    class Parent:
        """The process with this number. It is kept open, so no later one is taken for it."""

        def __init__(self, pid: int) -> None:
            self._handle = _kernel32.OpenProcess(_SYNCHRONIZE, False, pid)
            self._never_there = not self._handle and ctypes.get_last_error() == _NO_SUCH_PROCESS

        def gone(self) -> bool:
            """True only when it is certain."""
            if not self._handle:
                return self._never_there
            return bool(_kernel32.WaitForSingleObject(self._handle, 0) == 0)
else:
    class Parent:
        """The process with this number."""

        def __init__(self, pid: int) -> None:
            self._pid = pid
            # Not when a helper started this for the app, such as a script around Python: the
            # helper may end while the app lives on.
            self._direct = pid != 1 and os.getppid() == pid

        def gone(self) -> bool:
            """True only when it is certain."""
            if self._direct and os.getppid() != self._pid:
                # Another process took this one over, which happens at once. It need not be number
                # 1: on Linux a desktop session has one of its own for that.
                return True
            try:
                os.kill(self._pid, 0)  # signal 0 is never sent. It only asks
            except ProcessLookupError:
                return True
            except OSError:
                pass  # it is there, and not ours to signal
            return False


def end_with(parent: Parent, jobs: JobSlot, stop_server: Callable[[], None]) -> None:
    """Wait until parent is gone, then end this process. Runs in a thread of its own.

    A run or an Undo finishes the file in hand and its record first, however long that takes, as
    after Stop. Nothing else changes files, so nothing else is waited for longer than END_SECONDS.

    It says nothing in the log. The app read the log, and with another process still at that end of
    a full pipe, writing a line would wait for good.
    """
    while not parent.gone():
        time.sleep(CHECK_SECONDS)
    jobs.close()
    stop_server()  # it answers the calls it has and ends the process, usually at once
    deadline: float | None = None
    while deadline is None or time.monotonic() < deadline:
        if jobs.kind() in ('organize', 'undo'):
            deadline = None
        elif deadline is None:
            deadline = time.monotonic() + END_SECONDS
        time.sleep(0.1)
    os._exit(1)
