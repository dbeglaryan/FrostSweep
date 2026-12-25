"""The scan never follows a link, leaves alone names Windows reads as other names, and
compares names the way each file system does. A run never moves files through a link it
finds inside the folder being sorted, also when the link is put there after the scan, while
the plan waits or while the run goes on.

Everything happens under tmp_path. On Windows, odd names are made and removed only through
the long-path prefix, because a normal path to 'invoice.pdf.' reaches 'invoice.pdf'.
"""
import contextlib
import json
import ntpath
import os
import posixpath
import stat
import sys
import threading
from types import SimpleNamespace

import pytest

import main as app_module
from core import duplicates, journal, mover, organizer, safety, scanner
from core.config import (
    DEFAULT_CONFIG, get_categories, get_default_config, load_config, save_config,
)
from core.duplicates import detect_duplicates
from core.filters import apply_filters
from core.jobs import UNWATCHED
from core.organizer import build_preview
from core.scanner import compute_scan_stats, scan_extensions
from tests.client import api_client

WINDOWS = os.name == 'nt'
windows_only = pytest.mark.skipif(not WINDOWS, reason="Win32 name rules")
LONG = '\\\\?\\'  # Win32 takes a path with this prefix literally
TAG_SYMLINK = 0xA000000C


def put(path, text='x'):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


def names(paths, root):
    """Paths below root as text. os.path.relpath would drop a trailing space on Windows."""
    cut = len(str(root)) + 1
    return sorted(p[cut:].replace('\\', '/') for p in paths)


def left(found, root):
    """What a scan left alone: path below root -> (reason, kind)."""
    cut = len(str(root)) + 1
    return {i['path'][cut:].replace('\\', '/'): (i['reason'], i['kind'])
            for i in found.left_alone}


@pytest.fixture()
def out(tmp_path):
    return tmp_path / 'out'


@pytest.fixture()
def client(tmp_path, out, monkeypatch):
    config = get_default_config()
    for key in config:
        if key.endswith('_location'):
            config[key] = str(out / key[:-len('_location')])
    # The undo journal goes to tmp_path/runs, beside the settings file.
    monkeypatch.setattr(app_module, '_config_path', str(tmp_path / 'config.json'))
    monkeypatch.setattr(app_module, '_recent_path', str(tmp_path / 'recent.json'))
    monkeypatch.setattr(app_module, '_app_config', config)
    monkeypatch.setattr(app_module, '_recent_folders', [])
    monkeypatch.setattr(app_module, '_plan', None)
    cwd = tmp_path / 'cwd'
    cwd.mkdir()
    monkeypatch.chdir(cwd)
    return api_client()


def organize(client, folder, **extra):
    r = client.post('/api/organize', json={'folder': str(folder), **extra})
    assert r.status_code == 200, r.text
    return r.json()


def make_plan(client, folder):
    r = client.post('/api/preview', json={'folder': str(folder)})
    assert r.status_code == 200, r.text
    return r.json()


def approve(client, plan):
    return client.post('/api/organize', json={'plan_id': plan['plan_id']})


# --- Links: never followed ---

class _Entry:
    """A listing entry seen through the test. Every call is recorded. For an entry the test
    declares a link, a call that would follow it fails the test."""

    def __init__(self, real, calls, link=None, after_look=None):
        self.name, self.path = real.name, real.path
        self._real, self._calls, self._link, self._after_look = real, calls, link, after_look

    def _look(self, call, follow_symlinks, real_call):
        self._calls.append((self.name, call, follow_symlinks))
        if self._link is not None:
            if follow_symlinks:
                raise AssertionError(f'the scan followed the link {self.name!r} with {call}()')
            return None
        result = real_call()
        if self._after_look:
            self._after_look()
            self._after_look = None
        return result

    def stat(self, *, follow_symlinks=True):
        st = self._look('stat', follow_symlinks,
                        lambda: self._real.stat(follow_symlinks=follow_symlinks))
        return self._link if st is None else st

    def is_dir(self, *, follow_symlinks=True):
        return bool(self._look('is_dir', follow_symlinks,
                               lambda: self._real.is_dir(follow_symlinks=follow_symlinks)))

    def is_file(self, *, follow_symlinks=True):
        return bool(self._look('is_file', follow_symlinks,
                               lambda: self._real.is_file(follow_symlinks=follow_symlinks)))

    def is_symlink(self):
        return self._link is not None or self._look('is_symlink', False, self._real.is_symlink)

    def __fspath__(self):
        return self.path


class _ScannerOs:
    """The os module as the scanner module sees it, with every listing seen through _Entry.

    links: name -> the lstat result of a link. after_look: name -> called just after the
    scan first looked at that entry.
    """

    def __init__(self, links=(), after_look=()):
        self.links, self.after_look, self.calls = dict(links), dict(after_look), []

    def __getattr__(self, name):
        return getattr(os, name)

    def scandir(self, path):
        with os.scandir(path) as it:
            entries = [_Entry(e, self.calls, self.links.get(e.name),
                              self.after_look.pop(e.name, None)) for e in it]
        return contextlib.nullcontext(entries)


def make_folder_link(link, target):
    if WINDOWS:
        import _winapi
        _winapi.CreateJunction(str(target), str(link))  # needs no special right
    else:
        os.symlink(target, link, target_is_directory=True)


def remove_link(link):
    """Remove a link made by make_folder_link, never what it points to. Judged here, not by
    the code under test, so the link goes even when that code is wrong."""
    try:
        st = os.lstat(link)
    except FileNotFoundError:
        return
    if stat.S_ISLNK(st.st_mode) or getattr(st, 'st_reparse_tag', 0):
        (os.rmdir if WINDOWS else os.unlink)(link)


