"""Who may call the backend: only a caller with the secret of this start, only at an address of
this computer, and from a browser only the app's own page.

Everything happens under tmp_path. The last tests start real backends on ports of their own.
"""
import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from contextlib import contextmanager

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

import main as app_module
from core import journal
from tests.client import HEADERS, TOKEN, api_client

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAIN = os.path.join(BACKEND, 'main.py')
EVIL = 'https://evil.example'
PAGE = 'http://localhost:5173'
JSON = {'Content-Type': 'application/json'}


@pytest.fixture()
def moved(tmp_path, monkeypatch):
    """A run that moved a file and can be undone: something a stranger could change."""
    monkeypatch.setattr(app_module, '_config_path', str(tmp_path / 'config.json'))
    monkeypatch.setattr(app_module, '_recent_path', str(tmp_path / 'recent.json'))
    src, dst = tmp_path / 'a.pdf', tmp_path / 'out' / 'a.pdf'
    dst.parent.mkdir()
    dst.write_text('mine')
    run = journal.start(str(tmp_path / 'runs'), str(tmp_path), [
        {'src': str(src), 'dst': str(dst), 'category': 'documents'}])
    run.finish(0, 'moved')
    run.close()
    return dst


def stranger(**kwargs):
    return TestClient(app_module.app, base_url='http://127.0.0.1', **kwargs)


def refused(r, status, code):
    assert (r.status_code, r.json()['code']) == (status, code), r.text
    assert set(r.json()) == {'detail', 'code'} and TOKEN not in r.text


ROUTES = sorted((method, route.path.replace('{name}', 'image')) for route in app_module.app.routes
                if isinstance(route, APIRoute) for method in route.methods)


@pytest.mark.parametrize('method, path', ROUTES)
@pytest.mark.parametrize('headers', [
    {}, {'X-FrostSweep-Token': ''}, {'X-FrostSweep-Token': 'dev'},
    {'X-FrostSweep-Token': TOKEN[:-1]}, {'X-FrostSweep-Token': TOKEN + 'x'},
], ids=['none', 'empty', 'another', 'shorter', 'longer'])
def test_every_endpoint_but_health_needs_the_secret(moved, method, path, headers):
    r = stranger().request(method, path, headers=headers)
    if path == '/api/health':
        assert r.status_code == 200 and r.json()['status'] == 'ok'
    else:
        refused(r, 401, 'wrong_token')
    assert moved.read_text() == 'mine'


def test_the_secret_must_come_once_and_in_the_header():
    twice = [('X-FrostSweep-Token', TOKEN), ('X-FrostSweep-Token', 'other')]
    refused(stranger().get('/api/config', headers=twice), 401, 'wrong_token')
    refused(stranger().get(f'/api/config?token={TOKEN}'), 401, 'wrong_token')
    refused(stranger().get('/api/config', headers={'X-FrostSweep-Token': b'\xff\xfe'}),
            401, 'wrong_token')
    assert stranger().get('/api/config', headers=HEADERS).status_code == 200


@pytest.mark.parametrize('path', ['/docs', '/openapi.json', '/api/nothing-here', '/api/health/',
                                  '//api/health', '/api/health/../config', '/API/HEALTH'])
def test_no_other_path_is_open(path):
    refused(stranger(follow_redirects=False).get(path), 401, 'wrong_token')


def test_the_backend_never_redirects():
    """A redirect would name an address taken from the call, and carry the secret there."""
    for path in ('/api/config/', '/api/undo/', '/api/health/'):
        assert api_client(follow_redirects=False).get(path).status_code == 404


@pytest.mark.parametrize('host', [
    'evil.example', 'evil.example:19542', '127.0.0.1.evil.example', 'localhost.evil.example',
    '127.0.0.1@evil.example', 'localhost.', '0.0.0.0', '[::1]', '127.0.0.1:', '127.0.0.1:x', '',
])
def test_a_name_pointed_at_this_computer_is_refused(moved, host):
    """DNS rebinding: a page's own name leads to 127.0.0.1, so the browser calls it the page's own
    site and would show it the replies. Refused with the secret too, and for health."""
    for path in ('/api/undo', '/api/health'):
        refused(api_client().get(path, headers={'Host': host}), 403, 'wrong_host')
    refused(api_client().post('/api/undo', headers={'Host': host}), 403, 'wrong_host')
    assert moved.exists()


