"""Synced folders and where a download came from, through the API. The plan names the service
whose synced folder a move takes a file out of (leaves_sync) and counts those files for its
notice; /api/origins gives the site each planned download came from (origin_domain).

Everything happens under tmp_path, through FastAPI's TestClient. No test reads this computer's
own synced folders: each gives the plan its own, invented ones. What the modules do on their
own is in test_syncroots.py and test_origin.py.
"""
import json
import os
import sys
import threading

import pytest
from fastapi.testclient import TestClient

import main as app_module
from core import origin, safety, syncroots
from core.config import get_default_config
from core.syncroots import SyncRoot, find_sync_roots

WINDOWS = os.name == 'nt'
windows_only = pytest.mark.skipif(sys.platform != 'win32', reason="NTFS alternate data streams")

ZONE = ("[ZoneTransfer]\r\nZoneId=3\r\n"
        "ReferrerUrl=https://www.example.org/downloads?session=secret\r\n"
        "HostUrl=https://user:pw@cdn.example.net:8443/files/report.pdf?token=secret\r\n")


def config_in(out):
    """The rules a new install starts with, every folder in out."""
    config = get_default_config()
    for key in list(config):
        if key.endswith('_location'):
            config[key] = str(out / key[:-len('_location')])
    return config


@pytest.fixture()
def box(tmp_path, monkeypatch):
    """An app with the default rules, every folder in tmp_path/out, and a client. Each test
    makes the folder it sorts, inside a synced folder or not."""
    out = tmp_path / 'out'
    for name, value in {
        '_config_path': str(tmp_path / 'config.json'),
        '_recent_path': str(tmp_path / 'recent.json'),
        '_app_config': config_in(out),
        '_recent_folders': [],
        '_plan': None,
    }.items():
        monkeypatch.setattr(app_module, name, value)
    cwd = tmp_path / 'cwd'  # anything written beside the working folder stays in tmp_path
    cwd.mkdir()
    monkeypatch.chdir(cwd)
    return tmp_path, out, TestClient(app_module.app)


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


def synced(monkeypatch, *roots):
    """The synced folders every plan finds from now on."""
    monkeypatch.setattr(syncroots, 'find_sync_roots', lambda *args, **kwargs: list(roots))


def put(root, names):
    """Each file holds its own name, so no two are identical."""
    for name in names:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(name.encode('utf-8'))


def preview(client, src, **extra):
    r = client.post('/api/preview', json={'folder': str(src), **extra})
    assert r.status_code == 200, r.text
    return r.json()


def run(client, plan):
    r = client.post('/api/organize', json={'plan_id': plan['plan_id']})
    assert r.status_code == 200, r.text
    return r.json()


def origins(client, plan_id, sources):
    r = client.post('/api/origins', json={'plan_id': plan_id, 'sources': [str(s) for s in sources]})
    assert r.status_code == 200, r.text
    return r.json()


def refused(client, body):
    r = client.post('/api/origins', json=body)
    return r.status_code, r.json().get('code')


def by_name(items):
    return {os.path.basename(i['source']): i for i in items}


def write_zone(path, text=ZONE):
    with open(f"{path}{origin.ZONE_IDENTIFIER}", 'wb') as stream:
        stream.write(text.encode('ascii'))


def read_zone(path):
    with open(f"{path}{origin.ZONE_IDENTIFIER}", 'rb') as stream:
        return stream.read()


def spy_reads(monkeypatch, host='example.com'):
    """Every file whose record is read, each found to come from host."""
    read = []
    monkeypatch.setattr(origin, 'download_origin', lambda path: read.append(path) or host)
    return read


# --- leaves_sync, and the plan's notice ---

