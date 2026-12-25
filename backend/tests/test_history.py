"""The history: every run, where each moved file is now, and Undo of any run, not only the latest.

Through the API, with invented files under tmp_path. What must hold is the same as for the latest
run: no file is ever replaced or lost, and Undo never moves a file that is not the one its run moved.
"""
import errno
import itertools
import json
import os
import random
import shutil
import subprocess
import sys
import threading
import time
import unicodedata
from datetime import datetime, timedelta

import pytest

import main as app_module
from core import history, journal, mover, organizer
from core.jobs import JobSlot
from tests.client import api_client
from tests.test_file_safety import _Server
from tests.test_leave_alone import make_link

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def config(out):
    return {'documents': ['.pdf'], 'documents_location': str(out / 'docs'),
            'image': ['.jpg', '.mov'], 'image_location': str(out / 'image'),
            'other_files': [], 'other_files_location': str(out / 'other')}


@pytest.fixture()
def box(tmp_path, monkeypatch):
    """An app, a folder to sort and where its files go."""
    out = tmp_path / 'out'
    for name, value in {
        '_config_path': str(tmp_path / 'config.json'), '_recent_path': str(tmp_path / 'recent.json'),
        '_app_config': config(out), '_recent_folders': [], '_plan': None, '_jobs': JobSlot(),
    }.items():
        monkeypatch.setattr(app_module, name, value)
    src = tmp_path / 'src'
    src.mkdir()
    return src, out


def ok(reply):
    assert reply.status_code == 200, reply.text
    return reply.json()


def refused(reply, status, code):
    assert (reply.status_code, reply.json()['code']) == (status, code), reply.text


def put(folder, *names, text=None):
    folder.mkdir(parents=True, exist_ok=True)
    for name in names:
        (folder / name).write_text(text or f'this is {name}', encoding='utf-8')


def tidy(folder, out=None):
    """Move the files of folder, by the rules as they are or into out. Returns the run's id."""
    if out is not None:
        app_module._app_config = config(out)
    result = ok(api_client().post('/api/organize', json={'folder': str(folder)}))
    assert result['errors'] == []
    return runs()[0]['id'] if result['total_moved'] else None


def ask(**params):
    return ok(api_client().get('/api/history', params=params))


def runs():
    return ask(limit=200)['runs']


def undo(run_id=None, items=None):
    body = {} if run_id is None else {'run_id': run_id}
    return ok(api_client().post('/api/undo', json=body if items is None else {**body, 'items': items}))


def files(folder):
    return {p.relative_to(folder).as_posix(): p.read_text(encoding='utf-8')
            for p in sorted(folder.rglob('*')) if p.is_file()} if folder.exists() else {}


def records(tmp_path):
    return sorted((tmp_path / 'runs').glob('*.jsonl'))


def as_written_before(tmp_path):
    """The records as the version before this history wrote them: without the counts, the ids and
    the links."""
    for path in records(tmp_path):
        lines = []
        for line in path.read_text().splitlines():
            record = json.loads(line) if line else {}
            if record.get('n') == journal.ABOUT_RUN:
                continue
            for name in ('was', 'id', 'back') if 'n' in record else ('links',):
                record.pop(name, None)
            lines.append(json.dumps(record) if line else '')
        path.write_text('\n'.join(lines) + '\n')


# --- The runs ---

def test_every_run_is_listed_newest_first_with_its_counts(box):
    src, out = box
    assert ask() == {'unreadable': 0, 'runs': [], 'total': 0}
    put(src, 'a.pdf', 'b.pdf')
    first = tidy(src)
    put(src, 'c.pdf', 'd.pdf', 'e.pdf')
    second = tidy(src)
    os.remove(out / 'docs' / 'c.pdf')
    assert undo(second, [0])['failed'] == 1  # Undo finds that it is gone
    assert undo(second, [1])['success'] == 1
    [newest, oldest] = runs()
    assert (newest['id'], oldest['id']) == (second, first)
    assert {k: newest[k] for k in ('moved', 'can_go_back', 'back', 'gone', 'stayed')} == {
        'moved': 3, 'can_go_back': 1, 'back': 1, 'gone': 1, 'stayed': 0}
    assert newest['put_back'] and newest['folder'] == str(src)
    assert (oldest['moved'], oldest['can_go_back'], oldest['put_back']) == (2, 2, None)
    page = ask(offset=1, limit=1)
    assert ([r['id'] for r in page['runs']], page['total']) == ([first], 2)


def test_a_run_says_how_many_files_stayed(box, monkeypatch):
    src, out = box
    put(src, 'a.pdf', 'b.pdf')
    real = organizer.safe_move

    def held_open(source, *args, **kwargs):
        if source.endswith('b.pdf'):
            raise PermissionError(13, 'in use')
        return real(source, *args, **kwargs)
    monkeypatch.setattr(organizer, 'safe_move', held_open)
    ok(api_client().post('/api/organize', json={'folder': str(src)}))
    [run] = runs()
    assert (run['moved'], run['stayed']) == (1, 1)
    assert ok(api_client().get('/api/undo'))['run']['stayed'] == 1


def test_undo_says_how_many_files_the_run_moved_in_all(box):
    """The window asks this when it starts. After a partly finished Undo, what can still go back is
    not what the run moved."""
    src, _ = box
    put(src, 'a.pdf', 'b.pdf', 'c.pdf')
    run = tidy(src)
    undo(run, [1])
    status = ok(api_client().get('/api/undo'))['run']
    assert (status['count'], status['moved'], status['back']) == (2, 3, 1)


def test_the_files_of_one_run_and_the_folders_they_went_to(box):
    src, out = box
    put(src, 'a.pdf', 'b.pdf', 'c.jpg')
    run = tidy(src)
    put(src, 'z.pdf')
    tidy(src)
    found = ask(run_id=run)
    assert found['run']['id'] == run and found['total'] == 3
    assert sorted(f['name'] for f in found['files']) == ['a.pdf', 'b.pdf', 'c.jpg']
    assert found['folders'] == [
        {'folder': str(out / 'docs'), 'categories': ['documents'], 'files': 2},
        {'folder': str(out / 'image'), 'categories': ['image'], 'files': 1}]
    assert len(ask(run_id=run, offset=2, limit=2)['files']) == 1
    # The receipt of a run lists that run, not the latest one.
    save = src / 'receipt.csv'
    ok(api_client().post('/api/export-log', json={'save_path': str(save), 'run_id': run}))
    assert 'z.pdf' not in save.read_text() and 'c.jpg' in save.read_text()