class _LooksThrough:
    """Records every call that goes through link or below it. An lstat or lexists of the link
    itself looks only at the link, so those are allowed. From Python 3.12 the os.path checks
    are native on Windows and skip os.stat, so they are recorded on their own."""

    def __init__(self, monkeypatch, link):
        self.link, self.calls = os.path.normcase(str(link)), []

        def record(module, name, follows):
            real = getattr(module, name)

            def call(path, *args, **kwargs):
                self._note(name, path, follows(kwargs))
                return real(path, *args, **kwargs)
            monkeypatch.setattr(module, name, call)
        for name in ('realpath', 'isfile', 'isdir', 'exists', 'getsize'):
            record(os.path, name, lambda kwargs: True)
        record(os.path, 'lexists', lambda kwargs: False)
        record(os, 'lstat', lambda kwargs: False)
        record(os, 'stat', lambda kwargs: kwargs.get('follow_symlinks', True))

    def _note(self, call, path, follows):
        path = os.fspath(path) if isinstance(path, (str, os.PathLike)) else None
        if not isinstance(path, str):
            return  # an open file, not a path
        path = os.path.normcase(path)
        if path.startswith(self.link + os.sep) or (follows and path == self.link):
            self.calls.append((call, path))


def symlink_or_skip(target, link, folder=False):
    try:
        os.symlink(target, link, target_is_directory=folder)
    except OSError:
        pytest.skip('this account may not create symlinks')


def same_size_and_time(decoy, original):
    """Give decoy the time of original. With the same size too, a check of size and time
    cannot tell them apart."""
    st = os.stat(original)
    os.utime(decoy, ns=(st.st_atime_ns, st.st_mtime_ns))


# Why a file stays when a folder the scan listed, or the folder being sorted, was swapped.
REPLACED = {'sub': 'A folder on its way is now a link',
            'src': 'The folder being sorted was replaced'}


@pytest.mark.parametrize('recursive', [False, True], ids=['flat', 'recursive'])
@pytest.mark.parametrize('windows_link', [False, True], ids=['posix-link', 'windows-link'])
def test_the_scan_never_follows_a_link(tmp_path, monkeypatch, windows_link, recursive):
    """Needs no right to make links: the listing says which entries are links. On Windows,
    following a link to \\\\host\\share contacts that host and may send the user's sign-in."""
    src = tmp_path / 'src'
    put(src / 'plain.pdf')
    put(src / 'sub' / 'inner.pdf')
    put(src / 'invoice.pdf')            # declared a link to a file on a share
    put(src / 'share' / 'secret.pdf')   # declared a link to a folder on a share

    def link(folder):
        st = SimpleNamespace(st_mode=stat.S_IFLNK | 0o777)
        if windows_link:  # a Windows link records whether it was made for a folder
            st.st_file_attributes = 0x410 if folder else 0x400
            st.st_reparse_tag = TAG_SYMLINK
        return st
    seen = _ScannerOs(links={'invoice.pdf': link(False), 'share': link(True)})
    monkeypatch.setattr(scanner, 'os', seen)

    found = scanner.scan_folder(str(src), recursive)

    assert names(found.files, src) == ['plain.pdf'] + ['sub/inner.pdf'] * recursive
    # A POSIX link has no kind of its own and counts as a file. A folder link counts only in a
    # walk of subfolders, like any folder.
    expected = {'invoice.pdf': ('link', 'file')}
    if not windows_link:
        expected['share'] = ('link', 'file')
    elif recursive:
        expected['share'] = ('link', 'folder')
    assert left(found, src) == expected
    # Not the links alone: an entry that was a plain file or folder in the listing may be a link
    # by the time the scan asks about it, so no question may follow one.
    assert [c for c in seen.calls if c[2]] == []


def test_a_folder_replaced_by_a_link_after_the_listing_is_not_entered(
        client, tmp_path, monkeypatch):
    src = tmp_path / 'src'
    put(src / 'a.pdf')
    put(src / 'sub' / 'b.pdf')
    keep = put(tmp_path / 'outside' / 'keep.pdf')

    def swap():  # just after the scan looked at 'sub' in the listing of src
        os.rename(src / 'sub', tmp_path / 'sub-was-here')
        make_folder_link(src / 'sub', tmp_path / 'outside')
    monkeypatch.setattr(scanner, 'os', _ScannerOs(after_look={'sub': swap}))

    result = organize(client, src, recursive=True)

    assert keep.read_text() == 'x'
    assert [os.path.basename(m[0]) for m in result['moves']] == ['a.pdf']
    assert result['left_alone']['counts'] == {'link': 1}


class _SwapOs(_ScannerOs):
    """Calls swap() the n-th time the scan looks at folder with lstat or lists it."""

    def __init__(self, folder, n, swap):
        super().__init__()
        self.folder, self.n, self.swap, self.touches = folder, n, swap, []

    def _touch(self, path, call):
        if os.fspath(path) == self.folder:
            self.touches.append(call)
            if len(self.touches) == self.n:
                self.swap()

    def lstat(self, path, *args, **kwargs):
        self._touch(path, 'lstat')
        return os.lstat(path, *args, **kwargs)

    def scandir(self, path):
        self._touch(path, 'scandir')
        return super().scandir(path)


@pytest.mark.parametrize('touch', [1, 2, 3, 4],
                         ids=['when-queued', 'before-listing', 'while-listing', 'after-listing'])
def test_a_folder_above_swapped_for_a_link_during_the_walk_is_caught(tmp_path, monkeypatch, touch):
    """'sub' is swapped for a link to a protected folder that also holds App/Data, at each time
    the walk touches 'sub/App'. Paths still read 'src/sub/App/...' after the swap, so only the
    folders' identities show that the walk would be inside the protected folder."""
    src, prot = tmp_path / 'src', tmp_path / 'prot'
    put(src / 'a.pdf')
    put(src / 'sub' / 'App' / 'Data' / 'decoy.pdf')
    app_files = [put(prot / 'App' / 'top.pdf', 'app'),
                 put(prot / 'App' / 'Data' / 'secret.pdf', 'app')]
    roots = safety.protected_roots
    monkeypatch.setattr(safety, 'protected_roots', lambda: roots() + [safety._real_key(str(prot))])

    def swap():
        os.rename(src / 'sub', tmp_path / 'sub-was-here')
        make_folder_link(src / 'sub', prot)
    seen = _SwapOs(str(src / 'sub' / 'App'), touch, swap)
    monkeypatch.setattr(scanner, 'os', seen)
    config = {'documents': ['.pdf'], 'documents_location': str(tmp_path / 'out'),
              'other_files': [], 'other_files_location': str(tmp_path / 'other')}
    try:
        found = scanner.scan_folder(str(src), recursive=True)
        organizer.organize_files(found.files, config, ['documents', 'other_files'])
    finally:
        remove_link(src / 'sub')

    assert len(seen.touches) >= touch, seen.touches  # the swap happened
    assert names(found.files, src) == ['a.pdf']
    assert [i['reason'] for i in found.left_alone] == ['link']
    assert [f.read_text() for f in app_files] == ['app', 'app']


