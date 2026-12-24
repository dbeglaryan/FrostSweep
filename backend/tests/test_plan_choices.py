"""What the window needs to know and choose before anything moves: shortcuts stay, the size of
what stays, a true sentence for a copy of a file that moves, and rules whose files are left.

Everything happens under tmp_path, through FastAPI's TestClient.
"""
import os

import pytest

import main as app_module
from core import sniff
from core.config import get_default_config
from tests.client import api_client

PDF = b'%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj'


@pytest.fixture()
def box(tmp_path, monkeypatch):
    """An app with the default rules, every folder in tmp_path/out, a source folder, a client."""
    out = tmp_path / 'out'
    config = get_default_config()
    for key in [k for k in config if k.endswith('_location')]:
        config[key] = str(out / key[:-len('_location')])
    for name, value in {
        '_config_path': str(tmp_path / 'config.json'), '_recent_path': str(tmp_path / 'recent.json'),
        '_app_config': config, '_recent_folders': [], '_plan': None,
    }.items():
        monkeypatch.setattr(app_module, name, value)
    src = tmp_path / 'src'
    src.mkdir()
    return src, out, api_client()


def put(root, files):
    for name, content in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)


def preview(client, src, leave=None, **extra):
    filters = {**extra.pop('filters', {}), **({} if leave is None else {'leave_categories': leave})}
    r = client.post('/api/preview', json={'folder': str(src), 'filters': filters, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def moves(plan):
    return sorted(os.path.basename(i['source']) for i in plan['items'])


def stays(plan):
    return {os.path.basename(s['source']): s['code'] for s in plan['skipped']}


# --- Shortcuts ---

@pytest.mark.parametrize('extra', [
    {'recursive': True, 'move_unknown': False}, {'recursive': False, 'move_unknown': False},
    {'recursive': True, 'move_unknown': True}, {},
], ids=['subfolders', 'one folder', 'moving unknown types', 'defaults'])
def test_a_shortcut_no_rule_lists_stays_as_a_shortcut(box, extra):
    src, out, client = box
    put(src, {'Notepad.LNK': b'L', 'Site.url': b'U', 'Page.webloc': b'W', 'odd.xyz': b'x'})
    plan = preview(client, src, **extra)
    links = {'Notepad.LNK': 'Link (Windows shortcut)', 'Site.url': 'Link (internet shortcut)',
             'Page.webloc': 'Link (internet shortcut)'}
    said = {os.path.basename(s['source']): (s['code'], s['reason']) for s in plan['skipped']}
    assert {n: said[n] for n in links} == {n: ('shortcut', reason) for n, reason in links.items()}
    assert not set(moves(plan)) & set(links)
    assert plan['left_alone']['counts']['link'] == 3
    r = client.post('/api/organize', json={'folder': str(src), **extra})
    assert r.status_code == 200 and all((src / name).exists() for name in links)


def test_a_rule_that_lists_shortcuts_wins(box):
    src, out, client = box
    app_module._app_config['documents'].append('.url')
    put(src, {'Site.url': b'U', 'Notepad.lnk': b'L'})
    plan = preview(client, src, recursive=True, move_unknown=False)
    assert moves(plan) == ['Site.url'] and stays(plan) == {'Notepad.lnk': 'shortcut'}


def test_a_shortcut_is_never_opened(box, monkeypatch):
    src, out, client = box
    put(src, {'Report.lnk': PDF, 'noname': PDF})
    read = []
    real = sniff.type_by_content
    monkeypatch.setattr(sniff, 'type_by_content', lambda path, *a: (
        read.append(os.path.basename(path)), real(path, *a))[1])
    assert moves(preview(client, src)) == ['noname']
    assert read == ['noname']


# --- How big what stays is ---

def test_the_plan_says_how_big_the_files_that_stay_are(box):
    src, out, client = box
    put(src, {
        'a.pdf': b'1' * 10, 'b.jpg': b'2' * 200, 'c.xyz': b'3' * 3000,  # moves, filtered, no rule
        '.env': b'4' * 40000, 'sub/x.zip.part': b'5' * 500000,
        'proj/package.json': b'{}', 'proj/deep/big.bin': b'6' * 999,  # one row, not measured
    })
    plan = preview(client, src, recursive=True, move_unknown=False,
                   filters={'ext_blacklist': ['.jpg']})
    assert plan['total_size_bytes'] == 10
    assert plan['staying_size'] == {'bytes': 543200, 'files': 4, 'folders_not_measured': 1,
                                    'files_not_measured': 0}
    # In a run on one folder the folders inside are not looked at, so they are not counted.
    plan = preview(client, src, move_unknown=False)
    assert plan['staying_size'] == {'bytes': 43000, 'files': 2, 'folders_not_measured': 0,
                                    'files_not_measured': 0}


def test_every_file_is_in_one_of_the_two_sizes(box):
    src, out, client = box
    put(src, {f'{n}.{ext}': b'x' * (n + 1) for n, ext in enumerate(
        ['pdf', 'jpg', 'mov', 'lnk', 'xyz', 'mp3', 'zip', 'part'])})
    put(src, {'0.xmp': b'x' * 50, 'copy.pdf': b'x', 'IMG.HEIC': b'h' * 60, 'IMG.MOV': b'm' * 70})
    everything = sum(p.stat().st_size for p in src.iterdir())
    for leave in ([], ['images'], ['video', 'other_files']):
        for unknown in (True, False):
            plan = preview(client, src, leave, move_unknown=unknown, dup_strategy='Skip duplicates')
            size = plan['staying_size']
            assert plan['total_size_bytes'] + size['bytes'] == everything
            assert plan['total'] + size['files'] == len(os.listdir(src))
            assert plan['total'] + len(plan['skipped']) + plan['filtered_out'] == 12


# --- A copy of a file that moves in the same run ---

def test_a_copy_of_a_file_that_moves_is_not_said_to_be_there_already(box):
    src, out, client = box
    put(src, {'a.pdf': b'same', 'b.pdf': b'same', 'c.pdf': b'there'})
    put(out, {'documents/old.pdf': b'there'})
    plan = preview(client, src, dup_strategy='Skip duplicates')
    [item] = plan['items']
    rows = {os.path.basename(s['source']): (s['code'], s['reason'], s['match'])
            for s in plan['skipped']}
    twin = {'a.pdf': 'b.pdf', 'b.pdf': 'a.pdf'}[os.path.basename(item['source'])]
    assert not os.path.exists(item['target'])
    assert rows == {
        twin: ('identical', 'Identical to a file that this plan moves', item['target']),
        'c.pdf': ('identical', 'Identical copy', str(out / 'documents' / 'old.pdf')),
    }


# --- Rules whose files are left ---

def test_a_rule_left_out_holds_back_what_its_content_shows(box):
    """An unticked Documents keeps a PDF whose name says nothing, which no filter by name can."""
    src, out, client = box
    put(src, {'invoice': PDF, 'download.php': PDF, 'report.pdf': PDF, 'a.jpg': b'j'})
    assert moves(preview(client, src, filters={'ext_blacklist': ['.pdf']})) == [
        'a.jpg', 'download.php', 'invoice']
    plan = preview(client, src, ['documents'])
    assert moves(plan) == ['a.jpg']
    assert (plan['filtered_out'], plan['skipped']) == (3, [])
    # Where no content is read, the plan finds no rule for it, and says so.
    plan = preview(client, src, ['documents'], recursive=True, move_unknown=False)
    assert stays(plan) == {'invoice': 'no_rule', 'download.php': 'no_rule'}
    assert plan['filtered_out'] == 1


@pytest.mark.parametrize('leave, moved', [
    (['video'], ['IMG_1.HEIC', 'IMG_1.MOV', 'IMG_1.aae']),
    (['images'], ['clip.mov', 'film.en.srt', 'film.mkv']),
    (['images', 'video'], []),
])
def test_files_kept_together_follow_the_rule_of_the_file_that_leads(box, leave, moved):
    src, out, client = box
    put(src, {'IMG_1.HEIC': b'h', 'IMG_1.MOV': b'm', 'IMG_1.aae': b'e', 'clip.mov': b'c',
              'film.mkv': b'f', 'film.en.srt': b's'})
    plan = preview(client, src, leave, recursive=True, move_unknown=False)
    assert moves(plan) == moved
    # The rest counts as left out by the filters, each file once, and has no row.
    assert (plan['skipped'], plan['filtered_out']) == ([], 6 - len(moved))
    r = client.post('/api/organize', json={
        'folder': str(src), 'recursive': True, 'move_unknown': False,
        'filters': {'leave_categories': leave}})
    assert r.json()['total_moved'] == len(moved)
    assert len(os.listdir(src)) == 6 - len(moved)


def test_leaving_the_catch_all_keeps_unknown_types(box):
    src, out, client = box
    put(src, {'odd.xyz': b'x', 'a.pdf': b'p'})
    plan = preview(client, src, ['other_files'], move_unknown=True)
    assert moves(plan) == ['a.pdf'] and plan['filtered_out'] == 1


@pytest.mark.parametrize('url', ['/api/preview', '/api/organize'])
def test_a_rule_there_is_not_cannot_be_left_out(box, url):
    """Ignoring the name would move the files the caller asked to leave."""
    src, out, client = box
    put(src, {'a.pdf': b'p'})
    r = client.post(url, json={'folder': str(src), 'filters': {
        'leave_categories': ['documents', 'Gone', 'frostsweep:defaults']}})
    assert (r.status_code, r.json()) == (400, {
        'detail': "There is no category named 'Gone', 'frostsweep:defaults'.",
        'code': 'unknown_category'})
    assert (src / 'a.pdf').exists()


# --- Which of two identical files moves ---

@pytest.mark.parametrize('copy', ['trip (1).pdf', 'trip - Copy.pdf', 'trip - Copy (2).pdf',
                                  'trip copy.pdf', 'trip copy 2.pdf', 'trip (1) (1).pdf'])
def test_of_two_identical_files_the_one_with_the_plain_name_moves(box, copy):
    src, _, client = box
    put(src, {copy: PDF, 'trip.pdf': PDF})
    plan = preview(client, src, dup_strategy='Skip duplicates')
    assert moves(plan) == ['trip.pdf']
    assert stays(plan) == {copy: 'identical'}


def test_a_name_like_a_copy_decides_nothing_but_the_order(box):
    src, _, client = box
    # Different content, a copy without its original, and an original in another folder.
    put(src, {'a.pdf': PDF, 'a (1).pdf': PDF + b'other', 'b (1).pdf': PDF + b'b',
              'c (1).pdf': PDF + b'c', 'sub/c.pdf': PDF + b'cc'})
    plan = preview(client, src, dup_strategy='Skip duplicates', recursive=True)
    assert moves(plan) == ['a (1).pdf', 'a.pdf', 'b (1).pdf', 'c (1).pdf', 'c.pdf']
    assert not plan['skipped']
