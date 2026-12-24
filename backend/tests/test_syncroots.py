"""Synced folders (OneDrive, Dropbox, iCloud Drive), and moves that take files out of them.

Every lookup is faked. No test here reads the real registry, environment or home folder: the
folders are invented under tmp_path. conftest.py hides the real lookup from every plan; the
tests here call it by the name they imported.
"""
import json
import os
import stat
import sys
from types import SimpleNamespace

import pytest

from core import safety, syncroots
from core.syncroots import (
    SyncRoot, count_leaving, count_services, find_sync_roots, leaves_sync_root, leaving_check,
    leaving_warning, sync_root_of,
)

WINDOWS = os.name == 'nt'
REAL_ONEDRIVE_FOLDERS = syncroots._onedrive_folders


@pytest.fixture(autouse=True)
def nothing_real(tmp_path, monkeypatch):
    """A test that forgets to pass a lookup still sees nothing of this computer."""
    def real_registry():
        raise AssertionError("a test reached the real registry")
    monkeypatch.setattr(syncroots, '_onedrive_folders', real_registry)
    for name in (*syncroots.ONEDRIVE_VARIABLES, 'APPDATA', 'LOCALAPPDATA'):
        monkeypatch.delenv(name, raising=False)
    for name in ('HOME', 'USERPROFILE'):
        monkeypatch.setenv(name, str(tmp_path / 'no-home'))


@pytest.fixture()
def links():
    """make(link, target) makes a folder link: a junction on Windows, which needs no special
    right, else a symbolic link. Each is removed after the test, never what it leads to."""
    made = []

    def make(link, target):
        if WINDOWS:
            import _winapi
            _winapi.CreateJunction(str(target), str(link))
        else:
            os.symlink(target, link, target_is_directory=True)
        made.append(str(link))
    yield make
    for link in reversed(made):
        (os.rmdir if WINDOWS else os.unlink)(link)


def folder(path):
    path.mkdir(parents=True, exist_ok=True)
    return str(path)


def pairs(roots):
    return [(r.service, r.folder) for r in roots]


def keys(paths):
    return [safety._key(p) for p in paths]


def dropbox_info(path, **accounts):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({kind: {'path': where, 'host': 1, 'is_team': kind == 'business'}
                                for kind, where in accounts.items()}))


class Looks:
    """Every path os.lstat and os.path.realpath are asked about, by the code under test."""

    def __init__(self, monkeypatch):
        self.lstat, self.realpath = [], []
        real_lstat, real_realpath = os.lstat, os.path.realpath

        def lstat(path, *args, **kwargs):
            self.lstat.append(os.fspath(path))
            return real_lstat(path, *args, **kwargs)

        def realpath(path, *args, **kwargs):
            self.realpath.append(os.fspath(path))
            return real_realpath(path, *args, **kwargs)
        monkeypatch.setattr(os, 'lstat', lstat)
        monkeypatch.setattr(os.path, 'realpath', realpath)


# --- Finding them: Windows ---

def test_windows_finds_onedrive_dropbox_and_icloud(tmp_path):
    home = tmp_path / 'home'
    personal, work = folder(home / 'OneDrive'), folder(home / 'OneDrive - Contoso')
    dropbox, team = folder(home / 'Dropbox'), folder(home / 'Dropbox (Contoso)')
    icloud = folder(home / 'iCloudDrive')
    roaming, local = tmp_path / 'Roaming', tmp_path / 'Local'
    dropbox_info(roaming / 'Dropbox' / 'info.json', personal=dropbox)
    dropbox_info(local / 'Dropbox' / 'info.json', business=team)
    # Windows ignores the case of variable names, and so must a test's own mapping.
    env = {'OneDrive': personal, 'OneDriveCommercial': work,
           'AppData': str(roaming), 'LOCALAPPDATA': str(local)}
    roots = find_sync_roots(env, str(home), lambda: [personal], platform='win32')
    assert pairs(roots) == [
        ('OneDrive', personal), ('OneDrive', work), ('Dropbox', dropbox), ('Dropbox', team),
        ('iCloud Drive', icloud)]
    assert all(isinstance(r, SyncRoot) for r in roots)


def test_windows_registry_accounts_come_first_and_each_folder_once(tmp_path):
    personal, work = folder(tmp_path / 'OneDrive'), folder(tmp_path / 'OneDrive - Contoso')
    # The same folder from the registry and two variables, once with a trailing separator.
    env = {'ONEDRIVE': personal + os.sep, 'OneDriveConsumer': personal, 'OneDriveCommercial': work}
    roots = find_sync_roots(env, str(tmp_path), lambda: [work, personal], platform='win32')
    assert pairs(roots) == [('OneDrive', work), ('OneDrive', personal)]


@pytest.mark.skipif(not WINDOWS, reason="Windows paths ignore case")
def test_windows_one_folder_in_two_spellings_is_listed_once(tmp_path):
    personal = folder(tmp_path / 'OneDrive')
    env = {'OneDrive': personal.upper()}
    roots = find_sync_roots(env, str(tmp_path), lambda: [personal], platform='win32')
    assert pairs(roots) == [('OneDrive', personal)]


