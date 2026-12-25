"""The settings file is written whole or not at all, a save that fails says so, and the user's own
rules are never replaced because their file was damaged or could not be read."""
import errno
import json
import os
import runpy
import stat

import pytest

import main as app_module
from core import config as cfg
from tests.client import api_client


@pytest.fixture()
def app(tmp_path, monkeypatch):
    """An app with saved settings, and their file."""
    path = tmp_path / 'frostsweep_config.json'
    path.write_text(json.dumps(rules(tmp_path)))
    for name, value in {
        '_config_path': str(path), '_recent_path': str(tmp_path / 'recent_folders.json'),
        '_app_config': rules(tmp_path), '_recent_folders': [], '_plan': None,
        '_settings_warning': None, '_settings_unread': False,
        '_defaults_were_shown': False,
    }.items():
        monkeypatch.setattr(app_module, name, value)
    return api_client(), path


def rules(tmp_path):
    return {'taxes': ['.pdf'], 'taxes_location': str(tmp_path / 'Taxes'),
            'other_files': [], 'other_files_location': str(tmp_path / 'Other')}


CHANGES = {
    'save': ('PUT', '/api/config', {'categories': [{'name': 'notes', 'extensions': ['.md']}]}),
    'add': ('POST', '/api/categories', {'name': 'notes', 'extensions': ['.md']}),
    'delete': ('DELETE', '/api/categories/taxes', None),
}


def change(client, how):
    method, url, body = CHANGES[how]
    return client.request(method, url, json=body)


def refused(reply):
    assert (reply.status_code, reply.json()['code']) == (500, 'settings_not_saved'), reply.text
    return reply.json()


def disk_full(number=errno.ENOSPC):
    def fail(*args, **kwargs):
        raise OSError(number, os.strerror(number))
    return fail


# --- Saving ---

@pytest.mark.parametrize('how', CHANGES)
def test_a_save_that_fails_says_so_and_changes_nothing(app, monkeypatch, how):
    client, path = app
    before, text = client.get('/api/config').json(), path.read_bytes()
    app_module._plan = plan = object()
    monkeypatch.setattr(cfg.os, 'fsync', disk_full())  # after the text was written
    assert refused(change(client, how))['cause'] == 'no_space'
    assert client.get('/api/config').json() == before
    assert app_module._plan is plan, 'the plan was made with the rules that still hold'
    assert path.read_bytes() == text
    assert sorted(p.name for p in path.parent.iterdir()) == [path.name], 'half a file was left'


@pytest.mark.parametrize('how', CHANGES)
def test_a_settings_file_that_may_not_be_written_stays_as_it_is(app, how):
    client, path = app
    before, text = client.get('/api/config').json(), path.read_bytes()
    os.chmod(path, stat.S_IREAD)
    try:
        if os.access(path, os.W_OK):
            pytest.skip('this account may write to a read-only file')
        assert refused(change(client, how))['cause'] == 'no_permission'
        assert client.get('/api/config').json() == before and path.read_bytes() == text
    finally:
        os.chmod(path, stat.S_IREAD | stat.S_IWRITE)
    assert change(client, how).status_code == 200


def test_the_recent_folders_are_written_whole_too(tmp_path, monkeypatch):
    path = tmp_path / 'recent.json'
    cfg.save_recent_folder(str(path), '/a', [])
    with monkeypatch.context() as m:
        m.setattr(cfg.os, 'fsync', disk_full())
        assert cfg.save_recent_folder(str(path), '/b', ['/a']) == ['/b', '/a']  # only logged
    assert cfg.load_recent_folders(str(path)) == ['/a']
    assert os.listdir(tmp_path) == ['recent.json']


def test_recent_folders_that_are_no_text_do_not_stop_the_start(tmp_path):
    path = tmp_path / 'recent.json'
    path.write_bytes(b'\xff\xfe\x81\x8d')
    assert cfg.load_recent_folders(str(path)) == []


def test_a_file_another_program_reads_for_a_moment_is_still_saved(tmp_path, monkeypatch):
    path = tmp_path / 'settings.json'
    path.write_text('old')
    tries, real = [], os.replace

    def held_at_first(*args):
        tries.append(args)
        if len(tries) < 3:
            raise PermissionError(errno.EACCES, 'in use')
        real(*args)
    monkeypatch.setattr(cfg.os, 'replace', held_at_first)
    monkeypatch.setattr(cfg.time, 'sleep', lambda seconds: None)
    if os.name == 'nt':
        cfg.write_whole(str(path), 'new')
        assert path.read_text() == 'new'
    else:  # there it means that this account may not
        with pytest.raises(PermissionError):
            cfg.write_whole(str(path), 'new')
        assert path.read_text() == 'old'