@pytest.mark.parametrize('endpoint', ['preview', 'organize'])
def test_no_file_leaves_through_a_link_in_the_sorted_folder(
        client, tmp_path, monkeypatch, endpoint):
    """An archive can leave a link named like a destination, Downloads/Documents, that points
    to \\\\host\\share. Following it would contact that computer, and the run would move the
    user's files there. Review plan and the run refuse it before anything looks through it.
    Saving the settings, adding a category and loading the settings at start do not look
    through it either."""
    downloads, elsewhere = tmp_path / 'Downloads', tmp_path / 'elsewhere'  # elsewhere: the share
    invoice = put(downloads / 'invoice.pdf', 'mine')
    elsewhere.mkdir()
    link = downloads / 'Documents'
    make_folder_link(link, elsewhere)
    config = app_module._app_config
    for key, value in get_default_config().items():
        if key.endswith('_location'):
            config[key] = str(downloads / os.path.basename(value))  # the defaults' shape
    saved = str(tmp_path / 'saved.json')
    save_config(saved, config)
    shown = client.get('/api/config').json()
    sent = [{'name': name, 'extensions': shown['config'][name],  # what the app sends on Save
             'destination': shown['config'][f'{name}_location']} for name in shown['categories']]
    looked = _LooksThrough(monkeypatch, link)
    try:
        r = client.post(f'/api/{endpoint}', json={'folder': str(downloads)})
        saving = client.put('/api/config', json={'categories': sent})
        adding = client.post('/api/categories', json={
            'name': 'Scans', 'extensions': ['.tif'], 'destination': str(link / 'Scans')})
        loaded = load_config(saved)
        assert r.status_code == 400 and str(link) in r.json()['detail'], r.text
        assert "'Documents'" in r.json()['detail']  # as the Settings tab names it
        assert saving.status_code == 200, saving.text
        assert adding.status_code == 200, adding.text
        assert loaded['documents_location'] == str(link)
        assert looked.calls == []
        assert os.listdir(elsewhere) == [] and invoice.read_text() == 'mine'
    finally:
        remove_link(link)

    # The same destination as a real folder is fine.
    assert organize(client, downloads)['total_moved'] == 1
    assert (link / 'invoice.pdf').read_text() == 'mine'


@pytest.mark.parametrize('endpoint', ['preview', 'organize'])
def test_no_file_leaves_through_a_link_named_like_a_folder_for_one_type(
        client, tmp_path, monkeypatch, endpoint):
    """Files of a type no category takes go to Other/<TYPE>, a folder per type that the check
    of the saved destinations never sees. Each file's own destination is checked as well."""
    downloads, elsewhere = tmp_path / 'Downloads', tmp_path / 'elsewhere'
    thing = put(downloads / 'thing.xyz', 'mine')
    (downloads / 'Other').mkdir()
    elsewhere.mkdir()
    link = downloads / 'Other' / 'XYZ'
    make_folder_link(link, elsewhere)
    app_module._app_config['other_files_location'] = str(downloads / 'Other')
    looked = _LooksThrough(monkeypatch, link)
    try:
        r = client.post(f'/api/{endpoint}', json={'folder': str(downloads)})
        assert r.status_code == 400 and str(link) in r.json()['detail'], r.text
        assert "'Other Files'" in r.json()['detail']
        assert looked.calls == []
        assert os.listdir(elsewhere) == [] and thing.read_text() == 'mine'
    finally:
        remove_link(link)


@pytest.mark.parametrize('where, category', [
    ('PDF', 'Documents'),          # a saved destination
    ('Other/XYZ', 'Other Files'),  # the folder for one type
])
def test_a_link_put_in_place_while_the_plan_waits_stops_the_run(
        client, tmp_path, monkeypatch, where, category):
    """The plan may wait on screen while an archive is unpacked into the folder being sorted.
    Approving it checks every destination for such a link again, before anything looks
    through one, and the run stops before anything moves."""
    downloads, elsewhere = tmp_path / 'Downloads', tmp_path / 'elsewhere'
    files = [put(downloads / 'invoice.pdf', 'mine'), put(downloads / 'thing.xyz', 'mine')]
    elsewhere.mkdir()
    app_module._app_config['documents_location'] = str(downloads / 'PDF')
    app_module._app_config['other_files_location'] = str(downloads / 'Other')
    plan = make_plan(client, downloads)
    assert plan['total'] == 2
    link = downloads.joinpath(*where.split('/'))
    link.parent.mkdir(exist_ok=True)
    make_folder_link(link, elsewhere)
    looked = _LooksThrough(monkeypatch, link)
    try:
        r = approve(client, plan)
        assert r.status_code == 400 and str(link) in r.json()['detail'], r.text
        assert f"'{category}'" in r.json()['detail']
        assert looked.calls == []
        assert os.listdir(elsewhere) == [] and [f.read_text() for f in files] == ['mine', 'mine']
        assert journal.load_all(app_module._runs_dir()) == []
    finally:
        remove_link(link)


def test_a_link_put_in_place_of_a_planned_file_is_not_looked_through(
        client, tmp_path, monkeypatch):
    """The plan may wait on screen while a file is swapped for a link to another computer.
    Checking whether the file changed looks at the link itself, never at what it leads to."""
    src, elsewhere = tmp_path / 'src', tmp_path / 'elsewhere'
    mine = put(src / 'a.pdf', 'mine')
    elsewhere.mkdir()
    plan = make_plan(client, src)
    assert plan['total'] == 1
    mine.unlink()
    make_folder_link(mine, elsewhere)
    looked = _LooksThrough(monkeypatch, mine)
    try:
        result = approve(client, plan).json()
        assert result['total_moved'] == 0
        assert [(os.path.basename(s['source']), s['reason']) for s in result['skipped']] == [
            ('a.pdf', 'Changed after the plan was made')]
        assert looked.calls == []
        assert os.path.lexists(mine) and os.listdir(elsewhere) == []
    finally:
        remove_link(mine)