@pytest.mark.parametrize('host', ['127.0.0.1', 'localhost', '127.0.0.1:19542', 'LOCALHOST:5'])
def test_this_computer_is_answered_by_name_and_number(host):
    assert api_client().get('/api/config', headers={'Host': host}).status_code == 200


def test_a_call_with_no_host_or_two_is_refused():
    import anyio

    def ask(hosts):
        sent = []
        scope = {'type': 'http', 'method': 'GET', 'path': '/api/health', 'query_string': b'',
                 'headers': [(b'host', h) for h in hosts]}

        async def receive():
            return {'type': 'http.request', 'body': b'', 'more_body': False}

        async def send(message):
            sent.append(message)
        anyio.run(app_module.app, scope, receive, send)
        return sent[0]['status']
    assert ask([b'127.0.0.1']) == 200
    assert ask([]) == ask([b'127.0.0.1', b'evil.example']) == 403


# --- Other web pages ---

@pytest.fixture(params=['with the secret', 'development'])
def any_mode(request, monkeypatch):
    """The page's client, in the packaged app's mode and in development without a secret."""
    if request.param == 'development':
        monkeypatch.setattr(app_module, '_token', None)
        monkeypatch.setattr(app_module, '_development', True)
        return stranger()
    return api_client()


@pytest.mark.parametrize('origin', [EVIL, 'null', 'http://localhost:5173.evil.example',
                                    'http://localhost:3000', 'https://localhost:5173'])
def test_a_post_a_browser_sends_without_asking_does_nothing(moved, any_mode, origin):
    """A browser sends a POST like this from any page, and only hides the reply."""
    for kind in ('text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data'):
        r = any_mode.post('/api/undo', headers={'Origin': origin, 'Content-Type': kind})
        refused(r, 403, 'wrong_origin')
        assert 'access-control-allow-origin' not in r.headers
    assert moved.read_text() == 'mine'


def ask_first(client, origin, **headers):
    return client.options('/api/undo', headers={
        'Origin': origin, 'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,x-frostsweep-token', **headers})


@pytest.mark.parametrize('origin', [PAGE, 'file://'])
def test_the_question_a_browser_asks_first_needs_no_secret(origin):
    r = ask_first(stranger(), origin)
    assert r.status_code == 200
    assert r.headers['access-control-allow-origin'] == origin
    assert 'x-frostsweep-token' in r.headers['access-control-allow-headers'].lower()
    refused(ask_first(stranger(), EVIL), 403, 'wrong_origin')
    refused(ask_first(stranger(), origin, Host='evil.example'), 403, 'wrong_host')


def test_the_page_can_read_why_it_was_refused():
    r = stranger().get('/api/config', headers={'Origin': PAGE})
    refused(r, 401, 'wrong_token')
    assert r.headers['access-control-allow-origin'] == PAGE


def test_without_a_secret_and_outside_development_every_call_is_refused(moved, monkeypatch):
    monkeypatch.setattr(app_module, '_token', None)
    for headers in ({}, HEADERS, {'X-FrostSweep-Token': ''}, {'X-FrostSweep-Token': 'None'}):
        refused(stranger().get('/api/config', headers=headers), 401, 'wrong_token')
        refused(stranger().post('/api/undo', headers=headers), 401, 'wrong_token')
    assert moved.exists()


def test_a_secret_counts_in_development_too(monkeypatch):
    monkeypatch.setattr(app_module, '_development', True)
    refused(stranger().get('/api/config'), 401, 'wrong_token')


def test_a_websocket_is_closed():
    with pytest.raises(WebSocketDisconnect):
        with api_client().websocket_connect('/api/config'):
            pass


# --- Real processes ---

