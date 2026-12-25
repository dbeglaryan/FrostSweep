"""A request that is not what it seems is refused, and a name that is no text breaks no reply.

A filter that is misspelled or that nobody can read must not be left out without a word: the run
would then move more files than were asked for.
"""
import csv
import errno
import json
import os
import stat
import sys

import pytest

import main as app_module
from core import journal, organizer
from core.filters import apply_filters
from core.jobs import JobSlot
from tests.client import api_client


@pytest.fixture()
def box(tmp_path, monkeypatch):
    """An app, a folder with two files and where its files go."""
    src, out = tmp_path / 'src', tmp_path / 'out'
    for name, value in {
        '_config_path': str(tmp_path / 'config.json'), '_recent_path': str(tmp_path / 'recent.json'),
        '_app_config': {'documents': ['.pdf'], 'documents_location': str(out / 'docs'),
                        'other_files': [], 'other_files_location': str(out / 'other')},
        '_recent_folders': [], '_plan': None, '_jobs': JobSlot(),
    }.items():
        monkeypatch.setattr(app_module, name, value)
    src.mkdir()
    for name in ('a.pdf', 'b.pdf'):
        (src / name).write_text(name)
    return api_client(raise_server_exceptions=False), src, out


def ok(reply):
    assert reply.status_code == 200, reply.text
    return reply.json()


def refused(reply, status, code):
    assert (reply.status_code, reply.json()['code']) == (status, code), reply.text
    return reply.json()


def planned(client, src, **filters):
    return ok(client.post('/api/preview', json={'folder': str(src), 'filters': filters}))['total']


# --- Filters and fields ---

@pytest.mark.parametrize('filters', [
    {'after_date': '01/01/2099'}, {'after_date': '20990-01-01'}, {'before_date': '2024-02-30'},
    {'before_date': 'yesterday'}, {'after_dat': '2099-01-01'}, {'min_size_mb': -5},
    {'max_size_mb': float('nan')}, {'min_size_mb': float('inf')},
])
def test_a_filter_that_cannot_be_used_moves_nothing(box, filters):
    client, src, _ = box
    for path in ('/api/preview', '/api/organize'):
        body = json.dumps({'folder': str(src), 'filters': filters})  # also NaN, as Python sends it
        reply = client.post(path, content=body, headers={'Content-Type': 'application/json'})
        [problem] = refused(reply, 422, 'invalid_request')['detail']
        assert problem['loc'][-1] == next(iter(filters))
    assert sorted(os.listdir(src)) == ['a.pdf', 'b.pdf']


@pytest.mark.parametrize('filters, count', [
    ({'after_date': ''}, 2), ({'after_date': None}, 2), ({'after_date': '2024-1-5'}, 2),
    ({'after_date': '2099-01-01'}, 0),
    # The date field sends such years while someone types one.
    ({'after_date': '0001-01-01'}, 2), ({'after_date': '0024-01-01'}, 2),
    ({'after_date': '1969-01-01'}, 2), ({'after_date': '1970-01-01'}, 2),
    ({'after_date': '9999-12-31'}, 0),
    ({'before_date': '0001-01-01'}, 0), ({'before_date': '1969-01-01'}, 0),
    ({'before_date': '9999-12-31'}, 2),
    ({'min_size_mb': 5, 'max_size_mb': 1}, 0),  # as while someone types the second one
])
def test_any_day_there_is_can_be_a_filter(box, filters, count):
    client, src, _ = box
    assert planned(client, src, **filters) == count


def test_a_date_the_filter_cannot_read_is_an_error_there_too(tmp_path):
    with pytest.raises(ValueError):
        apply_filters([str(tmp_path / 'a.pdf')], after_date='soon')


@pytest.mark.parametrize('method, path, body', [
    ('POST', '/api/preview', {'folder': 'x', 'recursiv': False}),
    ('POST', '/api/organize', {'folder': 'x', 'dryrun': True}),
    ('POST', '/api/undo', {'run_id': 'x', 'item': [0]}),
    ('POST', '/api/export-log', {'save_path': 'x.csv', 'run': 'x'}),
    ('POST', '/api/categories', {'name': 'notes', 'extension': ['.md']}),
    ('PUT', '/api/config', {'category': []}),
    ('PUT', '/api/config', {'categories': [{'name': 'documents', 'extension': ['.pdf']}]}),
])
def test_a_misspelled_field_is_refused_where_it_matters(box, method, path, body):
    client, _, _ = box
    before = ok(client.get('/api/config'))
    [problem] = refused(client.request(method, path, json=body), 422, 'invalid_request')['detail']
    assert problem['type'] == 'extra_forbidden'
    assert ok(client.get('/api/config')) == before