@pytest.mark.skipif(os.name == 'nt', reason='making a link needs a right on Windows')
def test_settings_behind_a_link_are_saved_behind_it(tmp_path):
    kept = tmp_path / 'elsewhere.json'
    kept.write_text('old')
    os.chmod(kept, 0o600)
    (tmp_path / 'settings.json').symlink_to(kept)
    cfg.write_whole(str(tmp_path / 'settings.json'), 'new')
    assert (tmp_path / 'settings.json').is_symlink() and kept.read_text() == 'new'
    assert stat.S_IMODE(kept.stat().st_mode) == 0o600


# --- A file that is damaged ---

DAMAGED = {
    'cut in half': lambda text: text[:len(text) // 2],
    'empty': lambda text: b'',
    'no text': lambda text: b'\x81\x8d\xff\x00' + text,
    'a list': lambda text: b'[1, 2]',
    'without categories': lambda text: b'{"taxes": "pdf"}',
}


@pytest.mark.parametrize('how', DAMAGED)
def test_a_damaged_file_is_kept_and_the_settings_say_so(app, how):
    client, path = app
    damaged = DAMAGED[how](path.read_bytes())
    path.write_bytes(damaged)
    app_module._read_settings()
    app_module._save_first_rules()

    reply = client.get('/api/config').json()
    assert 'documents' in reply['categories'] and 'taxes' not in reply['categories']
    [warning] = reply['warnings']
    assert (warning['code'], warning['extension'], warning['categories']) == ('settings_damaged', '', [])
    [kept] = path.parent.glob('*.damaged-*')
    assert kept.name in warning['detail']
    for how in CHANGES:
        change(client, how)
    assert kept.read_bytes() == damaged
    assert 'notes' in cfg.load_config(str(path))


def test_two_damaged_files_are_both_kept(tmp_path):
    path = tmp_path / 'settings.json'
    kept = set()
    for text in ('one', 'two', 'three'):  # within one second
        path.write_text(text)
        kept.add(cfg.keep_damaged(str(path)))
    assert len(kept) == 3 and len(os.listdir(tmp_path)) == 3


def test_a_damaged_file_that_cannot_be_kept_is_not_replaced(app, monkeypatch):
    client, path = app
    path.write_text('{"half')
    monkeypatch.setattr(cfg.os, 'rename', disk_full(errno.EACCES))
    app_module._read_settings()
    assert [w['code'] for w in client.get('/api/config').json()['warnings']] == ['settings_unreadable']
    refused(change(client, 'add'))
    assert path.read_text() == '{"half'


@pytest.mark.parametrize('text', [None, '{}'], ids=['no file', 'emptied by hand'])
def test_no_rules_at_all_are_no_damage(app, text):
    client, path = app
    path.unlink()
    if text is not None:
        path.write_text(text)
    app_module._read_settings()
    reply = client.get('/api/config').json()
    assert 'documents' in reply['categories'] and reply['warnings'] == []
    assert list(path.parent.glob('*.damaged-*')) == []


def test_the_start_keeps_a_damaged_file_and_waits_for_one_in_use(tmp_path, monkeypatch):
    """As main.py starts, up to where the server would run."""
    import uvicorn
    path = tmp_path / 'frostsweep_config.json'
    path.write_text('{"half')
    monkeypatch.setattr(uvicorn.Server, 'run', lambda server: setattr(server, 'started', True))
    monkeypatch.setattr('sys.argv', ['main.py', '--port', '0', '--config-dir', str(tmp_path)])
    state = runpy.run_path(app_module.__file__, run_name='__main__')
    assert state['_settings_warning']['code'] == 'settings_damaged'
    assert [p.read_text() for p in tmp_path.glob('*.damaged-*')] == ['{"half']
    assert 'documents' in json.loads(path.read_text())  # the rules it goes on with

    path.write_text(json.dumps(rules(tmp_path)))
    held(monkeypatch, path, times=3)
    state = runpy.run_path(app_module.__file__, run_name='__main__')
    assert 'taxes' in state['_app_config'] and state['_settings_warning'] is None


# --- A file that cannot be read now ---

def held(monkeypatch, path, times=10 ** 9):
    """Another program holds the file: its next openings are refused."""
    left = [times]

    def refuse(name, *args, **kwargs):
        if os.fspath(name) == str(path) and left[0]:
            left[0] -= 1
            raise PermissionError(errno.EACCES, 'in use', str(path))
        return open(name, *args, **kwargs)
    monkeypatch.setattr(cfg, 'open', refuse, raising=False)


def test_a_file_that_cannot_be_read_is_never_replaced(app, monkeypatch):
    client, path = app
    text = path.read_bytes()
    with monkeypatch.context() as m:
        held(m, path)
        app_module._read_settings()
        app_module._save_first_rules()
        reply = client.get('/api/config').json()
        assert [w['code'] for w in reply['warnings']] == ['settings_unreadable']
        assert 'documents' in reply['categories']
        app_module._plan = plan = object()
        client.get('/api/config')
        assert app_module._plan is plan, 'a look at the settings changed nothing'
        for how in CHANGES:
            refused(change(client, how))
    # It can be read again. A page that still shows the defaults must not save them over it.
    refused(change(client, 'save'))
    assert path.read_bytes() == text
    reply = client.get('/api/config').json()
    assert reply['categories'] == ['taxes', 'other_files'] and reply['warnings'] == []
    assert change(client, 'add').status_code == 200
    assert {'taxes', 'notes'} <= set(cfg.load_config(str(path)))


def defaults_shown_then_read_by_another(client, path, monkeypatch):
    """A page shows the defaults, because the file was held at the start. Then the desktop shell
    asks for the settings, which the page never hears. Returns the list the page would send."""
    with monkeypatch.context() as m:
        held(m, path)
        app_module._read_settings()
        app_module._save_first_rules()
        shown = client.get('/api/config').json()
    assert 'taxes' in client.get('/api/config').json()['categories']
    return {'categories': [{'name': name, 'extensions': shown['config'][name],
                            'destination': shown['config'][f'{name}_location']}
                           for name in shown['categories']]}


def test_defaults_sent_by_a_page_that_missed_the_real_rules_leave_a_copy_of_them(app, monkeypatch):
    client, path = app
    text = path.read_bytes()
    defaults = defaults_shown_then_read_by_another(client, path, monkeypatch)
    # Adding a rule replaces none, so it needs no copy, and the page still shows the defaults.
    assert client.post('/api/categories', json={'name': 'notes'}).status_code == 200
    assert list(path.parent.glob('*.before-*')) == []
    text = path.read_bytes()

    reply = client.put('/api/config', json=defaults)
    assert reply.status_code == 200 and 'taxes' not in reply.json()['categories']
    [kept] = path.parent.glob('*.before-*')
    assert kept.read_bytes() == text and 'taxes' in cfg.load_config(str(kept))
    [warning] = reply.json()['warnings']
    assert (warning['code'], warning['extension'], warning['categories']) == ('settings_kept', '', [])
    assert kept.name in warning['detail']
    # That reply shows the rules that hold, so the next save is like any other.
    assert change(client, 'save').status_code == 200
    assert list(path.parent.glob('*.before-*')) == [kept]


@pytest.mark.parametrize('fails', ['copy', 'save'])
def test_rules_that_cannot_be_kept_are_not_replaced(app, monkeypatch, fails):
    client, path = app
    text = path.read_bytes()
    defaults = defaults_shown_then_read_by_another(client, path, monkeypatch)
    before = client.get('/api/config').json()
    with monkeypatch.context() as m:
        m.setattr(cfg.os, *(('fsync', disk_full()) if fails == 'copy' else ('replace', disk_full())))
        assert refused(client.put('/api/config', json=defaults))['cause'] == 'no_space'
    assert client.get('/api/config').json() == before and path.read_bytes() == text
    assert os.listdir(path.parent) == [path.name], 'a copy that nobody needs was left'
    assert client.put('/api/config', json=defaults).status_code == 200
    assert [p.read_bytes() for p in path.parent.glob('*.before-*')] == [text]


@pytest.mark.parametrize('later', ['damaged', 'gone'])
def test_the_defaults_used_while_the_file_was_held_stay_after_a_restart(app, monkeypatch, later):
    """Files were sorted with them, so another start must not take the defaults of older versions."""
    client, path = app
    with monkeypatch.context() as m:
        held(m, path)
        app_module._read_settings()
        app_module._save_first_rules()
        used = client.get('/api/config').json()
    cfg.save_recent_folder(app_module._recent_path, str(path.parent), [])  # a folder was sorted
    path.unlink()
    if later == 'damaged':
        path.write_text('{"half')
    reply = client.get('/api/config').json()
    assert reply['config'] == used['config']
    assert [w['code'] for w in reply['warnings']] == (['settings_damaged'] if later == 'damaged' else [])
    app_module._read_settings()  # the next start
    app_module._save_first_rules()
    reply = client.get('/api/config').json()
    assert reply['config'] == used['config'] and reply['warnings'] == []


def test_a_settings_folder_that_cannot_be_written_does_not_stop_the_start(app, monkeypatch):
    client, path = app
    path.unlink()
    monkeypatch.setattr(cfg.os, 'fsync', disk_full(errno.EROFS))
    app_module._read_settings()
    app_module._save_first_rules()
    assert client.get('/api/config').status_code == 200
    assert refused(change(client, 'add'))['cause'] == 'no_permission'