def start(args, secret, frozen=False, **popen):
    env = {k: v for k, v in os.environ.items() if k != 'FROSTSWEEP_TOKEN'}
    if secret is not None:
        env['FROSTSWEEP_TOKEN'] = secret
    command = [sys.executable, MAIN, *args]
    if frozen:
        code = (f"import runpy, sys; sys.frozen = True; sys.path.insert(0, {BACKEND!r}); "
                f"sys.argv = ['main.py', *{args!r}]; runpy.run_path({MAIN!r}, run_name='__main__')")
        command = [sys.executable, '-c', code]
    return subprocess.Popen(command, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            text=True, encoding='utf-8', errors='replace', **popen)


def call(port, path, method='GET', body=None, **headers):
    request = urllib.request.Request(
        f'http://127.0.0.1:{port}{path}', method=method,
        data=None if body is None else json.dumps(body).encode(), headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=10) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


@contextmanager
def backend(tmp_path, secret, *extra, frozen=False):
    """A running backend: its port, and what it printed once it has ended."""
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    printed = []
    proc = start(['--port', str(port), '--config-dir', str(tmp_path / 'state'), *extra],
                 secret, frozen)
    try:
        for _ in range(300):
            try:
                call(port, '/api/health')
                break
            except OSError:
                assert proc.poll() is None, proc.stdout.read()
                time.sleep(0.1)
        yield port, printed
    finally:
        proc.kill()
        printed.append(proc.communicate()[0])


@pytest.mark.parametrize('frozen', [False, True], ids=['source', 'packaged'])
def test_a_backend_started_with_a_secret_wants_it_and_never_shows_it(tmp_path, frozen):
    secret = 'f00d' * 16
    with backend(tmp_path, secret, frozen=frozen) as (port, printed):
        assert call(port, '/api/config')[0] == 401
        assert call(port, '/api/config', **{'X-FrostSweep-Token': 'f00d'})[0] == 401
        given = {'X-FrostSweep-Token': secret}
        assert call(port, '/api/config', **given)[0] == 200
        status, body = call(port, '/api/preview', 'POST', {'folder': 5}, **JSON, **given)
        assert status == 422 and secret not in json.dumps(body)
    assert 'Uvicorn running' in printed[0]  # what it prints is there, and holds no secret
    assert '/api/' not in printed[0]  # nor any call: the address of a search says what for
    assert secret not in printed[0] and 'Development mode' not in printed[0]
    for path in (tmp_path / 'state').rglob('*'):
        assert path.is_dir() or secret.encode() not in path.read_bytes()


def test_nothing_the_backend_starts_inherits_the_secret():
    code = ("import os, subprocess, sys, main; print('FROSTSWEEP_TOKEN' in os.environ); "
            "print(subprocess.run([sys.executable, '-c', "
            "'import os; print(\"FROSTSWEEP_TOKEN\" in os.environ)'], "
            "capture_output=True, text=True).stdout)")
    r = subprocess.run([sys.executable, '-c', code], cwd=BACKEND, capture_output=True, text=True,
                       env={**os.environ, 'FROSTSWEEP_TOKEN': 'secret'}, timeout=60)
    assert r.stdout.split() == ['False', 'False'], r.stderr


@pytest.mark.parametrize('secret', [None, ''])
def test_a_packaged_backend_does_not_start_without_a_secret(tmp_path, secret):
    proc = start(['--port', '0', '--config-dir', str(tmp_path / 'state')], secret, frozen=True)
    printed = proc.communicate(timeout=60)[0]
    assert proc.returncode == 2 and 'FROSTSWEEP_TOKEN is required' in printed
    assert not (tmp_path / 'state').exists()


@pytest.mark.parametrize('frozen, extra', [(False, ()), (True, ('--dev',))],
                         ids=['source', 'packaged with --dev'])
def test_development_mode_serves_the_page_in_a_browser(tmp_path, frozen, extra):
    """The page at localhost:5173 with a backend started by hand, which has no secret to give."""
    with backend(tmp_path, None, *extra, frozen=frozen) as (port, printed):
        if not frozen:
            status, body = call(port, '/api/config', Origin=PAGE)
            assert status == 200 and 'categories' in body
        assert call(port, '/api/config')[0] == 200
        assert call(port, '/api/undo', 'POST', Origin=EVIL)[0] == 403
        assert call(port, '/api/config', Host='evil.example')[0] == 403
    assert 'Development mode' in printed[0]
