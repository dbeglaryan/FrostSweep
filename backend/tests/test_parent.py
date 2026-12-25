"""A backend ends when the app that started it is gone, and not before.

With real processes: a stand-in for the app starts main.py as the desktop shell does, and is
killed. No system tells the backend about that here, also not Windows, where Electron itself would
end it.
"""
import contextlib
import json
import os
import queue
import re
import signal
import subprocess
import sys
import threading
import time

import pytest

from core import journal
from core.jobs import JobSlot
from core.parent import Parent
from tests.client import HEADERS, TOKEN
from tests.test_file_safety import _Server

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Starts the backend with its output in a pipe, as the shell does, so that the pipe breaks when this
# is killed. It says the backend's process number and passes on what the backend says. The backend
# also gets the error output of this, as its input, which it never uses: the test sees that output
# end only when neither of the two is left. With a folder, it asks for a run and never hears the end.
# With hold, another process keeps the backend's output open, and nobody reads it until it is full.
APP = """
import json, os, re, subprocess, sys, threading, urllib.request
command, folder, headers, hold = json.loads(sys.argv[1])
command = [str(os.getpid()) if part == 'MY PID' else part for part in command]
backend = subprocess.Popen(command, stdin=sys.stderr, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
print('pid', backend.pid, flush=True)
def run(port):
    urllib.request.urlopen(urllib.request.Request(
        f'http://127.0.0.1:{port}/api/organize', json.dumps({'folder': folder}).encode(),
        {'Content-Type': 'application/json', **headers}), timeout=300).read()
for line in backend.stdout:
    print(line, end='', flush=True)
    said = re.match(r'FrostSweep listens on port (\\d+)', line)
    if said and folder:
        threading.Thread(target=run, args=(said[1],), daemon=True).start()
    if said and hold:
        holder = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'], stdin=backend.stdout,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        print('holder', holder.pid, flush=True)
        try:
            while True:
                urllib.request.urlopen(f'http://127.0.0.1:{said[1]}/api/health', timeout=3).read()
        except OSError:
            print('full', flush=True)
        holder.wait()
"""

# main.py, with moves that take a moment each.
SLOW = """
import runpy, sys, time
sys.path.insert(0, {backend!r})
from core import organizer
real = organizer.safe_move
def slow(*args):
    time.sleep(0.02)
    real(*args)
organizer.safe_move = slow
sys.argv = [{main!r}, *sys.argv[1:]]
runpy.run_path({main!r}, run_name='__main__')
"""


class _App:
    """The stand-in for the app, and the backend it started."""

    def __init__(self, state, *options, program=(os.path.join(BACKEND, 'main.py'),), folder=None,
                 hold=False):
        command = [sys.executable, *program, '--port', '0', '--config-dir', str(state), *options]
        self.proc = subprocess.Popen(
            [sys.executable, '-c', APP, json.dumps([command, folder and str(folder), HEADERS, hold])],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            env={**os.environ, 'FROSTSWEEP_TOKEN': TOKEN})
        self.lines = queue.Queue()
        self.all_gone = threading.Event()
        threading.Thread(target=self._read, daemon=True).start()
        threading.Thread(target=self._wait_for_the_end, daemon=True).start()
        self.backend = int(self._line(r'pid (\d+)'))

    def is_up(self):
        self._line(r'FrostSweep listens on port (\d+)')
        return self

    def _read(self):
        for line in self.proc.stdout:
            self.lines.put(line)

    def _wait_for_the_end(self):
        self.proc.stderr.read()
        self.all_gone.set()

    def _line(self, pattern):
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            found = re.match(pattern, self.lines.get(timeout=60))
            if found:
                return found[found.lastindex or 0]
        raise AssertionError(f'never said: {pattern}')

    def kill(self):
        """As a crash: nothing of the app runs any more."""
        self.proc.kill()
        self.proc.wait()

    def clean_up(self):
        self.kill()
        if not self.all_gone.wait(0.5):  # so the number still is the backend's
            with contextlib.suppress(ProcessLookupError):
                os.kill(self.backend, signal.SIGTERM if os.name == 'nt' else signal.SIGKILL)
        self.all_gone.wait(30)
        self.proc.stdout.close()


@pytest.fixture()
def start(tmp_path):
    """Starts an app and its backend, and leaves neither behind."""
    apps = []

    def started(*options, **more):
        apps.append(_App(tmp_path / 'state', *options, **more))
        return apps[-1].is_up()
    yield started
    for app in apps:
        app.clean_up()


def test_the_backend_ends_when_the_app_is_killed(start):
    app = start('--parent-pid', 'MY PID')
    assert not app.all_gone.wait(3), 'it ended while the app lives'
    app.kill()
    assert app.all_gone.wait(30), 'the backend was left behind'


def test_a_backend_that_was_told_no_parent_stays(start):
    """As one started by hand, or by a script that ends."""
    app = start()
    app.kill()
    assert not app.all_gone.wait(3)


def test_a_backend_ends_when_its_app_was_gone_before_it_looked(start):
    """The number of a process that has ended, as when the app dies while the backend starts."""
    gone = subprocess.Popen([sys.executable, '-c', ''])
    gone.wait()  # it is kept in a variable, so that Windows gives its number to no other process
    app = start('--parent-pid', str(gone.pid))
    assert app.all_gone.wait(30)


