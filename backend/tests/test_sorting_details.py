"""What the plan says about each file beyond its rule, through the API: a file whose name gives
no type moves by what its first bytes show (detected_type), a two-part type is named as one
archive (compound), and a move to another drive is named (cross_drive).

Everything happens under tmp_path, through FastAPI's TestClient. Other drives are faked: the
organizer is shown another device for every path below a folder.
"""
import os
import stat
import struct
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import main as app_module
from core import organizer, safety

WINDOWS = os.name == 'nt'

RULES = {
    'documents': ['.pdf', '.txt'], 'images': ['.png', '.jpg'], 'installers': ['.exe'],
    'archives': ['.tar.gz', '.tar', '.zip', '.gz'], 'other_files': [],
}

# First bytes of a few formats, as sniff recognises them. test_sniff.py has them all.
PDF = b'%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<< /Type /Catalog >>\nendobj\n'
PNG = b'\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR' + struct.pack('>IIBBBBB', 64, 48, 8, 6, 0, 0, 0)
GZIP = b'\x1f\x8b\x08\x00\x00\x00\x00\x00\x00\xff' + bytes(20)
TEXT = b'Remember the milk.\n'


def program():
    """A Windows program: the MZ header, then PE headers for a console program."""
    dos = bytearray(0x80)
    dos[0:2], dos[0x3C:0x40] = b'MZ', struct.pack('<I', 0x80)
    coff = struct.pack('<HHIIIHH', 0x8664, 3, 0, 0, 0, 0xF0, 0x0022)
    optional = bytearray(0xF0)
    optional[0:2], optional[68:70] = struct.pack('<H', 0x20B), struct.pack('<H', 3)
    return bytes(dos) + b'PE\x00\x00' + coff + bytes(optional)


@pytest.fixture()
def box(tmp_path, monkeypatch):
    """An app with RULES, every folder in tmp_path/out, a source folder and a client."""
    out = tmp_path / 'out'
    config = {}
    for name, types in RULES.items():
        config[name] = list(types)
        config[f'{name}_location'] = str(out / name)
    for name, value in {
        '_config_path': str(tmp_path / 'config.json'),
        '_recent_path': str(tmp_path / 'recent.json'),
        '_app_config': config,
        '_recent_folders': [],
        '_plan': None,
    }.items():
        monkeypatch.setattr(app_module, name, value)
    cwd = tmp_path / 'cwd'  # anything written beside the working folder stays in tmp_path
    cwd.mkdir()
    monkeypatch.chdir(cwd)
    src = tmp_path / 'src'
    src.mkdir()
    return src, out, TestClient(app_module.app)


def put(root, files):
    for name, data in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)


def preview(client, src, **extra):
    r = client.post('/api/preview', json={'folder': str(src), **extra})
    assert r.status_code == 200, r.text
    return r.json()


def by_name(rows):
    return {os.path.basename(r['source']): r for r in rows}


@pytest.fixture()
def opened(monkeypatch, box):
    """Every file below the source folder that anything opens."""
    src = os.path.normcase(str(box[0]))
    seen = []
    real = os.open

    def spy(path, flags, *args, **kwargs):
        if os.path.normcase(os.fspath(path)).startswith(src):
            seen.append(os.path.relpath(os.fspath(path), box[0]).replace(os.sep, '/'))
        return real(path, flags, *args, **kwargs)
    monkeypatch.setattr(os, 'open', spy)
    return seen


# --- detected_type: no type in its name, but its content shows one ---

