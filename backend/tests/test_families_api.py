"""Files kept together, through the API: what the plan says about each family, where its files
go, and that a run moves a family whole or not at all. Saved web pages stay where they are.

Everything happens under tmp_path, through FastAPI's TestClient. What the module itself finds
is in test_families.py.
"""
import os
import stat

import pytest
from fastapi.testclient import TestClient

import main as app_module
from core import families, journal, organizer
from core.config import get_categories, get_default_config
from core.organizer import (CUE_NAME_TAKEN, NO_FREE_NAMES, PUT_BACK, TWIN_NAMES, build_plan,
                            organize_files)

WINDOWS = os.name == 'nt'
KEPT = "Kept with a file it belongs with"
PAGE = "Saved web page, kept together with its folder"
PAGE_PART = "Part of a saved web page, kept together with it"


def config_in(out):
    """The rules a new install starts with, every folder in out."""
    config = get_default_config()
    for key in list(config):
        if key.endswith('_location'):
            config[key] = str(out / key[:-len('_location')])
    return config


@pytest.fixture()
def box(tmp_path, monkeypatch):
    """An app with the default rules, every folder in tmp_path/out, a source folder and a
    client."""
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
    src = tmp_path / 'src'
    src.mkdir()
    return src, out, TestClient(app_module.app)


def put(root, names, text=None):
    """Each file holds its own name unless text is given, so no two are identical."""
    for name in names:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes((name if text is None else text).encode('utf-8'))


def preview(client, src, **extra):
    r = client.post('/api/preview', json={'folder': str(src), **extra})
    assert r.status_code == 200, r.text
    return r.json()


def run(client, plan):
    r = client.post('/api/organize', json={'plan_id': plan['plan_id']})
    assert r.status_code == 200, r.text
    return r.json()


def by_name(items):
    return {os.path.basename(i['source']): i for i in items}


def rows(result):
    """Each row of skipped by file name: (code, reason, match)."""
    found = {}
    for row in result['skipped']:
        name = os.path.basename(row['source'])
        assert name not in found, f"two rows for {name}"
        found[name] = (row['code'], row['reason'], row['match'])
    return found


def unit(item):
    u = item['unit']
    return None if u is None else (os.path.basename(u['family']), u['role'], u['kind'])


def names_in(folder):
    return sorted(p.relative_to(folder).as_posix() for p in folder.rglob('*') if p.is_file())


def nothing_to_undo(client):
    r = client.get('/api/undo')
    assert r.status_code == 200, r.text
    return r.json()['run'] is None


# --- What the plan says about each family ---