def test_windows_skips_missing_and_broken_sources_quietly(tmp_path):
    home = tmp_path / 'home'
    personal = folder(home / 'OneDrive')
    roaming, local = tmp_path / 'Roaming', tmp_path / 'Local'
    (roaming / 'Dropbox').mkdir(parents=True)
    (roaming / 'Dropbox' / 'info.json').write_text('{"personal": {"path": ')  # torn by a crash
    dropbox_info(local / 'Dropbox' / 'info.json', personal=5, business='Dropbox (Team)')
    env = {'OneDrive': str(home / 'deleted'), 'OneDriveConsumer': '',
           'APPDATA': str(roaming), 'LOCALAPPDATA': str(local)}

    def broken_registry():
        raise PermissionError("access denied")
    assert find_sync_roots(env, str(home), broken_registry, platform='win32') == []
    roots = find_sync_roots(env, str(home), lambda: [personal, 42, '', 'OneDrive'],
                            platform='win32')
    assert pairs(roots) == [('OneDrive', personal)]


def test_relative_folders_are_never_taken_from_the_working_folder(tmp_path, monkeypatch):
    for name in ('OneDrive', 'Dropbox', 'iCloudDrive'):
        folder(tmp_path / name)
    dropbox_info(tmp_path / 'Roaming' / 'Dropbox' / 'info.json', personal='Dropbox')
    monkeypatch.chdir(tmp_path)  # every name below exists here, as a relative path
    env = {'OneDrive': 'OneDrive', 'APPDATA': str(tmp_path / 'Roaming')}
    assert find_sync_roots(env, '', lambda: ['OneDrive', '.'], platform='win32') == []


def test_a_full_path_names_its_drive_on_windows():
    # Python 3.10 calls '\folder' absolute, but it means the current drive's folder.
    for path in ('\\folder', 'C:folder', 'folder', '', '.'):
        assert syncroots._is_full_path(path) is False
    assert syncroots._is_full_path(os.path.abspath(os.sep)) is True


def test_a_file_where_a_synced_folder_should_be_is_no_synced_folder(tmp_path):
    (tmp_path / 'OneDrive').write_text('a file, not a folder')
    env = {'OneDrive': str(tmp_path / 'OneDrive')}
    assert find_sync_roots(env, str(tmp_path), lambda: [], platform='win32') == []


@pytest.mark.skipif(not WINDOWS, reason="only Windows reads such a name as another")
@pytest.mark.parametrize('odd', ['OneDrive.', 'OneDrive ', 'OneDrive...'])
def test_windows_a_name_it_reads_as_another_is_never_looked_at(tmp_path, monkeypatch, odd):
    """To Windows 'OneDrive.' is 'OneDrive', a folder beside it that nobody named."""
    folder(tmp_path / 'OneDrive')
    looks = Looks(monkeypatch)
    path = os.path.join(str(tmp_path), odd)
    assert find_sync_roots({'OneDrive': path}, str(tmp_path / 'no-home'), lambda: [path],
                           platform='win32') == []
    assert not [p for p in looks.lstat + looks.realpath if p.endswith(odd)]


@pytest.mark.parametrize('content', [
    b'', b'\xff\xfe\x00garbage', b'[1, 2]', b'"just text"', b'[' * 50_000,
    json.dumps({'personal': {'path': 'x' * syncroots.MAX_INFO_BYTES}}).encode(),
])
def test_a_dropbox_info_file_that_cannot_be_used_is_skipped(tmp_path, content):
    (tmp_path / 'Roaming' / 'Dropbox').mkdir(parents=True)
    (tmp_path / 'Roaming' / 'Dropbox' / 'info.json').write_bytes(content)
    env = {'APPDATA': str(tmp_path / 'Roaming')}
    assert find_sync_roots(env, str(tmp_path), lambda: [], platform='win32') == []


def test_a_dropbox_info_file_with_a_byte_order_mark_is_read(tmp_path):
    dropbox = folder(tmp_path / 'Dropbox')
    info = tmp_path / 'Roaming' / 'Dropbox' / 'info.json'
    info.parent.mkdir(parents=True)
    info.write_bytes(json.dumps({'personal': {'path': dropbox}}).encode('utf-8-sig'))
    env = {'APPDATA': str(tmp_path / 'Roaming')}
    roots = find_sync_roots(env, str(tmp_path), lambda: [], platform='win32')
    assert pairs(roots) == [('Dropbox', dropbox)]


def test_a_dropbox_info_file_past_the_size_limit_is_not_read(tmp_path):
    dropbox = folder(tmp_path / 'Dropbox')
    info = tmp_path / 'Roaming' / 'Dropbox' / 'info.json'
    info.parent.mkdir(parents=True)
    info.write_text(json.dumps({'personal': {'path': dropbox,
                                             'note': 'x' * syncroots.MAX_INFO_BYTES}}))
    env = {'APPDATA': str(tmp_path / 'Roaming')}
    assert find_sync_roots(env, str(tmp_path), lambda: [], platform='win32') == []


def test_a_dropbox_info_file_is_opened_for_reading_only(tmp_path, monkeypatch):
    dropbox = folder(tmp_path / 'Dropbox')
    info = tmp_path / 'Roaming' / 'Dropbox' / 'info.json'
    dropbox_info(info, personal=dropbox)
    before = (info.read_bytes(), os.stat(info).st_mtime_ns)
    flags = []
    real_open = os.open

    def spy(path, mode, *args, **kwargs):
        flags.append(mode)
        return real_open(path, mode, *args, **kwargs)
    monkeypatch.setattr(os, 'open', spy)
    env = {'APPDATA': str(tmp_path / 'Roaming')}
    assert pairs(find_sync_roots(env, str(tmp_path), lambda: [], platform='win32')) == [
        ('Dropbox', dropbox)]
    assert len(flags) == 1 and flags[0] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT) == 0
    assert (info.read_bytes(), os.stat(info).st_mtime_ns) == before