# --- The exported log ---

@pytest.mark.parametrize('name', ['bill;=1+1;.pdf', 'bill; "=1+1.pdf' if os.name != 'nt' else 'bill; =1+1.pdf',
                                  ';@SUM(1).pdf', 'x;+1;-2.pdf'])
@pytest.mark.parametrize('separator', [',', ';'])
def test_no_file_name_becomes_a_formula_in_the_log(box, tmp_path, name, separator):
    """A spreadsheet in many countries splits a CSV at semicolons, also inside a name."""
    client, src, _ = box
    (src / name).write_text('x')
    ok(client.post('/api/organize', json={'folder': str(src)}))
    save = tmp_path / 'log.csv'
    ok(client.post('/api/export-log', json={'save_path': str(save)}))
    with open(save, encoding='utf-8-sig', newline='') as f:
        rows = list(csv.reader(f, delimiter=separator))
    assert len(rows) == 4
    assert [c for row in rows for c in row if c.strip(' "')[:1] in tuple('=+-@\t\r')] == []


def test_a_cell_that_starts_like_a_formula_is_text():
    for cell, written in {'=1+1': "'=1+1", ' -2': " '-2", 'a=b': 'a=b', '2026-12-24 14:02:11': '2026-12-24 14:02:11',
                          False: False, 'C:\\a;b.pdf': 'C:\\a;b.pdf'}.items():
        assert app_module._as_text(cell) == written

def rows_of(path):
    with open(path, newline='', encoding='utf-8-sig') as f:
        return list(csv.DictReader(f))


def test_a_log_holds_names_in_any_script(box, tmp_path):
    client, src, _ = box
    (src / 'отчёт 報告.pdf').write_text('x')
    ok(client.post('/api/organize', json={'folder': str(src)}))
    save = tmp_path / 'log.csv'
    ok(client.post('/api/export-log', json={'save_path': str(save)}))
    assert str(src / 'отчёт 報告.pdf') in [r['original_path'] for r in rows_of(save)]
    assert save.read_bytes().startswith(b'\xef\xbb\xbf')  # or Excel shows other letters


def test_a_log_that_cannot_be_written_leaves_the_old_one(box, tmp_path, monkeypatch):
    client, src, _ = box
    ok(client.post('/api/organize', json={'folder': str(src)}))
    (tmp_path / 'logs').mkdir()
    save = tmp_path / 'logs' / 'log.csv'
    save.write_text('OLD')

    def full(*args):
        raise OSError(errno.ENOSPC, os.strerror(errno.ENOSPC))
    monkeypatch.setattr(app_module.os, 'replace', full)
    reply = refused(client.post('/api/export-log', json={'save_path': str(save)}), 500, 'export_failed')
    assert reply['cause'] == 'no_space'
    assert save.read_text() == 'OLD' and os.listdir(save.parent) == ['log.csv']


def test_a_log_that_is_read_only_is_not_replaced(box, tmp_path):
    client, src, _ = box
    ok(client.post('/api/organize', json={'folder': str(src)}))
    (tmp_path / 'logs').mkdir()
    save = tmp_path / 'logs' / 'log.csv'
    save.write_text('OLD')
    os.chmod(save, stat.S_IREAD)
    try:
        if os.access(save, os.W_OK):
            pytest.skip('this account may write to a read-only file')
        reply = refused(client.post('/api/export-log', json={'save_path': str(save)}), 403, 'export_failed')
        assert reply['cause'] == 'no_permission'
        assert save.read_text() == 'OLD' and os.listdir(save.parent) == ['log.csv']
    finally:
        os.chmod(save, stat.S_IREAD | stat.S_IWRITE)


@pytest.mark.skipif(os.name == 'nt', reason='Windows has no such rights')
def test_a_log_that_only_its_user_may_read_stays_so(box, tmp_path):
    client, src, _ = box
    ok(client.post('/api/organize', json={'folder': str(src)}))
    save = tmp_path / 'log.csv'
    save.write_text('OLD')
    os.chmod(save, 0o600)
    ok(client.post('/api/export-log', json={'save_path': str(save)}))
    assert rows_of(save) and stat.S_IMODE(save.stat().st_mode) == 0o600