def test_each_file_kept_together_says_its_family_its_role_and_what_the_family_is(box):
    src, out, client = box
    put(src, ['IMG_1.HEIC', 'IMG_1.MOV', 'IMG_1.AAE', 'movie.mkv', 'movie.en.srt', 'DSC_1.JPG',
              'DSC_1.NEF', 'IMG_4.JPG', 'IMG_4.HEIC', 'game.bin', 'game.cue', 'show.idx',
              'show.sub', 'IMG_5.PNG', 'IMG_5.AAE', 'clip.mp4', 'clip.xmp', 'report.pdf'])
    plan = preview(client, src)
    got = {n: (os.path.relpath(i['target'], out).replace(os.sep, '/'), i['category'], i['how'],
               i['suffix'], i['subfolder'], i['renamed'], unit(i))
           for n, i in by_name(plan['items']).items()}
    leader, follower = 'leader', 'follower'
    assert got == {
        'IMG_1.HEIC': ('images/IMG_1.HEIC', 'images', 'extension', '.heic', '', False,
                       ('IMG_1.HEIC', leader, 'live_photo')),
        # Alone, the video would go to video/ and the sidecar to other_files/AAE.
        'IMG_1.MOV': ('images/IMG_1.MOV', 'images', 'family', '.mov', '', False,
                      ('IMG_1.HEIC', follower, 'live_photo')),
        'IMG_1.AAE': ('images/IMG_1.AAE', 'images', 'family', '.aae', '', False,
                      ('IMG_1.HEIC', follower, 'live_photo')),
        'movie.mkv': ('video/movie.mkv', 'video', 'extension', '.mkv', '', False,
                      ('movie.mkv', leader, 'film_with_subtitles')),
        'movie.en.srt': ('video/movie.en.srt', 'video', 'family', '.srt', '', False,
                         ('movie.mkv', follower, 'film_with_subtitles')),
        'DSC_1.JPG': ('images/DSC_1.JPG', 'images', 'extension', '.jpg', '', False,
                      ('DSC_1.JPG', leader, 'photo_with_raw')),
        'DSC_1.NEF': ('images/DSC_1.NEF', 'images', 'family', '.nef', '', False,
                      ('DSC_1.JPG', follower, 'photo_with_raw')),
        'IMG_4.JPG': ('images/IMG_4.JPG', 'images', 'extension', '.jpg', '', False,
                      ('IMG_4.JPG', leader, 'photo_in_two_formats')),
        'IMG_4.HEIC': ('images/IMG_4.HEIC', 'images', 'family', '.heic', '', False,
                       ('IMG_4.JPG', follower, 'photo_in_two_formats')),
        # The leader's own folder for its type, and the cue sheet goes into it with it.
        'game.bin': ('other_files/BIN/game.bin', 'other_files', 'unlisted', '.bin', 'BIN', False,
                     ('game.bin', leader, 'disc_with_cue_sheet')),
        'game.cue': ('other_files/BIN/game.cue', 'other_files', 'family', '.cue', 'BIN', False,
                     ('game.bin', follower, 'disc_with_cue_sheet')),
        'show.idx': ('other_files/IDX/show.idx', 'other_files', 'unlisted', '.idx', 'IDX', False,
                     ('show.idx', leader, 'subtitle_pair')),
        'show.sub': ('other_files/IDX/show.sub', 'other_files', 'family', '.sub', 'IDX', False,
                     ('show.idx', follower, 'subtitle_pair')),
        'IMG_5.PNG': ('images/IMG_5.PNG', 'images', 'extension', '.png', '', False,
                      ('IMG_5.PNG', leader, 'photo_with_edits')),
        'IMG_5.AAE': ('images/IMG_5.AAE', 'images', 'family', '.aae', '', False,
                      ('IMG_5.PNG', follower, 'photo_with_edits')),
        'clip.mp4': ('video/clip.mp4', 'video', 'extension', '.mp4', '', False,
                     ('clip.mp4', leader, 'video_with_edits')),
        'clip.xmp': ('video/clip.xmp', 'video', 'family', '.xmp', '', False,
                     ('clip.mp4', follower, 'video_with_edits')),
        'report.pdf': ('documents/report.pdf', 'documents', 'extension', '.pdf', '', False, None),
    }
    assert {u['kind'] for i in plan['items'] if (u := i['unit'])} <= set(families.KINDS)
    # The family is named by its leader's full path, and its items come one after the other,
    # the leader first.
    seen = []
    for i in plan['items']:
        if i['unit'] is None:
            continue
        if i['unit']['role'] == 'leader':
            assert i['unit']['family'] == i['source']
            assert i['unit']['family'] not in seen
            seen.append(i['source'])
        else:
            assert i['unit']['family'] == seen[-1]
    assert plan['skipped'] == [] and plan['filtered_out'] == 0


def test_a_family_moves_to_its_leaders_folder_and_undo_brings_it_back(box):
    src, out, client = box
    put(src, ['IMG_1.HEIC', 'IMG_1.MOV', 'IMG_1.AAE', 'movie.mkv', 'movie.srt', 'report.pdf'])
    plan = preview(client, src)
    result = run(client, plan)
    assert result['total_moved'] == 6 and result['errors'] == [] and result['skipped'] == []
    assert sorted(result['moves']) == sorted([i['source'], i['target']] for i in plan['items'])
    logged = {os.path.basename(e['original_path']): (e['new_path'], e['category'])
              for e in result['log_data']}
    assert logged['IMG_1.MOV'] == (str(out / 'images' / 'IMG_1.MOV'), 'images')
    assert names_in(out) == ['documents/report.pdf', 'images/IMG_1.AAE', 'images/IMG_1.HEIC',
                             'images/IMG_1.MOV', 'video/movie.mkv', 'video/movie.srt']
    assert names_in(src) == []

    undone = client.post('/api/undo').json()
    assert (undone['success'], undone['failed'], undone['remaining']) == (6, 0, 0)
    assert names_in(src) == ['IMG_1.AAE', 'IMG_1.HEIC', 'IMG_1.MOV', 'movie.mkv', 'movie.srt',
                             'report.pdf']
    assert not out.exists()