def test_each_file_that_moves_out_of_a_synced_folder_names_the_service(box, monkeypatch):
    base, out, client = box
    src = base / 'OneDrive' / 'Downloads'
    put(src, ['report.pdf', 'photo.jpg'])
    synced(monkeypatch, SyncRoot('OneDrive', str(base / 'OneDrive')))
    plan = preview(client, src)
    assert {n: i['leaves_sync'] for n, i in by_name(plan['items']).items()} == {
        'report.pdf': 'OneDrive', 'photo.jpg': 'OneDrive'}
    assert plan['leaving_sync'] == {'OneDrive': 2}
    assert plan['sync_warning'] == (
        "2 files will move out of your OneDrive folder. "
        "OneDrive will remove them from the cloud and your other devices.")
    # The folder being sorted is in OneDrive, for the plan's other notes about it.
    assert plan['synced'] == {'service': 'OneDrive', 'folder': str(base / 'OneDrive')}


def test_a_file_that_stays_inside_its_synced_folder_leaves_nothing(box, monkeypatch):
    base, out, client = box
    app_module._app_config.update(config_in(base / 'OneDrive' / 'Sorted'))
    src = base / 'OneDrive' / 'Downloads'
    put(src, ['report.pdf', 'photo.jpg'])
    synced(monkeypatch, SyncRoot('OneDrive', str(base / 'OneDrive')))
    plan = preview(client, src)
    assert [i['leaves_sync'] for i in plan['items']] == [None, None]
    assert (plan['leaving_sync'], plan['sync_warning']) == ({}, None)
    assert plan['synced'] == {'service': 'OneDrive', 'folder': str(base / 'OneDrive')}


def test_a_file_that_moves_into_a_synced_folder_leaves_nothing(box, monkeypatch):
    base, out, client = box
    app_module._app_config.update(config_in(base / 'OneDrive'))
    src = base / 'Downloads'
    put(src, ['report.pdf'])
    synced(monkeypatch, SyncRoot('OneDrive', str(base / 'OneDrive')))
    plan = preview(client, src)
    assert [i['leaves_sync'] for i in plan['items']] == [None]
    assert (plan['leaving_sync'], plan['sync_warning'], plan['synced']) == ({}, None, None)


def test_the_plan_counts_the_files_leaving_each_service_most_first(box, monkeypatch):
    base, out, client = box
    src = base / 'OneDrive'
    put(src, ['a.pdf', 'b.pdf', 'Dropbox/c.pdf'])
    synced(monkeypatch, SyncRoot('Dropbox', str(src / 'Dropbox')), SyncRoot('OneDrive', str(src)))
    plan = preview(client, src, recursive=True)
    # A file in a synced folder inside another is in the inner one.
    assert {n: i['leaves_sync'] for n, i in by_name(plan['items']).items()} == {
        'a.pdf': 'OneDrive', 'b.pdf': 'OneDrive', 'c.pdf': 'Dropbox'}
    assert list(plan['leaving_sync'].items()) == [('OneDrive', 2), ('Dropbox', 1)]
    assert plan['sync_warning'] == (
        "3 files will move out of your OneDrive and Dropbox folders. "
        "OneDrive and Dropbox will remove them from the cloud and your other devices.")
    assert plan['synced'] == {'service': 'OneDrive', 'folder': str(src)}


def test_without_synced_folders_the_plan_says_nothing_and_checks_nothing(box, monkeypatch):
    base, out, client = box
    src = base / 'Downloads'
    put(src, ['report.pdf', 'photo.jpg'])

    def refuse(*args):
        raise AssertionError("a move was checked with no synced folder to check it against")
    monkeypatch.setattr(syncroots._Leaving, '_leaving', refuse)
    plan = preview(client, src)  # conftest.py: no synced folders
    assert [i['leaves_sync'] for i in plan['items']] == [None, None]
    assert (plan['leaving_sync'], plan['sync_warning'], plan['synced']) == ({}, None, None)