def inside(config, folder):
    """Every destination inside folder, as the defaults are inside Downloads."""
    for key, value in get_default_config().items():
        if key.endswith('_location'):
            config[key] = str(folder / os.path.basename(value))


@pytest.mark.parametrize('swapped', ['sub', 'src'])
def test_a_folder_swapped_for_a_link_while_the_plan_waits_is_not_moved_through(
        client, tmp_path, monkeypatch, swapped):
    """While the plan waits on screen, someone who can write there puts a link in place of a
    folder the scan listed, or of the folder being sorted, to another place that holds a file
    of the same name, size and time. A check of size and time through the link would pass, and
    the run would move the other place's file. Approving the plan looks at nothing through it,
    also not at the destinations inside the folder being sorted."""
    src, other = tmp_path / 'src', tmp_path / 'other'
    inside(app_module._app_config, src)
    mine = put(src / 'sub' / 'a.pdf', 'mine')
    r = client.post('/api/preview', json={'folder': str(src), 'recursive': True})
    plan = r.json()
    assert [os.path.basename(i['source']) for i in plan['items']] == ['a.pdf'], r.text
    link = src / 'sub' if swapped == 'sub' else src
    theirs = put(other / mine.relative_to(link), 'them')  # the same path, through the link
    same_size_and_time(theirs, mine)
    os.rename(link, tmp_path / 'moved-away')
    make_folder_link(link, other)
    looked = _LooksThrough(monkeypatch, link)
    try:
        result = approve(client, plan).json()
        assert result['total_moved'] == 0, result
        assert [(os.path.basename(s['source']), s['reason']) for s in result['skipped']] == [
            ('a.pdf', REPLACED[swapped])]
        assert looked.calls == []
        assert journal.load_all(app_module._runs_dir()) == []  # nothing to undo
    finally:
        remove_link(link)
    assert theirs.read_text() == 'them'
    assert (tmp_path / 'moved-away' / mine.relative_to(link)).read_text() == 'mine'
    assert list(tmp_path.rglob('PDF')) == []  # no destination folder was made


@pytest.mark.parametrize('endpoint', ['preview', 'organize'])
@pytest.mark.parametrize('swapped', ['sub', 'src'])
def test_a_folder_swapped_for_a_link_after_the_scan_is_not_planned_through(
        client, tmp_path, monkeypatch, swapped, endpoint):
    """The same swap after the scan listed the folder, before the plan is made. The plan would
    show the other place's file under this one's name, and a run would move that file."""
    src, other = tmp_path / 'src', tmp_path / 'other'
    inside(app_module._app_config, src)
    mine = put(src / 'sub' / 'a.pdf', 'mine')
    link = src / 'sub' if swapped == 'sub' else src
    theirs = put(other / mine.relative_to(link), 'them')
    same_size_and_time(theirs, mine)
    looked = []
    real = app_module.build_plan

    def swap_then_plan(*args, **kwargs):
        os.rename(link, tmp_path / 'moved-away')
        make_folder_link(link, other)
        looked.append(_LooksThrough(monkeypatch, link))
        return real(*args, **kwargs)
    monkeypatch.setattr(app_module, 'build_plan', swap_then_plan)
    try:
        r = client.post(f'/api/{endpoint}', json={'folder': str(src), 'recursive': True})
        assert r.status_code == 200, r.text
        assert r.json().get('items', []) == [] and r.json().get('total_moved', 0) == 0
        assert [(os.path.basename(s['source']), s['reason']) for s in r.json()['skipped']] == [
            ('a.pdf', REPLACED[swapped])]
        assert looked[0].calls == []
    finally:
        remove_link(link)
    assert theirs.read_text() == 'them'
    assert list(tmp_path.rglob('PDF')) == []


@pytest.mark.parametrize('swapped', ['destination', 'source'])
def test_a_link_put_in_place_during_the_run_is_not_moved_through(
        client, tmp_path, monkeypatch, swapped):
    """A run can take minutes, for example while an archive is unpacked into the folder being
    sorted. Once the first file has moved, a link takes the place of the folder the next file
    goes to, or of the folder it is in. That file stays where it is, and nothing looks through
    the link."""
    downloads, other = tmp_path / 'Downloads', tmp_path / 'other'
    other.mkdir()
    inside(app_module._app_config, downloads)
    put(downloads / 'a.pdf', 'first')
    if swapped == 'destination':
        second, link = put(downloads / 'b.mp4', 'second'), downloads / 'Video'
    else:
        second, link = put(downloads / 'later' / 'b.pdf', 'second'), downloads / 'later'
        same_size_and_time(put(other / 'b.pdf', 'theirs'), second)
    r = client.post('/api/preview', json={'folder': str(downloads), 'recursive': True})
    plan = r.json()
    assert [os.path.basename(i['source']) for i in plan['items']] == ['a.pdf', second.name], r.text
    looked = []
    real = organizer.safe_move

    def move_then_swap(*args, **kwargs):
        real(*args, **kwargs)
        if not looked:
            if os.path.lexists(link):
                os.rename(link, tmp_path / 'moved-away')
            make_folder_link(link, other)
            looked.append(_LooksThrough(monkeypatch, link))
    monkeypatch.setattr(organizer, 'safe_move', move_then_swap)
    try:
        result = approve(client, plan).json()
        assert [os.path.basename(m[0]) for m in result['moves']] == ['a.pdf'], result
        assert [(os.path.basename(s['source']), s['reason']) for s in result['skipped']] == [
            (second.name, 'A folder on its way is now a link')]
        assert looked[0].calls == []
        [run] = journal.load_all(app_module._runs_dir())
        assert [i['s'] for i in run.items.values()] == ['moved', 'failed']
    finally:
        remove_link(link)
    assert os.listdir(other) == ([] if swapped == 'destination' else ['b.pdf'])