# --- Where did it go? ---

def test_a_file_is_found_by_any_part_of_its_old_or_new_name(box):
    src, out = box
    put(out / 'docs', 'Invoice 7.pdf', text='another one')
    put(src, 'Invoice 7.pdf', 'letter.pdf', 'Re\u0301sume\u0301.pdf', 'na\u00efve \u4f60\u597d.pdf')
    run = tidy(src)
    [row] = ask(query='VOICE')['files']
    assert row['was'] == str(src / 'Invoice 7.pdf') and row['run_id'] == run
    assert row['now'] != str(out / 'docs' / 'Invoice 7.pdf') and row['state'] == 'moved'
    assert os.path.exists(row['now'])
    new_name = os.path.splitext(os.path.basename(row['now']))[0]  # its number is in the new name only
    assert ask(query=new_name)['total'] == 1
    for query, count in (('r\u00e9sum', 1), ('re\u0301s', 1), ('\u4f60', 1), ('\u597d.p', 1), ('.pdf', 4),
                         ('docs', 0), (src.name, 0), ('nothing', 0), ('"', 0), ('\\', 0), ('/', 0), ('7.pdf ', 1)):
        assert ask(query=query)['total'] == count, query
    assert unicodedata.normalize('NFC', ask(query='\u00e9')['files'][0]['name']) == 'R\u00e9sum\u00e9.pdf'


def test_a_name_that_is_no_text_does_not_hide_the_others(box, tmp_path):
    """Half a character, which Windows and Linux both allow in a name."""
    src, _ = box
    moved = str(src / 'odd \ud800.pdf')
    run = journal.start(str(tmp_path / 'runs'), str(src), [
        {'src': moved, 'dst': moved.replace('odd', 'new'), 'category': 'documents'}])
    run.mark(0, 'moved')
    run.close()
    assert ask(query='odd')['total'] == 1 and ask(run_id=run.id)['total'] == 1


@pytest.mark.skipif(os.name == 'nt', reason='Windows allows no such names')
def test_a_name_with_signs_that_json_escapes_is_found(box):
    src, _ = box
    put(src, 'say "hi" \\ there.pdf')
    tidy(src)
    assert [ask(query=q)['total'] for q in ('"hi"', '\\ th', '"', 'say "', 'say \\')] == [1, 1, 1, 1, 0]


def test_a_search_comes_in_pages_newest_run_first(box, monkeypatch):
    src, _ = box
    for start in (0, 3):
        put(src, *(f'photo {n}.jpg' for n in range(start, start + 3)))
        tidy(src)
    pages = [ask(query='photo', offset=at, limit=2) for at in (0, 2, 4, 6)]
    names = [f['name'] for page in pages for f in page['files']]
    assert sorted(names[:3]) == ['photo 3.jpg', 'photo 4.jpg', 'photo 5.jpg'] and len(set(names)) == 6
    assert all((page['total'], page['more']) == (6, False) for page in pages)
    # A search that finds more than anyone reads says so, and still gives every page asked for.
    monkeypatch.setattr(history, 'COUNT_LIMIT', 4)
    assert (ask(query='photo', limit=2)['total'], ask(query='photo', limit=2)['more']) == (4, True)
    assert len(ask(query='photo', offset=4, limit=2)['files']) == 2


def test_a_search_reads_little_and_looks_only_at_the_files_it_shows(box, monkeypatch):
    src, _ = box
    for at in range(6):
        put(src, *(f'scan {at}-{n}.pdf' for n in range(40)), f'needle {at}.pdf')
        tidy(src)
    looked, parsed = [], []
    real_lstat, real_records = os.lstat, journal._records
    monkeypatch.setattr(os, 'lstat', lambda path, **kw: looked.append(str(path)) or real_lstat(path, **kw))
    monkeypatch.setattr(journal, '_records', lambda lines: parsed.extend(lines) or real_records(lines))
    found = ask(query='needle', limit=2)
    assert (len(found['files']), found['total']) == (2, 6)
    looked = [path for path in looked if path.endswith('.pdf')]
    assert {os.path.basename(path) for path in looked} == {'needle 5.pdf', 'needle 4.pdf'}
    assert len(parsed) < 100  # of about 500 lines
    parsed.clear()
    assert len(runs()) == 6 and parsed == []  # the counts at the end of each record are enough


def test_a_row_says_where_the_file_is_now(box, tmp_path):
    src, out = box
    put(src, 'kept.pdf', 'back.pdf', 'deleted.pdf', 'on.jpg')
    run = tidy(src)
    [item] = [f['item'] for f in ask(query='back')['files']]
    undo(run, [item])
    os.remove(out / 'docs' / 'deleted.pdf')
    second = tidy(out / 'image', tmp_path / 'far')
    row = {f['name']: f for f in ask(run_id=run)['files']}
    assert (row['kept.pdf']['state'], row['kept.pdf']['now']) == ('moved', str(out / 'docs' / 'kept.pdf'))
    assert (row['back.pdf']['state'], row['back.pdf']['now']) == ('back', str(src / 'back.pdf'))
    assert row['back.pdf']['put_back'] and row['deleted.pdf']['state'] == 'missing'
    # Followed through the record of the later run
    assert (row['on.jpg']['state'], row['on.jpg']['now']) == ('moved', str(tmp_path / 'far' / 'image' / 'on.jpg'))
    assert row['on.jpg']['later_run']['run_id'] == second
    # Tidied once more after it was put back: this run cannot put it back again.
    tidy(src)
    [old] = [f for f in ask(run_id=run)['files'] if f['name'] == 'back.pdf']
    assert (old['state'], old['now']) == ('moved_again', str(tmp_path / 'far' / 'docs' / 'back.pdf'))


def test_a_file_that_is_gone_still_names_its_folder_when_a_later_run_took_another_one_there(box, tmp_path):
    src, out = box
    put(src, 'a.pdf', 'b.pdf')
    first = tidy(src)
    os.remove(out / 'docs' / 'a.pdf')
    [row] = ask(query='a.pdf')['files']
    assert undo(first, [row['item']])['success'] == 0
    put(out / 'docs', 'a.pdf', text='another a')
    tidy(out / 'docs', tmp_path / 'far')
    [row] = [f for f in ask(query='a.pdf')['files'] if f['run_id'] == first]
    assert (row['state'], row['now']) == ('missing', str(out / 'docs' / 'a.pdf'))


# --- Undo of an older run ---