def test_a_dropbox_info_file_that_is_cloud_only_is_never_opened(tmp_path, monkeypatch):
    """Reading it would download it."""
    dropbox = folder(tmp_path / 'Dropbox')
    info = tmp_path / 'Roaming' / 'Dropbox' / 'info.json'
    dropbox_info(info, personal=dropbox)
    monkeypatch.setattr(safety, 'is_cloud_only', lambda st: True)
    opened = []
    monkeypatch.setattr(os, 'open', lambda *args, **kwargs: opened.append(args))
    env = {'APPDATA': str(tmp_path / 'Roaming')}
    assert find_sync_roots(env, str(tmp_path), lambda: [], platform='win32') == []
    assert opened == []


def test_a_dropbox_info_file_swapped_after_the_look_is_not_read(tmp_path, monkeypatch):
    """The open file must be the one the lstat saw: another file in its place, or a link the
    open followed, has another number."""
    dropbox = folder(tmp_path / 'Dropbox')
    info = tmp_path / 'Roaming' / 'Dropbox' / 'info.json'
    dropbox_info(info, personal=dropbox)
    other = tmp_path / 'other.json'
    other.write_text('{}')
    monkeypatch.setattr(os, 'fstat', lambda fd: os.stat(other))
    env = {'APPDATA': str(tmp_path / 'Roaming')}
    assert find_sync_roots(env, str(tmp_path), lambda: [], platform='win32') == []


def test_a_dropbox_info_file_that_is_a_link_is_never_followed(tmp_path, monkeypatch):
    dropbox = folder(tmp_path / 'Dropbox')
    real = tmp_path / 'elsewhere' / 'info.json'
    dropbox_info(real, personal=dropbox)
    info = tmp_path / 'Roaming' / 'Dropbox' / 'info.json'
    info.parent.mkdir(parents=True)
    try:
        os.symlink(real, info)
    except OSError:
        pytest.skip('this account may not create symlinks')
    opened = []
    real_open = os.open
    monkeypatch.setattr(os, 'open', lambda path, *a, **k: opened.append(path) or real_open(
        path, *a, **k))
    env = {'APPDATA': str(tmp_path / 'Roaming')}
    assert find_sync_roots(env, str(tmp_path), lambda: [], platform='win32') == []
    assert opened == []


def test_without_a_home_folder_nothing_is_read_from_the_working_folder(tmp_path, monkeypatch):
    dropbox = folder(tmp_path / 'Dropbox')
    monkeypatch.chdir(tmp_path)
    # expanduser('~') gives '~' itself when no home folder is known.
    for home in ('~', ''):
        dropbox_info(tmp_path / home / '.dropbox' / 'info.json', personal=dropbox)
        folder(tmp_path / home / 'Library' / 'CloudStorage' / 'OneDrive-Personal')
        for platform in ('darwin', 'linux'):
            assert find_sync_roots({}, home, platform=platform) == []
        assert syncroots._folders_in(os.path.join(home, 'Library', 'CloudStorage')) == []
    dropbox_info(tmp_path / 'Roaming' / 'Dropbox' / 'info.json', personal=dropbox)
    assert find_sync_roots({'APPDATA': 'Roaming'}, '~', lambda: [], platform='win32') == []


def test_nothing_set_up_means_no_roots(tmp_path):
    for platform in ('win32', 'darwin', 'linux'):
        assert find_sync_roots({}, str(tmp_path), lambda: [], platform=platform) == []


# --- Finding them: macOS and Linux ---

def test_macos_finds_every_cloud_storage_folder_and_icloud_drive(tmp_path):
    home = tmp_path / 'home'
    storage = home / 'Library' / 'CloudStorage'
    onedrive = folder(storage / 'OneDrive-Personal')
    work = folder(storage / 'OneDrive-Contoso')
    google = folder(storage / 'GoogleDrive-someone@example.com')
    box = folder(storage / 'Box-Box')
    other = folder(storage / 'pCloud Drive')
    folder(storage / '.Trash')
    (storage / 'notes.txt').write_text('a file, not a folder')
    icloud = folder(home / 'Library' / 'Mobile Documents' / 'com~apple~CloudDocs')
    assert pairs(find_sync_roots({}, str(home), platform='darwin')) == [
        ('Box', box), ('Google Drive', google), ('OneDrive', work), ('OneDrive', onedrive),
        ('pCloud Drive', other), ('iCloud Drive', icloud)]


def test_a_link_in_cloud_storage_is_never_followed(tmp_path, links, monkeypatch):
    """Listing CloudStorage judges each entry by its own lstat, never by where a link leads."""
    home = tmp_path / 'home'
    storage = home / 'Library' / 'CloudStorage'
    onedrive = folder(storage / 'OneDrive-Personal')
    elsewhere = folder(tmp_path / 'elsewhere')
    links(storage / 'Dropbox', elsewhere)
    looks = Looks(monkeypatch)
    assert pairs(find_sync_roots({}, str(home), platform='darwin')) == [('OneDrive', onedrive)]
    below = os.path.join(str(storage / 'Dropbox'), '')
    assert not [p for p in looks.lstat + looks.realpath if p.startswith(below)]
    assert str(storage / 'Dropbox') not in looks.realpath