def test_a_clash_renames_the_whole_family_with_one_suffix_and_undo_restores_the_names(box):
    src, out, client = box
    put(out / 'video', ['movie.mkv'], 'an older movie')
    put(src, ['movie.mkv', 'movie.srt', 'movie.en.srt'])
    plan = preview(client, src)
    assert sorted((os.path.basename(i['target']), i['renamed']) for i in plan['items']) == [
        ('movie_1.en.srt', True), ('movie_1.mkv', True), ('movie_1.srt', True)]
    assert run(client, plan)['total_moved'] == 3
    assert names_in(out) == ['video/movie.mkv', 'video/movie_1.en.srt', 'video/movie_1.mkv',
                             'video/movie_1.srt']
    assert (out / 'video' / 'movie.mkv').read_text() == 'an older movie'
    assert client.post('/api/undo').json()['success'] == 3
    assert names_in(src) == ['movie.en.srt', 'movie.mkv', 'movie.srt']
    assert names_in(out) == ['video/movie.mkv']


def test_a_clash_on_a_follower_alone_still_renames_its_leader(box):
    """Otherwise the new video would pair with nothing, and the old one with the new photo."""
    src, out, client = box
    put(out / 'images', ['IMG_1.MOV'], 'last year')
    put(src, ['IMG_1.HEIC', 'IMG_1.MOV'])
    plan = preview(client, src)
    assert sorted(os.path.basename(i['target']) for i in plan['items']) == [
        'IMG_1_1.HEIC', 'IMG_1_1.MOV']
    assert all(i['renamed'] for i in plan['items'])


def test_a_second_run_plans_nothing_and_keeps_each_family_together(box, monkeypatch):
    """Destinations inside the folder being sorted, as with the default ~/Downloads/<Category>."""
    src, _, client = box
    monkeypatch.setattr(app_module, '_app_config', config_in(src))
    put(src, ['movie.mkv', 'movie.srt', 'IMG_1.HEIC', 'IMG_1.MOV', 'IMG_1.AAE', 'DSC_1.JPG',
              'DSC_1.NEF', 'game.bin', 'game.cue'])
    assert run(client, preview(client, src))['total_moved'] == 9
    after = names_in(src)
    assert after == ['images/DSC_1.JPG', 'images/DSC_1.NEF', 'images/IMG_1.AAE',
                     'images/IMG_1.HEIC', 'images/IMG_1.MOV', 'other_files/BIN/game.bin',
                     'other_files/BIN/game.cue', 'video/movie.mkv', 'video/movie.srt']
    for extra in ({}, {'recursive': True}, {'recursive': True, 'move_unknown': True}):
        plan = preview(client, src, **extra)
        assert plan['items'] == [], extra
    for folder in ('images', 'video', 'other_files/BIN'):
        plan = preview(client, src / folder)  # the user picks a category's folder itself
        assert plan['items'] == [], folder
        assert {code for code, _, _ in rows(plan).values()} == {'in_place'}
    assert names_in(src) == after


# --- What stays, and why ---

def test_a_leader_the_scan_leaves_alone_keeps_its_followers(box):
    src, _, client = box
    put(src, ['movie.mkv', 'movie.mkv.part', 'movie.srt'])  # Firefox is still downloading it
    plan = preview(client, src)
    assert plan['items'] == []
    assert rows(plan)['movie.srt'] == ('family', f"{KEPT} (movie.mkv)", None)
    assert rows(plan)['movie.mkv'][0] == 'unfinished'
    assert plan['left_alone']['counts'] == {'unfinished': 2, 'family': 1}


def test_a_follower_the_scan_leaves_alone_keeps_its_leader(box):
    src, _, client = box
    put(src, ['clip.mp4', 'clip.srt', 'clip.srt.crdownload', 'clip.en.srt', 'other.mp4'])
    plan = preview(client, src)
    assert [os.path.basename(i['source']) for i in plan['items']] == ['other.mp4']
    found = rows(plan)
    assert found['clip.mp4'] == ('family', f"{KEPT} (clip.srt)", None)
    assert found['clip.en.srt'] == ('family', f"{KEPT} (clip.mp4)", None)
    assert plan['left_alone']['counts'] == {'unfinished': 2, 'family': 2}


def test_an_identical_leader_keeps_its_family_where_it_is(box):
    src, out, client = box
    put(out / 'video', ['movie.mkv'], 'the same film')
    put(src, ['movie.mkv'], 'the same film')
    put(src, ['movie.srt'])
    plan = preview(client, src, dup_strategy='Skip duplicates')
    assert plan['items'] == []
    assert rows(plan) == {
        'movie.mkv': ('identical', 'Identical copy', str(out / 'video' / 'movie.mkv')),
        'movie.srt': ('family', f"{KEPT} (movie.mkv)", None)}


