"""One job at a time, how far it is, and Stop, through the API and with real threads: a job is
held up at a known point while another call comes in.

Everything happens under tmp_path, with invented files.
"""
import errno
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

import main as app_module
from core import duplicates, journal, organizer, scanner
from core.config import get_default_config
from core.jobs import JobBusy, JobSlot, Stopped
from tests.client import api_client

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IDLE = {'running': False, 'id': None, 'kind': None, 'current': 0, 'total': None, 'file': None,
        'cancelled': False}
AT_ONCE = 5.0  # seconds. A call that waits for the undo record here waits far longer


@pytest.fixture()
def box(tmp_path, monkeypatch):
    """An app with the default rules, every folder in tmp_path/out, and a source folder."""
    out = tmp_path / 'out'
    config = get_default_config()
    for key in [k for k in config if k.endswith('_location')]:
        config[key] = str(out / key[:-len('_location')])
    for name, value in {
        '_config_path': str(tmp_path / 'config.json'), '_recent_path': str(tmp_path / 'recent.json'),
        '_app_config': config, '_recent_folders': [], '_plan': None, '_jobs': JobSlot(),
        'JOB_WAIT_SECONDS': 60.0, 'STATUS_WAIT_SECONDS': 60.0,
    }.items():
        monkeypatch.setattr(app_module, name, value)
    src = tmp_path / 'src'
    src.mkdir()
    return src, out


class Gate:
    """Holds a function up when it is called for the n-th time, until the test lets it go on."""

    def __init__(self, monkeypatch, owner, name, n=1, before=True):
        self.reached, self._go = threading.Event(), threading.Event()
        self._calls, self._real = 0, getattr(owner, name)

        def held(*args, **kwargs):
            self._calls += 1
            if self._calls != n:
                return self._real(*args, **kwargs)
            if before:
                self._hold()
                return self._real(*args, **kwargs)
            result = self._real(*args, **kwargs)
            self._hold()
            return result
        monkeypatch.setattr(owner, name, held)

    def _hold(self):
        self.reached.set()
        assert self._go.wait(30), 'the test never let the job go on'

    def open(self):
        self._go.set()

    def wait(self):
        assert self.reached.wait(30), 'the job never came to the gate'


def readers():
    """The threads that read files to compare them."""
    return [t.name for t in threading.enumerate() if t.name.startswith('compare')]


class Call(threading.Thread):
    """A request on a thread of its own. result() waits for the reply."""

    def __init__(self, method, path, body=None):
        super().__init__(daemon=True)
        self._ask = lambda: api_client().request(method, path, json=body)
        self._reply = None
        self.start()

    def run(self):
        self._reply = self._ask()

    def result(self, status=200):
        self.join(30)
        assert self._reply is not None, 'no reply'
        assert self._reply.status_code == status, self._reply.text
        return self._reply.json()


def put(root, files):
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text if isinstance(text, bytes) else text.encode())


def tree(root):
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob('*') if p.is_file()}


def ok(r):
    assert r.status_code == 200, r.text
    return r.json()


def preview(src, **extra):
    return ok(api_client().post('/api/preview', json={'folder': str(src), 'recursive': True, **extra}))


def move(plan):
    return Call('POST', '/api/organize', {'plan_id': plan['plan_id']})


def job():
    return ok(api_client().get('/api/job'))


def stop(job_id):
    return ok(api_client().post('/api/job/cancel', json={'id': job_id}))['cancelled']


def at_once(method, path, body=None):
    began = time.monotonic()
    r = api_client().request(method, path, json=body)
    assert time.monotonic() - began < AT_ONCE, f'{method} {path} waited'
    return r


def names(rows):
    return [os.path.basename(r['source']) for r in rows]


# --- One job at a time ---

def hold_job(kind, src, monkeypatch):
    """Start a job of this kind that is held up while it works on files."""
    if kind == 'undo':
        move(preview(src)).result()
    if kind in ('organize', 'undo'):
        plan = preview(src) if kind == 'organize' else None
        gate = Gate(monkeypatch, organizer, 'safe_move')
        call = move(plan) if plan else Call('POST', '/api/undo')
    elif kind == 'duplicates':
        gate = Gate(monkeypatch, duplicates, '_open')
        call = Call('POST', '/api/duplicates', {'folder': str(src)})
    else:
        gate = Gate(monkeypatch, app_module, 'build_plan')
        call = Call('POST', '/api/preview', {'folder': str(src)})
    gate.wait()
    return gate, call