def test_cloud_storage_that_is_itself_a_link_is_not_listed(tmp_path, links):
    home = tmp_path / 'home'
    folder(tmp_path / 'elsewhere' / 'OneDrive-Personal')
    (home / 'Library').mkdir(parents=True)
    links(home / 'Library' / 'CloudStorage', tmp_path / 'elsewhere')
    assert find_sync_roots({}, str(home), platform='darwin') == []


def test_macos_desktop_and_documents_in_icloud_are_synced_folders(tmp_path, links):
    home = tmp_path / 'home'
    icloud = folder(home / 'Library' / 'Mobile Documents' / 'com~apple~CloudDocs')
    desktop = folder(home / 'Desktop')
    links(os.path.join(icloud, 'Desktop'), desktop)
    folder(home / 'Library' / 'Mobile Documents' / 'com~apple~CloudDocs' / 'Documents')  # no link
    roots = find_sync_roots({}, str(home), platform='darwin')
    assert [(r.service, safety._key(r.folder)) for r in roots] == [
        ('iCloud Drive', safety._key(icloud)), ('iCloud Drive', safety._key(desktop))]


def test_macos_and_linux_read_dropbox_info_in_the_home_folder(tmp_path):
    home = tmp_path / 'home'
    dropbox = folder(home / 'Dropbox')
    dropbox_info(home / '.dropbox' / 'info.json', personal=dropbox)
    for platform in ('darwin', 'linux'):
        assert pairs(find_sync_roots({}, str(home), platform=platform)) == [('Dropbox', dropbox)]


def test_linux_ignores_the_windows_and_macos_places(tmp_path):
    home = tmp_path / 'home'
    folder(home / 'iCloudDrive')
    folder(home / 'Library' / 'CloudStorage' / 'OneDrive-Personal')
    env = {'OneDrive': folder(home / 'OneDrive')}
    assert find_sync_roots(env, str(home), lambda: [str(home / 'OneDrive')],
                           platform='linux') == []


# --- Each way to reach a synced folder ---

def test_a_synced_folder_also_counts_where_it_really_is(tmp_path, links):
    """Below a link, such as a home folder moved to another drive, a synced folder has the
    spelling the service gives and the one a resolved folder chosen for sorting has."""
    real_home = tmp_path / 'D' / 'home'
    onedrive = folder(real_home / 'OneDrive')
    links(tmp_path / 'home', real_home)
    given = str(tmp_path / 'home' / 'OneDrive')
    [root] = find_sync_roots({'OneDrive': given}, str(tmp_path / 'home'), lambda: [],
                             platform='win32')
    assert (root.service, root.folder) == ('OneDrive', given)
    assert keys(root.also) == keys([os.path.realpath(onedrive)])
    # A file in the resolved spelling is in OneDrive, and stays when it moves inside.
    assert leaves_sync_root(os.path.join(onedrive, 'a.pdf'), str(tmp_path / 'a.pdf'),
                            [root]) == 'OneDrive'
    assert leaves_sync_root(os.path.join(onedrive, 'a.pdf'),
                            os.path.join(given, 'PDF', 'a.pdf'), [root]) is None


def test_a_synced_folder_that_is_a_link_counts_by_both_ends(tmp_path, links, monkeypatch):
    """Its own spelling and where the link says it leads. What it leads to is never looked
    at, so nothing below the link is looked at either."""
    real = folder(tmp_path / 'D' / 'OneDrive')
    folder(tmp_path / 'D' / 'OneDrive' / 'Downloads')
    link = tmp_path / 'OneDrive'
    links(link, real)
    looks = Looks(monkeypatch)
    [root] = find_sync_roots({'OneDrive': str(link)}, str(tmp_path / 'no-home'), lambda: [],
                             platform='win32')
    assert (root.service, root.folder) == ('OneDrive', str(link))
    assert keys(root.also) == keys([real])
    assert not root.also[0].startswith('\\\\?\\')  # shown as people write it
    assert str(link) not in looks.realpath
    below = os.path.join(str(link), '')
    assert not [p for p in looks.lstat if p.startswith(below)]
    src = os.path.join(real, 'Downloads', 'a.pdf')
    assert leaves_sync_root(src, str(tmp_path / 'a.pdf'), [root]) == 'OneDrive'
    assert leaves_sync_root(src, str(link / 'PDF' / 'a.pdf'), [root]) is None
    assert sync_root_of(os.path.join(real, 'Downloads'), [root]) == root


def test_one_folder_reported_by_two_spellings_is_listed_once(tmp_path, links):
    real = folder(tmp_path / 'D' / 'OneDrive')
    link = tmp_path / 'OneDrive'
    links(link, real)
    roots = find_sync_roots({'OneDrive': str(link), 'OneDriveConsumer': real},
                            str(tmp_path / 'no-home'), lambda: [], platform='win32')
    assert pairs(roots) == [('OneDrive', str(link))]


def test_a_folder_that_cannot_be_resolved_is_kept_as_written(tmp_path, monkeypatch):
    onedrive = folder(tmp_path / 'OneDrive')

    def unreachable(path, *args, **kwargs):
        raise OSError(1231, 'The network location cannot be reached')
    monkeypatch.setattr(os.path, 'realpath', unreachable)
    [root] = find_sync_roots({'OneDrive': onedrive}, str(tmp_path / 'no-home'), lambda: [],
                             platform='win32')
    assert root == SyncRoot('OneDrive', onedrive)


# --- The registry, read through a stand-in for winreg ---