def test_undo_of_an_older_run_leaves_the_newer_ones_alone(box):
    src, out = box
    put(src, 'a.pdf', 'b.pdf')
    first = tidy(src)
    put(src, 'c.pdf')
    second = tidy(src)
    result = undo(first)
    assert (result['success'], result['failed'], result['remaining']) == (2, 0, 0)
    assert set(files(src)) == {'a.pdf', 'b.pdf'} and set(files(out)) == {'docs/c.pdf'}
    [newest, oldest] = runs()
    assert (newest['id'], newest['can_go_back'], oldest['can_go_back'], oldest['back']) == (second, 1, 0, 2)
    assert undo(first)['errors'] == ['Nothing to undo']
    assert undo()['success'] == 1 and not out.exists()


def test_one_file_goes_back_and_the_rest_can_later(box):
    src, out = box
    put(src, 'a.pdf', 'b.pdf', 'c.pdf')
    run = tidy(src)
    put(src, 'b.pdf', text='a newer one')
    [row] = ask(query='b.pdf')['files']
    result = undo(run, [row['item']])
    assert (result['success'], result['remaining']) == (1, 2)
    assert files(src) == {'b.pdf': 'a newer one', 'b (restored).pdf': 'this is b.pdf'}
    [row] = ask(query='restored')['files']
    assert row['state'] == 'back' and row['now'] == str(src / 'b (restored).pdf')
    assert undo(run, [row['item']])['success'] == 0
    assert undo(run)['success'] == 2 and set(files(src)) == {'a.pdf', 'b.pdf', 'b (restored).pdf', 'c.pdf'}


def test_a_file_that_a_later_run_moved_on_is_followed(box, tmp_path):
    src, out = box
    put(src, 'a.pdf', 'b.pdf')
    first = tidy(src)
    second = tidy(out / 'docs', tmp_path / 'far')
    third = tidy(tmp_path / 'far' / 'docs', tmp_path / 'farther')
    assert ask(query='a.pdf')['files'][-1]['now'] == str(tmp_path / 'farther' / 'docs' / 'a.pdf')
    [row] = [f for f in ask(query='a.pdf')['files'] if f['run_id'] == first]
    assert undo(first, [row['item']])['success'] == 1
    assert files(src) == {'a.pdf': 'this is a.pdf'}
    # It is back for the later runs as well. Each still has the other file.
    counts = {r['id']: (r['can_go_back'], r['back']) for r in runs()}
    assert counts == {first: (1, 1), second: (1, 1), third: (1, 1)}
    assert undo(second)['success'] == 1  # from where the third run put it
    assert files(out) == {'docs/b.pdf': 'this is b.pdf'} and not (tmp_path / 'farther').exists()
    assert undo(first)['success'] == 1 and set(files(src)) == {'a.pdf', 'b.pdf'}
    assert [r['can_go_back'] for r in runs()] == [0, 0, 0]


def test_a_file_that_may_be_another_one_stays_and_the_reply_names_the_run(box, tmp_path):
    src, out = box
    put(src, 'a.pdf', 'b.pdf')
    first = tidy(src)
    put(out / 'docs', 'a.pdf', text='edited since, so nothing proves that it is the same file')
    second = tidy(out / 'docs', tmp_path / 'far')
    [row] = [f for f in ask(query='a.pdf')['files'] if f['run_id'] == first]
    assert (row['state'], row['now'], row['later_run']['run_id']) == ('moved_again', None, second)
    result = undo(first)
    assert (result['success'], result['failed']) == (1, 1) and files(src) == {'b.pdf': 'this is b.pdf'}
    [failure] = result['not_put_back']
    assert failure['code'] == 'moved_again' and failure['later_run']['run_id'] == second
    assert set(files(tmp_path / 'far')) == {'docs/a.pdf'}
    # The advice it gives works: that run first, then this one.
    assert undo(second)['success'] == 1 and undo(first)['success'] == 1
    assert files(src)['a.pdf'].startswith('edited')


def test_undo_never_takes_a_file_that_a_later_run_put_at_the_same_name(box):
    src, out = box
    put(src, 'a.pdf', text='the first')
    first = tidy(src)
    os.remove(out / 'docs' / 'a.pdf')
    put(src, 'a.pdf', text='the second')
    second = tidy(src)
    assert undo(first)['not_put_back'][0]['code'] == 'gone'
    assert files(out) == {'docs/a.pdf': 'the second'} and files(src) == {}
    assert undo(second)['success'] == 1 and files(src) == {'a.pdf': 'the second'}


def test_undo_never_takes_a_file_that_an_older_undo_put_at_the_same_name(box, tmp_path):
    """The other way round: an older run is undone into a place that a later run had filled."""
    src, out = box
    put(src, 'a.pdf', text='the first')
    first = tidy(src)
    put(tmp_path / 'in', 'a.pdf', text='the second')
    app_module._app_config = {**config(out), 'documents_location': str(src)}
    second = tidy(tmp_path / 'in')
    os.remove(src / 'a.pdf')
    assert undo(first)['success'] == 1 and files(src) == {'a.pdf': 'the first'}
    assert undo(second)['success'] == 0 and files(src) == {'a.pdf': 'the first'}


def put_back_and_name_reused(box, tmp_path):
    """One file of the older run is back and moved away, and a newer run put another file at its name."""
    src, out = box
    put(src, 'a.pdf', 'b.pdf')
    older = tidy(src)
    [row] = ask(query='a.pdf')['files']
    assert undo(older, [row['item']])['success'] == 1
    (src / 'a.pdf').rename(tmp_path / 'kept.pdf')
    put(tmp_path / 'in', 'a.pdf', text='another a')
    app_module._app_config = {**config(out), 'documents_location': str(src)}
    return older, tidy(tmp_path / 'in')


def test_undo_in_two_steps_leaves_a_newer_run_that_uses_a_freed_name(box, tmp_path):
    src, _ = box
    older, newer = put_back_and_name_reused(box, tmp_path)
    assert undo(older)['success'] == 1
    assert files(src) == {'a.pdf': 'another a', 'b.pdf': 'this is b.pdf'}
    [now, _] = runs()
    assert (now['id'], now['can_go_back'], now['gone']) == (newer, 1, 0)
    assert undo(newer)['success'] == 1 and files(tmp_path / 'in') == {'a.pdf': 'another a'}