@pytest.mark.parametrize('running, said', [
    ('organize', 'FrostSweep is already moving files.'),
    ('undo', 'FrostSweep is putting files back.'),
    ('duplicates', 'FrostSweep is looking for copies.'),
])
def test_a_second_job_is_told_busy_at_once(box, monkeypatch, running, said):
    """A plan being made is the exception: it makes way (see The newest plan wins)."""
    src, out = box
    put(src, {'a.pdf': 'same', 'b.pdf': 'same'})
    plan = preview(src)
    gate, call = hold_job(running, src, monkeypatch)
    try:
        now = job()
        assert (now['running'], now['kind']) == (True, running)
        others = {
            ('/api/organize', 'plan'): {'plan_id': plan['plan_id']},
            ('/api/organize', 'folder'): {'folder': str(src)},
            ('/api/undo', ''): {},
            ('/api/duplicates', ''): {'folder': str(src)},
            ('/api/preview', ''): {'folder': str(src)},
            ('/api/organize', 'dry'): {'folder': str(src), 'dry_run': True},
        }
        if running in ('organize', 'undo'):
            others['/api/export-log', ''] = {'save_path': str(src / 'log.csv')}
        before = tree(src), tree(out)
        for (path, _), body in others.items():
            r = at_once('POST', path, body)
            assert (r.status_code, r.json()) == (409, {
                'detail': f'{said} Try again when it has finished.', 'code': 'busy'})
        assert (tree(src), tree(out)) == before
        assert job()['id'] == now['id']
    finally:
        gate.open()
    call.result()
    assert job() == IDLE


@pytest.mark.parametrize('running', ['organize', 'undo', 'duplicates', 'preview'])
def test_settings_and_status_answer_at_once_while_a_job_runs(box, monkeypatch, running):
    src, out = box
    put(src, {'a.pdf': 'same', 'b.pdf': 'same'})
    gate, call = hold_job(running, src, monkeypatch)
    try:
        assert not app_module._state_lock.locked()
        config = ok(at_once('GET', '/api/config'))
        ok(at_once('GET', '/api/recent-folders'))
        ok(at_once('GET', '/api/health'))
        assert ok(at_once('GET', '/api/job'))['running']
        status = ok(at_once('GET', '/api/undo'))
        assert status == {'busy': running in ('organize', 'undo'), 'run': None}
        saved = ok(at_once('PUT', '/api/config', {'categories': [
            {'name': name, 'extensions': config['config'][name],
             'destination': config['config'][f'{name}_location']}
            for name in config['categories']]}))
        assert saved == config
        ok(at_once('POST', '/api/categories', {'name': 'models', 'extensions': ['.stl'],
                                               'destination': str(out / 'models')}))
        ok(at_once('DELETE', '/api/categories/models'))
    finally:
        gate.open()
    if running == 'preview':  # its rules changed meanwhile, as before
        assert call.result(409)['code'] == 'categories_changed'
    else:
        call.result()


def test_a_busy_answer_keeps_the_plan_for_later(box, monkeypatch):
    src, out = box
    put(src, {'a.pdf': 'same', 'b.pdf': 'same'})
    plan = preview(src)
    gate, call = hold_job('duplicates', src, monkeypatch)
    try:
        assert move(plan).result(409)['code'] == 'busy'
    finally:
        gate.open()
    call.result()
    assert move(plan).result()['total_moved'] == 2


def test_a_job_that_fails_frees_the_slot(box, monkeypatch):
    src, _ = box
    put(src, {'a.pdf': '1'})
    with monkeypatch.context() as m:
        m.setattr(app_module, 'build_plan', lambda *a, **kw: 1 / 0)
        r = api_client(raise_server_exceptions=False).post('/api/preview', json={'folder': str(src)})
        assert r.json()['code'] == 'internal_error'
    assert job() == IDLE
    assert preview(src)['total'] == 1


# --- How far a job is ---

def test_moving_counts_the_files_it_comes_to(box, monkeypatch):
    src, out = box
    put(src, {f'{n}.pdf': str(n) for n in range(5)})
    plan = preview(src)
    assert job() == IDLE
    gate = Gate(monkeypatch, organizer, 'safe_move', n=3)
    call = move(plan)
    gate.wait()
    try:
        now = job()
        assert len(now.pop('id')) >= 32
        third = plan['items'][2]['source']
        assert now == {'running': True, 'kind': 'organize', 'current': 3, 'total': 5,
                       'file': third, 'cancelled': False}
        assert os.path.exists(third) and len(tree(out)) == 2
    finally:
        gate.open()
    result = call.result()
    assert (result['total_moved'], result['stopped']) == (5, False)

    gate = Gate(monkeypatch, organizer, 'safe_move', n=2)
    call = Call('POST', '/api/undo')
    gate.wait()
    try:
        now = job()
        assert (now['kind'], now['current'], now['total']) == ('undo', 2, 5)
        assert now['file'] == plan['items'][3]['source']  # where it goes back to, newest first
    finally:
        gate.open()
    undone = call.result()
    assert (undone['success'], undone['remaining'], undone['stopped']) == (5, 0, False)