def test_an_identical_follower_still_moves_with_its_leader_under_a_new_name(box):
    """Only the leader is compared: its copy is what makes the family a copy."""
    src, out, client = box
    put(out / 'video', ['movie.srt'], 'the same subtitles')
    put(src, ['movie.mkv'], 'a film of its own' * 20)
    put(src, ['movie.srt'], 'the same subtitles')
    plan = preview(client, src, dup_strategy='Skip duplicates')
    assert sorted(os.path.basename(i['target']) for i in plan['items']) == [
        'movie_1.mkv', 'movie_1.srt']
    assert plan['skipped'] == []


def test_a_cue_sheet_whose_name_is_taken_keeps_its_family_where_it_is(box):
    """The sheet names game.bin inside it, so renamed it would play the other game.bin."""
    src, out, client = box
    put(out / 'other_files' / 'BIN', ['game.bin'], 'another game')
    put(src, ['game.bin', 'game.cue', 'movie.mkv', 'movie.srt'])
    put(out / 'video', ['movie.mkv'], 'another movie')
    plan = preview(client, src)
    assert sorted(os.path.basename(i['target']) for i in plan['items']) == [
        'movie_1.mkv', 'movie_1.srt']
    found = rows(plan)
    assert found == {'game.bin': ('family_no_name', CUE_NAME_TAKEN, None),
                     'game.cue': ('family_no_name', CUE_NAME_TAKEN, None)}


def test_a_family_with_no_free_names_stays_where_it_is(box):
    src, out, client = box
    put(out / 'video', ['movie.mkv', *(f'movie_{n}.mkv' for n in range(1, 100))])
    put(src, ['movie.mkv', 'movie.srt'])
    plan = preview(client, src)
    assert plan['items'] == []
    assert rows(plan) == {'movie.mkv': ('family_no_name', NO_FREE_NAMES, None),
                          'movie.srt': ('family_no_name', NO_FREE_NAMES, None)}


def test_a_family_whose_names_may_be_one_file_says_so(box, monkeypatch):
    """Only Linux can hold 'IMG_1.MOV' beside 'img_1.mov'. This asks the module to answer
    as it would for such a pair, so the test runs everywhere."""
    src, _, client = box
    put(src, ['IMG_1.HEIC', 'IMG_1.MOV'])
    monkeypatch.setattr(families.Families, 'names', lambda self, paths, taken, tries=100: None)
    monkeypatch.setattr(families.Families, 'why_unnamed', lambda self, paths: families.TWINS)
    plan = preview(client, src)
    assert plan['items'] == []
    assert rows(plan) == {'IMG_1.HEIC': ('family_no_name', TWIN_NAMES, None),
                          'IMG_1.MOV': ('family_no_name', TWIN_NAMES, None)}


def test_a_mov_too_big_for_a_live_photo_is_a_film_of_its_own(box, monkeypatch):
    src, _, client = box
    monkeypatch.setattr(families, 'LIVE_PHOTO_MAX_BYTES', 10)
    put(src, ['IMG_1.HEIC', 'IMG_2.HEIC'])
    put(src, ['IMG_1.MOV'], 'x' * 11)
    put(src, ['IMG_2.MOV'], 'x' * 10)
    got = {n: (i['category'], unit(i)) for n, i in by_name(preview(client, src)['items']).items()}
    assert got == {'IMG_1.HEIC': ('images', None), 'IMG_1.MOV': ('video', None),
                   'IMG_2.HEIC': ('images', ('IMG_2.HEIC', 'leader', 'live_photo')),
                   'IMG_2.MOV': ('images', ('IMG_2.HEIC', 'follower', 'live_photo'))}


# --- Filters judge a family by its leader ---

def test_a_size_filter_lets_a_small_follower_go_with_its_leader(box):
    src, _, client = box
    put(src, ['movie.mkv'], 'x' * 4096)
    put(src, ['movie.srt'], 'tiny')
    put(src, ['tiny.pdf'], 'x')
    plan = preview(client, src, filters={'min_size_mb': 0.002})
    assert sorted((os.path.basename(i['source']), i['how']) for i in plan['items']) == [
        ('movie.mkv', 'extension'), ('movie.srt', 'family')]
    assert plan['filtered_out'] == 1  # tiny.pdf; movie.srt moves after all