def test_the_files_of_a_family_leave_together_and_each_is_counted(box, monkeypatch):
    base, out, client = box
    src = base / 'OneDrive' / 'Downloads'
    put(src, ['movie.mkv', 'movie.en.srt', 'IMG_1.HEIC', 'IMG_1.MOV'])
    synced(monkeypatch, SyncRoot('OneDrive', str(base / 'OneDrive')))
    plan = preview(client, src)
    got = {n: (i['unit']['role'], i['leaves_sync']) for n, i in by_name(plan['items']).items()}
    assert got == {'movie.mkv': ('leader', 'OneDrive'), 'movie.en.srt': ('follower', 'OneDrive'),
                   'IMG_1.HEIC': ('leader', 'OneDrive'), 'IMG_1.MOV': ('follower', 'OneDrive')}
    assert plan['leaving_sync'] == {'OneDrive': 4}


def test_a_folder_chosen_through_a_link_is_known_by_where_it_is(box, monkeypatch, links):
    base, out, client = box
    real = base / 'OneDrive' / 'Downloads'
    put(real, ['report.pdf'])
    links(base / 'Shortcut', real)
    synced(monkeypatch, SyncRoot('OneDrive', str(base / 'OneDrive')))
    plan = preview(client, base / 'Shortcut')
    assert plan['folder'] == str(real)  # the API resolves the folder it is given
    assert [i['leaves_sync'] for i in plan['items']] == ['OneDrive']
    assert plan['synced'] == {'service': 'OneDrive', 'folder': str(base / 'OneDrive')}


def test_a_synced_folder_that_is_a_link_counts_by_where_it_leads(box, monkeypatch, links):
    """As OneDrive in a home folder moved to another drive: the service names the link, and
    the plan sorts the folder it leads to."""
    base, out, client = box
    real = base / 'D' / 'OneDrive'
    put(real / 'Downloads', ['report.pdf'])
    links(base / 'OneDrive', real)
    roots = find_sync_roots({'OneDrive': str(base / 'OneDrive')}, str(base / 'no-home'),
                            lambda: [], platform='win32')
    synced(monkeypatch, *roots)
    plan = preview(client, base / 'OneDrive' / 'Downloads')
    assert plan['folder'] == str(real / 'Downloads')
    assert [i['leaves_sync'] for i in plan['items']] == ['OneDrive']
    assert plan['synced'] == {'service': 'OneDrive', 'folder': str(base / 'OneDrive')}


def test_a_destination_through_a_link_in_the_synced_folder_leaves_it(box, monkeypatch, links):
    """The service does not follow a link inside its folder, so a file put through one is no
    longer in the cloud."""
    base, out, client = box
    (base / 'elsewhere').mkdir()
    (base / 'OneDrive').mkdir()
    links(base / 'OneDrive' / 'Linked', base / 'elsewhere')
    app_module._app_config.update(config_in(base / 'OneDrive' / 'Linked'))
    src = base / 'OneDrive' / 'Downloads'
    put(src, ['report.pdf'])
    synced(monkeypatch, SyncRoot('OneDrive', str(base / 'OneDrive')))
    plan = preview(client, src)
    assert [i['leaves_sync'] for i in plan['items']] == ['OneDrive']
    assert plan['leaving_sync'] == {'OneDrive': 1}


def test_the_run_still_moves_them_and_keeps_no_note_of_it(box, monkeypatch):
    """The notice is for the plan on screen: it never stops a move, and the run's record, the
    dry run and the export stay as they were."""
    base, out, client = box
    src = base / 'OneDrive' / 'Downloads'
    put(src, ['report.pdf', 'photo.jpg'])
    synced(monkeypatch, SyncRoot('OneDrive', str(base / 'OneDrive')))
    r = client.post('/api/organize', json={'folder': str(src), 'dry_run': True})
    assert r.status_code == 200, r.text
    assert {tuple(sorted(row)) for row in r.json()['log_data']} == {
        ('category', 'dry_run', 'new_path', 'original_path', 'time')}
    result = run(client, preview(client, src))
    assert result['total_moved'] == 2
    assert (out / 'documents' / 'report.pdf').is_file() and (out / 'images' / 'photo.jpg').is_file()
    assert 'leaves_sync' not in json.dumps(result)
    r = client.post('/api/export-log', json={'save_path': str(base / 'log.csv')})
    assert r.status_code == 200, r.text
    written = [p for p in base.rglob('*') if p.is_file() and out not in p.parents]
    assert 'log.csv' in {p.name for p in written}
    for path in written:
        assert b'leaves_sync' not in path.read_bytes(), path