def test_looking_through_counts_without_a_total(box, monkeypatch):
    """The scan cannot know how many files there are before it has seen them."""
    src, _ = box
    put(src, {'a.pdf': '1', 'b.pdf': '2', 'proj/package.json': '{}', 'sub/c.xyz': '3',
              '.env': '4'})
    gate = Gate(monkeypatch, app_module, 'build_plan')
    call = Call('POST', '/api/preview', {'folder': str(src), 'recursive': True})
    gate.wait()
    try:
        now = job()
        # A project is one folder, kept whole: the files in it are not looked at.
        assert (now['kind'], now['current'], now['total']) == ('preview', 4, None)
        assert Path(now['file']).is_relative_to(src)
    finally:
        gate.open()
    call.result()

    # In one step the same job first looks through the folder, then moves.
    look, first = (Gate(monkeypatch, app_module, 'build_plan'),
                   Gate(monkeypatch, organizer, 'safe_move'))
    call = Call('POST', '/api/organize', {'folder': str(src), 'recursive': True})
    look.wait()
    looking = job()
    look.open()
    first.wait()
    moving = job()
    first.open()
    assert looking['id'] == moving['id'] and looking['kind'] == moving['kind'] == 'organize'
    assert (looking['total'], moving['current'], moving['total']) == (None, 1, 2)
    assert call.result()['total_moved'] == 2


def test_looking_for_copies_counts_each_file_once(tmp_path):
    """Only files that share their size are read. A big one may be read twice."""
    big, small = duplicates.SMALL_FILE + 1, 10
    put(tmp_path, {
        'one.bin': b'x', 'empty': b'', 's1': b'a' * small, 's2': b'a' * small, 's3': b'b' * small,
        'b1': b'c' * big, 'b2': b'c' * big, 'b3': b'd' * big, 'b4': b'e' + b'c' * (big - 1),
    })
    seen = []

    class Watching(duplicates.Watch):
        def at(self, current, total, file):
            seen.append((current, total))
    found = duplicates.detect_duplicates(
        [str(p) for p in sorted(tmp_path.iterdir())], Watching())
    assert found['summary']['content_dupe_groups'] == 2
    assert {total for _, total in seen} == {7}
    counts = [current for current, _ in seen]
    assert counts == sorted(counts) and counts[0] == 1 and counts[-1] == 7
    assert len(counts) == 9  # b1 and b2 were read twice, and counted once


@pytest.mark.parametrize('path, body, total', [
    ('/api/preview', {}, 4), ('/api/organize', {'dry_run': True}, 4),
    # This job moves files, so a total would read as files that move.
    ('/api/organize', {}, None),
])
def test_a_plan_says_how_many_files_it_has_compared(box, monkeypatch, path, body, total):
    src, _ = box
    put(src, {'a.pdf': 'same', 'b.pdf': 'same', 'c.pdf': 'else', 'd.pdf': 'more',
              'e.pdf': 'a size of its own', 'f.jpg': 'same'})
    seen = []
    real = duplicates._digest

    def digest(*args):
        seen.append(job())
        return real(*args)
    monkeypatch.setattr(duplicates, '_digest', digest)
    monkeypatch.setattr(duplicates, 'READERS', 1)
    Call('POST', path, {'folder': str(src), 'dup_strategy': 'Skip duplicates', **body}).result()
    assert len(seen) == 4
    # It may be read just before the job hears of the first file, so only the last one is sure.
    assert seen[-1]['total'] == total
    assert (seen[-1]['current'] == 6) if total is None else (1 <= seen[-1]['current'] <= 4)


def test_a_name_that_is_no_valid_text_does_not_break_the_status():
    slot = JobSlot()
    with slot.run('organize') as running:
        running.at(1, 2, 'half\ud800.pdf')
        assert slot.status()['file'] == 'half?.pdf'


# --- Stop while files move ---

def test_stop_between_two_files_keeps_what_moved_and_undo_puts_all_back(box, monkeypatch):
    src, out = box
    put(src, {f'{n}.pdf': str(n) for n in range(4)} | {'z.jpg': 'z'})
    before = tree(src)
    plan = preview(src)
    gate = Gate(monkeypatch, organizer, 'safe_move', n=2)
    call = move(plan)
    gate.wait()
    assert stop(job()['id']) is True
    assert job()['cancelled'] is True
    gate.open()
    result = call.result()

    sources = [i['source'] for i in plan['items']]
    assert result['stopped'] is True and result['errors'] == []
    assert [m[0] for m in result['moves']] == sources[:2] and result['total_moved'] == 2
    assert [(s['source'], s['code'], s['reason'], s['match']) for s in result['skipped']] == [
        (path, 'stopped', 'Not moved, because the run was stopped first', None)
        for path in sources[2:]]
    assert [os.path.exists(path) for path in sources] == [False, False, True, True, True]
    assert job() == IDLE

    # The record never says the others moved, and holds nothing unsettled for recovery to guess.
    [path] = (app_module._runs_dir() / Path(f) for f in os.listdir(app_module._runs_dir())
              if f.endswith('.jsonl'))
    assert [i['s'] for i in journal._load(str(path)).items.values()] == ['moved'] * 2 + ['failed'] * 3

    status = ok(api_client().get('/api/undo'))
    assert status['run']['count'] == 2
    undone = ok(api_client().post('/api/undo', json={'run_id': status['run']['id']}))
    assert (undone['success'], undone['failed'], undone['remaining']) == (2, 0, 0)
    assert tree(src) == before and not out.exists()