class FakeKey:
    def __init__(self, children=None, values=None):
        self.children = children or {}
        self.values = values or {}

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class FakeWinreg:
    """The winreg calls syncroots makes, over a made-up tree. Records every access asked for."""
    HKEY_CURRENT_USER = object()
    KEY_READ = 0x20019
    REG_SZ, REG_EXPAND_SZ, REG_DWORD = 1, 2, 4

    def __init__(self, accounts=None):
        self.accounts = None if accounts is None else FakeKey(
            {name: FakeKey(values=values) for name, values in accounts.items()})
        self.access = []

    def OpenKey(self, key, sub_key, reserved=0, access=0x20019):
        self.access.append(access)
        if key is self.HKEY_CURRENT_USER:
            if self.accounts is None or sub_key != syncroots.ONEDRIVE_ACCOUNTS:
                raise FileNotFoundError(2, 'not found')
            return self.accounts
        if sub_key not in key.children:
            raise FileNotFoundError(2, 'not found')
        return key.children[sub_key]

    def EnumKey(self, key, n):
        names = list(key.children)
        if n >= len(names):
            raise OSError(259, 'No more data is available')
        return names[n]

    def QueryValueEx(self, key, name):
        if name not in key.values:
            raise FileNotFoundError(2, 'not found')
        return key.values[name]

    def ExpandEnvironmentStrings(self, text):
        return text.replace('%USERPROFILE%', r'C:\Users\someone')


windows_registry = pytest.mark.skipif(sys.platform != 'win32',
                                      reason="only Windows has a registry")


@windows_registry
def test_the_registry_gives_each_account_folder_and_is_only_read(monkeypatch):
    fake = FakeWinreg({
        'Personal': {'UserFolder': (r'C:\Users\someone\OneDrive', FakeWinreg.REG_SZ)},
        'Business1': {'UserFolder': (r'%USERPROFILE%\OneDrive - Contoso',
                                     FakeWinreg.REG_EXPAND_SZ)},
        'Business2': {'DisplayName': ('Not signed in', FakeWinreg.REG_SZ)},
        'Odd': {'UserFolder': (7, FakeWinreg.REG_DWORD)},
    })
    monkeypatch.setattr(syncroots, 'winreg', fake)
    assert REAL_ONEDRIVE_FOLDERS() == [
        r'C:\Users\someone\OneDrive', r'C:\Users\someone\OneDrive - Contoso']
    assert fake.access and set(fake.access) == {FakeWinreg.KEY_READ}


@windows_registry
def test_no_onedrive_in_the_registry_means_no_folders(monkeypatch):
    monkeypatch.setattr(syncroots, 'winreg', FakeWinreg())
    assert REAL_ONEDRIVE_FOLDERS() == []


# --- Moves that leave a synced folder ---

@pytest.fixture()
def onedrive(tmp_path):
    (tmp_path / 'OneDrive' / 'Downloads').mkdir(parents=True)
    return [SyncRoot('OneDrive', str(tmp_path / 'OneDrive'))]


def test_a_move_out_of_a_synced_folder_names_the_service(tmp_path, onedrive):
    src = tmp_path / 'OneDrive' / 'Downloads' / 'a.pdf'
    dst = tmp_path / 'Downloads' / 'PDF' / 'a.pdf'  # not created yet, as at plan time
    assert leaves_sync_root(str(src), str(dst), onedrive) == 'OneDrive'


def test_moves_that_stay_inside_or_come_in_are_fine(tmp_path, onedrive):
    inside = str(tmp_path / 'OneDrive' / 'Downloads' / 'a.pdf')
    outside = str(tmp_path / 'Downloads' / 'a.pdf')
    assert leaves_sync_root(inside, str(tmp_path / 'OneDrive' / 'PDF' / 'a.pdf'), onedrive) is None
    assert leaves_sync_root(outside, inside, onedrive) is None
    assert leaves_sync_root(outside, str(tmp_path / 'Other' / 'a.pdf'), onedrive) is None
    assert leaves_sync_root(inside, str(tmp_path / 'a.pdf'), []) is None


@pytest.mark.parametrize('beside', ['OneDrive2', 'OneDrive - Contoso', 'OneDrive.old'])
def test_a_folder_whose_name_starts_the_same_is_not_inside(tmp_path, onedrive, beside):
    src = tmp_path / beside / 'a.pdf'
    assert leaves_sync_root(str(src), str(tmp_path / 'out' / 'a.pdf'), onedrive) is None
    inside = str(tmp_path / 'OneDrive' / 'a.pdf')
    assert leaves_sync_root(inside, str(tmp_path / beside / 'a.pdf'), onedrive) == 'OneDrive'


def test_a_root_given_with_a_trailing_separator_or_dots(tmp_path, onedrive):
    src = str(tmp_path / 'OneDrive' / 'Downloads' / 'a.pdf')
    for root in (onedrive[0].folder + os.sep, os.path.join(onedrive[0].folder, 'Downloads', '..')):
        assert leaves_sync_root(src, str(tmp_path / 'a.pdf'), [SyncRoot('OneDrive', root)]) == (
            'OneDrive')


@pytest.mark.skipif(sys.platform not in ('win32', 'darwin'), reason="paths ignore case here")
def test_case_does_not_matter_where_the_system_ignores_it(tmp_path, onedrive):
    src = str(tmp_path / 'ONEDRIVE' / 'downloads' / 'A.pdf')
    assert leaves_sync_root(src, str(tmp_path / 'a.pdf'), onedrive) == 'OneDrive'