# --- /api/origins: the site each download came from ---

@windows_only
def test_origins_gives_the_site_each_download_came_from_and_nothing_more(box):
    base, out, client = box
    src = base / 'Downloads'
    put(src, ['report.pdf', 'page.pdf', 'plain.pdf'])
    write_zone(src / 'report.pdf')
    write_zone(src / 'page.pdf', "[ZoneTransfer]\r\nZoneId=3\r\n"
                                 "ReferrerUrl=https://www.example.org/list?id=7\r\n")
    os.utime(src / 'report.pdf', (1_000_000_000, 1_000_000_000))
    plan = preview(client, src)
    asked = [src / 'report.pdf', src / 'page.pdf', src / 'plain.pdf']
    # Exactly these fields: no address, user, password, port or token reaches the reply.
    assert origins(client, plan['plan_id'], asked) == {'plan_id': plan['plan_id'], 'items': [
        {'source': str(src / 'report.pdf'), 'origin_domain': 'cdn.example.net'},
        {'source': str(src / 'page.pdf'), 'origin_domain': 'example.org'},
        {'source': str(src / 'plain.pdf'), 'origin_domain': None},
    ], 'not_in_plan': []}
    # Only read: the file, its date and the record stay as they were.
    assert read_zone(src / 'report.pdf') == ZONE.encode('ascii')
    assert (src / 'report.pdf').read_bytes() == b'report.pdf'
    assert os.stat(src / 'report.pdf').st_mtime == 1_000_000_000


def test_origins_reads_only_files_the_plan_moves_each_once_in_the_order_asked(box, monkeypatch):
    base, out, client = box
    src = base / 'Downloads'
    put(src, ['report.pdf', 'photo.jpg', '.hidden.pdf', 'x.zip.part'])
    put(base / 'elsewhere', ['other.pdf'])
    plan = preview(client, src)
    assert sorted(by_name(plan['items'])) == ['photo.jpg', 'report.pdf']
    read = spy_reads(monkeypatch)
    asked = [src / 'photo.jpg', src / '.hidden.pdf', src / 'report.pdf', base / 'elsewhere' /
             'other.pdf', src / 'photo.jpg', src / 'x.zip.part', base / 'made-up.pdf']
    got = origins(client, plan['plan_id'], asked)
    assert got['items'] == [{'source': str(src / 'photo.jpg'), 'origin_domain': 'example.com'},
                            {'source': str(src / 'report.pdf'), 'origin_domain': 'example.com'}]
    # What the plan leaves alone, files outside it and names nobody planned are never read.
    assert got['not_in_plan'] == [str(src / '.hidden.pdf'), str(base / 'elsewhere' / 'other.pdf'),
                                  str(src / 'x.zip.part'), str(base / 'made-up.pdf')]
    assert read == [str(src / 'photo.jpg'), str(src / 'report.pdf')]
    assert origins(client, plan['plan_id'], []) == {'plan_id': plan['plan_id'], 'items': [],
                                                    'not_in_plan': []}


def test_origins_of_a_plan_that_is_not_the_newest_are_refused(box):
    base, out, client = box
    src = base / 'Downloads'
    put(src, ['report.pdf'])
    sources = [str(src / 'report.pdf')]
    assert refused(client, {'plan_id': 'none-yet', 'sources': sources}) == (
        409, 'plan_out_of_date')
    old, new = preview(client, src), preview(client, src)
    assert refused(client, {'plan_id': old['plan_id'], 'sources': sources}) == (
        409, 'plan_out_of_date')
    assert origins(client, new['plan_id'], sources)['items'] == [
        {'source': sources[0], 'origin_domain': None}]  # nothing recorded for this file
    run(client, new)  # a plan runs once, and then its files are elsewhere
    assert refused(client, {'plan_id': new['plan_id'], 'sources': sources}) == (
        409, 'plan_out_of_date')