def test_a_type_the_user_never_moves_holds_its_family(box):
    src, _, client = box
    put(src, ['movie.mkv', 'movie.srt', 'clip.mp4'])
    plan = preview(client, src, filters={'ext_blacklist': ['.srt']})
    assert [os.path.basename(i['source']) for i in plan['items']] == ['clip.mp4']
    assert rows(plan) == {'movie.mkv': ('family', f"{KEPT} (movie.srt)", None)}
    assert plan['filtered_out'] == 1
    assert plan['left_alone']['counts'] == {'family': 1}


def test_a_list_of_types_to_move_carries_the_followers_of_those_types(box):
    """The UI's type chips send such a list, so subtitles go with the film they belong to."""
    src, _, client = box
    put(src, ['movie.mkv', 'movie.srt', 'notes.pdf'])
    plan = preview(client, src, filters={'ext_whitelist': ['.mkv']})
    assert sorted(os.path.basename(i['source']) for i in plan['items']) == [
        'movie.mkv', 'movie.srt']
    assert plan['filtered_out'] == 1


def test_a_follower_of_no_category_goes_with_its_leader_in_a_subfolder_run(box):
    src, out, client = box
    put(src, ['sub/IMG_2.HEIC', 'sub/IMG_2.AAE', 'sub/notes.xyz'])
    plan = preview(client, src, recursive=True)
    got = {n: (i['target'], i['how']) for n, i in by_name(plan['items']).items()}
    assert got == {'IMG_2.HEIC': (str(out / 'images' / 'IMG_2.HEIC'), 'extension'),
                   'IMG_2.AAE': (str(out / 'images' / 'IMG_2.AAE'), 'family')}
    assert rows(plan)['notes.xyz'][0] == 'no_rule'
    assert plan['left_alone']['counts'] == {'unknown type': 1}


# --- Saved web pages ---

def test_a_saved_page_stays_whole_in_a_run_on_one_folder(box):
    src, _, client = box
    put(src, ['page.html', 'page_files/style.css', 'page_files/img/logo.png', 'loose.pdf'])
    plan = preview(client, src)
    assert [os.path.basename(i['source']) for i in plan['items']] == ['loose.pdf']
    assert rows(plan) == {'page.html': ('saved_page', f"{PAGE} (page_files)", None)}
    assert plan['left_alone']['counts'] == {'saved web page': 1}


def test_a_saved_page_stays_whole_in_a_run_with_subfolders(box):
    src, _, client = box
    put(src, ['page.html', 'page_files/style.css', 'page_files/img/logo.png', 'loose.pdf',
              'Report.HTM', 'report.files/app.js'])
    for move_unknown in (None, True):
        plan = preview(client, src, recursive=True, move_unknown=move_unknown)
        assert [os.path.basename(i['source']) for i in plan['items']] == ['loose.pdf']
        assert rows(plan) == {
            'page.html': ('saved_page', f"{PAGE} (page_files)", None),
            'page_files': ('saved_page_folder', f"{PAGE_PART} (page.html)", None),
            'Report.HTM': ('saved_page', f"{PAGE} (report.files)", None),
            'report.files': ('saved_page_folder', f"{PAGE_PART} (Report.HTM)", None)}
        assert plan['left_alone']['counts'] == {'saved web page': 2, 'saved web page folder': 2}
        # Kept whole, the folders come first, as kept projects do.
        assert [i['kind'] for i in plan['left_alone']['items']] == [
            'folder', 'folder', 'file', 'file']


@pytest.mark.parametrize('recursive', [False, True], ids=['flat', 'recursive'])
@pytest.mark.parametrize('move_unknown', [None, False, True])
def test_a_chosen_page_folder_is_left_alone(box, recursive, move_unknown):
    """Every file says it stays with the page, also one of a type no category takes, which
    the app leaves out of a plan (move_unknown false)."""
    src, _, client = box
    put(src, ['page.html', 'page_files/logo.png', 'page_files/style.css',
              'page_files/img/b.png', 'page_files/img/app.js'])
    plan = preview(client, src / 'page_files', recursive=recursive, move_unknown=move_unknown)
    assert plan['items'] == []
    names = ['logo.png', 'style.css', *(['b.png', 'app.js'] if recursive else [])]
    assert rows(plan) == {
        n: ('saved_page_folder', f"{PAGE_PART} (page.html)", None) for n in names}
    assert plan['left_alone']['counts'] == {'saved web page folder': len(names)}