def test_a_file_with_no_type_in_its_name_moves_by_its_first_bytes(box):
    src, out, client = box
    files = {'invoice': PDF, 'download.php': PDF, 'Invoice No. 45': PDF, 'setup': program(),
             'notes': TEXT, 'photo.jpg': PNG, 'report.pdf': TEXT}
    put(src, files)
    plan = preview(client, src)
    got = {n: (i['category'], i['how'], i['suffix'], i['subfolder'], i['detected_type'],
               i['detected_kind'], os.path.relpath(i['target'], out).replace(os.sep, '/'))
           for n, i in by_name(plan['items']).items()}
    assert got == {
        'invoice': ('documents', 'content', '.pdf', '', '.pdf', 'a PDF', 'documents/invoice'),
        'download.php': ('documents', 'content', '.pdf', '', '.pdf', 'a PDF',
                         'documents/download.php'),
        'Invoice No. 45': ('documents', 'content', '.pdf', '', '.pdf', 'a PDF',
                           'documents/Invoice No. 45'),
        'setup': ('installers', 'content', '.exe', '', '.exe', 'a Windows program',
                  'installers/setup'),
        'notes': ('other_files', 'no_type', '', 'UNKNOWN', None, None, 'other_files/UNKNOWN/notes'),
        # A type in the name is never second-guessed, whatever the content says.
        'photo.jpg': ('images', 'extension', '.jpg', '', None, None, 'images/photo.jpg'),
        'report.pdf': ('documents', 'extension', '.pdf', '', None, None, 'documents/report.pdf'),
    }
    # The run moves each file where the plan said, under its own name, and Undo puts it back.
    r = client.post('/api/organize', json={'plan_id': plan['plan_id']})
    assert r.status_code == 200 and r.json()['total_moved'] == len(files), r.text
    for item in plan['items']:
        assert Path(item['target']).read_bytes() == files[os.path.basename(item['source'])]
    assert client.post('/api/undo').json()['failed'] == 0
    assert {p.name: p.read_bytes() for p in src.iterdir()} == files


def test_a_file_sorted_by_its_content_keeps_the_type_its_name_gives(box):
    """The plan's note "No file type in its name" fits invoice, not download.php: that name
    has a type, one no category lists. name_type says which, as suffix would have said it."""
    src, out, client = box
    files = {'invoice': PDF, 'Invoice No. 45': PDF, 'download.php': PDF, 'attachment.DAT': PDF,
             'report.pdf.bak': PDF, 'notes': TEXT, 'photo.jpg': PNG, 'report.pdf': TEXT}
    put(src, files)
    plan = preview(client, src)
    got = {n: (i['how'], i['detected_type'], i['name_type'])
           for n, i in by_name(plan['items']).items()}
    assert got == {
        'invoice': ('content', '.pdf', ''),
        'Invoice No. 45': ('content', '.pdf', ''),  # text after the last dot with a space is no type
        'download.php': ('content', '.pdf', '.php'),
        'attachment.DAT': ('content', '.pdf', '.dat'),  # lower case, as suffix is written
        'report.pdf.bak': ('content', '.pdf', '.bak'),  # only the last part is its type
        # Its name decided: no category lists its type and its content showed none.
        'notes': ('no_type', None, None),
        'photo.jpg': ('extension', None, None),
        'report.pdf': ('extension', None, None),
    }
    # Each moves as planned, under its own name.
    r = client.post('/api/organize', json={'plan_id': plan['plan_id']})
    assert r.status_code == 200 and r.json()['total_moved'] == len(files), r.text
    for item in plan['items']:
        assert Path(item['target']).read_bytes() == files[os.path.basename(item['source'])]


def test_files_that_fit_no_rule_stay_but_one_whose_content_fits_a_rule_moves(box):
    """The app sends move_unknown false. A nameless PDF fits the documents rule by its content,
    so it moves; a file whose content says nothing still fits no rule and stays."""
    src, out, client = box
    put(src, {'invoice': PDF, 'notes': TEXT, 'design.xyz': TEXT, 'report.pdf': TEXT})
    plan = preview(client, src, move_unknown=False)
    assert {n: (i['category'], i['detected_type']) for n, i in by_name(plan['items']).items()} == {
        'invoice': ('documents', '.pdf'), 'report.pdf': ('documents', None)}
    rows = {n: s['code'] for n, s in by_name(plan['skipped']).items()}
    assert rows == {'notes': 'no_rule', 'design.xyz': 'no_rule'}
    assert plan['left_alone']['counts'] == {'unknown type': 2}


