"""The one job this backend does at a time, how far it is, and Stop.

Moving, putting back, looking for copies and making a plan are jobs. A second job is refused at
once instead of waiting, so a caller always knows where it stands. The one exception is a plan
that is being made: it changes nothing and can be made again, so it stops for whatever is asked
next. Undo, above all, must not wait for a large folder that nobody wants to see any more.

The work itself gets a Watch. It says through it which file it is at, and asks whether it was
told to stop. A job that only looks stops wherever it is (check). A job that moves files asks
between files (stopping), so it never leaves one half done.
"""

from __future__ import annotations

import threading
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any, Literal

# preview: making a plan, also as a dry run. organize: moving files, and in one step also making
# the plan for it. undo: putting back. duplicates: looking for copies.
Kind = Literal['preview', 'organize', 'undo', 'duplicates']


class JobBusy(Exception):
    """Another job is running. kind says which."""

    def __init__(self, kind: Kind) -> None:
        super().__init__(kind)
        self.kind: Kind = kind


class Stopped(Exception):
    """A job that only looks was told to stop, or a plan made way for another job. It has no
    result."""


class Watch:
    """What work reports to and asks. This one is for work nobody watches: it is never told to
    stop."""

    def at(self, current: int, total: int | None, file: str) -> None:
        """The work is at this file, the current-th it came to, of total if that is known."""

    def look(self, file: str) -> None:
        """The work looks at this file again, which it has counted already, as a plan does after
        the scan. Raises Stopped, as check does."""
        self.check()

    def stopping(self) -> bool:
        return False

    def check(self) -> None:
        """Raise Stopped if the work was told to stop. Only where nothing has been changed."""
        if self.stopping():
            raise Stopped()


UNWATCHED = Watch()


class LookingFirst(Watch):
    """A run in one step, while it still makes its plan. Its job is one that moves files, so a count
    of compared files with their total would read as files that moved. The count of the files that
    were looked at stays instead, with no total."""

    def __init__(self, job: Watch) -> None:
        self._job = job

    def at(self, current: int, total: int | None, file: str) -> None:
        if total is None:
            self._job.at(current, total, file)
        else:
            self._job.look(file)

    def look(self, file: str) -> None:
        self._job.look(file)

    def stopping(self) -> bool:
        return self._job.stopping()


class Job(Watch):
    """A running job. One thread works and others look, so where it is is one tuple, replaced
    whole: nobody sees the count of one file with the name of another, and no lock is needed
    for each file."""

    def __init__(self, kind: Kind) -> None:
        self.id = uuid.uuid4().hex
        self.kind: Kind = kind
        self._at: tuple[int, int | None, str | None] = (0, None, None)
        self._stop = threading.Event()

    def at(self, current: int, total: int | None, file: str) -> None:
        self._at = (current, total, file)

    def look(self, file: str) -> None:
        self._at = (*self._at[:2], file)
        self.check()

    def stopping(self) -> bool:
        return self._stop.is_set()

    def stop(self) -> None:
        self._stop.set()

    def status(self) -> dict[str, Any]:
        current, total, file = self._at
        if file is not None:
            # A name on disk can hold half a character, which JSON sent as UTF-8 cannot.
            file = file.encode('utf-8', 'replace').decode('utf-8')
        return {'running': True, 'id': self.id, 'kind': self.kind, 'current': current,
                'total': total, 'file': file, 'cancelled': self.stopping()}


# As after a job, so a caller never takes an old count for a new one.
_IDLE: dict[str, Any] = {'running': False, 'id': None, 'kind': None, 'current': 0,
                         'total': None, 'file': None, 'cancelled': False}


class JobSlot:
    """Room for one job. Its lock is held only to look at or change the slot, never while a job
    works, so asking and stopping always answer at once."""

    def __init__(self) -> None:
        self._changed = threading.Condition()
        self._job: Job | None = None
        self._newest_plan = 0  # goes up with each job that a plan makes way for
        self._next: Kind | None = None  # a job that waits for the plan being made to end
        self._closed = False  # this backend is ending

    @contextmanager
    def run(self, kind: Kind, plan_wait: float = 0) -> Iterator[Job]:
        """Hold the slot for a job. Raises JobBusy when another job has it, or waits for it.

        A preview that has the slot is told to stop, and this waits up to plan_wait seconds for
        it to end. Only a preview gives way while it waits: when anything else is asked for
        meanwhile, it raises Stopped.
        """
        with self._changed:
            if self._next is not None:
                raise JobBusy(self._next)
            self._end_plan(kind, plan_wait)
            if self._job is not None:
                raise JobBusy(self._job.kind)
            job = self._job = Job(kind)
            if self._closed:
                job.stop()  # it asks before its first file, so it changes nothing
        try:
            yield job
        finally:
            with self._changed:
                self._job = None
                self._changed.notify_all()

    def _end_plan(self, kind: Kind, wait: float) -> None:
        """Stop the plan being made, if there is one, for a job of this kind. Call with the lock
        held. It is free while this waits."""
        # A preview that waits here sees this and gives way, also when the plan it waited for has
        # just ended and this job comes first.
        self._newest_plan += 1
        mine = self._newest_plan
        self._changed.notify_all()
        if self._job is None or self._job.kind != 'preview':
            return
        # A job that is no preview is next for certain: until it has the slot or gives up, all
        # others are refused, so no newer plan can take the slot before it.
        if kind != 'preview':
            self._next = kind
        deadline = time.monotonic() + wait
        try:
            while self._job is not None and self._job.kind == 'preview':
                self._job.stop()
                left = deadline - time.monotonic()
                if left <= 0:
                    return  # it does not answer, such as on a drive that hangs: then it is busy
                self._changed.wait(left)
                if mine != self._newest_plan:
                    raise Stopped()
        finally:
            if kind != 'preview':
                self._next = None

    def kind(self) -> Kind | None:
        """What is running now, or None."""
        with self._changed:
            return None if self._job is None else self._job.kind

    def status(self) -> dict[str, Any]:
        with self._changed:
            return dict(_IDLE) if self._job is None else self._job.status()

    def cancel(self, job_id: str) -> bool:
        """Tell the job with this id to stop. False if it is not running any more: a Stop that
        comes late must never stop the job after it."""
        with self._changed:
            if self._job is None or self._job.id != job_id:
                return False
            self._job.stop()
            return True

    def close(self) -> None:
        """Tell the job that is running to stop, and any that comes after it, for good."""
        with self._changed:
            self._closed = True
            if self._job is not None:
                self._job.stop()