def test_a_chosen_page_folder_of_types_no_category_takes_is_left_alone(box):
    """The plan holds no file then, and the page is still found."""
    src, _, client = box
    put(src, ['page.html', 'page_files/style.css', 'page_files/app.js'])
    plan = preview(client, src / 'page_files', move_unknown=False)
    assert rows(plan) == {n: ('saved_page_folder', f"{PAGE_PART} (page.html)", None)
                          for n in ('style.css', 'app.js')}


def test_a_folder_inside_a_page_folder_is_sorted_as_any_other(box):
    """Only the folder being sorted can make the folder above it be read, to find a page, and
    only when it is named like a page's folder."""
    src, out, client = box
    put(src, ['page.html', 'page_files/img/b.png'])
    plan = preview(client, src / 'page_files' / 'img')
    assert [i['target'] for i in plan['items']] == [str(out / 'images' / 'b.png')]


@pytest.mark.parametrize('recursive', [False, True], ids=['flat', 'recursive'])
def test_scan_and_duplicates_leave_a_saved_page_alone(box, recursive):
    src, _, client = box
    put(src, ['page.html', 'copy.html'], 'the same page')
    put(src, ['page_files/a.css', 'page_files/b.css'], 'the same style')
    put(src, ['notes.pdf'])
    counts = {'saved web page': 1, **({'saved web page folder': 1} if recursive else {})}
    r = client.post('/api/scan', json={'folder': str(src), 'recursive': recursive})
    assert r.status_code == 200, r.text
    assert r.json()['extensions'] == ['.html', '.pdf']
    assert r.json()['stats']['total_files'] == 2
    assert r.json()['left_alone']['counts'] == counts
    r = client.post('/api/duplicates', json={'folder': str(src), 'recursive': recursive})
    assert r.status_code == 200, r.text
    assert r.json()['summary']['content_dupe_files'] == 0
    assert r.json()['left_alone']['counts'] == counts


# --- The run moves a family whole or not at all ---

def test_a_follower_whose_name_is_taken_after_the_plan_keeps_its_family(box):
    src, out, client = box
    put(src, ['movie.mkv', 'movie.srt'])
    plan = preview(client, src)
    put(out / 'video', ['movie.srt'], 'someone else')
    result = run(client, plan)
    assert result['total_moved'] == 0 and result['errors'] == []
    assert rows(result) == {
        'movie.mkv': ('family', f"{KEPT} (movie.srt)", None),
        'movie.srt': ('name_taken', organizer.NAME_TAKEN, str(out / 'video' / 'movie.srt'))}
    assert names_in(src) == ['movie.mkv', 'movie.srt']
    assert (out / 'video' / 'movie.srt').read_text() == 'someone else'
    assert nothing_to_undo(client)


@pytest.mark.parametrize('change', ['changed', 'gone'])
def test_a_leader_that_changed_after_the_plan_keeps_its_followers(box, change):
    src, out, client = box
    put(src, ['movie.mkv', 'movie.srt', 'movie.en.srt'])
    plan = preview(client, src)
    if change == 'gone':
        (src / 'movie.mkv').unlink()
    else:
        (src / 'movie.mkv').write_text('a longer film than before')
    result = run(client, plan)
    assert result['total_moved'] == 0 and result['errors'] == []
    assert {n: code for n, (code, _, _) in rows(result).items()} == {
        'movie.mkv': change, 'movie.srt': 'family', 'movie.en.srt': 'family'}
    assert rows(result)['movie.srt'][1] == f"{KEPT} (movie.mkv)"
    assert not out.exists()


def failing_move(monkeypatch, failing, before=None):
    """Make the move of the file named failing fail, after running before()."""
    real = organizer.safe_move

    def move(src, dst, *args, **kwargs):
        if os.path.basename(src) == failing:
            if before is not None:
                before()
            raise PermissionError(13, 'Access is denied', src)
        return real(src, dst, *args, **kwargs)
    monkeypatch.setattr(organizer, 'safe_move', move)


def test_a_family_whose_file_cannot_move_is_put_back_whole(box, monkeypatch):
    src, out, client = box
    put(src, ['movie.mkv', 'movie.srt', 'movie.en.srt', 'report.pdf'])
    plan = preview(client, src)
    members = [os.path.basename(i['source']) for i in plan['items'] if i['unit']]
    assert members[0] == 'movie.mkv'
    failing_move(monkeypatch, members[1])
    result = run(client, plan)
    assert result['total_moved'] == 1  # report.pdf
    assert [e['file'] for e in result['errors']] == [members[1]]
    assert rows(result) == {
        'movie.mkv': ('put_back', f"{PUT_BACK} ({members[1]})", None),
        members[2]: ('family', f"{KEPT} (movie.mkv)", None)}
    assert names_in(src) == ['movie.en.srt', 'movie.mkv', 'movie.srt']
    assert names_in(out) == ['documents/report.pdf']
    assert result['created_dirs'] == [str(out), str(out / 'documents')]
    # Only report.pdf is left to undo: the family is back already.
    [record] = journal.load_all(app_module._runs_dir())
    assert sorted(i['s'] for i in record.items.values()) == ['failed', 'failed', 'failed',
                                                             'moved']
    assert client.post('/api/undo').json()['success'] == 1
    assert nothing_to_undo(client)