def test_paths_are_compared_as_written(tmp_path, onedrive, links, monkeypatch):
    """No path is resolved: the folder chosen for sorting is resolved by the API already, and
    the scan enters no link, so a planned source never holds one."""
    links(tmp_path / 'Shortcut', tmp_path / 'OneDrive' / 'Downloads')
    looks = Looks(monkeypatch)
    via_link = str(tmp_path / 'Shortcut' / 'a.jpg')
    assert leaves_sync_root(via_link, str(tmp_path / 'a.jpg'), onedrive) is None
    assert sync_root_of(str(tmp_path / 'Shortcut'), onedrive) is None
    assert looks.realpath == [] and looks.lstat == []


def test_a_destination_through_a_link_in_the_synced_folder_leaves_it(tmp_path, onedrive, links):
    """The service does not follow a link inside its folder, so a file put there leaves the
    cloud. Where the link leads is not looked at."""
    elsewhere = folder(tmp_path / 'elsewhere')
    links(tmp_path / 'OneDrive' / 'Pictures', elsewhere)
    src = str(tmp_path / 'OneDrive' / 'Downloads' / 'a.jpg')
    for dst in (tmp_path / 'OneDrive' / 'Pictures' / 'a.jpg',
                tmp_path / 'OneDrive' / 'Pictures' / '2024' / 'a.jpg'):
        assert leaves_sync_root(src, str(dst), onedrive) == 'OneDrive'
    # A folder there that is a real one, or one the run is yet to make, keeps it inside.
    folder(tmp_path / 'OneDrive' / 'Documents')
    for dst in (tmp_path / 'OneDrive' / 'Documents' / 'a.pdf',
                tmp_path / 'OneDrive' / 'New' / 'Deeper' / 'a.pdf'):
        assert leaves_sync_root(src, str(dst), onedrive) is None


def test_a_destination_outside_that_links_into_the_synced_folder_counts_as_leaving(
        tmp_path, onedrive, links, monkeypatch):
    """Telling would mean following the link. The note may then be needless, never missing."""
    links(tmp_path / 'Pictures', tmp_path / 'OneDrive')
    looks = Looks(monkeypatch)
    src = str(tmp_path / 'OneDrive' / 'Downloads' / 'a.jpg')
    assert leaves_sync_root(src, str(tmp_path / 'Pictures' / 'a.jpg'), onedrive) == 'OneDrive'
    assert looks.realpath == [] and looks.lstat == []


def test_the_way_into_a_synced_folder_is_looked_at_part_by_part(tmp_path, onedrive,
                                                                 monkeypatch):
    """With lstat only, from the synced folder down, which never follows the link it meets."""
    folder(tmp_path / 'OneDrive' / 'Sorted' / 'PDF')
    looks = Looks(monkeypatch)
    src = str(tmp_path / 'OneDrive' / 'Downloads' / 'a.pdf')
    check = leaving_check(onedrive)
    for n in range(3):
        assert check(src, str(tmp_path / 'OneDrive' / 'Sorted' / 'PDF' / f'{n}.pdf')) is None
    assert looks.realpath == []
    assert keys(looks.lstat) == keys([str(tmp_path / 'OneDrive' / 'Sorted'),
                                      str(tmp_path / 'OneDrive' / 'Sorted' / 'PDF')])


def test_a_part_that_cannot_be_looked_at_is_no_link(tmp_path, onedrive, monkeypatch):
    def unreachable(path, *args, **kwargs):
        raise OSError(1231, 'The network location cannot be reached')
    monkeypatch.setattr(os, 'lstat', unreachable)
    src = str(tmp_path / 'OneDrive' / 'Downloads' / 'a.pdf')
    assert leaves_sync_root(src, str(tmp_path / 'OneDrive' / 'PDF' / 'a.pdf'), onedrive) is None


def test_nested_synced_folders_name_the_inner_one(tmp_path):
    outer, inner = tmp_path / 'OneDrive', tmp_path / 'OneDrive' / 'Dropbox'
    inner.mkdir(parents=True)
    roots = [SyncRoot('OneDrive', str(outer)), SyncRoot('Dropbox', str(inner))]
    assert leaves_sync_root(str(inner / 'a.pdf'), str(outer / 'a.pdf'), roots) == 'Dropbox'
    assert leaves_sync_root(str(inner / 'a.pdf'), str(tmp_path / 'a.pdf'), roots) == 'Dropbox'
    assert leaves_sync_root(str(outer / 'a.pdf'), str(inner / 'a.pdf'), roots) is None
    assert leaves_sync_root(str(outer / 'a.pdf'), str(tmp_path / 'a.pdf'), roots) == 'OneDrive'


def test_the_inner_folder_is_named_by_the_spelling_that_holds_the_file(tmp_path):
    """A synced folder known by a long spelling and a short one: the file's own spelling tells
    which of two nested folders is the inner one."""
    short = tmp_path / 'D'
    inner = short / 'Dropbox'
    inner.mkdir(parents=True)
    outer = SyncRoot('OneDrive', str(tmp_path / 'a' / 'much' / 'longer' / 'way'), (str(short),))
    roots = [outer, SyncRoot('Dropbox', str(inner))]
    assert leaves_sync_root(str(inner / 'a.pdf'), str(tmp_path / 'out' / 'a.pdf'),
                            roots) == 'Dropbox'
    assert leaves_sync_root(str(inner / 'a.pdf'), str(short / 'a.pdf'), roots) == 'Dropbox'
    assert leaves_sync_root(str(short / 'a.pdf'), str(tmp_path / 'out' / 'a.pdf'),
                            roots) == 'OneDrive'