@pytest.mark.parametrize('setting', ['blank', 'unset', 'padded'])
def test_a_destination_through_a_link_is_refused_however_it_is_written(
        tmp_path, out, monkeypatch, setting):
    """A blank or unset destination stands for the default folder, and a padded one for the
    path without the spaces. The run checks that folder for a link, not the text, and before
    anything resolves it."""
    downloads, other = tmp_path / 'Downloads', tmp_path / 'other'
    other.mkdir()
    pdf = put(downloads / 'a.pdf')
    link = downloads / 'PDF'
    make_folder_link(link, other)
    monkeypatch.setitem(DEFAULT_CONFIG, 'documents_location', str(link))
    config = {k: str(out / k) if k.endswith('_location') else v
              for k, v in get_default_config().items()}
    config['documents_location'] = {'blank': '', 'unset': None, 'padded': ' ' + str(link)}[setting]
    looked = _LooksThrough(monkeypatch, link)
    try:
        with pytest.raises(organizer.DestinationError, match="'Documents' goes through a link"):
            organizer.organize_files([str(pdf)], config, get_categories(config),
                                     folder=str(downloads))
        assert looked.calls == []
        assert pdf.read_text() == 'x' and os.listdir(other) == []
    finally:
        remove_link(link)


def test_a_destination_with_a_nul_character_inside_the_folder_being_sorted_is_refused(
        client, tmp_path):
    """Refused by name like any such destination, never with an error from the link check."""
    src = tmp_path / 'src'
    bad = str(src / 'Sorted') + '\0x'
    path = tmp_path / 'old.json'
    path.write_text(json.dumps({'obj': ['.obj'], 'obj_location': bad}))
    app_module._app_config = load_config(str(path))  # an old or edited file must not stop the app
    chair = put(src / 'chair.obj')
    for endpoint in ('preview', 'organize'):
        r = client.post(f'/api/{endpoint}', json={'folder': str(src)})
        assert r.status_code == 400, r.text
        assert "'Obj'" in r.json()['detail'] and 'no path can hold' in r.json()['detail']
    assert chair.exists()
    # The checks of a run refuse it before the link check. That check must not fail on it
    # either: an lstat of such a path raises ValueError.
    assert safety.link_below(str(src), bad) is None


def test_a_destination_the_user_keeps_behind_a_link_still_works(client, tmp_path, out):
    """Only links inside the folder being sorted are refused. A destination outside it may be
    a link the user made, for example to another drive."""
    (tmp_path / 'other-drive').mkdir()
    out.mkdir()
    make_folder_link(out / 'documents', tmp_path / 'other-drive')
    put(tmp_path / 'src' / 'a.pdf')
    try:
        assert organize(client, tmp_path / 'src')['total_moved'] == 1
        assert (tmp_path / 'other-drive' / 'a.pdf').exists()
    finally:
        remove_link(out / 'documents')


def test_a_claim_left_behind_is_judged_by_itself(tmp_path, monkeypatch):
    """On POSIX the mover claims a name with an empty file and removes it if the move fails.
    A link that has taken the name since is not ours: it is neither looked through nor removed."""
    monkeypatch.setattr(mover, 'CLAIMS_NAMES', True)
    claim, full = put(tmp_path / 'claim.pdf', ''), put(tmp_path / 'full.pdf', 'data')
    (tmp_path / 'target').mkdir()
    link = tmp_path / 'link.pdf'
    make_folder_link(link, tmp_path / 'target')
    looked = _LooksThrough(monkeypatch, link)
    try:
        for path in (claim, full, link):
            mover.discard_claim(str(path))
        assert (os.path.lexists(claim), os.path.lexists(full), os.path.lexists(link)) == (
            False, True, True)
        assert looked.calls == []
    finally:
        remove_link(link)


@pytest.mark.parametrize('recursive', [False, True], ids=['flat', 'recursive'])
def test_real_links_are_judged_by_themselves(tmp_path, recursive):
    src = tmp_path / 'src'
    put(src / 'a.pdf')
    put(tmp_path / 'outside' / 'keep.pdf')
    symlink_or_skip('loop', src / 'loop')  # following it fails; looking at it does not
    symlink_or_skip(tmp_path / 'outside', src / 'folder', folder=True)

    found = scanner.scan_folder(str(src), recursive)

    assert names(found.files, src) == ['a.pdf']
    # Windows records on the link whether it is a folder. A POSIX link counts as a file.
    expected = {'loop': ('link', 'file')}
    if not WINDOWS:
        expected['folder'] = ('link', 'file')
    elif recursive:
        expected['folder'] = ('link', 'folder')
    assert left(found, src) == expected


@windows_only
@pytest.mark.parametrize('recursive', [False, True], ids=['flat', 'recursive'])
def test_a_junction_is_a_link_to_a_folder_even_when_its_target_is_gone(tmp_path, recursive):
    src = tmp_path / 'src'
    put(src / 'a.pdf')
    (tmp_path / 'gone').mkdir()
    make_folder_link(src / 'j', tmp_path / 'gone')
    (tmp_path / 'gone').rmdir()

    found = scanner.scan_folder(str(src), recursive)

    assert names(found.files, src) == ['a.pdf']
    assert left(found, src) == ({'j': ('link', 'folder')} if recursive else {})


def test_the_walk_does_not_resolve_its_own_folders(tmp_path, monkeypatch):
    """Resolving a subfolder would follow a link that took its place after the listing."""
    src = tmp_path / 'src'
    put(src / 'sub' / 'deeper' / 'a.pdf')
    resolved = []
    real = os.path.realpath

    def realpath(path, *args, **kwargs):
        resolved.append(os.fspath(path))
        return real(path, *args, **kwargs)
    monkeypatch.setattr(os.path, 'realpath', realpath)

    assert names(scanner.scan_folder(str(src), True).files, src) == ['sub/deeper/a.pdf']
    assert [p for p in resolved if p.startswith(str(src) + os.sep)] == []