def test_origins_reads_at_most_200_files_a_call(box, monkeypatch):
    base, out, client = box
    src = base / 'Downloads'
    put(src, ['report.pdf'])
    plan = preview(client, src)
    read = spy_reads(monkeypatch)
    assert app_module.MAX_ORIGINS == 200
    many = [str(src / f'{n}.pdf') for n in range(app_module.MAX_ORIGINS)]
    assert refused(client, {'plan_id': plan['plan_id'], 'sources': many + [many[0]]}) == (
        422, 'invalid_request')
    got = origins(client, plan['plan_id'], many)
    assert got['items'] == [] and got['not_in_plan'] == many
    for body in ({'sources': []}, {'plan_id': plan['plan_id']},
                 {'plan_id': plan['plan_id'], 'sources': str(src / 'report.pdf')}):
        assert refused(client, body) == (422, 'invalid_request')
    assert read == []


def test_origins_never_opens_a_file_whose_content_went_to_the_cloud(box, monkeypatch):
    """OneDrive can free up a file's space after the plan. Then reading its record would
    download the whole file."""
    base, out, client = box
    src = base / 'Downloads'
    put(src, ['report.pdf'])
    if WINDOWS:
        write_zone(src / 'report.pdf')
    plan = preview(client, src)
    if WINDOWS:
        import ctypes
        assert ctypes.windll.kernel32.SetFileAttributesW(str(src / 'report.pdf'), 0x1020)
    else:
        monkeypatch.setattr(safety, 'is_cloud_only', lambda st: True)
    read = []
    monkeypatch.setattr(origin, '_recorded_hosts', lambda path, st: read.append(path) or ['x'])
    got = origins(client, plan['plan_id'], [src / 'report.pdf'])
    assert got['items'] == [{'source': str(src / 'report.pdf'), 'origin_domain': None}]
    assert read == []


def test_origins_never_reads_through_a_folder_swapped_for_a_link(box, monkeypatch, links):
    base, out, client = box
    src = base / 'Downloads'
    put(src, ['top.pdf', 'sub/inner.pdf'])
    put(base / 'elsewhere', ['inner.pdf'])
    plan = preview(client, src, recursive=True)
    assert sorted(by_name(plan['items'])) == ['inner.pdf', 'top.pdf']
    os.rename(src / 'sub', base / 'sub-moved')
    links(src / 'sub', base / 'elsewhere')
    read = spy_reads(monkeypatch)
    got = origins(client, plan['plan_id'], [src / 'sub' / 'inner.pdf', src / 'top.pdf'])
    assert got['items'] == [{'source': str(src / 'sub' / 'inner.pdf'), 'origin_domain': None},
                            {'source': str(src / 'top.pdf'), 'origin_domain': 'example.com'}]
    assert read == [str(src / 'top.pdf')]


def test_origins_never_reads_below_a_sorted_folder_swapped_for_a_link(box, monkeypatch, links):
    base, out, client = box
    src = base / 'Downloads'
    put(src, ['report.pdf'])
    put(base / 'elsewhere', ['report.pdf'])
    plan = preview(client, src)
    os.rename(src, base / 'Downloads-moved')
    links(src, base / 'elsewhere')
    read = spy_reads(monkeypatch)
    got = origins(client, plan['plan_id'], [src / 'report.pdf'])
    assert got['items'] == [{'source': str(src / 'report.pdf'), 'origin_domain': None}]
    assert read == []


def test_origins_never_reads_through_a_file_swapped_for_a_link(box, monkeypatch):
    base, out, client = box
    src = base / 'Downloads'
    put(src, ['report.pdf'])
    put(base / 'elsewhere', ['report.pdf'])
    if WINDOWS:
        write_zone(base / 'elsewhere' / 'report.pdf')
    plan = preview(client, src)
    os.rename(src / 'report.pdf', base / 'report-moved.pdf')
    try:
        os.symlink(base / 'elsewhere' / 'report.pdf', src / 'report.pdf')
    except OSError:
        pytest.skip('this account may not create symlinks')
    read = []
    monkeypatch.setattr(origin, '_recorded_hosts', lambda path, st: read.append(path) or ['x'])
    got = origins(client, plan['plan_id'], [src / 'report.pdf'])
    assert got['items'] == [{'source': str(src / 'report.pdf'), 'origin_domain': None}]
    assert read == []