def test_a_move_from_one_service_to_another_leaves_the_first(tmp_path):
    for name in ('OneDrive', 'Dropbox'):
        (tmp_path / name).mkdir()
    roots = [SyncRoot('OneDrive', str(tmp_path / 'OneDrive')),
             SyncRoot('Dropbox', str(tmp_path / 'Dropbox'))]
    src, dst = tmp_path / 'OneDrive' / 'a.pdf', tmp_path / 'Dropbox' / 'a.pdf'
    assert leaves_sync_root(str(src), str(dst), roots) == 'OneDrive'


def test_blank_and_relative_roots_never_mean_the_working_folder(tmp_path, monkeypatch):
    (tmp_path / 'work').mkdir()
    monkeypatch.chdir(tmp_path)
    drive = os.path.splitdrive(str(tmp_path))[0]  # 'C:work' is relative too: to C:'s own folder
    roots = [SyncRoot('Ghost', ''), SyncRoot('Ghost', 'work'), SyncRoot('Ghost', '.'),
             SyncRoot('Ghost', drive + 'work'), SyncRoot('Ghost', '', ('work', '.'))]
    src = str(tmp_path / 'work' / 'a.pdf')
    assert leaves_sync_root(src, str(tmp_path.parent / 'a.pdf'), roots) is None
    assert count_leaving([(src, str(tmp_path.parent / 'a.pdf'))], roots) == {}
    assert sync_root_of(src, roots) is None


def test_count_leaving_counts_per_service_most_first(tmp_path):
    one, box, out = tmp_path / 'OneDrive', tmp_path / 'Dropbox', tmp_path / 'out'
    one.mkdir()
    box.mkdir()
    roots = [SyncRoot('OneDrive', str(one)), SyncRoot('Dropbox', str(box))]
    moves = [(str(box / 'a.jpg'), str(out / 'Image' / 'a.jpg'))]
    moves += [(str(one / f'{n}.pdf'), str(out / 'PDF' / f'{n}.pdf')) for n in range(3)]
    moves += [(str(one / 'b.pdf'), str(one / 'PDF' / 'b.pdf')),
              (str(out / 'c.pdf'), str(one / 'c.pdf'))]
    assert list(count_leaving(moves, roots).items()) == [('OneDrive', 3), ('Dropbox', 1)]
    assert count_leaving(iter(moves), roots) == {'OneDrive': 3, 'Dropbox': 1}
    assert count_leaving(moves, []) == {}
    assert count_leaving([], roots) == {}


def test_count_services_orders_by_count_then_name():
    names = ['OneDrive', None, 'Dropbox', 'Box', 'Dropbox', None, 'Box']
    assert list(count_services(names).items()) == [('Box', 2), ('Dropbox', 2), ('OneDrive', 1)]
    assert count_services([None, None]) == {} and count_services([]) == {}


def test_each_folder_of_a_plan_is_worked_out_once(tmp_path, monkeypatch):
    one = tmp_path / 'OneDrive'
    one.mkdir()
    moves = [(str(one / f'{n}.pdf'), str(tmp_path / ('PDF' if n % 2 else 'Other') / f'{n}.pdf'))
             for n in range(1000)]
    keyed = []
    real = safety._key

    def counting(path):
        keyed.append(path)
        return real(path)
    monkeypatch.setattr(safety, '_key', counting)
    looks = Looks(monkeypatch)
    assert count_leaving(moves, [SyncRoot('OneDrive', str(one))]) == {'OneDrive': 1000}
    assert len(keyed) == 4  # the root, the source folder and the two destination folders
    assert looks.realpath == [] and looks.lstat == []  # nothing on the way into OneDrive


def test_without_roots_a_plan_costs_no_lookups(tmp_path, monkeypatch):
    def refuse(path, *args, **kwargs):
        raise AssertionError("looked at a path for nothing")
    monkeypatch.setattr(os.path, 'realpath', refuse)
    monkeypatch.setattr(os, 'lstat', refuse)
    monkeypatch.setattr(safety, '_key', refuse)
    moves = [(str(tmp_path / f'{n}.pdf'), str(tmp_path / 'PDF' / f'{n}.pdf')) for n in range(10)]
    assert count_leaving(moves, []) == {}
    check = leaving_check([])
    assert [check(src, dst) for src, dst in moves] == [None] * 10


# 'Persönlich' with the letter ö (NFC), and with o followed by a combining mark (NFD).
PERSONAL_NFC, PERSONAL_NFD = 'OneDrive-Pers\u00f6nlich', 'OneDrive-Perso\u0308nlich'


def as_on(monkeypatch, platform):
    """safety compares paths as the file systems of that platform do."""
    monkeypatch.setattr(safety, 'sys', SimpleNamespace(platform=platform))


def test_macos_compares_a_name_in_either_unicode_form(tmp_path, monkeypatch):
    base = os.path.realpath(tmp_path)
    roots = [SyncRoot('OneDrive', os.path.join(base, PERSONAL_NFC))]
    os.makedirs(roots[0].folder)
    src = os.path.join(base, PERSONAL_NFD, 'a.pdf')  # as a listing or a typed path may give it
    as_on(monkeypatch, 'darwin')
    assert leaves_sync_root(src, os.path.join(base, 'out', 'a.pdf'), roots) == 'OneDrive'
    assert leaves_sync_root(os.path.join(base, PERSONAL_NFC, 'a.pdf'),
                            os.path.join(base, PERSONAL_NFD, 'PDF', 'a.pdf'), roots) is None
    assert sync_root_of(os.path.join(base, PERSONAL_NFD), roots) == roots[0]