def test_later_steps_never_follow_a_scanned_file(
        tmp_path, monkeypatch, default_config, default_categories):
    src = tmp_path / 'src'
    put(src / 'a.pdf', 'pdf')
    put(src / 'b.jpg', 'jpg')
    files = scanner.scan_folder(str(src)).files
    real_stat = os.stat

    def no_following_stat(path, *args, follow_symlinks=True, **kwargs):
        if follow_symlinks and os.fspath(path) in files:
            raise AssertionError(f'a later step followed {path}')
        return real_stat(path, *args, follow_symlinks=follow_symlinks, **kwargs)
    monkeypatch.setattr(os, 'stat', no_following_stat)

    assert len(apply_filters(files, min_size_mb=0, after_date='2000-01-01')) == 2
    assert scan_extensions(files) == ['.jpg', '.pdf']
    assert compute_scan_stats(files, default_config, default_categories)['total_files'] == 2
    assert len(build_preview(files, default_config, default_categories)) == 2
    assert detect_duplicates(files)['summary']['content_dupe_groups'] == 0


def test_later_steps_skip_a_link_that_replaced_a_scanned_file(
        tmp_path, default_config, default_categories):
    src = tmp_path / 'src'
    mine = put(src / 'a.pdf', 'same')
    other = put(src / 'b.pdf', 'same')
    secret = put(tmp_path / 'elsewhere' / 'secret.pdf', 'same')
    files = scanner.scan_folder(str(src)).files
    mine.unlink()
    symlink_or_skip(secret, mine)

    assert apply_filters(files) == [str(other)]
    assert scan_extensions(files) == ['.pdf']
    assert compute_scan_stats(files, default_config, default_categories)['total_files'] == 1
    preview = build_preview(files, default_config, default_categories)
    assert [p['current_path'] for p in preview] == [str(other)]
    assert detect_duplicates(files)['summary']['content_dupe_groups'] == 0
    then = os.lstat(other)  # as if the link had come after the look at the file
    with pytest.raises(OSError):
        duplicates._digest(str(mine), then, True, UNWATCHED, threading.Lock())


# --- Names Windows reads as other names ---

# Win32's rule, kept here so the clean-up never depends on the code under test.
_DEVICES = ({'CON', 'PRN', 'AUX', 'NUL', 'CONIN$', 'CONOUT$'}
            | {p + n for p in ('COM', 'LPT') for n in '0123456789\u00b9\u00b2\u00b3'})


def _odd(name):
    return name not in ('.', '..') and (
        name[-1:] in ('.', ' ') or any(c in '<>:"|?*' or ord(c) < 32 for c in name)
        or name.partition('.')[0].rstrip(' ').upper() in _DEVICES)


def _remove_odd_names(folder, everything=False):
    """Through the prefix: remove each odd name below folder, and all that an odd folder holds."""
    with os.scandir(folder) as it:
        entries = list(it)
    for e in entries:
        st = e.stat(follow_symlinks=False)
        gone = everything or _odd(e.name)
        if stat.S_ISDIR(st.st_mode) and not st.st_file_attributes & 0x400:  # never into a link
            _remove_odd_names(e.path, gone)
            if gone:
                os.rmdir(e.path)
        elif gone:
            os.remove(e.path)


@pytest.fixture()
def odd(tmp_path):
    """make(rel, text) makes a file, make(rel) a folder, through the long-path prefix.

    Afterwards every odd name under tmp_path goes the same way, so no normal delete ever meets
    one: it would remove the neighbour instead.
    """
    def make(rel, text=None):
        path = LONG + os.path.join(str(tmp_path), *rel.split('/'))
        if text is None:
            os.mkdir(path)
        else:
            with open(path, 'w') as f:
                f.write(text)
    yield make
    _remove_odd_names(LONG + str(tmp_path))


def read_odd(tmp_path, rel):
    with open(LONG + os.path.join(str(tmp_path), *rel.split('/'))) as f:
        return f.read()


ODD_FILES = ['invoice.pdf.', 'report.pdf ', 'NUL', 'aux.pdf', 'con .txt', 'COM\u00b9.txt']


@windows_only
def test_names_windows_reads_as_others_are_left_alone(tmp_path, odd):
    src = tmp_path / 'src'
    put(src / 'invoice.pdf', 'plain')
    put(src / 'photos' / 'a.jpg', 'plain')
    for name in ODD_FILES:
        odd(f'src/{name}', 'odd')
    odd('src/photos.')  # listing it would list 'photos'
    odd('src/photos./b.jpg', 'odd')

    found = scanner.scan_folder(str(src), recursive=True)

    assert names(found.files, src) == ['invoice.pdf', 'photos/a.jpg']
    expected = {name: ('reserved name', 'file') for name in ODD_FILES}
    assert left(found, src) == {**expected, 'photos.': ('reserved name', 'folder')}
    flat = scanner.scan_folder(str(src))
    assert names(flat.files, src) == ['invoice.pdf'] and left(flat, src) == expected


@windows_only
def test_the_neighbour_is_planned_normally_and_never_moved_for_the_odd_file(
        client, tmp_path, out, odd):
    src = tmp_path / 'src'
    plain = put(src / 'invoice.pdf', 'plain')
    odd('src/invoice.pdf.', 'odd')

    # With the neighbour filtered out only the odd file is left, and moving 'invoice.pdf.'
    # by its normal path would move 'invoice.pdf'.
    result = organize(client, src, filters={'ext_blacklist': ['.pdf']})
    assert (result['total_moved'], result['errors']) == (0, [])
    assert result['left_alone']['counts'] == {'reserved name': 1}
    assert plain.read_text() == 'plain'

    plan = make_plan(client, src)
    assert [(os.path.basename(i['source']), os.path.basename(i['target']))
            for i in plan['items']] == [('invoice.pdf', 'invoice.pdf')]
    assert [(os.path.basename(s['source']), s['reason']) for s in plan['skipped']] == [
        ('invoice.pdf.', 'Name Windows cannot use')]
    result = approve(client, plan).json()
    assert (result['total_moved'], result['errors']) == (1, [])
    assert (out / 'documents' / 'invoice.pdf').read_text() == 'plain'
    assert read_odd(tmp_path, 'src/invoice.pdf.') == 'odd'
    assert client.post('/api/undo').json()['success'] == 1
    assert plain.read_text() == 'plain'


