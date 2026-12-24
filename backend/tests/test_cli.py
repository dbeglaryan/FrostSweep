"""The backend as Electron starts it: a separate process with --port and --config-dir."""

import json
import os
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


def test_a_frozen_backend_refuses_to_run_without_a_config_dir():
    code = f"import runpy, sys; sys.frozen = True; sys.argv = ['main.py']; runpy.run_path({MAIN!r}, run_name='__main__')"
    result = subprocess.run(
        [sys.executable, '-c', code], cwd=os.path.dirname(MAIN), capture_output=True, text=True, timeout=30,
    )
    assert result.returncode == 2
    assert '--config-dir is required' in result.stderr