def test_elsewhere_two_unicode_forms_are_two_folders(tmp_path, monkeypatch):
    base = os.path.realpath(tmp_path)
    roots = [SyncRoot('OneDrive', os.path.join(base, PERSONAL_NFC))]
    os.makedirs(roots[0].folder)
    for platform in ('win32', 'linux'):  # NTFS and ext4 keep both names apart
        as_on(monkeypatch, platform)
        src = os.path.join(base, PERSONAL_NFD, 'a.pdf')
        assert leaves_sync_root(src, os.path.join(base, 'out', 'a.pdf'), roots) is None


# --- What the plan says ---

@pytest.mark.parametrize('counts,line', [
    ({}, None),
    ({'OneDrive': 0}, None),
    ({'OneDrive': 1}, "1 file will move out of your OneDrive folder. "
                      "OneDrive will remove it from the cloud and your other devices."),
    ({'OneDrive': 12}, "12 files will move out of your OneDrive folder. "
                       "OneDrive will remove them from the cloud and your other devices."),
    ({'Dropbox': 3, 'OneDrive': 12},
     "15 files will move out of your OneDrive and Dropbox folders. "
     "OneDrive and Dropbox will remove them from the cloud and your other devices."),
    ({'Box': 1, 'Dropbox': 1, 'iCloud Drive': 2, 'OneDrive': 0},
     "4 files will move out of your iCloud Drive, Box and Dropbox folders. "
     "iCloud Drive, Box and Dropbox will remove them from the cloud and your other devices."),
])
def test_the_warning_line(counts, line):
    assert leaving_warning(counts) == line


def test_the_folder_a_plan_sorts_can_be_told_to_be_in_a_synced_folder(tmp_path, onedrive):
    assert sync_root_of(str(tmp_path / 'OneDrive' / 'Downloads'), onedrive) == onedrive[0]
    assert sync_root_of(str(tmp_path / 'OneDrive'), onedrive) == onedrive[0]
    assert sync_root_of(str(tmp_path / 'OneDrive2'), onedrive) is None
    assert sync_root_of(str(tmp_path / 'OneDrive' / 'Downloads'), []) is None


def test_the_inner_of_two_nested_synced_folders_is_named(tmp_path):
    outer, inner = tmp_path / 'OneDrive', tmp_path / 'OneDrive' / 'Dropbox'
    inner.mkdir(parents=True)
    roots = [SyncRoot('OneDrive', str(outer)), SyncRoot('Dropbox', str(inner))]
    assert sync_root_of(str(inner / 'Downloads'), roots) == roots[1]
    assert sync_root_of(str(outer / 'Downloads'), roots) == roots[0]
    # Also when the outer one is known by a longer spelling too.
    roots[0] = SyncRoot('OneDrive', str(outer), (str(tmp_path / 'a' / 'much' / 'longer' / 'way'),))
    assert sync_root_of(str(inner / 'Downloads'), roots) == roots[1]


def test_found_roots_feed_the_check_directly(tmp_path):
    home = tmp_path / 'home'
    downloads = home / 'OneDrive' / 'Downloads'
    downloads.mkdir(parents=True)
    env = {'OneDrive': str(home / 'OneDrive')}
    roots = find_sync_roots(env, str(home), lambda: [], platform='win32')
    moves = [(str(downloads / 'a.pdf'), str(home / 'Downloads' / 'PDF' / 'a.pdf')),
             (str(downloads / 'b.jpg'), str(home / 'OneDrive' / 'Pictures' / 'b.jpg'))]
    assert leaving_warning(count_leaving(moves, roots)) == (
        "1 file will move out of your OneDrive folder. "
        "OneDrive will remove it from the cloud and your other devices.")


def test_nothing_here_writes(tmp_path, monkeypatch):
    """Finding the folders and checking moves only reads: no folder is made, changed or
    removed, and every file stays as it was."""
    home = tmp_path / 'home'
    onedrive = folder(home / 'OneDrive')
    dropbox_info(tmp_path / 'Roaming' / 'Dropbox' / 'info.json', personal=folder(home / 'Dropbox'))
    before = {p: (p.stat().st_mtime_ns, p.is_file() and p.read_bytes())
              for p in tmp_path.rglob('*')}
    for name in ('mkdir', 'makedirs', 'rename', 'replace', 'remove', 'unlink', 'rmdir'):
        monkeypatch.setattr(os, name, lambda *args, **kwargs: pytest.fail('wrote to the disk'))
    env = {'OneDrive': onedrive, 'APPDATA': str(tmp_path / 'Roaming')}
    roots = find_sync_roots(env, str(home), lambda: [], platform='win32')
    assert pairs(roots) == [('OneDrive', onedrive), ('Dropbox', str(home / 'Dropbox'))]
    check = leaving_check(roots)
    assert check(os.path.join(onedrive, 'a'), os.path.join(onedrive, 'new', 'a')) is None
    assert check(os.path.join(onedrive, 'a'), str(tmp_path / 'x' / 'a')) == 'OneDrive'
    assert {p: (p.stat().st_mtime_ns, p.is_file() and p.read_bytes())
            for p in tmp_path.rglob('*')} == before
    assert stat.S_ISDIR(os.stat(onedrive).st_mode)