def test_a_file_put_back_under_another_name_says_where_it_is(box, monkeypatch):
    """Its own name was taken while the family moved, so it is restored as Undo would."""
    src, _, client = box
    put(src, ['movie.mkv', 'movie.srt'])
    plan = preview(client, src)
    failing_move(monkeypatch, 'movie.srt', before=lambda: put(src, ['movie.mkv'], 'new'))
    result = run(client, plan)
    restored = str(src / 'movie (restored).mkv')
    assert rows(result) == {'movie.mkv': ('put_back', f"{PUT_BACK} (movie.srt)", restored)}
    assert names_in(src) == ['movie (restored).mkv', 'movie.mkv', 'movie.srt']
    assert (src / 'movie.mkv').read_text() == 'new'
    [record] = journal.load_all(app_module._runs_dir())
    assert sorted(i['s'] for i in record.items.values()) == ['failed', 'undone']
    assert nothing_to_undo(client)


def test_a_file_that_cannot_be_put_back_stays_moved_and_undo_can_bring_it_back(box, monkeypatch):
    src, out, client = box
    put(src, ['movie.mkv', 'movie.srt'])
    plan = preview(client, src)
    failing_move(monkeypatch, 'movie.srt')
    real_undo = organizer._undo_item

    def cannot(*args):
        raise OSError(5, 'The drive is not ready')
    monkeypatch.setattr(organizer, '_undo_item', cannot)
    result = run(client, plan)
    assert result['total_moved'] == 1
    assert result['moves'] == [[str(src / 'movie.mkv'), str(out / 'video' / 'movie.mkv')]]
    assert [e['file'] for e in result['errors']] == ['movie.srt', 'movie.mkv']
    assert result['errors'][1]['error'].startswith(
        "It moved, but could not be put back with the files kept together with it: ")
    assert result['skipped'] == []
    assert names_in(out) == ['video/movie.mkv']

    monkeypatch.setattr(organizer, '_undo_item', real_undo)
    undone = client.post('/api/undo').json()
    assert (undone['success'], undone['failed']) == (1, 0)
    assert names_in(src) == ['movie.mkv', 'movie.srt']


def test_every_file_is_in_the_plan_and_every_planned_file_is_accounted_for(box, monkeypatch):
    src, out, client = box
    put(src, ['IMG_1.HEIC', 'IMG_1.MOV', 'IMG_1.AAE', 'movie.mkv', 'movie.srt', 'game.bin',
              'game.cue', 'page.html', 'page_files/a.css', 'clip.mp4', 'clip.mp4.part',
              'clip.srt', 'README', 'notes.pdf', 'DSC_1.JPG', 'DSC_1.NEF'])
    plan = preview(client, src)
    listed = [i['source'] for i in plan['items']] + [s['source'] for s in plan['skipped']]
    assert sorted(listed) == sorted(str(p) for p in src.iterdir() if p.is_file())
    assert len(listed) == len(set(listed))
    put(out / 'video', ['movie.srt'], 'someone else')  # taken after the plan
    failing_move(monkeypatch, 'IMG_1.AAE')
    result = run(client, plan)
    moved = {source for source, _ in result['moves']}
    late = {s['source'] for s in result['skipped'][len(plan['skipped']):]}
    failed = {e['file'] for e in result['errors']}
    for item in plan['items']:
        source = item['source']
        assert (source in moved) + (source in late) + (os.path.basename(source) in failed) == 1
    # Each family moved whole or not at all.
    for leader in {i['unit']['family'] for i in plan['items'] if i['unit']}:
        members = [i['source'] for i in plan['items']
                   if i['unit'] and i['unit']['family'] == leader]
        assert len({m in moved for m in members}) == 1, members
    assert sorted(os.path.basename(m) for m in moved) == [
        'DSC_1.JPG', 'DSC_1.NEF', 'README', 'game.bin', 'game.cue', 'notes.pdf']