@pytest.mark.parametrize('move_unknown', [None, False])
def test_a_subfolder_run_that_leaves_what_fits_no_rule_opens_no_file(box, opened, move_unknown):
    """In a subfolder run such a file usually belongs to something. It stays, and is not read."""
    src, out, client = box
    put(src, {'invoice': PDF, 'stuff/build': program(), 'stuff/report.pdf': TEXT})
    plan = preview(client, src, recursive=True, move_unknown=move_unknown)
    assert [os.path.basename(i['source']) for i in plan['items']] == ['report.pdf']
    assert {n: s['code'] for n, s in by_name(plan['skipped']).items()} == {
        'invoice': 'no_rule', 'build': 'no_rule'}
    assert opened == []
    stats = client.post('/api/scan', json={'folder': str(src), 'recursive': True}).json()['stats']
    assert {c: g['count'] for c, g in stats['breakdown'].items()} == {
        'other_files': 2, 'documents': 1}
    assert opened == []  # the scan with subfolders counts by names only


def test_a_subfolder_run_that_moves_everything_sorts_by_content_too(box, opened):
    src, out, client = box
    put(src, {'stuff/build': program(), 'stuff/notes': TEXT})
    plan = preview(client, src, recursive=True, move_unknown=True)
    assert {n: (i['category'], i['detected_kind']) for n, i in by_name(plan['items']).items()} == {
        'build': ('installers', 'a Windows program'), 'notes': ('other_files', None)}
    assert sorted(opened) == ['stuff/build', 'stuff/notes']


def test_a_flat_scan_counts_a_file_where_the_plan_puts_it(box):
    src, out, client = box
    put(src, {'invoice': PDF, 'notes': TEXT, 'photo.png': PNG})
    stats = client.post('/api/scan', json={'folder': str(src)}).json()['stats']
    assert {c: g['count'] for c, g in stats['breakdown'].items()} == {
        'documents': 1, 'other_files': 1, 'images': 1}
    plan = preview(client, src)
    assert sorted(i['category'] for i in plan['items']) == ['documents', 'images', 'other_files']


def mark_cloud_only(monkeypatch, path):
    """As OneDrive marks a file whose content is only in the cloud: reading it downloads it."""
    if WINDOWS:
        import ctypes
        assert ctypes.windll.kernel32.SetFileAttributesW(str(path), 0x1020)  # OFFLINE, ARCHIVE
    else:
        real = safety.file_skip_reason
        monkeypatch.setattr(safety, 'file_skip_reason', lambda name, st, siblings: (
            'cloud-only' if name == path.name else real(name, st, siblings)))


def test_what_the_scan_leaves_alone_is_never_opened(box, opened, monkeypatch):
    src, out, client = box
    put(src, {'.invoice': PDF, 'invoice.crdownload': PDF, 'cloud': PDF, 'notes': TEXT})
    mark_cloud_only(monkeypatch, src / 'cloud')
    plan = preview(client, src)
    assert {n: s['code'] for n, s in by_name(plan['skipped']).items()} == {
        '.invoice': 'hidden', 'invoice.crdownload': 'unfinished', 'cloud': 'cloud_only'}
    assert opened == ['notes']


def test_a_link_without_a_type_is_never_opened(box, opened):
    src, out, client = box
    put(out, {'elsewhere/invoice': PDF})
    try:
        os.symlink(out / 'elsewhere' / 'invoice', src / 'invoice')
    except OSError:
        pytest.skip('this account may not create symlinks')
    plan = preview(client, src)
    assert plan['items'] == []
    assert [s['code'] for s in plan['skipped']] == ['shortcut']
    assert opened == []


@pytest.mark.skipif(not WINDOWS, reason='only Windows reads such a name as another')
def test_a_name_windows_reads_as_another_is_never_opened(box, opened):
    """'invoice.' is 'invoice' to Windows: reading it would read the file beside it."""
    src, out, client = box
    put(src, {'invoice': TEXT})
    odd = '\\\\?\\' + str(src / 'invoice.')  # only this prefix makes Windows take the name as it is
    with open(odd, 'wb') as f:
        f.write(PDF)
    try:
        plan = preview(client, src)
        assert {n: s['code'] for n, s in by_name(plan['skipped']).items()} == {
            'invoice.': 'reserved_name'}
        assert [i['detected_type'] for i in plan['items']] == [None]  # 'invoice', plain text
        assert opened == ['invoice']
    finally:
        os.remove(odd)