@windows_only
def test_no_host_is_kept_anywhere(box):
    """A host is part of the browsing history: it goes to the screen and nowhere else."""
    base, out, client = box
    src = base / 'Downloads'
    put(src, ['report.pdf'])
    write_zone(src / 'report.pdf')
    plan = preview(client, src)
    [item] = origins(client, plan['plan_id'], [src / 'report.pdf'])['items']
    assert item['origin_domain'] == 'cdn.example.net'
    assert all('origin_domain' not in i for i in plan['items'])  # the plan holds none
    result = run(client, plan)
    assert result['total_moved'] == 1
    assert 'cdn.example.net' not in json.dumps(result) and 'example.org' not in json.dumps(result)
    r = client.post('/api/export-log', json={'save_path': str(base / 'log.csv')})
    assert r.status_code == 200, r.text
    written = [p for p in base.rglob('*') if p.is_file() and out not in p.parents]
    assert 'log.csv' in {p.name for p in written}
    for path in written:
        data = path.read_bytes()
        assert b'cdn.example.net' not in data and b'example.org' not in data, path
    # The record itself went with the file, as the system keeps it.
    assert read_zone(out / 'documents' / 'report.pdf') == ZONE.encode('ascii')


@windows_only
def test_a_run_moves_every_file_while_origins_still_reads_one(box, monkeypatch):
    """The plan dialog asks where its rows came from until the user presses Move, so the run
    can start while a record is still open. The read must not keep the run from moving that
    file, or from moving a film with its subtitles. Both requests go through one event loop,
    as under uvicorn."""
    base, out, client = box
    src = base / 'Downloads'
    names = ['movie.mkv', 'movie.en.srt', 'setup.zip', 'report.pdf']
    put(src, names)
    for name in names:
        write_zone(src / name)
    plan = preview(client, src)
    assert sorted(by_name(plan['items'])) == sorted(names)
    # The film first: its record stays open while the run moves it and its subtitles.
    asked = [str(src / name) for name in names]
    opened, answered = threading.Event(), threading.Event()
    real = os.fstat

    def held_open(fd):
        # The origin read calls this with the stream open. The first one stays open until the
        # run has answered, or for 10 seconds at most.
        st = real(fd)
        if sys._getframe(1).f_code.co_name == '_read_zone_identifier' and not opened.is_set():
            opened.set()
            answered.wait(10)
        return st
    monkeypatch.setattr(os, 'fstat', held_open)
    replies = {}
    with TestClient(app_module.app) as both:
        def ask():
            replies['origins'] = both.post('/api/origins', json={
                'plan_id': plan['plan_id'], 'sources': asked})
        asking = threading.Thread(target=ask)
        asking.start()
        try:
            assert opened.wait(10), 'the origin read never opened a record'
            r = both.post('/api/organize', json={'plan_id': plan['plan_id']})
        finally:
            answered.set()
            asking.join(30)
    assert r.status_code == 200, r.text
    result = r.json()
    assert (result['total_moved'], result['errors'], result['skipped']) == (4, [], [])
    assert sorted(os.listdir(out / 'video')) == ['movie.en.srt', 'movie.mkv']
    assert os.listdir(out / 'archives') == ['setup.zip']
    assert os.listdir(out / 'documents') == ['report.pdf']
    assert os.listdir(src) == []
    got = replies['origins']
    assert got.status_code == 200, got.text
    # The open record was read to the end. The others had moved by the time they were asked.
    assert got.json()['items'][0] == {'source': asked[0], 'origin_domain': 'cdn.example.net'}