def test_the_rest_can_be_moved_later_and_every_run_undone(box, monkeypatch):
    src, out = box
    put(src, {f'{n}.pdf': str(n) for n in range(6)})
    before = tree(src)
    gate = Gate(monkeypatch, organizer, 'safe_move', n=3)
    call = move(preview(src))
    gate.wait()
    stop(job()['id'])
    gate.open()
    assert call.result()['total_moved'] == 3
    assert move(preview(src)).result()['total_moved'] == 3
    for _ in range(2):
        assert ok(api_client().post('/api/undo'))['success'] == 3
    assert ok(api_client().get('/api/undo')) == {'busy': False, 'run': None}
    assert tree(src) == before


def test_stop_during_the_last_file_is_too_late(box, monkeypatch):
    src, _ = box
    put(src, {'a.pdf': '1', 'b.pdf': '2'})
    gate = Gate(monkeypatch, organizer, 'safe_move', n=2)
    call = move(preview(src))
    gate.wait()
    assert stop(job()['id'])
    gate.open()
    result = call.result()
    assert (result['total_moved'], result['stopped'], result['skipped']) == (2, False, [])


def test_stop_before_the_first_file_moves_nothing_and_leaves_no_run(box, monkeypatch):
    src, out = box
    put(src, {'a.pdf': '1', 'b.pdf': '2'})
    before = tree(src)
    gate = Gate(monkeypatch, app_module, 'execute_plan')
    call = move(preview(src))
    gate.wait()
    stop(job()['id'])
    gate.open()
    result = call.result()
    assert (result['total_moved'], result['stopped']) == (0, True)
    assert sorted(names(result['skipped'])) == ['a.pdf', 'b.pdf']
    assert tree(src) == before and not out.exists()
    assert ok(api_client().get('/api/undo'))['run'] is None


@pytest.mark.parametrize('held', [1, 2, 3])
def test_stop_during_a_set_finishes_the_set(box, monkeypatch, held):
    src, out = box
    put(src, {'IMG_1.HEIC': 'h', 'IMG_1.MOV': 'm', 'IMG_1.aae': 'e', 'z.pdf': 'z', 'y.pdf': 'y'})
    before = tree(src)
    plan = preview(src)
    assert [bool(i['unit']) for i in plan['items']] == [True] * 3 + [False] * 2
    gate = Gate(monkeypatch, organizer, 'safe_move', n=held)
    call = move(plan)
    gate.wait()
    stop(job()['id'])
    gate.open()
    result = call.result()
    assert result['total_moved'] == 3 and result['stopped']
    assert sorted(os.listdir(out / 'images')) == ['IMG_1.HEIC', 'IMG_1.MOV', 'IMG_1.aae']
    assert sorted(names(result['skipped'])) == ['y.pdf', 'z.pdf']
    assert ok(api_client().post('/api/undo'))['success'] == 3
    assert tree(src) == before


def test_stop_during_a_set_that_cannot_finish_puts_it_back(box, monkeypatch):
    src, out = box
    put(src, {'IMG_1.HEIC': 'h', 'IMG_1.MOV': 'm', 'z.pdf': 'z'})
    before = tree(src)
    plan = preview(src)
    real = organizer.safe_move

    def refuse_the_video(a, b, *rest):
        if a.endswith('.MOV'):
            stop(job()['id'])
            raise PermissionError(errno.EACCES, 'in use')
        real(a, b, *rest)
    monkeypatch.setattr(organizer, 'safe_move', refuse_the_video)
    result = move(plan).result()
    assert result['total_moved'] == 0 and result['stopped']
    assert {os.path.basename(s['source']): s['code'] for s in result['skipped']} == {
        'IMG_1.HEIC': 'put_back', 'z.pdf': 'stopped'}
    assert tree(src) == before


@pytest.fixture()
def other_drive(monkeypatch):
    """Every move between folders looks like a move between drives."""
    for name in ('rename', 'replace'):
        def fake(a, b, real=getattr(os, name)):
            if os.path.dirname(a) != os.path.dirname(b):
                raise OSError(errno.EXDEV, 'different drive')
            real(a, b)
        monkeypatch.setattr(os, name, fake)