def test_a_dry_run_and_a_run_by_folder_keep_families_together(box):
    src, out, client = box
    put(src, ['IMG_1.HEIC', 'IMG_1.MOV', 'clip.mp4', 'clip.srt'])
    r = client.post('/api/organize', json={'folder': str(src), 'dry_run': True})
    assert r.status_code == 200, r.text
    logged = {os.path.basename(e['original_path']): e['new_path'] for e in r.json()['log_data']}
    assert logged == {'IMG_1.HEIC': str(out / 'images' / 'IMG_1.HEIC'),
                      'IMG_1.MOV': str(out / 'images' / 'IMG_1.MOV'),
                      'clip.mp4': str(out / 'video' / 'clip.mp4'),
                      'clip.srt': str(out / 'video' / 'clip.srt')}
    assert r.json()['total_moved'] == 0 and not out.exists()
    r = client.post('/api/organize', json={'folder': str(src)})
    assert r.status_code == 200, r.text
    assert sorted(dst for _, dst in r.json()['moves']) == sorted(logged.values())
    assert names_in(out) == ['images/IMG_1.HEIC', 'images/IMG_1.MOV', 'video/clip.mp4',
                             'video/clip.srt']


def test_core_calls_without_families_plan_each_file_on_its_own(tmp_path):
    """A caller that finds no families gets the plan it always got."""
    src, out = tmp_path / 'src', tmp_path / 'out'
    put(src, ['IMG_1.HEIC', 'IMG_1.MOV', 'movie.mkv', 'movie.srt'])
    config = config_in(out)
    files = sorted(str(p) for p in src.iterdir())
    plan = build_plan(files, config, get_categories(config))
    got = {os.path.basename(i.source): (os.path.relpath(i.target, out).replace(os.sep, '/'),
                                         i.how, getattr(i, 'unit', None)) for i in plan.items}
    assert got == {'IMG_1.HEIC': ('images/IMG_1.HEIC', 'extension', None),
                   'IMG_1.MOV': ('video/IMG_1.MOV', 'extension', None),
                   'movie.mkv': ('video/movie.mkv', 'extension', None),
                   'movie.srt': ('video/movie.srt', 'extension', None)}
    result = organize_files(files, config, get_categories(config), dry_run=True)
    assert sorted(os.path.basename(e['new_path']) for e in result['log_data']) == [
        'IMG_1.HEIC', 'IMG_1.MOV', 'movie.mkv', 'movie.srt']


# --- Links ---

def make_folder_link(link, target):
    if WINDOWS:
        import _winapi
        _winapi.CreateJunction(str(target), str(link))  # needs no special right
    else:
        os.symlink(target, link, target_is_directory=True)


def remove_link(link):
    """Remove a link made by make_folder_link, never what it leads to."""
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
        record(os, 'scandir', lambda kwargs: True)

    def _note(self, call, path, follows):
        path = os.fspath(path) if isinstance(path, (str, os.PathLike)) else None
        if not isinstance(path, str):
            return  # an open file, not a path
        path = os.path.normcase(path)
        if path.startswith(self.link + os.sep) or (follows and path == self.link):
            self.calls.append((call, path))


def test_a_family_folder_swapped_for_a_link_after_the_scan_is_not_planned_through(
        box, tmp_path, monkeypatch):
    """The scan listed sub. Before the families are found, sub becomes a link to another
    place that holds files of the same names. Nothing there is listed, sized or moved."""
    src, out, client = box
    names = ['IMG_1.HEIC', 'IMG_1.MOV', 'movie.mkv', 'movie.srt']
    put(src / 'sub', names)
    other = tmp_path / 'other'
    put(other, names, 'theirs')
    real = app_module.plan_families
    looked = []

    def swap_then_find(*args, **kwargs):
        os.rename(src / 'sub', tmp_path / 'moved-away')
        make_folder_link(src / 'sub', other)
        looked.append(_LooksThrough(monkeypatch, src / 'sub'))
        return real(*args, **kwargs)
    monkeypatch.setattr(app_module, 'plan_families', swap_then_find)
    try:
        plan = preview(client, src, recursive=True)
        assert plan['items'] == []
        assert rows(plan) == {n: ('link_on_the_way', organizer.LINK_ON_THE_WAY, None)
                              for n in names}
        assert looked[0].calls == []
    finally:
        remove_link(src / 'sub')
    assert all((other / n).read_text() == 'theirs' for n in names)
    assert names_in(tmp_path / 'moved-away') == sorted(names)
    assert not out.exists()