@pytest.mark.skipif(os.name != 'nt', reason='only Windows refuses a file that is in use')
def test_a_log_that_another_program_has_open_for_a_moment_is_still_saved(box, tmp_path, monkeypatch):
    client, src, _ = box
    ok(client.post('/api/organize', json={'folder': str(src)}))
    save = tmp_path / 'log.csv'
    save.write_text('OLD')
    in_use = open(save)  # it may be written meanwhile, and not be replaced
    monkeypatch.setattr(app_module.cfg.time, 'sleep', lambda seconds: in_use.close())
    try:
        ok(client.post('/api/export-log', json={'save_path': str(save)}))
    finally:
        in_use.close()
    assert rows_of(save)


def test_a_log_goes_only_to_a_full_path_of_a_text_file(box, tmp_path, monkeypatch):
    client, src, _ = box
    monkeypatch.chdir(tmp_path)
    ok(client.post('/api/organize', json={'folder': str(src)}))
    ok(client.post('/api/categories', json={'name': 'notes', 'extensions': ['.md']}))
    settings = (tmp_path / 'config.json').read_bytes()
    for name, code in {str(tmp_path / 'config.json'): 'export_file_type',
                       str(tmp_path / 'log.xlsx'): 'export_file_type',
                       'bare.csv': 'export_folder_missing', '': 'export_folder_missing'}.items():
        refused(client.post('/api/export-log', json={'save_path': name}), 400, code)
    assert (tmp_path / 'config.json').read_bytes() == settings
    assert not (tmp_path / 'bare.csv').exists() and not (tmp_path / 'log.xlsx').exists()


def test_the_log_says_what_did_not_move_and_what_is_back(box, tmp_path, monkeypatch):
    client, src, out = box
    (src / 'c.pdf').write_text('c')
    real = organizer.safe_move

    def one_is_in_use(source, *args):
        if source.endswith('b.pdf'):
            raise PermissionError(errno.EACCES, 'Access is denied', source)
        real(source, *args)
    with monkeypatch.context() as m:
        m.setattr(organizer, 'safe_move', one_is_in_use)
        [error] = ok(client.post('/api/organize', json={'folder': str(src)}))['errors']
    save = tmp_path / 'log.csv'

    def exported():
        ok(client.post('/api/export-log', json={'save_path': str(save)}))
        return {os.path.basename(r['original_path']): r for r in rows_of(save)}
    rows = exported()
    assert list(rows['a.pdf']) == ['time', 'original_path', 'new_path', 'category', 'dry_run',
                                   'state', 'put_back', 'why', 'put_back_as']
    assert {n: (r['state'], r['new_path'], r['why']) for n, r in rows.items()} == {
        'a.pdf': ('moved', str(out / 'docs' / 'a.pdf'), ''),
        'b.pdf': ('not_moved', '', error['error']),
        'c.pdf': ('moved', str(out / 'docs' / 'c.pdf'), ''),
    }
    (out / 'docs' / 'c.pdf').unlink()
    ok(client.post('/api/undo'))
    rows = exported()
    assert {n: r['state'] for n, r in rows.items()} == {
        'a.pdf': 'back', 'b.pdf': 'not_moved', 'c.pdf': 'gone'}
    assert rows['a.pdf']['put_back'] and not rows['c.pdf']['put_back']
    assert {r['put_back_as'] for r in rows.values()} == {''}


def test_the_log_says_where_a_file_is_whose_old_name_was_taken(box, tmp_path):
    client, src, _ = box
    ok(client.post('/api/organize', json={'folder': str(src)}))
    (src / 'a.pdf').write_text('another')
    [conflict] = ok(client.post('/api/undo'))['conflicts']
    save = tmp_path / 'log.csv'
    ok(client.post('/api/export-log', json={'save_path': str(save)}))
    rows = {os.path.basename(r['original_path']): r for r in rows_of(save)}
    assert (rows['a.pdf']['state'], rows['a.pdf']['put_back_as']) == ('back', conflict['restored_as'])
    assert (rows['b.pdf']['state'], rows['b.pdf']['put_back_as']) == ('back', '')


def test_the_log_gives_the_reason_of_a_run_that_was_stopped(box, tmp_path, monkeypatch):
    client, src, _ = box
    real = organizer.safe_move

    def then_stop(*args):
        real(*args)
        app_module._jobs.cancel(app_module._jobs.status()['id'])
    monkeypatch.setattr(organizer, 'safe_move', then_stop)
    assert ok(client.post('/api/organize', json={'folder': str(src)}))['stopped']
    save = tmp_path / 'log.csv'
    ok(client.post('/api/export-log', json={'save_path': str(save)}))
    assert [(r['state'], r['why']) for r in rows_of(save)] == [
        ('moved', ''), ('not_moved', 'Not moved, because the run was stopped first')]