def test_stop_during_a_copy_to_another_drive_finishes_that_copy(box, monkeypatch, other_drive):
    src, out = box
    contents = {f'{n}.pdf': os.urandom(300_000) for n in range(3)}
    put(src, contents)
    plan = preview(src)
    second = plan['items'][1]
    half, go = threading.Event(), threading.Event()
    real = shutil.copy2

    def slow(a, b):
        if a == second['source']:
            Path(b).write_bytes(Path(a).read_bytes()[:150_000])
            half.set()
            assert go.wait(30)
        return real(a, b)
    monkeypatch.setattr(shutil, 'copy2', slow)
    call = move(plan)
    assert half.wait(30)
    assert stop(job()['id'])
    # Half a copy is there under its scratch name only, and the original is untouched.
    assert Path(second['source']).read_bytes() == contents['1.pdf']
    assert not os.path.exists(second['target'])
    go.set()
    result = call.result()
    assert result['total_moved'] == 2 and result['stopped']
    left = plan['items'][2]
    assert tree(src) == {'2.pdf': contents['2.pdf']} and not os.path.exists(left['target'])
    assert tree(out) == {f'documents/{n}': contents[n] for n in ('0.pdf', '1.pdf')}  # no .part
    assert ok(api_client().post('/api/undo'))['success'] == 2
    assert tree(src) == contents


def test_a_copy_that_fails_after_stop_leaves_the_original(box, monkeypatch, other_drive):
    src, out = box
    put(src, {'0.pdf': 'zero', '1.pdf': 'one'})

    def full(a, b, *args, **kwargs):
        with open(b, 'wb') as f:
            f.write(b'ze')  # half of it, then the disk is full
        stop(job()['id'])
        raise OSError(errno.ENOSPC, 'No space left on device')
    monkeypatch.setattr(shutil, 'copy2', full)
    result = move(preview(src)).result()
    assert (result['total_moved'], result['stopped'], len(result['errors'])) == (0, True, 1)
    assert tree(src) == {'0.pdf': b'zero', '1.pdf': b'one'} and tree(out) == {}


def test_a_late_stop_never_stops_the_next_job(box, monkeypatch):
    src, _ = box
    put(src, {'a.pdf': '1', 'b.pdf': '2'})
    gate = Gate(monkeypatch, organizer, 'safe_move')
    call = move(preview(src))
    gate.wait()
    old = job()['id']
    gate.open()
    assert call.result()['total_moved'] == 2
    assert stop(old) is False
    gate = Gate(monkeypatch, organizer, 'safe_move')
    call = Call('POST', '/api/undo')
    gate.wait()
    assert job()['id'] != old
    assert stop(old) is False and stop('') is False
    assert job()['cancelled'] is False
    gate.open()
    assert call.result()['success'] == 2
    assert api_client().post('/api/job/cancel').status_code == 422  # it must say which job


# --- Stop while files go back ---

def test_a_stopped_undo_is_finished_by_the_next_one(box, monkeypatch):
    src, out = box
    put(src, {f'{n}.pdf': str(n) for n in range(5)})
    before = tree(src)
    assert move(preview(src)).result()['total_moved'] == 5
    gate = Gate(monkeypatch, organizer, 'safe_move', n=2)
    call = Call('POST', '/api/undo')
    gate.wait()
    stop(job()['id'])
    gate.open()
    result = call.result()
    assert result == {'success': 2, 'failed': 0, 'errors': [], 'not_put_back': [],
                      'conflicts': [], 'remaining': 3,
                      'stopped': True}
    assert len(tree(src)) == 2 and len(tree(out)) == 3
    assert ok(api_client().get('/api/undo'))['run']['count'] == 3
    # Another run in between does not lose the rest.
    assert move(preview(src)).result()['total_moved'] == 2
    assert ok(api_client().post('/api/undo'))['success'] == 2
    assert ok(api_client().post('/api/undo'))['success'] == 3
    assert tree(src) == before and not out.exists()


@pytest.mark.parametrize('held', [1, 2, 3, 4])
def test_a_stopped_undo_does_not_split_a_set(box, monkeypatch, held):
    src, out = box
    put(src, {'IMG_1.HEIC': 'h', 'IMG_1.MOV': 'm', 'IMG_2.HEIC': 'i', 'IMG_2.MOV': 'n', 'a.pdf': 'a',
              'z.pdf': 'z'})
    before = tree(src)
    assert move(preview(src)).result()['total_moved'] == 6
    gate = Gate(monkeypatch, organizer, 'safe_move', n=held)
    call = Call('POST', '/api/undo')
    gate.wait()
    first = Path(job()['file']).stem
    stop(job()['id'])
    gate.open()
    result = call.result()
    assert result['stopped']
    back = {Path(n).stem for n in tree(src)}
    for photo in ('IMG_1', 'IMG_2'):
        assert sum(n.startswith(photo) for n in tree(src)) in (0, 2)
    assert first in back
    assert ok(api_client().post('/api/undo'))['remaining'] == 0
    assert tree(src) == before