def test_undo_of_an_older_run_leaves_a_file_that_was_moved_on_from_its_name(box, tmp_path):
    src, out = box
    put(src, 'a.pdf')
    older = tidy(src)
    put(tmp_path / 'in', 'a.pdf', text='another a')
    app_module._app_config = {**config(out), 'documents_location': str(src)}
    newer = tidy(tmp_path / 'in')
    tidy(src, tmp_path / 'far')
    assert undo(older)['success'] == 1 and files(src) == {'a.pdf': 'this is a.pdf'}
    # The name is taken again, but the file of the newer run is where the last run put it
    [row] = [f for f in ask(query='a.pdf')['files'] if f['run_id'] == newer]
    assert (row['state'], row['now']) == ('moved', str(tmp_path / 'far' / 'docs' / 'a.pdf'))
    assert undo(newer)['success'] == 1 and files(tmp_path / 'in') == {'a.pdf': 'another a'}


def test_recovery_leaves_a_run_that_used_a_freed_name_in_the_same_second(box, tmp_path, monkeypatch):
    monkeypatch.setattr(journal, 'now', lambda: '2026-12-24T14:02:11')
    older, newer = put_back_and_name_reused(box, tmp_path)
    # The counts are the last thing written, so without them the older run looks interrupted
    for path in records(tmp_path):
        path.write_text(''.join(line for line in path.read_text().splitlines(True) if '"sum"' not in line))
    assert {r['id']: (r['can_go_back'], r['gone']) for r in runs()} == {newer: (1, 0), older: (1, 0)}


@pytest.mark.parametrize('blocked', ['link', 'later'])
def test_files_kept_together_stay_together_when_one_is_out_of_reach(box, tmp_path, blocked):
    src, out = box
    put(src, 'IMG_1.jpg', 'IMG_1.mov', 'b.pdf')
    run = tidy(src)
    record = records(tmp_path)[0]
    assert '"set"' in record.read_text()
    if blocked == 'later':
        put(out / 'image', 'IMG_1.jpg', text='edited')
        os.rename(out / 'image' / 'IMG_1.mov', tmp_path / 'aside.mov')
        tidy(out / 'image', tmp_path / 'far')
        os.rename(tmp_path / 'aside.mov', out / 'image' / 'IMG_1.mov')
    else:
        os.rename(out / 'image', tmp_path / 'hidden')
        (tmp_path / 'other').mkdir()
        put(tmp_path / 'other', 'IMG_1.jpg', 'IMG_1.mov', text='not these')
        make_link(out / 'image', tmp_path / 'other')
    result = undo(run)
    assert (result['success'], result['failed'], result['remaining']) == (1, 2, 0)
    assert {f['code'] for f in result['not_put_back']} == (
        {'moved_again', 'family'} if blocked == 'later' else {'link_on_the_way'})
    assert files(src) == {'b.pdf': 'this is b.pdf'}
    if blocked == 'later':  # asked for by itself, one file of a set does go back
        [row] = ask(query='.mov')['files']
        assert undo(run, [row['item']])['success'] == 1 and (src / 'IMG_1.mov').exists()
    else:
        assert files(tmp_path / 'other') == {'IMG_1.jpg': 'not these', 'IMG_1.mov': 'not these'}


@pytest.mark.parametrize('which', ['where it is', 'where it goes'])
def test_a_link_in_the_folder_that_was_sorted_is_never_followed(box, tmp_path, which):
    src, _ = box
    put(src / 'sub', 'a.pdf')
    app_module._app_config = config(src / 'sorted')
    ok(api_client().post('/api/organize', json={'folder': str(src), 'recursive': True}))
    [run] = runs()
    put(src / 'z', 'z.pdf')
    ok(api_client().post('/api/organize', json={'folder': str(src / 'z'), 'recursive': False}))
    swapped = src / 'sorted' / 'docs' if which == 'where it is' else src / 'sub'
    if swapped.exists():
        os.rename(swapped, tmp_path / 'real')
    else:
        (tmp_path / 'real').mkdir()
    make_link(swapped, tmp_path / 'real')
    before = files(tmp_path / 'real')
    assert ask(run_id=run['id'])['files'][0]['state'] == ('missing' if which == 'where it is' else 'moved')
    result = undo(run['id'])
    assert [f['code'] for f in result['not_put_back']] == ['link_on_the_way'] and result['success'] == 0
    assert files(tmp_path / 'real') == before