def test_a_backend_whose_output_nobody_reads_ends_too(start):
    """Another process can keep the output open when the app is gone, so writing to it never fails
    and never ends."""
    quick = """
import runpy, sys
sys.path.insert(0, {backend!r})
import uvicorn
from core import parent
parent.END_SECONDS = 1.0
config = uvicorn.Config  # a line for each call, which fills the output here
uvicorn.Config = lambda *args, **options: config(*args, **{{**options, 'access_log': True}})
sys.argv = [{main!r}, *sys.argv[1:]]
runpy.run_path({main!r}, run_name='__main__')
""".format(backend=BACKEND, main=os.path.join(BACKEND, 'main.py'))
    app = start('--parent-pid', 'MY PID', program=('-c', quick), hold=True)
    holder = int(app._line(r'holder (\d+)'))
    try:
        app._line('full')
        assert not app.all_gone.is_set()
        app.kill()
        assert app.all_gone.wait(20), 'the backend was left behind'
    finally:
        with contextlib.suppress(OSError):  # it ends by itself after a while
            os.kill(holder, signal.SIGTERM)


def test_a_run_whose_app_is_killed_finishes_its_file_and_its_record(start, tmp_path):
    src, out, state = tmp_path / 'src', tmp_path / 'out', tmp_path / 'state'
    src.mkdir()
    state.mkdir()
    (state / 'frostsweep_config.json').write_text(json.dumps({
        'documents': ['.pdf'], 'documents_location': str(out),
        'other_files': [], 'other_files_location': str(tmp_path / 'other')}))
    count = 1000  # at least 20 seconds of moves
    for n in range(count):
        (src / f'{n}.pdf').write_text(f'this is {n}')
    slow = SLOW.format(backend=BACKEND, main=os.path.join(BACKEND, 'main.py'))
    app = start('--parent-pid', 'MY PID', program=('-c', slow), folder=src)
    deadline = time.monotonic() + 60
    while not out.exists() or len(os.listdir(out)) < 10:
        assert time.monotonic() < deadline
        time.sleep(0.01)
    app.kill()
    assert app.all_gone.wait(30), 'the backend was left behind'

    moved = os.listdir(out)
    assert 0 < len(moved) < count, 'it did not stop between two files'
    assert sorted([*moved, *os.listdir(src)]) == sorted(f'{n}.pdf' for n in range(count))
    # The record is finished: a run that was cut off has no counts, and leaves its files planned.
    [record] = (state / 'runs').glob('*.jsonl')
    run = journal._load(str(record))
    assert run._tally == journal.Tally(len(moved), 0, 0, count - len(moved))
    assert {i['s'] for i in run.items.values()} == {'moved', 'failed'}
    # And the next backend puts every file back.
    server = _Server(state)
    try:
        assert server.call('POST', '/api/undo')['success'] == len(moved)
    finally:
        server.kill()
    assert {p.name: p.read_text() for p in src.iterdir()} == {
        f'{n}.pdf': f'this is {n}' for n in range(count)}


def test_a_process_is_gone_only_once_it_has_ended():
    child = subprocess.Popen([sys.executable, '-c', 'input()'], stdin=subprocess.PIPE)
    try:
        seen = Parent(child.pid)
        assert not seen.gone() and not seen.gone()
        assert not Parent(os.getppid()).gone()
    finally:
        child.communicate(b'\n')
    assert seen.gone()


@pytest.mark.skipif(os.name == 'nt', reason='Windows keeps the process open instead')
def test_a_helper_that_ends_is_not_the_app(monkeypatch):
    """A script around Python can start the backend and end, while the app lives on."""
    app = subprocess.Popen([sys.executable, '-c', 'input()'], stdin=subprocess.PIPE)
    try:
        seen = Parent(app.pid)  # not the process that started this one
        monkeypatch.setattr(os, 'getppid', lambda: 1)  # the helper ended
        assert not seen.gone()
    finally:
        app.communicate(b'\n')
    assert seen.gone()


@pytest.mark.skipif(os.name == 'nt', reason='Windows keeps the process open instead')
def test_an_app_whose_end_nobody_noticed_is_gone(monkeypatch):
    """Its number stays in use until whatever started it asks how it ended. This process then
    belongs to another one, which is not always number 1."""
    app = os.getppid()
    seen = Parent(app)
    assert not seen.gone()
    monkeypatch.setattr(os, 'getppid', lambda: app + 1)
    assert seen.gone()


def test_a_number_that_is_no_process_is_refused(tmp_path):
    result = subprocess.run(
        [sys.executable, os.path.join(BACKEND, 'main.py'), '--config-dir', str(tmp_path),
         '--parent-pid', '0'], capture_output=True, text=True, timeout=60)
    assert result.returncode == 2 and '--parent-pid' in result.stderr


def test_after_the_app_is_gone_no_job_begins():
    jobs = JobSlot()
    with jobs.run('organize') as running:
        assert not running.stopping()
        jobs.close()
        assert running.stopping()
    with jobs.run('undo') as later:
        assert later.stopping()