def test_a_record_from_before_sets_were_written_can_be_undone_and_stopped(tmp_path):
    slot = JobSlot()
    put(tmp_path, {'out/a': '1', 'out/b': '2'})
    run = journal.Run()
    run.items = {n: {'s': 'moved', 'src': str(tmp_path / name), 'dst': str(tmp_path / 'out' / name)}
                 for n, name in enumerate('ab')}
    with slot.run('undo') as running:
        running.stop()
        result = organizer.undo_run(run, running)
    assert (result['success'], result['remaining'], result['stopped']) == (0, 2, True)
    assert organizer.undo_run(run)['success'] == 2


# --- Stop while it only looks ---

def test_stop_ends_looking_through_and_keeps_the_plan_before(box, monkeypatch, tmp_path):
    src, out = box
    put(src, {'a.pdf': '1'})
    put(tmp_path / 'other', {f'{n}.pdf': str(n) for n in range(50)})
    before = preview(src)
    asked = []
    real = scanner.safety.file_skip_reason
    reached, go = threading.Event(), threading.Event()

    def slow(name, st, siblings):
        asked.append(name)
        if len(asked) == 10:
            reached.set()
            assert go.wait(30)
        return real(name, st, siblings)
    monkeypatch.setattr(scanner.safety, 'file_skip_reason', slow)
    call = Call('POST', '/api/preview', {'folder': str(tmp_path / 'other')})
    assert reached.wait(30)
    now = job()
    assert (now['kind'], now['current'], now['total']) == ('preview', 10, None)
    assert stop(now['id'])
    go.set()
    assert call.result(409) == {'detail': 'Stopped before it had finished. Nothing was moved.',
                                'code': 'stopped'}
    assert len(asked) == 10  # it stopped at the next file
    assert job() == IDLE
    # The page goes back to the folder it had, whose plan can still run.
    assert move(before).result()['total_moved'] == 1


@pytest.mark.parametrize('owner, name, n', [
    (organizer.ContentTypes, '_read', 2), (organizer, '_folder_id', 1),
    (app_module, 'plan_families', 1), (duplicates, '_open', 1),
], ids=['reading first bytes', 'planning', 'finding sets', 'comparing'])
@pytest.mark.parametrize('path', ['/api/preview', '/api/organize'])
def test_stop_is_heard_in_every_part_of_planning(box, monkeypatch, owner, name, n, path):
    """Also in one step: nothing has moved while the plan is made, so nothing moves at all."""
    src, out = box
    put(src, {'a.pdf': 'same', 'b.pdf': 'same', 'c': '1', 'd': '2', 'e.pdf': 'other'})
    before = tree(src)
    gate = Gate(monkeypatch, owner, name, n=n)
    call = Call('POST', path, {'folder': str(src), 'dup_strategy': 'Skip duplicates'})
    gate.wait()
    stop(job()['id'])
    gate.open()
    assert call.result(409)['code'] == 'stopped'
    assert tree(src) == before and not out.exists()
    assert app_module._plan is None
    assert ok(api_client().get('/api/undo')) == {'busy': False, 'run': None}


def test_a_plan_stopped_when_it_was_nearly_done_is_not_kept(box, monkeypatch):
    src, _ = box
    put(src, {'a.pdf': '1'})
    before = preview(src)
    gate = Gate(monkeypatch, app_module, 'build_plan', before=False)
    call = Call('POST', '/api/preview', {'folder': str(src)})
    gate.wait()
    stop(job()['id'])
    gate.open()
    call.result(409)
    assert move(before).result()['total_moved'] == 1


@pytest.mark.parametrize('path', ['/api/duplicates', '/api/preview', '/api/organize'])
def test_stop_need_not_wait_for_the_end_of_a_large_file(box, monkeypatch, path):
    src, _ = box
    put(src, {'a.pdf': b'x' * 3_000_000, 'b.pdf': b'x' * 3_000_000})
    pieces = []  # of files that are read in full, not their first and last parts
    real = duplicates.hashlib.md5

    class Slow:
        def __init__(self):
            self._h = real()

        def update(self, data):
            if len(data) > duplicates.PART_SIZE:
                pieces.append(len(data))
                if len(pieces) == 3:
                    stop(job()['id'])
            self._h.update(data)

        def hexdigest(self):
            return self._h.hexdigest()
    monkeypatch.setattr(duplicates.hashlib, 'md5', Slow)
    body = {'folder': str(src), 'dup_strategy': 'Skip duplicates'}
    assert Call('POST', path, body).result(409)['code'] == 'stopped'
    assert len(pieces) == 3
    assert readers() == []


# --- The newest plan wins ---

