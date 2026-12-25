"""The backend as Electron starts it: a separate process with --port and --config-dir."""

import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.request
from contextlib import contextmanager

from tests.client import HEADERS, TOKEN

MAIN = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'main.py')


def _call(port, path, body=None):
    request = urllib.request.Request(
        f'http://127.0.0.1:{port}{path}',
        data=None if body is None else json.dumps(body).encode(),
        headers={'Content-Type': 'application/json', **HEADERS},
    )
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.load(response)


@contextmanager
def _backend(config_dir):
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    proc = subprocess.Popen(
        [sys.executable, MAIN, '--port', str(port), '--config-dir', str(config_dir)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        env={**os.environ, 'FROSTSWEEP_TOKEN': TOKEN},
    )
    try:
        for _ in range(100):
            try:
                _call(port, '/api/health')
                break
            except OSError:
                assert proc.poll() is None, 'backend exited'
                time.sleep(0.2)
        yield port
    finally:
        proc.kill()
        proc.wait()


def test_settings_survive_a_restart_when_the_folder_did_not_exist(tmp_path):
    config_dir = tmp_path / 'new' / 'FrostSweep'
    with _backend(config_dir) as port:
        _call(port, '/api/categories', {'name': 'models', 'extensions': ['.stl'], 'destination': str(tmp_path)})
    assert (config_dir / 'frostsweep_config.json').is_file()
    with _backend(config_dir) as port:
        assert 'models' in _call(port, '/api/config')['categories']


def test_on_port_0_the_backend_says_which_port_it_has(tmp_path):
    """The desktop shell waits for this line, so that it tells the secret to this process only."""
    proc = subprocess.Popen(
        [sys.executable, MAIN, '--port', '0', '--config-dir', str(tmp_path)],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
        env={**os.environ, 'FROSTSWEEP_TOKEN': TOKEN},
    )
    try:
        said = re.fullmatch(r'FrostSweep listens on port (\d+)\n', proc.stdout.readline())
        assert said
        assert 'categories' in _call(int(said[1]), '/api/config')  # it answers there already
    finally:
        proc.kill()
        proc.communicate()


def test_what_a_person_searches_for_is_not_printed(tmp_path):
    """The desktop shell prints what the backend prints, and a desktop system can keep that."""
    printed = tmp_path / 'printed.txt'
    with open(printed, 'wb') as out:
        proc = subprocess.Popen(
            [sys.executable, MAIN, '--port', '0', '--config-dir', str(tmp_path / 'settings')],
            stdout=subprocess.PIPE, stderr=out, text=True, env={**os.environ, 'FROSTSWEEP_TOKEN': TOKEN},
        )
        try:
            port = int(proc.stdout.readline().split()[-1])
            assert _call(port, '/api/history?query=needle')['total'] == 0
        finally:
            proc.kill()
            rest, _ = proc.communicate()
    assert 'needle' not in rest and 'needle' not in printed.read_text()


def test_a_backend_whose_port_is_taken_ends_and_names_no_port(tmp_path):
    with socket.socket() as other:
        other.bind(('127.0.0.1', 0))
        other.listen()
        result = subprocess.run(
            [sys.executable, MAIN, '--port', str(other.getsockname()[1]), '--config-dir', str(tmp_path)],
            capture_output=True, text=True, timeout=60, env={**os.environ, 'FROSTSWEEP_TOKEN': TOKEN},
        )
    assert result.returncode != 0
    assert 'listens on port' not in result.stdout


def test_a_frozen_backend_refuses_to_run_without_a_config_dir():
    code = f"import runpy, sys; sys.frozen = True; sys.argv = ['main.py']; runpy.run_path({MAIN!r}, run_name='__main__')"
    result = subprocess.run(
        [sys.executable, '-c', code], cwd=os.path.dirname(MAIN), capture_output=True, text=True, timeout=30,
    )
    assert result.returncode == 2
    assert '--config-dir is required' in result.stderr