def test_what_undo_and_history_refuse(box, tmp_path, monkeypatch):
    src, _ = box
    client = api_client()
    put(src, 'a.pdf')
    run = tidy(src)
    refused(client.post('/api/undo', json={'run_id': 'no such run'}), 404, 'run_missing')
    refused(client.get('/api/history', params={'run_id': 'no such run'}), 404, 'run_missing')
    refused(client.post('/api/export-log', json={'save_path': str(tmp_path / 'x.csv'), 'run_id': 'no'}), 404, 'run_missing')
    refused(client.post('/api/undo', json={'items': [0]}), 400, 'unknown_items')
    refused(client.post('/api/undo', json={'run_id': run, 'items': [0, 7]}), 400, 'unknown_items')
    refused(client.post('/api/undo', json={'run_id': run, 'items': 'all'}), 422, 'invalid_request')
    for params in ({'limit': 0}, {'limit': 201}, {'offset': -1}):
        refused(client.get('/api/history', params=params), 422, 'invalid_request')
    assert undo(run, [])['success'] == 0 and (src / 'a.pdf').exists() is False
    for kind, listed in (('organize', 409), ('undo', 409), ('duplicates', 200), ('preview', 200)):
        with app_module._jobs.run(kind):
            assert client.get('/api/history').status_code == listed
            refused(client.delete('/api/history'), 409, 'busy')
    monkeypatch.setattr(app_module, 'JOB_WAIT_SECONDS', 0.1)
    other = subprocess.Popen([sys.executable, '-c', HOLD.format(backend=BACKEND), str(tmp_path / 'runs')],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:  # another FrostSweep, in a process of its own
        assert other.stdout.readline() == 'held\n'
        for reply in (client.get('/api/history'), client.delete('/api/history'),
                      client.post('/api/undo', json={'run_id': run})):
            refused(reply, 409, 'busy')
    finally:
        other.communicate('\n')
    assert undo(run)['success'] == 1


HOLD = """
import sys; sys.path.insert(0, {backend!r})
from core import journal
with journal.job_lock(sys.argv[1]):
    print('held', flush=True); sys.stdin.readline()
"""


# --- Runs undone in any order ---

def back_and_forth(box, tmp_path):
    """Three runs moved a.pdf on, one after the other, and the one in the middle is undone."""
    src, out = box
    put(src, 'a.pdf')
    first = tidy(src)
    second = tidy(out / 'docs', tmp_path / 'far')
    third = tidy(tmp_path / 'far' / 'docs', tmp_path / 'farther')
    assert undo(second)['success'] == 1 and files(out) == {'docs/a.pdf': 'this is a.pdf'}
    return first, second, third


def test_a_file_that_came_back_and_was_edited_goes_back_further(box, tmp_path):
    src, out = box
    first, second, _ = back_and_forth(box, tmp_path)
    put(out / 'docs', 'a.pdf', text='edited since')
    assert ok(api_client().get('/api/undo'))['run']['id'] == first
    states = {f['run_id']: f['state'] for f in ask(query='a.pdf')['files']}
    assert (states[first], states[second]) == ('moved', 'back')
    assert undo(first)['success'] == 1 and files(src) == {'a.pdf': 'edited since'}


@pytest.mark.parametrize('edited', ['before', 'after'])
def test_a_file_that_later_runs_moved_away_and_back_goes_back_further(box, tmp_path, edited):
    src, out = box
    put(src, 'a.pdf')
    first = tidy(src)
    if edited == 'before':
        put(out / 'docs', 'a.pdf', text='edited since')
    second = tidy(out / 'docs', tmp_path / 'far')
    tidy(tmp_path / 'far' / 'docs', out)
    assert undo(second)['success'] == 1  # it is there already
    if edited == 'after':
        put(out / 'docs', 'a.pdf', text='edited since')
    assert files(out) == {'docs/a.pdf': 'edited since'}
    assert undo(first)['success'] == 1 and files(src) == {'a.pdf': 'edited since'}


def test_another_file_at_the_name_of_one_that_came_back_is_not_taken(box, tmp_path):
    """The control for the test above: here the later run did put another file there."""
    src, out = box
    first, _, _ = back_and_forth(box, tmp_path)
    os.remove(out / 'docs' / 'a.pdf')
    put(src, 'a.pdf', text='another a')
    tidy(src, out)
    assert undo(first)['success'] == 0 and files(src) == {}
    assert files(out) == {'docs/a.pdf': 'another a'}


def test_runs_go_back_in_any_order_also_when_a_name_was_used_twice(box, tmp_path):
    src, out = box
    put(src, 'a.pdf', text='one')
    first = tidy(src)
    second = tidy(out / 'docs', tmp_path / 'far')
    put(src, 'a.pdf', text='two')
    third = tidy(src, out)
    fourth = tidy(out / 'docs', tmp_path / 'far')
    assert undo(second)['success'] == 1 and undo(fourth)['success'] == 1
    assert files(out) == {'docs/a.pdf': 'one', 'docs/a (restored).pdf': 'two'}
    assert undo(first)['success'] == 1 and files(src) == {'a.pdf': 'one'}
    assert undo(third)['success'] == 1
    assert files(src) == {'a.pdf': 'one', 'a (restored).pdf': 'two'}


@pytest.fixture()
def clock(monkeypatch):
    """Every look at the clock is a second later than the last, as when a person does all this."""
    seconds = itertools.count()
    monkeypatch.setattr(journal, 'now', lambda: (
        datetime(2026, 1, 1) + timedelta(seconds=next(seconds))).isoformat())


@pytest.mark.parametrize('then', ['edited', 'to another drive and back'])
def test_a_stranger_that_had_the_name_meanwhile_is_not_taken_for_the_file(box, tmp_path, clock, monkeypatch, then):
    """While a.pdf was away, a later run moved another a.pdf from the same place. That run never
    touched the first one, so it is not named and does not stand in the way."""
    src, out = box
    put(src, 'a.pdf')
    first = tidy(src, out)
    second = tidy(out / 'docs', tmp_path / 'two')
    put(out / 'docs', 'a.pdf', text='a stranger')
    third = tidy(out / 'docs', tmp_path / 'three')
    assert undo(second)['success'] == 1
    if then == 'edited':
        put(out / 'docs', 'a.pdf', text='mine, edited')
    else:
        apart(monkeypatch, tmp_path / 'far')
        fourth = tidy(out / 'docs', tmp_path / 'far')
        assert undo(fourth)['success'] == 1
    mine = files(out)['docs/a.pdf']
    assert first in {r['id'] for r in runs() if r['can_go_back']}
    result = undo(first)
    assert (result['success'], result['not_put_back']) == (1, [])
    assert files(src) == {'a.pdf': mine} and files(tmp_path / 'three') == {'docs/a.pdf': 'a stranger'}
    assert undo(third)['success'] == 1 and files(out) == {'docs/a.pdf': 'a stranger'}


def apart(monkeypatch, folder):
    """Make folder another drive: a rename from or to it fails, as between two drives."""
    real = os.rename

    def rename(a, b, **kw):
        if str(a).startswith(str(folder)) != str(b).startswith(str(folder)):
            raise OSError(errno.EXDEV, 'different drive')
        real(a, b, **kw)
    monkeypatch.setattr(os, 'rename', rename)
    monkeypatch.setattr(mover, 'CLAIMS_NAMES', False)


class Killed(BaseException):
    """The backend ends here."""


def kill_at_delete(monkeypatch, path, after):
    """End an Undo at the moment it deletes path, before or after the file is gone."""
    real_unlink, real_append = os.unlink, journal.Run._append
    dead = []

    def unlink(p, **kw):
        if str(p) != str(path):
            return real_unlink(p, **kw)
        if after:
            real_unlink(p)
        dead.append(p)
        raise Killed

    def append(self, *args, **kw):
        if dead:
            raise Killed
        real_append(self, *args, **kw)
    with monkeypatch.context() as patch:
        patch.setattr(os, 'unlink', unlink)
        patch.setattr(journal.Run, '_append', append)
        found = journal.load_all(app_module._runs_dir())
        oldest = found[-1]
        with pytest.raises(Killed):
            organizer.undo_run(oldest, runs=found)
        if oldest._file:
            oldest._file.close()


def test_a_crash_before_the_original_is_deleted_leaves_one_copy_also_after_a_later_run(box, tmp_path, monkeypatch):
    src, out = box
    put(src, 'a.pdf')
    first = tidy(src, out)
    apart(monkeypatch, tmp_path / 'far')
    tidy(out / 'docs', tmp_path / 'far')  # it gets a new number there
    kill_at_delete(monkeypatch, tmp_path / 'far' / 'docs' / 'a.pdf', after=False)
    assert runs() and files(src) == {} and files(tmp_path / 'far') == {'docs/a.pdf': 'this is a.pdf'}
    assert undo(first)['success'] == 1 and files(src) == {'a.pdf': 'this is a.pdf'}


def test_a_file_that_is_back_is_not_missing_while_the_folder_it_left_cannot_be_read(box, tmp_path, monkeypatch):
    src, out = box
    put(src, 'a.pdf')
    apart(monkeypatch, out)
    first = tidy(src, out)
    kill_at_delete(monkeypatch, out / 'docs' / 'a.pdf', after=True)
    real = os.lstat

    def denied(path, **kw):
        if str(path).startswith(str(out / 'docs') + os.sep):
            raise PermissionError(errno.EACCES, 'no access')
        return real(path, **kw)
    with monkeypatch.context() as patch:
        patch.setattr(os, 'lstat', denied)
        [row] = ask(run_id=first)['files']
        assert (row['state'], row['now']) == ('back', str(src / 'a.pdf'))
        result = undo(first)
        assert (result['success'], [f['code'] for f in result['not_put_back']]) == (0, ['failed'])
        assert 'cannot be read now' in result['errors'][0]
    [row] = ask(run_id=first)['files']
    assert row['state'] == 'back' and row['put_back'] and files(src) == {'a.pdf': 'this is a.pdf'}


def test_undoing_the_newest_run_first_leaves_no_file_missing(box, tmp_path):
    src, out = box
    put(src, 'a.pdf', 'b.pdf')
    first = tidy(src)
    second = tidy(out / 'docs', tmp_path / 'far')
    assert undo(second)['success'] == 2 and undo(first)['success'] == 2
    assert [(f['run_id'], f['state'], f['now']) for f in ask(query='a.pdf')['files']] == [
        (run, 'back', str(src / 'a.pdf')) for run in (second, first)]
    # One that the person removes is still missing, for both.
    os.remove(src / 'b.pdf')
    assert [f['state'] for f in ask(query='b.pdf')['files']] == ['missing', 'missing']


def test_a_file_that_went_back_under_another_name_and_then_further_is_found(box, tmp_path):
    src, out = box
    put(src, 'a.pdf')
    first = tidy(src)
    second = tidy(out / 'docs', tmp_path / 'far')
    put(out / 'docs', 'a.pdf', text='a newer one')
    assert undo(second)['conflicts'][0]['restored_as'] == str(out / 'docs' / 'a (restored).pdf')
    assert undo(first)['success'] == 1
    assert files(src) == {'a.pdf': 'this is a.pdf'} and files(out) == {'docs/a.pdf': 'a newer one'}
    assert [(f['run_id'], f['state'], f['now']) for f in ask(query='a.pdf')['files']] == [
        (run, 'back', str(src / 'a.pdf')) for run in (second, first)]


def test_a_file_whose_old_name_another_one_got_in_the_same_undo_is_not_gone(box, tmp_path):
    src, out = box
    put(src, 'a (restored).pdf', text='the first')
    first = tidy(src)
    put(out / 'docs', 'a.pdf', text='the second')
    second = tidy(out / 'docs', tmp_path / 'far')
    put(out / 'docs', 'a.pdf', text='a newer one')
    assert undo(second)['success'] == 2  # the second one goes back first, and gets the name of the first
    assert files(out) == {'docs/a.pdf': 'a newer one', 'docs/a (restored).pdf': 'the second',
                          'docs/a (restored) (restored).pdf': 'the first'}
    assert undo(first)['success'] == 1 and files(src) == {'a (restored).pdf': 'the first'}


def test_a_file_in_a_folder_that_cannot_be_read_now_is_not_gone(box, monkeypatch):
    src, out = box
    put(src, 'a.pdf', 'c.jpg')
    run = tidy(src)
    real = os.lstat

    def denied(path, **kw):
        if os.fspath(path).startswith(str(out / 'docs') + os.sep):
            raise PermissionError(errno.EACCES, 'access denied', str(path))
        return real(path, **kw)
    with monkeypatch.context() as m:
        m.setattr(os, 'lstat', denied)
        result = undo(run)
        assert (result['success'], result['remaining']) == (1, 1)
        [row] = result['not_put_back']
        assert row['code'] == 'failed' and 'access denied' in row['error']
    assert undo(run)['success'] == 1 and set(files(src)) == {'a.pdf', 'c.jpg'}


@pytest.fixture()
def sticks(box, tmp_path, monkeypatch):
    """Where files go is a stick that can be taken out for another one with the same letter."""
    _, out = box
    now = {'number': 11}

    def drive_at(path):
        return now['number'] if os.path.normcase(path).startswith(os.path.normcase(str(out))) else 1
    for module in (journal, history):
        monkeypatch.setattr(module, 'drive_at', drive_at)

    def swap(number):
        os.rename(out, tmp_path / f"stick {now['number']}")
        now['number'] = number
        if (tmp_path / f'stick {number}').exists():
            os.rename(tmp_path / f'stick {number}', out)
    return swap


def test_another_stick_in_place_of_the_one_files_went_to_keeps_its_files(box, sticks):
    src, out = box
    put(src, 'a.pdf', 'b.pdf')
    run = tidy(src)
    sticks(22)
    put(out / 'docs', 'b.pdf', text='of the other stick')
    assert ok(api_client().get('/api/undo'))['run'] is None
    result = undo(run)
    assert (result['success'], [f['code'] for f in result['not_put_back']]) == (0, ['other_drive'] * 2)
    assert files(out) == {'docs/b.pdf': 'of the other stick'} and files(src) == {}
    sticks(11)
    assert undo(run)['success'] == 2 and set(files(src)) == {'a.pdf', 'b.pdf'}


def test_a_drive_copied_to_a_new_one_is_still_the_drive(box, sticks, tmp_path):
    src, out = box
    put(src, 'a.pdf')
    run = tidy(src)
    sticks(22)
    shutil.copytree(tmp_path / 'stick 11', out)
    assert undo(run)['success'] == 1 and files(src) == {'a.pdf': 'this is a.pdf'}


def test_the_drive_of_a_file_is_known_only_where_its_number_stays_the_same(tmp_path):
    found = journal.drive_at(str(tmp_path / 'not' / 'here.pdf'))
    assert found == (os.lstat(tmp_path).st_dev & 0xFFFFFFFF if os.name == 'nt' else None)


# --- Records ---

def test_records_of_earlier_versions_still_work(box, tmp_path):
    src, out = box
    for name in ('a.pdf', 'b.pdf', 'c.pdf'):
        put(src, name)
        tidy(src)
    undo()
    as_written_before(tmp_path)
    assert [(r['moved'], r['can_go_back'], r['back'], r['stayed']) for r in runs()] == [
        (1, 0, 1, None), (1, 1, 0, None), (1, 1, 0, None)]
    assert [(f['name'], f['state']) for f in ask(query='.pdf')['files']] == [
        ('c.pdf', 'back'), ('b.pdf', 'moved'), ('a.pdf', 'moved')]
    assert undo(runs()[2]['id'])['success'] == 1
    assert set(files(src)) == {'a.pdf', 'c.pdf'} and set(files(out)) == {'docs/b.pdf'}


def test_an_earlier_record_does_not_prove_which_file_a_later_run_moved(box, tmp_path):
    src, out = box
    put(src, 'a.pdf')
    first = tidy(src)
    second = tidy(out / 'docs', tmp_path / 'far')
    as_written_before(tmp_path)
    [failure] = undo(first)['not_put_back']
    assert (failure['code'], failure['later_run']['run_id']) == ('moved_again', second)
    assert undo(second)['success'] == 1 and undo(first)['success'] == 1
    assert files(src) == {'a.pdf': 'this is a.pdf'}


def test_a_broken_record_is_left_out_reported_and_never_deleted(box, tmp_path):
    src, _ = box
    put(src, 'a.pdf')
    run = tidy(src)
    broken = {'000900-bad.jsonl': b'\x00\xff no record', '000901-new.jsonl': b'{"v": 99, "id": "x"}\n',
              '000902-list.jsonl': b'[1, 2]\n', '000903-empty.jsonl': b''}
    for name, data in broken.items():
        (tmp_path / 'runs' / name).write_bytes(data)
    found = ask()
    assert [r['id'] for r in found['runs']] == [run] and found['unreadable'] == 4
    assert ask(query='a.pdf')['unreadable'] == 4
    assert undo(run)['success'] == 1
    assert ok(api_client().delete('/api/history')) == {'forgotten': 1, 'kept': 4}
    assert {p.name: p.read_bytes() for p in records(tmp_path)} == broken


def test_a_damaged_line_costs_only_itself(box, tmp_path):
    src, _ = box
    put(src, 'a.pdf', 'b.pdf')
    run = tidy(src)
    [path] = records(tmp_path)
    with open(path, 'ab') as f:
        f.write(b'\xff\xfe{"n": 0, "s"\n[3]\n{"n": "x", "s": "gone"}\n{"s": "gone"}\n')
    assert [(r['moved'], r['can_go_back']) for r in runs()] == [(2, 2)]
    assert undo(run)['success'] == 2


def test_clearing_the_history_forgets_every_run_and_touches_no_file(box, tmp_path):
    src, out = box
    for name in ('a.pdf', 'b.pdf'):
        put(src, name)
        tidy(src)
    before = {k: v for k, v in files(out).items()}
    assert ok(api_client().delete('/api/history')) == {'forgotten': 2, 'kept': 0}
    assert records(tmp_path) == [] and files(out) == before and files(src) == {}
    assert ask()['runs'] == [] and ask(query='a')['total'] == 0
    assert ok(api_client().get('/api/undo')) == {'busy': False, 'run': None}
    put(src, 'c.pdf')
    assert undo(tidy(src))['success'] == 1  # and the next run starts a new one


def test_clearing_keeps_a_run_whose_drive_is_not_connected(box, tmp_path):
    """Its record is the only thing that knows where the file is."""
    folder = tmp_path / 'runs'
    run = journal.start(str(folder), str(box[0]), [{
        'src': str(box[0] / 'a.pdf'), 'dst': str(tmp_path / 'unplugged' / 'a.pdf'), 'category': 'documents'}])
    run.mark(0, 'plan', sync=True, copied=True)
    run.close()
    assert ok(api_client().delete('/api/history')) == {'forgotten': 0, 'kept': 1}
    assert len(records(tmp_path)) == 1


# --- Power cuts ---

CRASH = """
import os, sys
sys.path.insert(0, {backend!r})
from core import journal, organizer
point, runs, run_id = sys.argv[1:]
real_mark, real_move, real_settle = journal.Run.mark, organizer.safe_move, journal.settle
def mark(self, n, state, *args, **kw):
    if point == 'told' and state == 'undone' and self.id != run_id:
        os._exit(9)
    if point == 'moved' and state == 'undone':
        os._exit(9)
    real_mark(self, n, state, *args, **kw)
    if point == 'marked' and state == 'undoing':
        os._exit(9)
def settle(*args, **kw):
    if point == 'settle':
        os._exit(9)
    real_settle(*args, **kw)
    if point == 'end':
        os._exit(9)
journal.Run.mark, journal.settle = mark, settle
found = journal.load_all(runs)
organizer.undo_run(next(r for r in found if r.id == run_id), runs=found)
"""


@pytest.mark.parametrize('point', ['marked', 'moved', 'settle', 'told', 'end'])
def test_a_power_cut_while_an_older_run_goes_back(box, tmp_path, point):
    """The files were moved on by a later run, so two records change."""
    src, out = box
    put(src, 'a.pdf', 'b.pdf')
    first = tidy(src)
    second = tidy(out / 'docs', tmp_path / 'far')
    done = subprocess.run([sys.executable, '-c', CRASH.format(backend=BACKEND), point, str(tmp_path / 'runs'), first])
    assert done.returncode == 9
    contents = lambda: sorted([*files(src).values(), *files(out).values(), *files(tmp_path / 'far').values()])  # noqa: E731
    assert contents() == ['this is a.pdf', 'this is b.pdf']
    back = len(files(src))
    counts = {r['id']: (r['can_go_back'], r['back']) for r in runs()}
    assert counts == {first: (2 - back, back), second: (2 - back, back)}
    # Either run can go on from there.
    undo(first)
    assert files(src) == {'a.pdf': 'this is a.pdf', 'b.pdf': 'this is b.pdf'}
    assert undo(second)['success'] == 0 and contents() == ['this is a.pdf', 'this is b.pdf']


CRASH_AT = """
import errno, os, sys
sys.path.insert(0, {backend!r})
from core import journal, mover, organizer
point, runs, run_id, apart = int(sys.argv[1]), *sys.argv[2:]
real_mark, real_rename = journal.Run.mark, mover.rename_exclusive
at = 0
def step():
    global at
    at += 1
    if at == point:
        os._exit(9)
def mark(self, *args, **kw):
    step()
    real_mark(self, *args, **kw)
    step()
def rename(a, b):  # apart is on another drive
    if a.startswith(apart) != b.startswith(apart):
        raise OSError(errno.EXDEV, 'different drive')
    step()
    real_rename(a, b)
journal.Run.mark, mover.rename_exclusive = mark, rename
found = journal.load_all(runs)
organizer.undo_run(next(r for r in found if r.id == run_id), runs=found)
"""


def test_a_power_cut_in_a_later_undo_leaves_a_file_that_an_earlier_undo_brought_back(box, tmp_path):
    """Run 2 is undone, which brings a.pdf back from where run 3 had put it. Then the power goes
    while the rest of run 3 goes back. On the way a.pdf crossed drives, so it has a new number."""
    src, out = box
    far, farther = tmp_path / 'far', tmp_path / 'farther'
    point = 0
    while True:
        point += 1
        for folder in (src, out, far, farther, tmp_path / 'runs'):
            shutil.rmtree(folder, ignore_errors=True)
        put(src, 'a.pdf')
        first = tidy(src, out)
        second = tidy(out / 'docs', far)
        put(far / 'docs', 'b.pdf')
        third = tidy(far / 'docs', farther)
        script = CRASH_AT.format(backend=BACKEND)
        run = lambda at, run_id: subprocess.run(  # noqa: E731
            [sys.executable, '-c', script, str(at), str(tmp_path / 'runs'), run_id, str(farther)]).returncode
        assert run(0, second) == 0 and files(out) == {'docs/a.pdf': 'this is a.pdf'}
        ended = run(point, third)
        assert ended in (0, 9)
        assert undo(first)['success'] == 1, point
        assert files(src) == {'a.pdf': 'this is a.pdf'}, point
        if ended == 0:
            break
    assert point > 4


def test_undo_of_an_older_run_after_the_backend_is_killed(box, tmp_path):
    """A real backend, killed while the older of two runs goes back."""
    src, out = box
    state = tmp_path / 'state'
    state.mkdir()
    (state / 'frostsweep_config.json').write_text(json.dumps(config(out)))
    count = 1500
    put(src, *(f'{n}.pdf' for n in range(count)))
    server = _Server(state)
    try:
        server.call('POST', '/api/organize', {'folder': str(src)})
        put(src, 'later.jpg')
        server.call('POST', '/api/organize', {'folder': str(src)})
        [later, older] = server.call('GET', '/api/history')['runs']

        def go_back():
            try:
                server.call('POST', '/api/undo', {'run_id': older['id']})
            except OSError:
                pass
        call = threading.Thread(target=go_back)
        call.start()
        while len(os.listdir(src)) < 100:
            time.sleep(0.002)
    finally:
        server.kill()
    call.join()
    left = len(files(out / 'docs'))
    assert 0 < left < count, 'the kill missed the Undo'
    server = _Server(state)
    try:
        [_, now] = server.call('GET', '/api/history')['runs']
        assert (now['can_go_back'], now['back']) == (left, count - left)
        assert server.call('POST', '/api/undo', {'run_id': older['id']})['success'] == left
        assert set(files(out)) == {'image/later.jpg'} and len(files(src)) == count
    finally:
        server.kill()


# --- Anything in any order ---

def everything(root):
    return sorted(p.read_text(encoding='utf-8') for p in root.rglob('*')
                  if p.is_file() and 'runs' not in p.parts and p.suffix not in ('.json',))


@pytest.mark.parametrize('seed', range(25))
def test_after_runs_and_undos_in_any_order_every_file_exists_once(box, tmp_path, seed):
    """Random runs over three folders that send files to each other, with new, deleted and edited
    files in between, and Undo of any run or of single files. After every step each content is
    there exactly once, and a file that a run says is back is the file that run moved."""
    rng = random.Random(seed)
    spots = [tmp_path / name for name in ('one', 'two', 'three')]
    for spot in spots:
        spot.mkdir()
    contents, moved, made = set(), {}, 0  # moved: what each item of each run moved
    names = ['a.pdf', 'b.pdf', 'c.jpg', 'c.mov', 'd.jpg']

    def alive():
        return [p for p in tmp_path.rglob('*') if p.is_file() and p.suffix in ('.pdf', '.jpg', '.mov')]

    for _ in range(30):
        step = rng.choice(['new', 'new', 'run', 'run', 'run', 'undo', 'undo', 'item', 'edit', 'delete'])
        if step == 'new':
            for name in rng.sample(names, 3):
                spot = rng.choice(spots) / name
                if not os.path.lexists(spot):
                    made += 1
                    spot.write_text(f'content {made}' + 'x' * rng.randrange(3))
                    contents.add(spot.read_text())
        elif step in ('edit', 'delete') and alive():
            victim = rng.choice(sorted(alive()))
            contents.remove(victim.read_text())
            if step == 'delete':
                victim.unlink()
            else:
                made += 1
                victim.write_text(f'content {made}')
                contents.add(victim.read_text())
        elif step == 'run':
            here, *there = rng.sample(spots, 3)
            app_module._app_config = {
                'documents': ['.pdf'], 'documents_location': str(there[0]),
                'image': ['.jpg', '.mov'], 'image_location': str(rng.choice([there[1], there[1] / 'image'])),
                'other_files': [], 'other_files_location': str(tmp_path / 'other')}
            before = {str(p): p.read_text() for p in alive()}
            run = tidy(here)
            if run:
                for row in ask(run_id=run, limit=200)['files']:
                    moved[run, row['item']] = before[row['was']]
        elif runs():
            run = rng.choice(runs())['id']
            rows = {f['item']: f for f in ask(run_id=run, limit=200)['files']}
            items = [rng.choice(sorted(rows))] if step == 'item' else None
            before = {n: open(f['now'], encoding='utf-8').read() for n, f in rows.items() if f['state'] == 'moved'}
            result = undo(run, items)
            assert result['success'] + result['failed'] <= len(rows)
            for f in ask(run_id=run, limit=200)['files']:
                if f['state'] == 'back' and f['item'] in before:
                    now = open(f['now'], encoding='utf-8').read()
                    assert now == before[f['item']], (seed, step, f)
        assert sorted(p.read_text() for p in alive()) == sorted(contents), (seed, step)
        for f in ask(query='.', limit=200)['files']:
            if f['state'] == 'moved':
                assert os.path.exists(f['now'])
            # A file that is still where its run put it can go back
            elif f['state'] == 'missing' and os.path.exists(f['now']):
                now = open(f['now'], encoding='utf-8').read()
                assert now != moved[f['run_id'], f['item']], (seed, step, f)
    assert not [p for p in tmp_path.rglob('.frostsweep-*')]