def test_type_filters_go_by_the_name_the_user_sees(box):
    """A filter of types reads names, as the file-type chips do, so 'invoice' is a file with no
    type there, even though its content sorts it with the PDFs."""
    src, out, client = box
    put(src, {'invoice': PDF, 'report.pdf': PDF})
    plan = preview(client, src, filters={'ext_whitelist': ['.pdf']})
    assert [os.path.basename(i['source']) for i in plan['items']] == ['report.pdf']
    assert plan['filtered_out'] == 1


def test_a_script_run_and_a_dry_run_sort_by_content_too(box):
    src, out, client = box
    put(src, {'invoice': PDF})
    dry = client.post('/api/organize', json={'folder': str(src), 'dry_run': True}).json()
    assert [r['new_path'] for r in dry['log_data']] == [str(out / 'documents' / 'invoice')]
    done = client.post('/api/organize', json={'folder': str(src)}).json()
    assert done['total_moved'] == 1 and (out / 'documents' / 'invoice').read_bytes() == PDF


# --- compound: one archive of two types ---

def test_a_compound_type_is_named_as_one_archive_also_before_a_number(box):
    src, out, client = box
    put(src, {'backup.tar.gz': GZIP, 'backup.tar.gz.001': GZIP, 'site.tar.lz4.002': TEXT,
              'notes.txt.1': TEXT, 'site.tar.lz4': TEXT, 'download': GZIP})
    got = {n: (i['category'], i['how'], i['suffix'], i['compound'], i['detected_type'])
           for n, i in by_name(preview(client, src)['items']).items()}
    assert got == {
        'backup.tar.gz': ('archives', 'compound', '.tar.gz', '.tar.gz', None),
        'backup.tar.gz.001': ('archives', 'numbered', '.tar.gz', '.tar.gz', None),
        'site.tar.lz4': ('archives', 'tar', '.tar', '.tar.lz4', None),
        'site.tar.lz4.002': ('archives', 'numbered', '.tar', '.tar.lz4', None),
        'notes.txt.1': ('documents', 'numbered', '.txt', None, None),
        # Its first bytes show gzip, and nothing reads further to see a tar inside.
        'download': ('archives', 'content', '.gz', None, '.gz'),
    }


# --- cross_drive: the destination is on another drive ---

class _OnOtherDrive:
    """A stat result of another device: the organizer's lstat of a path below root."""

    def __init__(self, st):
        self._st = st
        self.st_dev = st.st_dev + 1

    def __getattr__(self, name):
        return getattr(self._st, name)


class _OtherDrive:
    """The os module as the organizer sees it, where everything below root is on another
    drive, and so is root itself."""

    def __init__(self, root):
        self._root = os.path.normcase(str(root))
        self.lstats = []

    def __getattr__(self, name):
        return getattr(os, name)

    def lstat(self, path, *args, **kwargs):
        st = os.lstat(path, *args, **kwargs)
        key = os.path.normcase(os.fspath(path))
        self.lstats.append(key)
        if key == self._root or key.startswith(self._root + os.sep):
            return _OnOtherDrive(st)
        return st


def test_a_move_to_another_drive_names_where_that_drive_starts(box, monkeypatch):
    src, out, client = box
    put(src, {'a.pdf': PDF, 'invoice': PDF, 'b.png': PNG})
    put(out, {'images/old.png': PNG})  # one destination is there, the others are made by the run
    monkeypatch.setattr(organizer, 'os', _OtherDrive(out))
    plan = preview(client, src)
    assert {n: i['cross_drive'] for n, i in by_name(plan['items']).items()} == {
        'a.pdf': str(out), 'invoice': str(out), 'b.png': str(out)}
    # The plan only says so. The move itself finds out from the system, as it always did.
    r = client.post('/api/organize', json={'plan_id': plan['plan_id']})
    assert r.status_code == 200 and r.json()['total_moved'] == 3, r.text