def test_a_file_the_run_put_back_itself_did_not_move():
    run = journal.Run()
    run.items = {0: {'s': 'undone', 'src': 'a.jpg', 'dst': 'x/a.jpg', 'to': 'a (restored).jpg',
                     'during': True, 'why': 'its film stayed'},
                 1: {'s': 'failed', 'src': 'b.jpg', 'dst': 'x/b.jpg'},  # by an earlier version
                 2: {'s': 'plan', 'src': 'c.jpg', 'dst': 'x/c.jpg'}}
    assert [(r['new_path'], r['state'], r['why'], r['put_back_as']) for r in journal.log_rows(run)] == [
        ('a (restored).jpg', 'not_moved', 'its film stayed', ''), ('', 'not_moved', '', '')]


def test_the_log_of_the_latest_run_is_of_one_that_moved_a_file(box, tmp_path, monkeypatch):
    """The record of a run that moved nothing is there until the next look at the records."""
    client, src, _ = box
    ok(client.post('/api/organize', json={'folder': str(src)}))
    (src / 'later.pdf').write_text('x')

    def fail(*args):
        raise OSError(errno.EIO, 'broken')
    with monkeypatch.context() as m:
        m.setattr(organizer, 'safe_move', fail)
        assert ok(client.post('/api/organize', json={'folder': str(src)}))['total_moved'] == 0
    save = tmp_path / 'log.csv'
    ok(client.post('/api/export-log', json={'save_path': str(save)}))
    assert [os.path.basename(r['original_path']) for r in rows_of(save)] == ['a.pdf', 'b.pdf']


# --- Names that are no text ---

def test_a_scan_counts_for_a_rule_whose_name_is_no_text(box, tmp_path):
    client, src, _ = box
    (src / 'x.qqq').write_text('x')
    rule = json.dumps({'name': 'a\ud800b', 'extensions': ['.qqq'], 'destination': str(tmp_path / 'q')})
    ok(client.post('/api/categories', content=rule, headers={'Content-Type': 'application/json'}))
    body = {'folder': str(src)}
    assert 'a\ud800b' in ok(client.post('/api/scan', json=body))['stats']['breakdown']
    assert ok(client.post('/api/preview', json=body))['total'] == 3


ODD = 'bad\udc80.pdf'


@pytest.mark.skipif(sys.platform == 'darwin', reason='macOS makes no such names')
def test_a_name_that_is_no_text_breaks_no_reply(box, tmp_path):
    client, src, out = box
    (src / 'sub').mkdir()
    for folder in (src, src / 'sub'):
        (folder / ODD).write_text('odd')
    body = {'folder': str(src)}
    ok(client.post('/api/scan', json=body))
    copies = ok(client.post('/api/duplicates', json={**body, 'recursive': True}))
    assert sorted(copies['name_duplicates'][ODD]) == [str(src / ODD), str(src / 'sub' / ODD)]
    assert len(ok(client.post('/api/organize', json={**body, 'dry_run': True}))['log_data']) == 3
    plan = ok(client.post('/api/preview', json=body))
    assert str(src / ODD) in [i['source'] for i in plan['items']]
    moved = ok(client.post('/api/organize', json={'plan_id': plan['plan_id']}))
    assert [str(src / ODD), str(out / 'docs' / ODD)] in moved['moves']
    save = tmp_path / 'log.csv'
    ok(client.post('/api/export-log', json={'save_path': str(save)}))
    assert str(src / 'bad\\udc80.pdf') in [r['original_path'] for r in rows_of(save)]
    assert ok(client.post('/api/undo'))['success'] == 3
    # A folder with such a name stays in the list of recent folders.
    (src / 'odd\udc80').mkdir()
    ok(client.post('/api/scan', content=json.dumps({'folder': str(src / 'odd\udc80')}),
                   headers={'Content-Type': 'application/json'}))
    assert str(src / 'odd\udc80') in ok(client.get('/api/recent-folders'))['folders']


def test_a_rule_whose_name_is_no_text_breaks_no_reply(box):
    """Only a settings file written by hand can hold one."""
    client, _, _ = box
    app_module._app_config['odd\udc80'] = ['.odd']
    assert 'odd\udc80' in ok(client.get('/api/config'))['config']
    ok(client.post('/api/categories', json={'name': 'notes', 'extensions': ['.md']}))
    ok(client.delete('/api/categories/notes'))