@windows_only
def test_undo_leaves_a_file_an_older_version_moved_from_a_name_windows_reads_as_another(
        tmp_path, odd):
    """An older version could move a file out of a folder whose name ends in a space, and wrote
    that path down. Undo now refuses the name: the file stays where the run put it, Undo names
    it and keeps offering the run, and it makes no folder 'photos', as Windows reads the name."""
    odd('photos ')
    moved = put(tmp_path / 'out' / 'a.jpg', 'mine')
    run = journal.Run()
    run.items = {0: {'s': 'moved', 'src': str(tmp_path / 'photos ' / 'a.jpg'), 'dst': str(moved)}}

    result = organizer.undo_run(run)

    assert (result['success'], result['remaining']) == (0, 1)
    assert result['errors'] == ['a.jpg: a name Windows reserves. It was left where it is.']
    assert moved.read_text() == 'mine'
    assert sorted(os.listdir(tmp_path)) == ['out', 'photos ']


@windows_only
def test_a_chosen_folder_windows_reads_as_another_is_refused(client, tmp_path, odd):
    other = put(tmp_path / 'photos' / 'a.jpg')
    odd('photos.')
    odd('photos./b.jpg', 'odd')

    r = client.post('/api/organize', json={'folder': str(tmp_path / 'photos.')})

    assert r.status_code == 400 and 'Rename it first' in r.json()['detail']
    assert other.read_text() == 'x' and read_odd(tmp_path, 'photos./b.jpg') == 'odd'


@windows_only
def test_the_mover_refuses_a_name_windows_reads_as_another(tmp_path, odd):
    plain = put(tmp_path / 'a' / 'invoice.pdf', 'plain')
    (tmp_path / 'b').mkdir()
    odd('a/invoice.pdf.', 'odd')
    part = str(tmp_path / 'b' / 'x.part')
    for src, dst in ((tmp_path / 'a' / 'invoice.pdf.', tmp_path / 'b' / 'x.pdf'),
                     (plain, tmp_path / 'b' / 'x.pdf.'),
                     (plain, tmp_path / 'b' / 'NUL'),
                     (plain, tmp_path / 'b' / 'c.' / 'x.pdf')):
        with pytest.raises(OSError, match='a name Windows reserves'):
            mover.safe_move(str(src), str(dst), part)
    assert plain.read_text() == 'plain' and read_odd(tmp_path, 'a/invoice.pdf.') == 'odd'
    assert os.listdir(tmp_path / 'b') == []


@windows_only
def test_core_calls_without_a_scan_never_move_the_neighbour(client, tmp_path, out, odd, monkeypatch):
    """apply_filters, build_preview and organize_files can be called without a scan. abspath,
    realpath and lstat read 'invoice.pdf.' as 'invoice.pdf', so such a name is set apart before
    any of them runs. The filter keeps it, and the plan lists it as left where it is."""
    src = tmp_path / 'src'
    plain = put(src / 'invoice.pdf', 'plain')
    photo = put(src / 'photos' / 'b.jpg', 'plain')
    odd('src/invoice.pdf.', 'odd')
    odd('src/report.pdf.', 'odd')  # no neighbour: a look at the disk finds nothing
    odd('src/photos.')
    odd('src/photos./b.jpg', 'odd')
    paths = [str(src / 'invoice.pdf.'), str(src / 'report.pdf.'), str(src / 'photos.' / 'b.jpg')]
    config = app_module._app_config
    categories = get_categories(config)
    looked = []
    for module, name in ((os, 'lstat'), (os, 'stat'), (os.path, 'abspath'), (os.path, 'realpath')):
        def record(path, *args, real=getattr(module, name), name=name, **kwargs):
            if isinstance(path, (str, os.PathLike)) and os.fspath(path) in paths:
                looked.append((name, os.fspath(path)))
            return real(path, *args, **kwargs)
        monkeypatch.setattr(module, name, record)

    assert apply_filters(paths, min_size_mb=0) == paths
    assert build_preview(paths, config, categories) == []
    result = organizer.organize_files(paths, config, categories)

    assert (result['total_moved'], result['errors']) == (0, [])
    assert [(s['source'], s['reason']) for s in result['skipped']] == [
        (p, 'Name Windows cannot use') for p in paths]
    assert looked == []
    assert (plain.read_text(), photo.read_text()) == ('plain', 'plain')
    assert read_odd(tmp_path, 'src/invoice.pdf.') == 'odd'
    assert not out.exists()


@windows_only
def test_a_destination_windows_reads_as_another_is_refused(client, tmp_path, out):
    bad = str(out / 'docs.')  # Windows would put the files in 'docs'
    r = client.put('/api/config', json={'categories': [
        {'name': 'documents', 'extensions': ['.pdf'], 'destination': bad}]})
    assert r.status_code == 400 and "'Documents'" in r.json()['detail']
    app_module._app_config['documents_location'] = bad  # as an older version could save it
    pdf = put(tmp_path / 'src' / 'a.pdf')
    for endpoint in ('preview', 'organize'):
        r = client.post(f'/api/{endpoint}', json={'folder': str(tmp_path / 'src')})
        assert r.status_code == 400 and "'Documents'" in r.json()['detail']
    assert pdf.read_text() == 'x' and not out.exists()


@pytest.mark.parametrize('platform', ['win32', 'linux', 'darwin'])
def test_the_name_rule_applies_on_windows_only(monkeypatch, platform):
    monkeypatch.setattr(safety, 'sys', SimpleNamespace(platform=platform))
    for name in ('invoice.', 'report.pdf ', 'a. .', 'NUL', 'nul.txt', 'Aux.pdf', 'con .txt',
                 'prn..x', 'COM0', 'lpt9.log', 'COM\u00b9', 'LPT\u00b3.txt', 'CONIN$',
                 'conout$.log', 'a:b', 'a?b', 'a*b', 'a<b', 'a>b', 'a"b', 'a|b', 'tab\t', '\x01x'):
        assert safety.is_reserved_name(name) == (platform == 'win32'), name
    for name in ('invoice', 'invoice.pdf', '.env', '..hidden', 'auxiliary.pdf', 'com10.txt',
                 'lpt.txt', 'console.log', ' aux', 'nul_1.txt', 'x..y', 'Caf\u00e9.pdf'):
        assert not safety.is_reserved_name(name), name