def test_a_newer_plan_takes_the_place_of_one_being_made(box, monkeypatch, tmp_path):
    src, _ = box
    put(src, {'a.pdf': '1'})
    put(tmp_path / 'newer', {'b.pdf': '2'})
    gate = Gate(monkeypatch, app_module, 'build_plan')
    older = Call('POST', '/api/preview', {'folder': str(src)})
    gate.wait()
    first = job()['id']
    newer = Call('POST', '/api/preview', {'folder': str(tmp_path / 'newer')})
    deadline = time.monotonic() + 10
    while not job()['cancelled']:  # the newer one told it to stop, and waits for it
        assert time.monotonic() < deadline
        time.sleep(0.01)
    assert job()['id'] == first
    gate.open()
    assert older.result(409)['code'] == 'stopped'
    plan = newer.result()
    assert names(plan['items']) == ['b.pdf']
    assert app_module._plan[0] == plan['plan_id']


def test_of_three_plans_asked_for_only_the_newest_is_made(box, monkeypatch, tmp_path):
    src, _ = box
    for name in ('one', 'two', 'three'):
        put(tmp_path / name, {f'{name}.pdf': name})
    made = []
    real = app_module.scanner.scan_folder
    monkeypatch.setattr(app_module.scanner, 'scan_folder', lambda folder, *a, **kw: (
        made.append(os.path.basename(folder)), real(folder, *a, **kw))[1])
    gate = Gate(monkeypatch, app_module, 'build_plan')
    one = Call('POST', '/api/preview', {'folder': str(tmp_path / 'one')})
    gate.wait()
    two = Call('POST', '/api/preview', {'folder': str(tmp_path / 'two')})
    while app_module._jobs._newest_plan < 2:
        time.sleep(0.01)
    three = Call('POST', '/api/preview', {'folder': str(tmp_path / 'three')})
    while app_module._jobs._newest_plan < 3:
        time.sleep(0.01)
    gate.open()
    assert one.result(409)['code'] == two.result(409)['code'] == 'stopped'
    assert names(three.result()['items']) == ['three.pdf']
    assert made == ['one', 'three']  # the one in the middle never looked at its folder


def test_a_plan_that_does_not_stop_in_time_makes_the_newer_one_busy(box, monkeypatch):
    """Such as one that waits for a network drive. The newer one does not wait for ever."""
    src, _ = box
    put(src, {'a.pdf': '1'})
    monkeypatch.setattr(app_module, 'PLAN_WAIT_SECONDS', 0.2)
    gate = Gate(monkeypatch, app_module, 'build_plan')
    older = Call('POST', '/api/preview', {'folder': str(src)})
    gate.wait()
    try:
        assert at_once('POST', '/api/preview', {'folder': str(src)}).json()['code'] == 'busy'
    finally:
        gate.open()
    assert older.result(409)['code'] == 'stopped'
    assert preview(src)['total'] == 1


# --- A plan makes way for what is asked next ---

def wait_until(true):
    deadline = time.monotonic() + 10
    while not true():
        assert time.monotonic() < deadline
        time.sleep(0.01)


@pytest.mark.parametrize('asked', ['undo', 'plan', 'folder', 'duplicates'])
def test_a_plan_being_made_makes_way(box, monkeypatch, tmp_path, asked):
    """Nobody may want that plan any more, and a large folder takes minutes. Undo must not wait
    for it, least of all with a word about files that are being moved."""
    src, out = box
    put(src, {'a.pdf': '1', 'b.pdf': '2'})
    put(tmp_path / 'large', {f'{n}.pdf': str(n) for n in range(20)})
    before = tree(src)
    plan = preview(src)
    if asked == 'undo':
        move(plan).result()
    gate = Gate(monkeypatch, scanner.safety, 'file_skip_reason', n=5)
    unwanted = Call('POST', '/api/preview', {'folder': str(tmp_path / 'large')})
    gate.wait()
    path, body = {
        'undo': ('/api/undo', {}), 'plan': ('/api/organize', {'plan_id': plan['plan_id']}),
        'folder': ('/api/organize', {'folder': str(src)}),
        'duplicates': ('/api/duplicates', {'folder': str(src)}),
    }[asked]
    call = Call('POST', path, body)
    wait_until(lambda: job()['cancelled'])
    gate.open()
    result = call.result()
    assert unwanted.result(409)['code'] == 'stopped'
    if asked == 'undo':
        assert result['success'] == 2 and tree(src) == before and not out.exists()
    elif asked != 'duplicates':
        assert result['total_moved'] == 2
    assert len(tree(tmp_path / 'large')) == 20
    assert job() == IDLE