def test_a_move_on_the_same_drive_has_no_drive_note(box):
    src, out, client = box
    put(src, {'a.pdf': PDF, 'notes': TEXT})
    put(out, {'documents/old.pdf': PDF})
    assert [i['cross_drive'] for i in preview(client, src)['items']] == [None, None]


def test_a_destination_that_is_a_link_gets_no_drive_note(box, monkeypatch):
    """A link's own device says nothing about where its files go, and the plan does not follow
    it to find out."""
    src, out, client = box
    put(src, {'a.pdf': PDF})
    real = out.parent / 'real-documents'
    real.mkdir()
    out.mkdir()
    if WINDOWS:
        import _winapi
        _winapi.CreateJunction(str(real), str(out / 'documents'))  # needs no special right
    else:
        os.symlink(real, out / 'documents', target_is_directory=True)
    try:
        monkeypatch.setattr(organizer, 'os', _OtherDrive(out))
        [item] = preview(client, src)['items']
        assert item['category'] == 'documents' and item['cross_drive'] is None
    finally:
        (os.rmdir if WINDOWS else os.unlink)(out / 'documents')


def test_the_drive_check_never_looks_through_a_link_inside_the_folder_being_sorted(
        box, monkeypatch):
    """A destination through a link inside the folder being sorted is refused first."""
    src, out, client = box
    put(src, {'a.pdf': PDF})
    elsewhere = out.parent / 'elsewhere'
    elsewhere.mkdir()
    if WINDOWS:
        import _winapi
        _winapi.CreateJunction(str(elsewhere), str(src / 'sorted'))
    else:
        os.symlink(elsewhere, src / 'sorted', target_is_directory=True)
    looked = []
    monkeypatch.setattr(organizer, '_drive_of', lambda path: looked.append(path))
    app_module._app_config['documents_location'] = str(src / 'sorted' / 'documents')
    try:
        r = client.post('/api/preview', json={'folder': str(src)})
        assert (r.status_code, r.json()['code']) == (400, 'bad_destination')
        assert looked == []
    finally:
        (os.rmdir if WINDOWS else os.unlink)(src / 'sorted')


def _folders(devices, links=()):
    """An lstat that knows only these folders, with these devices."""
    def lstat(path):
        if path not in devices:
            raise FileNotFoundError(path)
        tag = 0xA0000003 if path in links else 0  # a mount point, or a junction
        return SimpleNamespace(st_dev=devices[path], st_mode=stat.S_IFDIR, st_reparse_tag=tag)
    return lstat


def test_a_drive_mounted_at_a_folder_is_named_by_that_folder(monkeypatch):
    devices = {'/': 1, '/media': 1, '/media/usb': 2, '/media/usb/Sorted': 2}
    monkeypatch.setattr(organizer.os, 'lstat', _folders(devices))
    assert organizer._drive_of('/media/usb/Sorted/Video') == (2, '/media/usb/Sorted')
    assert organizer._drive_name('/media/usb/Sorted', 2) == '/media/usb'


@pytest.mark.skipif(not WINDOWS, reason='drive letters and shares are Windows paths')
def test_a_whole_drive_is_named_by_its_letter_or_share(monkeypatch):
    devices = {'D:\\': 7, 'D:\\Sorted': 7, '\\\\server\\share\\': 8, '\\\\server\\share\\x': 8,
               'C:\\': 1, 'C:\\Mount': 1, 'C:\\Mount\\Data': 1, 'C:\\Mount\\Data\\Sorted': 9}
    monkeypatch.setattr(organizer.os, 'lstat', _folders(devices, links={'C:\\Mount\\Data'}))
    assert organizer._drive_name('D:\\Sorted', 7) == 'D:'
    assert organizer._drive_name('\\\\server\\share\\x', 8) == '\\\\server\\share'
    # Windows mounts a drive at a folder with a reparse point, which is never looked through.
    assert organizer._drive_name('C:\\Mount\\Data\\Sorted', 9) == 'C:\\Mount\\Data'
    assert organizer._drive_of('C:\\Mount\\Data\\Video') is None