@pytest.mark.parametrize('platform', ['win32', 'linux'])
def test_the_mover_checks_every_part_of_a_windows_path(monkeypatch, platform):
    monkeypatch.setattr(safety, 'sys', SimpleNamespace(platform=platform))
    monkeypatch.setattr(safety, 'os', SimpleNamespace(path=ntpath))
    win = platform == 'win32'
    assert safety.reserved_part(r'C:\Users\me\Downloads\invoice.') == ('invoice.' if win else None)
    assert safety.reserved_part(r'C:\Users\me\odd.\a.pdf') == ('odd.' if win else None)
    assert safety.reserved_part(r'C:\Users\me\Downloads\aux.pdf') == ('aux.pdf' if win else None)
    # A device name counts only as the last part: this is a file in a folder named PRN.
    assert safety.reserved_part(r'D:\Sorted\Other\PRN\a.prn') is None
    assert safety.reserved_part('\\\\?\\C:\\Users\\me\\a.pdf') is None
    assert safety.reserved_part('\\\\server\\share\\a.pdf') is None
    # Any part may be the odd one, and '.', '..' and empty parts are not odd.
    assert safety.reserved_part(r'C:\a\b c \x.pdf') == ('b c ' if win else None)
    assert safety.reserved_part('C:\\a\\b\x01c/x.pdf') == ('b\x01c' if win else None)
    assert safety.reserved_part(r'C:\a\b?c\x.pdf') == ('b?c' if win else None)
    assert safety.reserved_part('C:\\a\\..\\.\\b\\\\x.pdf') is None


@pytest.mark.skipif(WINDOWS, reason="off Windows these are ordinary names")
def test_off_windows_such_names_are_ordinary(client, tmp_path):
    src = tmp_path / 'src'
    odd_names = ['invoice.', 'report.pdf ', 'aux.pdf', 'NUL', 'a:b.txt']
    for name in odd_names:
        put(src / name, name)
    assert names(scanner.scan_folder(str(src)).files, src) == sorted(odd_names)
    result = organize(client, src)
    assert (result['total_moved'], result['errors']) == (len(odd_names), [])


# --- Names compared the way each file system compares them ---

@pytest.mark.parametrize('platform, one_name', [
    ('darwin', {'case', 'form'}),
    ('win32', {'case'}),
    ('linux', set()),
])
def test_names_compare_the_way_each_file_system_does(monkeypatch, platform, one_name):
    monkeypatch.setattr(safety, 'sys', SimpleNamespace(platform=platform))
    assert (safety.fold('Caf\u00e9.pdf') == safety.fold('Cafe\u0301.pdf')) == ('form' in one_name)
    assert (safety.fold('Report.pdf') == safety.fold('report.pdf')) == ('case' in one_name)
    assert safety.fold('Strasse.pdf') != safety.fold('Stra\u00dfe.pdf')  # one name nowhere


def test_an_accented_protected_folder_is_found_in_either_form(monkeypatch):
    """Path logic only, with a stand-in for macOS and a home folder name with an accent. The
    environment spells it composed; the path arrives decomposed, as macOS may hand it over."""
    home = '/Users/Jos\u00e9'
    path = SimpleNamespace(
        normcase=posixpath.normcase, normpath=posixpath.normpath, join=posixpath.join,
        realpath=posixpath.normpath, abspath=posixpath.normpath,
        expanduser=lambda p: p.replace('~', home, 1) if p.startswith('~') else p)
    monkeypatch.setattr(safety, 'os', SimpleNamespace(name='posix', sep='/', path=path, environ={}))
    monkeypatch.setattr(safety, 'sys', SimpleNamespace(platform='darwin'))
    monkeypatch.setattr(safety, 'tempfile', SimpleNamespace(gettempdir=lambda: '/var/folders/a/T'))
    decomposed = '/Users/Jose\u0301'
    for bad in ('/Library', '/Library/Mail', '/LIBRARY/Mail'):
        assert safety.source_refusal(decomposed + bad) is not None, bad
    assert safety.source_refusal(decomposed + '/Downloads') is None
    assert safety.source_refusal(decomposed + '/Library/CloudStorage/OneDrive') is None


def test_one_folder_spelled_two_ways_is_one_destination(tmp_path, monkeypatch):
    """Plan logic only, with a stand-in for macOS, where both forms of an accented letter are
    one name. Two categories that send files to one folder, each spelling it its own way, must
    see each other's files there: here the second file is an identical copy of the first."""
    monkeypatch.setattr(safety, 'sys', SimpleNamespace(platform='darwin'))
    out = tmp_path / 'out'
    config = {'documents': ['.pdf'], 'documents_location': str(out / 'Caf\u00e9'),
              'text': ['.txt'], 'text_location': str(out / 'Cafe\u0301'),
              'other_files': [], 'other_files_location': str(out / 'Other')}
    files = [str(put(tmp_path / 'src' / name, 'same')) for name in ('a.pdf', 'b.txt')]

    plan = organizer.build_plan(files, config, ['documents', 'text', 'other_files'],
                                organizer.SKIP_IDENTICAL)

    assert [os.path.basename(i.target) for i in plan.items] == ['a.pdf']
    assert [(os.path.basename(s.source), s.reason, s.match) for s in plan.skipped] == [
        ('b.txt', 'Identical to a file that this plan moves', str(out / 'Caf\u00e9' / 'a.pdf'))]


@pytest.mark.skipif(sys.platform == 'linux', reason="Linux names differ in case")
def test_names_in_another_case_are_one_name_for_duplicates(client, tmp_path):
    put(tmp_path / 'src' / 'Report.pdf', 'one')
    put(tmp_path / 'src' / 'sub' / 'report.pdf', 'two')
    r = client.post('/api/duplicates', json={'folder': str(tmp_path / 'src'), 'recursive': True})
    assert r.json()['summary']['name_dupe_groups'] == 1
    assert list(r.json()['name_duplicates']) == ['Report.pdf']  # shown as first spelled