def test_undo_comes_before_every_plan_that_waits_or_is_asked_for(box, monkeypatch, tmp_path):
    src, _ = box
    put(src, {'a.pdf': '1'})
    put(tmp_path / 'large', {'x.pdf': 'x'})
    move(preview(src)).result()
    body = {'folder': str(tmp_path / 'large')}
    gate = Gate(monkeypatch, app_module, 'build_plan')
    made = Call('POST', '/api/preview', body)
    gate.wait()
    waiting = Call('POST', '/api/preview', body)
    wait_until(lambda: job()['cancelled'])
    undo = Call('POST', '/api/undo')
    try:
        assert waiting.result(409)['code'] == 'stopped'  # at once, not when the first one ends
        wait_until(lambda: app_module._jobs._next == 'undo')
        for path, sent in (('/api/preview', body), ('/api/duplicates', body), ('/api/undo', {})):
            assert at_once('POST', path, sent).json() == {
                'detail': 'FrostSweep is putting files back. Try again when it has finished.',
                'code': 'busy'}
    finally:
        gate.open()
    assert undo.result()['success'] == 1
    assert made.result(409)['code'] == 'stopped'
    assert preview(tmp_path / 'large')['total'] == 1


def test_a_plan_that_does_not_stop_leaves_undo_for_later(box, monkeypatch):
    src, _ = box
    put(src, {'a.pdf': '1'})
    move(preview(src)).result()
    monkeypatch.setattr(app_module, 'PLAN_WAIT_SECONDS', 0.2)
    gate = Gate(monkeypatch, app_module, 'build_plan')
    stuck = Call('POST', '/api/preview', {'folder': str(src)})
    gate.wait()
    try:
        assert at_once('POST', '/api/undo').json() == {
            'detail': 'FrostSweep is looking through a folder. Try again when it has finished.',
            'code': 'busy'}
    finally:
        gate.open()
    stuck.result(409)
    assert ok(api_client().post('/api/undo'))['success'] == 1


def test_a_waiting_plan_gives_way_to_a_newer_one_that_got_the_slot_first():
    """The plan both waited for has ended, and the newer one was quicker to take its place. The
    older one must not stop it."""
    slot, ended = JobSlot(), []
    first = slot.run('preview')
    first.__enter__()

    def older():
        try:
            with slot.run('preview', 10):
                ended.append('ran')
        except Stopped:
            ended.append('stopped')
    thread = threading.Thread(target=older)
    thread.start()
    wait_until(lambda: slot.status()['cancelled'])
    with slot._changed:  # held, so the older one cannot wake up in between
        first.__exit__(None, None, None)
        newer = slot.run('preview')
        running = newer.__enter__()
    thread.join(10)
    assert ended == ['stopped'] and not running.stopping()
    newer.__exit__(None, None, None)


def test_many_callers_never_get_two_jobs():
    slot, inside, most, results = JobSlot(), [], [], []
    begin = threading.Barrier(24)

    def ask(kind):
        begin.wait()
        for _ in range(30):
            try:
                with slot.run(kind, 5):
                    inside.append(1)
                    most.append(len(inside))
                    time.sleep(0.0005)
                    inside.pop()
                    results.append('done')
            except (JobBusy, Stopped) as e:
                results.append(type(e).__name__)
    threads = [threading.Thread(target=ask, args=(kind,)) for kind in
               ('organize', 'undo', 'duplicates', 'preview') for _ in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(60)
    assert len(results) == 24 * 30 and set(most) == {1} and slot.status() == IDLE


# --- A crash ---

KILLED = '''
import os, sys
sys.path.insert(0, {backend!r})
from core import organizer
from core.config import get_default_config
from core.jobs import JobSlot
src, out, runs, when = sys.argv[1:]
config = get_default_config()
for key in [k for k in config if k.endswith('_location')]:
    config[key] = os.path.join(out, key[:-len('_location')])
files = [os.path.join(src, n) for n in sorted(os.listdir(src))]
plan = organizer.build_plan(files, config, [], folder=src)
real, calls = organizer.safe_move, []
with JobSlot().run('organize') as job:
    def move(*args):
        calls.append(args)
        if len(calls) == 3:
            job.stop()
            if when == 'before':
                os._exit(3)
        real(*args)
        if len(calls) == 3:
            os._exit(3)
    organizer.safe_move = move
    organizer.execute_plan(plan, journal_dir=runs, folder=src, job=job)
'''


@pytest.mark.parametrize('when, there', [('before', 2), ('after', 3)])
def test_a_crash_after_stop_is_recovered_as_any_other(tmp_path, when, there):
    src, out, runs = tmp_path / 'src', tmp_path / 'out', tmp_path / 'runs'
    put(src, {f'{n}.pdf': str(n) for n in range(5)})
    before = tree(src)
    r = subprocess.run([sys.executable, '-c', KILLED.format(backend=BACKEND), str(src), str(out),
                        str(runs), when], capture_output=True, text=True, timeout=60)
    assert r.returncode == 3, r.stderr
    [run] = journal.load_all(str(runs))
    assert len(run.undoable()) == there == len(tree(out))
    assert organizer.undo_run(run)['success'] == there
    assert tree(src) == before and not out.exists()
