"""File families stay together: a video and its subtitles, a photo and its sidecars, RAW+JPG,
Live Photos, cue+bin, and a saved web page with its folder.

Every layout is invented. Real files live under tmp_path and are listed through a guard that
fails the test if a folder outside tmp_path is read. Names that only Linux can hold side by side
('Clip.mkv' beside 'clip.mkv') go through a fake listing instead, so the tests pass on every
system the CI runs. What the API shows for families is in test_families_api.py.
"""
import contextlib
import os
import random
import stat
import time
import unicodedata
from dataclasses import dataclass, field
from types import SimpleNamespace

import pytest

from core import families, safety
from core.config import get_default_config
from core.families import KEPT_WITH, SAVED_PAGE, WITH, find_families, saved_pages
from core.filters import apply_filters
from core.rules import compile_rules
from core.scanner import scan_folder, split_unknown

WINDOWS = os.name == 'nt'
TAG_SYMLINK = 0xA000000C


def put(path, text='x'):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding='utf-8')
    return path


def inside(path, folder):
    a = os.path.normcase(os.path.normpath(str(path)))
    b = os.path.normcase(os.path.normpath(str(folder)))
    return a == b or a.startswith(b.rstrip(os.sep) + os.sep)


def name_key(name):
    return unicodedata.normalize('NFC', unicodedata.normalize('NFC', name).casefold())


@pytest.fixture()
def lister(tmp_path):
    """families.list_dir, refusing any folder outside tmp_path and counting reads."""
    calls = []

    def guarded(folder):
        assert inside(folder, tmp_path), f"read outside the test folder: {folder}"
        calls.append(os.path.normcase(os.path.normpath(folder)))
        return families.list_dir(folder)
    guarded.calls = calls
    return guarded


def config_for(out):
    """The old default categories, in which .heic, .srt and the RAW types are in no category,
    so a follower's own type would send it somewhere else than its leader."""
    config = get_default_config(old=True)
    for key in config:
        if key.endswith('_location'):
            config[key] = str(out / key[:-len('_location')])
    return config


def same_folder(a, b):
    try:
        return os.path.samefile(a, b)
    except OSError:
        return False


def sweep(src, out, lister, recursive=False, exclude=(), move_unknown=None, filters=None,
          carry=True, split=()):
    """Scan, find families, plan and move: a small stand-in for the planner and the executor.

    Leaders and files on their own go where their category says, followers go with their
    leader under one shared name suffix, and files that stay are not touched. A family that
    gets no names stays whole, as the planner leaves it.
    Returns (families, {old path: new path}) for the files that moved.
    """
    config = config_for(out)
    table = compile_rules(config)
    scanned = [f for f in scan_folder(str(src), recursive).files
               if os.path.relpath(f, src).replace(os.sep, '/') not in exclude]
    files = apply_filters(scanned, **(filters or {}))
    if not (move_unknown if move_unknown is not None else not recursive):
        files, _ = split_unknown(files, config, table)
    chosen = set(files)
    left_out = [f for f in scanned if f not in chosen] if carry else []
    blacklist = (filters or {}).get('ext_blacklist')
    if blacklist:
        # A type the user listed to keep out never moves, not even with its family.
        allowed = set(apply_filters(left_out, ext_blacklist=blacklist))
        left_out = [f for f in left_out if f in allowed]
    fams = find_families(files, may_follow=left_out, root=str(src), list_dir=lister, split=split)

    target, names, promised = {}, {}, set()
    for path in fams.order():
        member = fams.member(path)
        if member.stays:
            continue
        if member.leader is not None:
            if member.leader in target:
                target[path] = target[member.leader]
            continue  # its leader stays, so it stays
        folder = table.match(path).destination
        if same_folder(os.path.dirname(path), folder):
            continue
        group = [path, *fams.followers(path)]
        new = fams.names(group, lambda n, d=folder: (os.path.normcase(d), name_key(n)) in promised
                         or os.path.lexists(os.path.join(d, n)))
        if new is None:
            continue  # no free names for all of them: the family stays
        target[path] = folder
        names.update(new)
        promised.update((os.path.normcase(folder), name_key(n)) for n in new.values())

    moved = {}
    for path, folder in target.items():
        os.makedirs(folder, exist_ok=True)
        moved[path] = os.path.join(folder, names[path])
        os.rename(path, moved[path])
    return fams, moved


def where(moved, path):
    return moved.get(path, path)


def assert_together(moved, leader, followers):
    """One folder for the whole family, and every name still starts with the leader's stem."""
    finals = [where(moved, p) for p in (leader, *followers)]
    assert len({os.path.dirname(f) for f in finals}) == 1, finals
    stem = name_key(os.path.splitext(os.path.basename(finals[0]))[0])
    for final in finals[1:]:
        assert name_key(os.path.basename(final)).startswith(stem + '.'), (finals[0], final)


def assert_consistent(fams, moved):
    """What every plan must satisfy, whatever the layout."""
    for path in fams.order():
        member = fams.member(path)
        if member.stays:
            assert path not in moved, path
        elif member.leader is not None:
            assert (path in moved) == (member.leader in moved), path
            assert (os.path.dirname(where(moved, path))
                    == os.path.dirname(where(moved, member.leader))), path
            assert not member.leader.lower().endswith('.torrent')
    for folder in fams.folders:
        assert not any(inside(p, folder) for p in moved), folder


# --- Layouts: no family is split ---

@dataclass
class Layout:
    files: list
    families: dict = field(default_factory=dict)  # leader -> the followers that move with it
    alone: list = field(default_factory=list)     # files that must not belong to any family
    stay: list = field(default_factory=list)      # files that must not move
    dirs: list = field(default_factory=list)      # files that are folders, created empty
    recursive: bool = False


def nfd(text):
    """Decomposed, as macOS once stored names: 'é' as 'e' plus an accent."""
    return unicodedata.normalize('NFD', text)


LAYOUTS = {
    'subtitles with language and forced parts': Layout(
        ['movie.mkv', 'movie.srt', 'movie.en.srt', 'movie.eng.forced.srt', 'movie.pt-BR.srt',
         'movie.zh-Hans.ass', 'movie.vtt', 'movie.en.sdh.forced.ssa'],
        {'movie.mkv': ['movie.srt', 'movie.en.srt', 'movie.eng.forced.srt', 'movie.pt-BR.srt',
                       'movie.zh-Hans.ass', 'movie.vtt', 'movie.en.sdh.forced.ssa']}),
    'case differences': Layout(
        ['Movie.MKV', 'movie.EN.srt', 'MOVIE.Forced.SRT', 'IMG_7.heic', 'img_7.MOV', 'Img_7.aae'],
        {'Movie.MKV': ['movie.EN.srt', 'MOVIE.Forced.SRT'],
         'IMG_7.heic': ['img_7.MOV', 'Img_7.aae']}),
    'several videos with one stem': Layout(
        ['film.mp4', 'film.mkv', 'film.avi', 'film.srt', 'film.en.srt'],
        {'film.mkv': ['film.srt', 'film.en.srt']}, alone=['film.mp4', 'film.avi']),
    'subtitles without a video': Layout(
        ['talk.srt', 'talk.en.vtt', 'other.ass', 'notes.sub', 'talk.pdf'],
        alone=['talk.srt', 'talk.en.vtt', 'other.ass', 'notes.sub', 'talk.pdf']),
    'vobsub pair without a video': Layout(['show.idx', 'show.sub'], {'show.idx': ['show.sub']}),
    'vobsub pair with its video': Layout(
        ['show.mkv', 'show.idx', 'show.sub', 'show.en.srt'],
        {'show.mkv': ['show.idx', 'show.sub', 'show.en.srt']}),
    'live photo with heic': Layout(
        ['IMG_0001.HEIC', 'IMG_0001.MOV', 'IMG_0001.AAE', 'IMG_0009.MOV'],
        {'IMG_0001.HEIC': ['IMG_0001.MOV', 'IMG_0001.AAE']}, alone=['IMG_0009.MOV']),
    'live photo with jpg': Layout(['IMG_0002.JPG', 'IMG_0002.mov'],
                                  {'IMG_0002.JPG': ['IMG_0002.mov']}),
    'raw and jpg pair': Layout(
        ['DSC_0001.NEF', 'DSC_0001.JPG', 'DSC_0001.xmp'],
        {'DSC_0001.JPG': ['DSC_0001.NEF', 'DSC_0001.xmp']}),
    'sidecar named after the raw file': Layout(
        ['P1.CR2', 'P1.JPG', 'P1.CR2.xmp'], {'P1.JPG': ['P1.CR2', 'P1.CR2.xmp']}),
    'raw files on their own': Layout(
        ['R1.ARW', 'R1.xmp', 'R2.RAF', 'R2.RAF.xmp'],
        {'R1.ARW': ['R1.xmp'], 'R2.RAF': ['R2.RAF.xmp']}),
    'sidecars without an image': Layout(
        ['orphan.aae', 'orphan.xmp', 'edit.XMP', 'orphan.pdf'],
        alone=['orphan.aae', 'orphan.xmp', 'edit.XMP', 'orphan.pdf']),
    'proraw live photo': Layout(['IMG_3.DNG', 'IMG_3.MOV'], {'IMG_3.DNG': ['IMG_3.MOV']}),
    'heic with a jpg copy': Layout(
        ['IMG_4.HEIC', 'IMG_4.JPG', 'IMG_4.MOV', 'IMG_4.AAE'],
        {'IMG_4.JPG': ['IMG_4.HEIC', 'IMG_4.MOV', 'IMG_4.AAE']}),
    'screenshot with its edits': Layout(['IMG_5.PNG', 'IMG_5.AAE'], {'IMG_5.PNG': ['IMG_5.AAE']}),
    'cue sheets': Layout(
        ['game.bin', 'game.cue', 'Album.flac', 'Album.cue', 'disc.img', 'disc.iso', 'disc.cue'],
        {'game.bin': ['game.cue'], 'Album.flac': ['Album.cue'], 'disc.img': ['disc.cue']},
        alone=['disc.iso']),
    'a torrent never leads': Layout(
        ['linux.torrent', 'linux.cue', 'linux.srt', 'linux.xmp', 'film.torrent', 'film.mkv',
         'film.srt'],
        {'film.mkv': ['film.srt']},
        alone=['linux.torrent', 'linux.cue', 'linux.srt', 'linux.xmp', 'film.torrent']),
    'unicode stems': Layout(
        ['Café.mkv', 'CAFÉ.fr.srt', 'Straße.mp4', 'STRASSE.de.srt', '映画.mkv', '映画.日本語.srt',
         nfd('Crème 2.mkv'), 'crème 2.srt', 'Ωμέγα.JPG', 'ωμέγα.AAE'],
        {'Café.mkv': ['CAFÉ.fr.srt'], 'Straße.mp4': ['STRASSE.de.srt'],
         '映画.mkv': ['映画.日本語.srt'], nfd('Crème 2.mkv'): ['crème 2.srt'],
         'Ωμέγα.JPG': ['ωμέγα.AAE']}),
    'nested folders': Layout(
        ['a/movie.mkv', 'a/movie.srt', 'b/movie.srt', 'c/d/IMG_1.JPG', 'c/d/IMG_1.AAE',
         'c/IMG_1.MOV'],
        {'a/movie.mkv': ['a/movie.srt'], 'c/d/IMG_1.JPG': ['c/d/IMG_1.AAE']},
        alone=['b/movie.srt', 'c/IMG_1.MOV'], stay=['b/movie.srt'], recursive=True),
    'one stem in two folders is not a family': Layout(
        ['videos/clip.mp4', 'subs/clip.srt'], alone=['videos/clip.mp4', 'subs/clip.srt'],
        recursive=True),
    'saved page, one folder': Layout(
        ['page.html', 'page_files/style.css', 'page_files/img/logo.png', 'loose.pdf'],
        stay=['page.html', 'page_files/style.css', 'page_files/img/logo.png']),
    'saved page, subfolders too': Layout(
        ['page.html', 'page_files/style.css', 'page_files/img/logo.png', 'page_files/clip.mp4',
         'page_files/clip.srt', 'loose.pdf'],
        stay=['page.html', 'page_files/style.css', 'page_files/img/logo.png',
              'page_files/clip.mp4', 'page_files/clip.srt'],
        recursive=True),
    'saved page with a .files folder in other case': Layout(
        ['Report.HTM', 'report.files/app.js', 'report.files/pic.jpg', 'Archive.MHTML',
         'archive_files/x.png'],
        stay=['Report.HTM', 'report.files/app.js', 'report.files/pic.jpg', 'Archive.MHTML',
              'archive_files/x.png'],
        recursive=True),
    'a page folder without its page is an ordinary folder': Layout(
        ['notes_files/a.pdf', 'notes.txt', 'site.html'],
        alone=['notes_files/a.pdf', 'site.html'], recursive=True),
    'a file named like a page folder is not one': Layout(
        ['doc.html', 'doc_files'], alone=['doc.html']),
    'saved page with an empty folder': Layout(
        ['empty.html', 'x.pdf'], dirs=['empty_files'], stay=['empty.html']),
    'a folder named like a video leads nothing': Layout(
        ['movie.srt', 'IMG_2.MOV'], dirs=['movie.mkv', 'IMG_2.HEIC'],
        alone=['movie.srt', 'IMG_2.MOV']),
}


@pytest.mark.parametrize('name', list(LAYOUTS))
def test_no_family_is_split(tmp_path, lister, name):
    layout = LAYOUTS[name]
    src, out = tmp_path / 'src', tmp_path / 'out'
    for f in layout.files:
        put(src / f)
    for d in layout.dirs:
        (src / d).mkdir(parents=True)
    fams, moved = sweep(src, out, lister, recursive=layout.recursive)

    for leader, followers in layout.families.items():
        lead = str(src / leader)
        assert fams.member(lead).leader is None
        assert sorted(fams.followers(lead)) == sorted(str(src / f) for f in followers)
        for f in followers:
            reason = WITH.format(os.path.basename(leader))
            assert fams.member(str(src / f)) == families.Member(lead, reason), f
        assert lead in moved and all(str(src / f) in moved for f in followers)
        assert_together(moved, lead, [str(src / f) for f in followers])
    for f in layout.alone:
        member = fams.member(str(src / f))
        assert member.leader is None and not fams.followers(str(src / f)), f
    for f in layout.stay:
        assert (src / f).exists(), f
    assert_consistent(fams, moved)


def test_followers_take_the_leaders_destination_not_their_own(tmp_path, lister):
    src, out = tmp_path / 'src', tmp_path / 'out'
    for n in ('IMG_1.HEIC', 'IMG_1.MOV', 'movie.mkv', 'movie.srt', 'DSC_1.JPG', 'DSC_1.NEF'):
        put(src / n)
    _, moved = sweep(src, out, lister)
    # Alone, the video would go to video/ and the subtitle and the RAW to other_files/<EXT>.
    assert where(moved, str(src / 'IMG_1.MOV')) == str(out / 'other_files' / 'HEIC' / 'IMG_1.MOV')
    assert where(moved, str(src / 'movie.srt')) == str(out / 'video' / 'movie.srt')
    assert where(moved, str(src / 'DSC_1.NEF')) == str(out / 'image' / 'DSC_1.NEF')


def test_saved_page_folder_is_reported_with_its_page(tmp_path, lister):
    """The module on its own, for a caller that lists the page and its folder's files."""
    src = tmp_path / 'src'
    page = put(src / 'page.html')
    frame = put(src / 'page_files' / 'frame.html')  # a page saved inside the page: one folder
    css = put(src / 'page_files' / 'frame_files' / 'x.css')
    loose = put(src / 'frame.html')  # its 'frame_files' is not beside it: an ordinary page
    fams = find_families([str(p) for p in (page, frame, css, loose)], root=str(src),
                         list_dir=lister)
    folder = str(src / 'page_files')
    assert fams.folders == {folder: SAVED_PAGE}
    assert fams.page_of(folder) == str(page)
    assert fams.page_of(str(src / 'page_files' / 'frame_files')) is None
    assert fams.member(str(page)) == families.Member(None, SAVED_PAGE, True)
    for inner in (frame, css):
        assert fams.member(str(inner)) == families.Member(str(page), SAVED_PAGE, True)
    assert fams.member(str(loose)) == families.ALONE


def test_the_scan_leaves_a_saved_page_and_its_folder_alone(tmp_path, lister):
    """The page never reaches the plan, and a run with subfolders does not enter its folder."""
    src, out = tmp_path / 'src', tmp_path / 'out'
    put(src / 'page.html')
    put(src / 'page_files' / 'frame.html')
    put(src / 'page_files' / 'frame_files' / 'x.css')
    put(src / 'frame.html')
    found = scan_folder(str(src), recursive=True)
    assert found.files == [str(src / 'frame.html')]
    assert {(os.path.basename(i['path']), i['reason'], i['kind'], i['detail'], i['code'])
            for i in found.left_alone} == {
        ('page.html', 'saved web page', 'file', 'page_files', 'saved_page'),
        ('page_files', 'saved web page folder', 'folder', 'page.html', 'saved_page_folder')}
    _, moved = sweep(src, out, lister, recursive=True, move_unknown=True)
    assert list(moved) == [str(src / 'frame.html')]


def test_the_outer_page_answers_for_nested_pages_in_any_order(tmp_path):
    root = os.path.join(str(tmp_path), 'r')
    tree = {root: ['a.html', 'a_files/'],
            os.path.join(root, 'a_files'): ['b.html', 'b_files/', 'x.css'],
            os.path.join(root, 'a_files', 'b_files'): ['c.html', 'c_files/', 'y.css'],
            os.path.join(root, 'a_files', 'b_files', 'c_files'): ['z.png']}
    files = [os.path.join(f, n) for f, names in tree.items() for n in names if '/' not in n]
    for order in (files, files[::-1]):
        fams = find_families(order, root=root, list_dir=fake(tree))
        outer = os.path.join(root, 'a.html')
        assert fams.folders == {os.path.join(root, 'a_files'): SAVED_PAGE}
        assert all(fams.member(f).stays and fams.member(f).reason == SAVED_PAGE for f in files)
        assert {fams.member(f).leader for f in files if f != outer} == {outer}


# --- A family moves whole or stays whole ---

def test_leader_left_alone_by_the_scan_keeps_its_followers(tmp_path, lister):
    src, out = tmp_path / 'src', tmp_path / 'out'
    put(src / 'movie.mkv')
    put(src / 'movie.mkv.part')  # Firefox: still downloading, so the scan leaves movie.mkv alone
    put(src / 'movie.srt')
    fams, moved = sweep(src, out, lister)
    assert moved == {}
    assert fams.member(str(src / 'movie.srt')) == families.Member(
        str(src / 'movie.mkv'), KEPT_WITH.format('movie.mkv'), True)
    assert fams.kept_with(str(src / 'movie.srt')) == 'movie.mkv'


def test_follower_left_alone_by_the_scan_keeps_its_leader(tmp_path, lister):
    src, out = tmp_path / 'src', tmp_path / 'out'
    put(src / 'clip.mp4')
    put(src / 'clip.srt')
    put(src / 'clip.srt.crdownload')
    put(src / 'clip.en.srt')
    fams, moved = sweep(src, out, lister)
    assert moved == {}
    assert fams.member(str(src / 'clip.mp4')) == families.Member(
        None, KEPT_WITH.format('clip.srt'), True)
    assert fams.member(str(src / 'clip.en.srt')) == families.Member(
        str(src / 'clip.mp4'), KEPT_WITH.format('clip.mp4'), True)
    assert fams.kept_with(str(src / 'clip.mp4')) == 'clip.srt'
    assert fams.kept_with(str(src / 'clip.en.srt')) == 'clip.mp4'


@pytest.mark.parametrize('excluded', ['IMG_1.HEIC', 'IMG_1.AAE'])
def test_excluding_one_member_keeps_the_whole_family(tmp_path, lister, excluded):
    src, out = tmp_path / 'src', tmp_path / 'out'
    for n in ('IMG_1.HEIC', 'IMG_1.MOV', 'IMG_1.AAE', 'other.pdf'):
        put(src / n)
    fams, moved = sweep(src, out, lister, exclude={excluded})
    assert list(moved) == [str(src / 'other.pdf')]
    for n in {'IMG_1.HEIC', 'IMG_1.MOV', 'IMG_1.AAE'} - {excluded}:
        assert fams.member(str(src / n)).stays, n


def test_subtitles_of_an_unknown_type_move_with_their_video_in_a_subfolder_run(tmp_path, lister):
    """In a subfolder run unknown types stay. A follower is carried by its leader instead."""
    src, out = tmp_path / 'src', tmp_path / 'out'
    put(src / 'season' / 'ep1.mkv')
    put(src / 'season' / 'ep1.srt')
    put(src / 'season' / 'readme.nfo')
    fams, moved = sweep(src, out, lister, recursive=True)
    assert sorted(moved) == [str(src / 'season' / 'ep1.mkv'), str(src / 'season' / 'ep1.srt')]
    assert (src / 'season' / 'readme.nfo').exists()

    # Without may_follow nothing is carried, so the family stays whole rather than split.
    put(src / 'other' / 'ep2.mkv')
    put(src / 'other' / 'ep2.srt')
    fams, moved = sweep(src, out, lister, recursive=True, carry=False)
    assert moved == {}
    assert fams.member(str(src / 'other' / 'ep2.mkv')).stays


def test_a_size_filter_judges_the_family_by_its_leader(tmp_path, lister):
    src, out = tmp_path / 'src', tmp_path / 'out'
    put(src / 'movie.mkv', 'x' * 4096)
    put(src / 'movie.srt', 'tiny')
    put(src / 'tiny.mkv', 'x')
    put(src / 'tiny.srt', 'x' * 4096)
    _, moved = sweep(src, out, lister, filters={'min_size_mb': 0.002})
    # movie.srt is under the limit but moves with movie.mkv; tiny.srt passes but its leader
    # does not.
    assert sorted(moved) == [str(src / 'movie.mkv'), str(src / 'movie.srt')]


def test_a_type_the_user_keeps_out_holds_its_family(tmp_path, lister):
    """'Never move .srt' must hold even for subtitles of a movie, so the movie stays with them
    and says why. Only the size, date and type-list filters let a follower be carried."""
    src, out = tmp_path / 'src', tmp_path / 'out'
    for n in ('movie.mkv', 'movie.srt', 'clip.mp4'):
        put(src / n)
    fams, moved = sweep(src, out, lister, filters={'ext_blacklist': ['SRT']})
    assert sorted(moved) == [str(src / 'clip.mp4')]
    assert fams.member(str(src / 'movie.mkv')) == families.Member(
        None, KEPT_WITH.format('movie.srt'), True)

    _, moved = sweep(src, out, lister, filters={'ext_whitelist': ['.mkv']})
    assert sorted(moved) == [str(src / 'movie.mkv'), str(src / 'movie.srt')]


# --- Names ---

def test_a_clash_renames_the_whole_family_with_one_suffix(tmp_path, lister):
    src, out = tmp_path / 'src', tmp_path / 'out'
    put(out / 'video' / 'movie.mkv', 'older movie')
    for n in ('movie.mkv', 'movie.en.srt', 'movie.srt'):
        put(src / n)
    _, moved = sweep(src, out, lister)
    assert sorted(os.path.basename(p) for p in moved.values()) == [
        'movie_1.en.srt', 'movie_1.mkv', 'movie_1.srt']
    assert (out / 'video' / 'movie.mkv').read_text() == 'older movie'


def test_a_clash_on_a_follower_alone_still_renames_the_leader(tmp_path, lister):
    """Otherwise the new subtitles would pair with nothing and the old ones with the new photo."""
    src, out = tmp_path / 'src', tmp_path / 'out'
    put(out / 'other_files' / 'HEIC' / 'IMG_0001.MOV', 'last year')
    put(src / 'IMG_0001.HEIC')
    put(src / 'IMG_0001.MOV')
    _, moved = sweep(src, out, lister)
    assert sorted(os.path.basename(p) for p in moved.values()) == [
        'IMG_0001_1.HEIC', 'IMG_0001_1.MOV']


def test_names_keep_each_members_own_spelling_and_tags():
    paths = ['/d/Straße.mkv', '/d/STRASSE.de.forced.srt', '/d/P1.JPG', '/d/P1.CR2',
             '/d/P1.CR2.xmp']
    fams = find_families(paths, list_dir=lambda _: [])
    taken = {'Straße.mkv', 'P1.JPG'}
    assert fams.names(['/d/Straße.mkv', '/d/STRASSE.de.forced.srt'], taken.__contains__) == {
        '/d/Straße.mkv': 'Straße_1.mkv', '/d/STRASSE.de.forced.srt': 'STRASSE_1.de.forced.srt'}
    assert fams.names(['/d/P1.JPG', '/d/P1.CR2', '/d/P1.CR2.xmp'], taken.__contains__) == {
        '/d/P1.JPG': 'P1_1.JPG', '/d/P1.CR2': 'P1_1.CR2', '/d/P1.CR2.xmp': 'P1_1.CR2.xmp'}
    assert fams.names(['/d/P1.JPG'], lambda _: True, tries=5) is None


@pytest.mark.parametrize('paths', [
    ['/d/IMG_1.JPG', '/d/IMG_1.MOV', '/d/img_1.mov'],
    ['/d/Café.JPG', '/d/Café.MOV', '/d/' + nfd('Café.MOV')],
])
def test_names_refuse_members_that_may_be_one_file(paths):
    """Linux allows 'IMG_1.MOV' beside 'img_1.mov', and Linux and NTFS allow one name in two
    Unicode forms. On Windows or macOS they may be one file, and no suffix changes that, so the
    family gets no names and the planner leaves it."""
    fams = find_families(paths, list_dir=lambda _: [])
    asked = []
    assert fams.names(paths, asked.append) is None
    assert asked == []
    assert fams.why_unnamed(paths) == families.TWINS


def test_names_keep_apart_what_windows_keeps_apart():
    """NTFS compares letter by letter: 'Straße' and 'STRASSE' are two files there, side by side.
    casefold() would call them one name, and the family could then never move."""
    paths = ['/d/Straße.jpg', '/d/STRASSE.JPG', '/d/ﬁle.png', '/d/FILE.png']
    fams = find_families(paths, list_dir=lambda _: [])
    assert fams.names(paths[:2], lambda _: False) == {p: os.path.basename(p) for p in paths[:2]}
    assert fams.names(paths[2:], lambda _: False) == {p: os.path.basename(p) for p in paths[2:]}


def test_a_family_with_a_cue_sheet_is_never_renamed(tmp_path, lister):
    """The cue sheet names 'game.bin' inside it. Renamed to game_1.cue, it would play the other
    game.bin already at the destination, so the pair stays where it is instead."""
    fams = find_families(['/d/game.bin', '/d/game.cue'], list_dir=lambda _: [])
    pair = ['/d/game.bin', '/d/game.cue']
    assert fams.names(pair, lambda _: False) == {
        '/d/game.bin': 'game.bin', '/d/game.cue': 'game.cue'}
    assert fams.names(pair, {'game.bin'}.__contains__) is None
    assert fams.names(pair, {'game.cue'}.__contains__) is None
    assert fams.why_unnamed(pair) == families.CUE

    src, out = tmp_path / 'src', tmp_path / 'out'
    put(out / 'other_files' / 'BIN' / 'game.bin', 'another game')
    for n in ('game.bin', 'game.cue', 'movie.mkv', 'movie.srt'):
        put(src / n)
    put(out / 'video' / 'movie.mkv', 'another movie')
    _, moved = sweep(src, out, lister)
    assert sorted(os.path.basename(p) for p in moved.values()) == ['movie_1.mkv', 'movie_1.srt']
    assert (src / 'game.bin').exists() and (src / 'game.cue').exists()
    assert (out / 'other_files' / 'BIN' / 'game.bin').read_text() == 'another game'


def test_names_try_exactly_as_often_as_asked():
    fams = find_families(['/d/a.mkv'], list_dir=lambda _: [])
    taken = {'a.mkv', 'a_1.mkv', 'a_2.mkv', 'a_3.mkv'}.__contains__
    assert fams.names(['/d/a.mkv'], taken, tries=5) == {'/d/a.mkv': 'a_4.mkv'}
    assert fams.names(['/d/a.mkv'], taken, tries=4) is None
    assert fams.why_unnamed(['/d/a.mkv']) == families.TAKEN


def test_second_run_plans_zero_moves_and_keeps_families(tmp_path, lister):
    """Destinations inside the chosen folder, as with the default ~/Downloads/<Category>."""
    src = tmp_path / 'Downloads'
    for n in ('movie.mkv', 'movie.srt', 'IMG_1.HEIC', 'IMG_1.MOV', 'DSC_1.JPG', 'DSC_1.NEF'):
        put(src / n)
    sweep(src, src, lister)
    before = sorted(p.relative_to(src).as_posix() for p in src.rglob('*'))
    for recursive, move_unknown in ((True, None), (True, True), (False, None)):
        _, moved = sweep(src, src, lister, recursive=recursive, move_unknown=move_unknown)
        assert moved == {}
    _, moved = sweep(src / 'video', src, lister)  # the user picks the Video folder itself
    assert moved == {}
    assert sorted(p.relative_to(src).as_posix() for p in src.rglob('*')) == before
    assert 'video/movie.srt' in before and 'other_files/HEIC/IMG_1.MOV' in before


# --- Leaders: deterministic choice ---

def path_key(path):
    return os.path.normcase(os.path.normpath(path))


def fake(tree):
    """A lister over {folder: [names]}. A name ending in '/' is a folder.

    Folders are compared as the system compares paths, so '/d' is also '\\d' on Windows, and
    the module may spell a folder either way.
    """
    by_key = {path_key(folder): names for folder, names in tree.items()}

    def list_dir(folder):
        return [(n.rstrip('/'), n.endswith('/')) for n in by_key.get(path_key(folder), [])]
    return list_dir


def leaders(names, folder='/d'):
    paths = [os.path.join(folder, n) for n in names]
    fams = find_families(paths, list_dir=fake({folder: names}))
    return {os.path.basename(p): os.path.basename(m.leader) if m.leader else None
            for p, m in fams.members.items()}


@pytest.mark.parametrize('names, follower, leader', [
    (['a.wmv', 'a.m4v', 'a.webm', 'a.mov', 'a.avi', 'a.mp4', 'a.mkv', 'a.srt'], 'a.srt', 'a.mkv'),
    (['a.wmv', 'a.avi', 'a.mov', 'a.srt'], 'a.srt', 'a.avi'),
    (['b.NEF', 'b.png', 'b.heif', 'b.jpeg', 'b.xmp'], 'b.xmp', 'b.jpeg'),
    (['b.CR3', 'b.dng', 'b.xmp'], 'b.CR3', 'b.dng'),
    (['b.DNG', 'b.JPG'], 'b.DNG', 'b.JPG'),
    (['b.DNG', 'b.HEIC', 'b.MOV'], 'b.MOV', 'b.HEIC'),
    (['b.ORF', 'b.PNG'], 'b.ORF', 'b.PNG'),
    (['b.jpeg', 'b.JPG', 'b.xmp'], 'b.xmp', 'b.JPG'),
    (['c.wav', 'c.flac', 'c.iso', 'c.cue'], 'c.cue', 'c.iso'),
    (['c.wav', 'c.ape', 'c.cue'], 'c.cue', 'c.ape'),
    (['g.img', 'g.bin', 'g.cue'], 'g.cue', 'g.bin'),
    (['g.bin', 'g.bin.cue'], 'g.bin.cue', 'g.bin'),
    (['m.mkv', 'm.part2.mkv', 'm.part2.en.srt'], 'm.part2.en.srt', 'm.part2.mkv'),
    (['m.mkv', 'm.mkv.srt'], 'm.mkv.srt', 'm.mkv'),
    (['m.mp4', 'm.mp4.srt'], 'm.mp4.srt', 'm.mp4'),  # 'mp4' is not a word: only the full name fits
    (['m.mkv', 'm.eng.mkv', 'm.eng.forced.srt'], 'm.eng.forced.srt', 'm.eng.mkv'),
    (['m.mkv', 'm.eng.mkv', 'm.fre.srt'], 'm.fre.srt', 'm.mkv'),
    (['clip.mp4', 'clip.xmp'], 'clip.xmp', 'clip.mp4'),  # no image: it goes with the video
    (['clip.mp4', 'clip.JPG', 'clip.xmp'], 'clip.xmp', 'clip.JPG'),
    # A Live Photo's video has no subtitles, so this .mov is a film and leads them itself.
    (['IMG_1.HEIC', 'IMG_1.MOV', 'IMG_1.srt'], 'IMG_1.srt', 'IMG_1.MOV'),
])
def test_with_several_possible_leaders_the_choice_is_fixed(names, follower, leader):
    for order in (names, names[::-1], sorted(names)):
        assert leaders(order)[follower] == leader


def test_same_extension_in_two_cases_picks_by_name():
    """Only Linux can hold both. The choice must not depend on the order of the listing."""
    for order in (['Clip.mkv', 'clip.mkv', 'clip.srt'], ['clip.srt', 'clip.mkv', 'Clip.mkv']):
        assert leaders(order)['clip.srt'] == 'Clip.mkv'


@pytest.mark.parametrize('subtitle, video', [
    ('show.S01E01.srt', None), ('show.1080p.srt', None), ('show.2019.srt', None),
    ('show.100.srt', None), ('show.2.srt', 'show.mkv'), ('show.12.srt', 'show.mkv'),
    ('show.zh-Hans.srt', 'show.mkv'), ('show.es-419.srt', 'show.mkv'),
    ('show.en_US.srt', 'show.mkv'), ('show.Director.Commentary.srt', 'show.mkv'),
    ('show.a.b.c.d.srt', None), ('shows.srt', None), ('show..srt', None),
])
def test_only_language_and_flag_parts_tie_subtitles_to_a_video(subtitle, video):
    assert leaders(['show.mkv', subtitle])[subtitle] == video


@pytest.mark.parametrize('names', [
    ['shot.png', 'shot.mov'], ['DSC_1.NEF', 'DSC_1.MOV'], ['IMG_1.HEIC', 'IMG_1.m4v'],
    ['IMG_1.JPG', 'IMG_1.MP4'],
])
def test_only_a_live_photo_still_leads_a_mov_and_only_a_mov(names):
    """Phones pair a .mov with a HEIC, JPG or ProRAW DNG. A PNG or a camera RAW is no Live
    Photo, and an .mp4 or .m4v beside a still is a video of its own."""
    assert set(leaders(names).values()) == {None}


def test_a_mov_with_subtitles_is_a_film_not_a_live_photo(tmp_path, lister):
    """A film saved with a poster of the same name must not end up among the photos."""
    src, out = tmp_path / 'src', tmp_path / 'out'
    for n in ('trip.jpg', 'trip.mov', 'trip.srt', 'trip.en.srt', 'IMG_1.HEIC', 'IMG_1.MOV'):
        put(src / n)
    fams, moved = sweep(src, out, lister)
    assert {os.path.relpath(p, out) for p in moved.values()} == {
        os.path.join('video', n) for n in ('trip.mov', 'trip.srt', 'trip.en.srt')} | {
        os.path.join('image', 'trip.jpg')} | {
        os.path.join('other_files', 'HEIC', n) for n in ('IMG_1.HEIC', 'IMG_1.MOV')}
    assert fams.member(str(src / 'trip.mov')) == families.ALONE


def test_size_tells_a_live_photo_from_a_film():
    root = os.path.normpath('/d')
    names = ['IMG_1.HEIC', 'IMG_1.MOV', 'trip.JPG', 'trip.mov', 'cut.heic', 'cut.mov',
             'odd.jpg', 'odd.mov', 'away.jpg', 'away.mov', 'a.mkv', 'a.srt']
    sizes = {'IMG_1.MOV': 3 << 20, 'trip.mov': 700 << 20, 'cut.mov': None,
             'a.mkv': 900 << 20, 'away.mov': 900 << 20}
    asked = []

    def size_of(path):
        name = os.path.basename(path)
        asked.append(name)
        if name == 'odd.mov':
            raise PermissionError('denied')
        return sizes[name]

    plan = [os.path.join(root, n) for n in names if n != 'away.mov']
    fams = find_families(plan, list_dir=fake({root: names}), size_of=size_of)
    groups = {os.path.basename(k): [os.path.basename(f) for f in v]
              for k, v in fams.groups().items()}
    # Too big for a Live Photo: a film beside its poster. Unknown sizes keep the name rule.
    assert groups == {'IMG_1.HEIC': ['IMG_1.MOV'], 'cut.heic': ['cut.mov'],
                      'odd.jpg': ['odd.mov'], 'a.mkv': ['a.srt']}
    # Only a .mov beside a still is asked about, and never one the plan does not hold: that one
    # is not moving, so its photo stays either way.
    assert sorted(asked) == ['IMG_1.MOV', 'cut.mov', 'odd.mov', 'trip.mov']
    assert fams.member(os.path.join(root, 'away.jpg')).stays


def test_a_torrent_neither_leads_nor_follows():
    found = leaders(['x.torrent', 'x.cue', 'x.srt', 'x.xmp', 'x.aae',
                     'y.iso', 'y.iso.torrent', 'y.cue',
                     'z.mkv', 'z.torrent', 'z.mkv.torrent', 'z.srt'])
    assert [found[n] for n in ('x.cue', 'x.srt', 'x.xmp', 'x.aae')] == [None] * 4
    assert found['y.cue'] == 'y.iso' and found['z.srt'] == 'z.mkv'
    assert all(v is None for k, v in found.items() if k.endswith('.torrent'))
    assert not any(v and v.endswith('.torrent') for v in found.values())


def test_the_result_does_not_depend_on_the_order_of_the_paths():
    names = ['IMG_4.HEIC', 'IMG_4.JPG', 'IMG_4.MOV', 'IMG_4.AAE', 'movie.mkv', 'movie.en.srt',
             'Movie.mp4', 'game.bin', 'game.cue', 'page.html', 'page_files/', 'a.pdf']
    files = [n for n in names if not n.endswith('/')]
    first = None
    rng = random.Random(7)
    for _ in range(20):
        rng.shuffle(files)
        fams = find_families([f'/d/{n}' for n in files], root='/d', list_dir=fake({'/d': names}))
        found = (fams.members, fams.folders, fams.groups())
        assert first is None or found == first
        first = found


def test_order_puts_each_leader_right_before_its_followers():
    names = ['a.srt', 'z.pdf', 'a.mkv', 'b.cue', 'b.bin', 'c.srt']
    fams = find_families([f'/d/{n}' for n in names], list_dir=fake({'/d': names}))
    assert [os.path.basename(p) for p in fams.order()] == [
        'z.pdf', 'a.mkv', 'a.srt', 'b.bin', 'b.cue', 'c.srt']


def test_carried_followers_join_the_order_and_others_do_not():
    names = ['a.mkv', 'a.srt', 'b.mkv', 'b.srt']
    fams = find_families(['/d/a.mkv', '/d/b.srt'], may_follow=['/d/a.srt', '/d/b.mkv'],
                         list_dir=fake({'/d': names}))
    assert fams.order() == ['/d/a.mkv', '/d/a.srt', '/d/b.srt']
    assert fams.member('/d/a.srt') == families.Member('/d/a.mkv', WITH.format('a.mkv'))
    assert fams.member('/d/b.srt') == families.Member('/d/b.mkv', KEPT_WITH.format('b.mkv'), True)
    assert '/d/b.mkv' not in fams.members


# --- What a family is ---

@pytest.mark.parametrize('names, kind', [
    (['IMG_1.HEIC', 'IMG_1.MOV', 'IMG_1.AAE'], families.LIVE_PHOTO),
    (['IMG_4.HEIC', 'IMG_4.JPG', 'IMG_4.MOV'], families.LIVE_PHOTO),  # the JPG leads
    (['IMG_3.DNG', 'IMG_3.MOV'], families.LIVE_PHOTO),
    (['movie.mkv', 'movie.en.srt', 'movie.xmp'], families.FILM_WITH_SUBTITLES),
    (['show.mkv', 'show.idx', 'show.sub'], families.FILM_WITH_SUBTITLES),
    (['DSC_1.JPG', 'DSC_1.NEF', 'DSC_1.xmp'], families.PHOTO_WITH_RAW),
    (['R1.ARW', 'R1.xmp'], families.PHOTO_WITH_EDITS),  # a RAW file on its own leads
    (['IMG_4.JPG', 'IMG_4.HEIC'], families.PHOTO_IN_TWO_FORMATS),
    (['game.bin', 'game.cue'], families.DISC_WITH_CUE_SHEET),
    (['Album.flac', 'Album.cue'], families.DISC_WITH_CUE_SHEET),
    (['show.idx', 'show.sub'], families.SUBTITLE_PAIR),
    (['IMG_5.PNG', 'IMG_5.AAE'], families.PHOTO_WITH_EDITS),
    (['clip.mp4', 'clip.xmp'], families.VIDEO_WITH_EDITS),
])
def test_each_family_says_what_it_is(names, kind):
    fams = find_families([f'/d/{n}' for n in names], list_dir=fake({'/d': names}))
    [leader] = fams.groups()
    assert fams.kind(leader) == kind
    assert families.family_kind(leader, fams.followers(leader)) == kind
    assert kind in families.KINDS


def test_kept_with_names_the_file_a_family_stays_with():
    names = ['movie.mkv', 'movie.srt', 'clip.mp4', 'clip.srt', 'alone.pdf']
    # movie.mkv is not moving, so movie.srt stays with it. clip.srt is not moving, so clip.mp4
    # stays with it.
    fams = find_families(['/d/movie.srt', '/d/clip.mp4', '/d/alone.pdf'],
                         list_dir=fake({'/d': names}))
    assert fams.kept_with('/d/movie.srt') == 'movie.mkv'
    assert fams.kept_with('/d/clip.mp4') == 'clip.srt'
    assert fams.kept_with('/d/alone.pdf') == ''


@pytest.mark.parametrize('name, named', [
    ('page_files', True), ('Page.FILES', True), ('x.files', True), (nfd('Café_files'), True),
    ('_files', False), ('.files', False), ('page_file', False), ('pagefiles', False),
    ('page_files.bak', False), ('page_Dateien', False),
])
def test_names_a_saved_page_folder_can_have(name, named):
    assert families.named_like_page_folder(name) is named


# --- Split by the user ---

@pytest.mark.parametrize('chosen', ['/d/movie.mkv', '/d/movie.en.srt', '/d/MOVIE.EN.SRT'])
def test_a_split_family_plans_each_member_on_its_own(chosen):
    names = ['movie.mkv', 'movie.srt', 'movie.en.srt', 'IMG_1.HEIC', 'IMG_1.MOV']
    paths = [f'/d/{n}' for n in names]
    fams = find_families(paths, may_follow=['/d/x.srt'],
                         list_dir=fake({'/d': names + ['x.srt']}), split=[chosen])
    if safety.fold('A') != 'a' and chosen != chosen.lower():
        # Windows and macOS compare paths without case. On Linux MOVIE.EN.SRT is another file.
        assert fams.member('/d/movie.srt').leader == '/d/movie.mkv'
        return
    assert [fams.member(p) for p in paths[:3]] == [families.ALONE] * 3
    assert fams.groups() == {'/d/IMG_1.HEIC': ['/d/IMG_1.MOV']}
    assert fams.order() == ['/d/movie.mkv', '/d/movie.srt', '/d/movie.en.srt', '/d/IMG_1.HEIC',
                            '/d/IMG_1.MOV']


def test_a_split_lets_a_follower_move_without_its_leader():
    lister = fake({'/d': ['movie.mkv', 'movie.srt']})
    assert find_families(['/d/movie.srt'], list_dir=lister).member('/d/movie.srt').stays
    fams = find_families(['/d/movie.srt'], list_dir=lister, split=['/d/movie.srt'])
    assert fams.member('/d/movie.srt') == families.ALONE


def test_a_saved_page_cannot_be_split():
    lister = fake({'/d': ['page.html', 'page_files/'], '/d/page_files': ['a.css']})
    fams = find_families(['/d/page.html', '/d/page_files/a.css'], root='/d', list_dir=lister,
                         split=['/d/page.html', '/d/page_files/a.css'])
    assert fams.member('/d/page.html').stays and fams.member('/d/page_files/a.css').stays


def test_after_a_split_each_member_goes_to_its_own_folder(tmp_path, lister):
    src, out = tmp_path / 'src', tmp_path / 'out'
    for n in ('IMG_1.HEIC', 'IMG_1.MOV', 'clip.mp4', 'clip.srt'):
        put(src / n)
    _, moved = sweep(src, out, lister, split=[str(src / 'IMG_1.MOV')])
    assert moved[str(src / 'IMG_1.MOV')] == str(out / 'video' / 'IMG_1.MOV')
    assert moved[str(src / 'IMG_1.HEIC')] == str(out / 'other_files' / 'HEIC' / 'IMG_1.HEIC')
    assert moved[str(src / 'clip.srt')] == str(out / 'video' / 'clip.srt')


# --- Reading folders ---

def test_each_folder_is_read_once_and_nothing_above_the_chosen_folder(tmp_path, lister):
    src = tmp_path / 'src'
    for n in ('a/x.mkv', 'a/x.srt', 'a/b/y.jpg', 'a/b/y.aae', 'c.pdf', 'p.html',
              'p_files/s/z.css'):
        put(src / n)
    files = scan_folder(str(src), recursive=True).files
    find_families(files, root=str(src), list_dir=lister)
    assert len(lister.calls) == len(set(lister.calls))
    assert all(inside(c, src) for c in lister.calls)


def test_a_chosen_page_folder_is_left_alone(tmp_path, lister):
    put(tmp_path / 'dl' / 'page.html')
    folder = tmp_path / 'dl' / 'page_files'
    put(folder / 'a.css')
    put(folder / 'img' / 'b.png')
    files = scan_folder(str(folder), recursive=True).files
    fams = find_families(files, root=str(folder), list_dir=lister)
    assert all(fams.member(f).stays and fams.member(f).reason == SAVED_PAGE for f in files)
    assert fams.folders == {str(folder): SAVED_PAGE}


def test_a_page_left_out_of_the_plan_still_keeps_its_folder(tmp_path, lister):
    """A type filter drops page.html. Its folder's files must not be sorted all the same."""
    src = tmp_path / 'src'
    put(src / 'page.html')
    put(src / 'page_files' / 'logo.png')
    put(src / 'photo.png')
    fams = find_families([str(src / 'page_files' / 'logo.png'), str(src / 'photo.png')],
                         root=str(src), list_dir=lister)
    assert fams.member(str(src / 'page_files' / 'logo.png')).stays
    assert not fams.member(str(src / 'photo.png')).stays
    assert fams.folders == {str(src / 'page_files'): SAVED_PAGE}


def test_folders_above_the_chosen_one_are_not_read(tmp_path, lister):
    """'outer_files' with 'outer.html' beside it is a saved page, but the user chose a folder
    inside it, so its files are theirs to sort, and the folder holding outer.html is not read.
    Only a chosen folder named like a page folder makes its parent be read."""
    put(tmp_path / 'outer.html')
    src = tmp_path / 'outer_files' / 'src'
    put(src / 'sub' / 'a.css')
    put(src / 'b.pdf')
    files = scan_folder(str(src), recursive=True).files
    fams = find_families(files, root=str(src), list_dir=lister)
    assert not any(fams.member(f).stays for f in files)
    assert fams.folders == {}
    assert all(inside(c, src) for c in lister.calls), lister.calls


def test_page_folders_beside_the_chosen_folder_are_not_reported(tmp_path, lister):
    put(tmp_path / 'dl' / 'other.html')
    put(tmp_path / 'dl' / 'other_files' / 'x.css')
    put(tmp_path / 'dl' / 'page.html')
    folder = tmp_path / 'dl' / 'page_files'
    put(folder / 'a.css')
    fams = find_families([str(folder / 'a.css')], root=str(folder), list_dir=lister)
    assert fams.folders == {str(folder): SAVED_PAGE}


def test_a_folder_whose_name_only_starts_like_the_chosen_one_is_not_inside_it():
    """'page_files.files' starts with 'page_files' but sits beside it, so it is not reported."""
    root = os.path.normpath('/d')
    chosen = os.path.join(root, 'page_files')
    tree = {root: ['page.html', 'page_files/', 'page_files.html', 'page_files.files/'],
            chosen: ['a.css']}
    fams = find_families([os.path.join(chosen, 'a.css')], root=chosen, list_dir=fake(tree))
    assert fams.folders == {chosen: SAVED_PAGE}


def test_without_a_root_the_common_folder_of_the_plan_is_the_limit():
    root = os.path.normpath('/d')
    inner = os.path.join(root, 'page_files', 'img')
    tree = {root: ['page.html', 'page_files/', 'x.pdf'],
            os.path.join(root, 'page_files'): ['img/'], inner: ['a.png']}
    fams = find_families([os.path.join(inner, 'a.png'), os.path.join(root, 'x.pdf')],
                         list_dir=fake(tree))
    assert fams.member(os.path.join(inner, 'a.png')).stays
    assert fams.folders == {os.path.join(root, 'page_files'): SAVED_PAGE}


def test_folders_inside_a_saved_page_are_not_read(tmp_path, lister):
    """Everything in them stays, so their listings would only cost time. The scan does not
    enter such a folder, so the plan here lists its files as a caller without the scan may."""
    src = tmp_path / 'src'
    for n in ('page.html', 'page_files/a/b/x.css', 'page_files/y.css', 'z.pdf'):
        put(src / n)
    files = sorted(os.path.join(d, f) for d, _, names in os.walk(src) for f in names
                   if f != 'page.html')
    fams = find_families(files, root=str(src), list_dir=lister)
    assert all(fams.member(f).stays for f in files if not f.endswith('z.pdf'))
    assert not fams.member(str(src / 'z.pdf')).stays
    assert lister.calls == [os.path.normcase(str(src))]


def test_an_unreadable_folder_still_groups_the_plans_own_files():
    def broken(_):
        raise PermissionError('denied')
    fams = find_families(['/d/m.mkv', '/d/m.srt'], list_dir=broken)
    assert fams.member('/d/m.srt') == families.Member('/d/m.mkv', WITH.format('m.mkv'))
    assert find_families(['/d/m.srt'], list_dir=lambda _: []).member('/d/m.srt') == families.ALONE


def test_a_plan_path_in_other_case_is_the_listed_file_where_paths_ignore_case():
    fams = find_families(['/d/Photo.JPG', '/d/photo.aae'],
                         list_dir=fake({'/d': ['photo.jpg', 'photo.aae']}))
    if safety.fold('A') == 'a':  # Windows and macOS: photo.jpg is Photo.JPG
        assert fams.groups() == {'/d/Photo.JPG': ['/d/photo.aae']}
    else:  # Linux compares names with case, so photo.jpg is a member that is not moving
        assert fams.member('/d/Photo.JPG') == families.Member(
            None, KEPT_WITH.format('photo.jpg'), True)


def test_an_empty_plan_reads_nothing():
    def never(_):
        raise AssertionError('read')
    assert find_families([], may_follow=['/d/a.srt'], list_dir=never).members == {}
    assert find_families([], list_dir=never).members == {}


@pytest.mark.parametrize('plan', [[], ['b.png']])
def test_a_left_out_file_in_a_page_folder_stays_with_the_page(plan):
    """A .css no category takes is left out of the plan, but it says it stays with the page,
    as the image beside it does, even when the plan holds nothing else."""
    root = os.path.normpath('/d')
    chosen = os.path.join(root, 'page_files')
    tree = {root: ['page.html', 'page_files/'], chosen: ['a.css', 'b.png']}
    fams = find_families([os.path.join(chosen, n) for n in plan],
                         may_follow=[os.path.join(chosen, 'a.css')], root=chosen,
                         list_dir=fake(tree))
    page = os.path.join(root, 'page.html')
    expected = {os.path.join(chosen, n): families.Member(page, SAVED_PAGE, True)
                for n in ['a.css', *plan]}
    assert fams.members == expected
    assert fams.folders == {chosen: SAVED_PAGE} and fams.page_of(chosen) == page
    assert fams.order() == [os.path.join(chosen, n) for n in plan]


def test_default_lister_reports_folders_and_survives_a_missing_one(tmp_path):
    put(tmp_path / 'a.txt')
    (tmp_path / 'sub').mkdir()
    assert sorted(families.list_dir(str(tmp_path))) == [('a.txt', False), ('sub', True)]
    assert families.list_dir(str(tmp_path / 'missing')) == []


class _Seen:
    """An entry of a listing as the lister sees it. Each call is recorded. A call that would
    follow a link the test declares fails the test, and so does any is_dir() or is_file(),
    which follow links unless told not to."""

    def __init__(self, real, calls, link=None):
        self.name, self.path = real.name, real.path
        self._real, self._calls, self._link = real, calls, link

    def stat(self, *, follow_symlinks=True):
        self._calls.append((self.name, 'stat', follow_symlinks))
        if self._link is not None:
            assert not follow_symlinks, f'the lister followed the link {self.name!r}'
            return self._link
        return self._real.stat(follow_symlinks=follow_symlinks)

    def is_dir(self, *, follow_symlinks=True):
        self._calls.append((self.name, 'is_dir', follow_symlinks))
        raise AssertionError(f'the lister asked is_dir() of {self.name!r}')

    def is_file(self, *, follow_symlinks=True):
        self._calls.append((self.name, 'is_file', follow_symlinks))
        raise AssertionError(f'the lister asked is_file() of {self.name!r}')

    def is_symlink(self):
        return self._link is not None or self._real.is_symlink()

    def __fspath__(self):
        return self.path


class _ListerOs:
    """The os module as core.families sees it, with every listing seen through _Seen."""

    def __init__(self, links=()):
        self.links, self.calls, self.listed = dict(links), [], []

    def __getattr__(self, name):
        return getattr(os, name)

    def scandir(self, path):
        self.listed.append(path)
        with os.scandir(path) as it:
            entries = [_Seen(e, self.calls, self.links.get(e.name)) for e in it]
        return contextlib.nullcontext(entries)


@pytest.mark.parametrize('windows_link', [False, True], ids=['posix-link', 'windows-link'])
def test_the_default_lister_never_follows_a_link(tmp_path, monkeypatch, windows_link):
    """Needs no right to make links: the listing says which entries are links. A link counts
    as a folder only where Windows records that it was made for one, as the scan counts it."""
    put(tmp_path / 'IMG_1.HEIC')
    put(tmp_path / 'IMG_1.MOV')        # declared a link to a file on a share
    (tmp_path / 'share').mkdir()       # declared a link to a folder on a share
    (tmp_path / 'sub').mkdir()

    def link(folder):
        st = SimpleNamespace(st_mode=stat.S_IFLNK | 0o777)
        if windows_link:
            st.st_file_attributes = 0x410 if folder else 0x400
            st.st_reparse_tag = TAG_SYMLINK
        return st
    seen = _ListerOs({'IMG_1.MOV': link(False), 'share': link(True)})
    monkeypatch.setattr(families, 'os', seen)
    found = dict(families.list_dir(str(tmp_path)))
    assert found == {'IMG_1.HEIC': False, 'IMG_1.MOV': False, 'share': windows_link, 'sub': True}
    assert {(name, call, follow) for name, call, follow in seen.calls} == {
        (n, 'stat', False) for n in ('IMG_1.HEIC', 'IMG_1.MOV', 'share', 'sub')}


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


def test_a_real_folder_link_is_judged_by_itself(tmp_path):
    """A junction counts as a folder, as Windows records, and a POSIX link as a file. Either
    way the lister answers from the link itself."""
    target = tmp_path / 'elsewhere'
    put(target / 'movie.srt')
    (tmp_path / 'src').mkdir()
    link = tmp_path / 'src' / 'movie.mkv'
    make_folder_link(link, target)
    try:
        assert families.counts_as_folder(os.lstat(link)) is WINDOWS
        assert families.list_dir(str(tmp_path / 'src')) == [('movie.mkv', WINDOWS)]
        # A link is no file of the plan, and a folder link named like a video leads nothing.
        fams = find_families([str(target / 'movie.srt')], list_dir=families.list_dir)
        assert fams.member(str(target / 'movie.srt')) == families.ALONE
    finally:
        remove_link(link)


@pytest.mark.skipif(not WINDOWS, reason="Win32 name rules")
def test_the_default_lister_lists_no_folder_windows_reads_as_another(tmp_path, monkeypatch):
    """'sub.' reaches 'sub' on Windows: listing it would list another folder than its name."""
    put(tmp_path / 'sub' / 'a.srt')
    seen = _ListerOs()
    monkeypatch.setattr(families, 'os', seen)
    assert families.list_dir(str(tmp_path / 'sub.')) == []
    assert families.list_dir(str(tmp_path / 'sub ')) == []
    assert seen.listed == []


@pytest.mark.parametrize('files, folders, pairs', [
    (['page.html'], ['page_files'], [('page.html', 'page_files')]),
    (['page.mht', 'page.MHTML'], ['page_files'],
     [('page.MHTML', 'page_files'), ('page.mht', 'page_files')]),
    (['Page.HTM', 'page.xhtml'], ['PAGE.FILES'],
     [('Page.HTM', 'PAGE.FILES'), ('page.xhtml', 'PAGE.FILES')]),
    (['page.html'], ['page_file', 'pagefiles', '_files', 'page_files.bak'], []),
    (['page.html', 'page_files'], [], []),
    ([], ['page_files'], []),
    (['.html'], ['_files'], []),
    ([nfd('Café.html')], ['café_files'], [(nfd('Café.html'), 'café_files')]),
])
def test_saved_pages_by_name(files, folders, pairs):
    assert saved_pages(files, folders) == pairs


# --- The scan ---

def below(path, root):
    return os.path.relpath(path, root).replace('\\', '/')


def test_a_flat_scan_leaves_a_saved_page_alone_and_lists_no_folder(tmp_path):
    src = tmp_path / 'src'
    for n in ('page.html', 'page_files/a.css', 'Report.HTM', 'report.files/b.js', 'notes.pdf',
              'doc.html', 'doc_files'):
        put(src / n)
    found = scan_folder(str(src))
    # A file named like a page's folder is no folder, so doc.html is an ordinary page.
    assert sorted(below(f, src) for f in found.files) == ['doc.html', 'doc_files', 'notes.pdf']
    assert sorted((below(i['path'], src), i['reason'], i['kind'], i['detail'], i['code'])
                  for i in found.left_alone) == [
        ('Report.HTM', 'saved web page', 'file', 'report.files', 'saved_page'),
        ('page.html', 'saved web page', 'file', 'page_files', 'saved_page')]


def test_a_scan_with_subfolders_keeps_a_page_folder_whole_and_lists_nothing_in_it(tmp_path):
    src = tmp_path / 'src'
    for n in ('page.html', 'page_files/a.css', 'page_files/img/b.png', 'sub/c.pdf',
              'sub/clip.mp4', 'sub/clip.srt'):
        put(src / n)
    found = scan_folder(str(src), recursive=True, keep_listings=True)
    assert sorted(below(f, src) for f in found.files) == [
        'sub/c.pdf', 'sub/clip.mp4', 'sub/clip.srt']
    assert sorted((below(i['path'], src), i['reason'], i['kind'], i['detail'], i['code'])
                  for i in found.left_alone) == [
        ('page.html', 'saved web page', 'file', 'page_files', 'saved_page'),
        ('page_files', 'saved web page folder', 'folder', 'page.html', 'saved_page_folder')]
    # The names of each folder the scan listed, by its key, and none of the page's folder.
    assert set(found.listings) == {families.path_key(str(src)),
                                   families.path_key(str(src / 'sub'))}
    assert sorted(found.listings[families.path_key(str(src))]) == [
        ('page.html', False), ('page_files', True), ('sub', True)]
    assert sorted(found.listings[families.path_key(str(src / 'sub'))]) == [
        ('c.pdf', False), ('clip.mp4', False), ('clip.srt', False)]
    assert scan_folder(str(src), recursive=True).listings == {}


def test_a_folder_named_like_a_page_is_no_page(tmp_path):
    """Only a file is a saved page, as the plan's families see it, so the folder beside it is
    an ordinary one."""
    src = tmp_path / 'src'
    for n in ('odd.html/inner.pdf', 'odd_files/a.css'):
        put(src / n)
    found = scan_folder(str(src), recursive=True)
    assert sorted(below(f, src) for f in found.files) == ['odd.html/inner.pdf',
                                                          'odd_files/a.css']
    assert found.left_alone == []


def test_a_page_keeps_a_reason_of_its_own_first(tmp_path):
    """An unfinished or hidden page says so, and its folder still stays whole."""
    src = tmp_path / 'src'
    for n in ('page.html', 'page.html.crdownload', 'page_files/a.css'):
        put(src / n)
    found = scan_folder(str(src), recursive=True)
    assert found.files == []
    assert sorted((below(i['path'], src), i['code']) for i in found.left_alone) == [
        ('page.html', 'unfinished'), ('page.html.crdownload', 'unfinished'),
        ('page_files', 'saved_page_folder')]


def test_the_scan_never_follows_a_link_named_like_a_page_folder(tmp_path, monkeypatch):
    """The scan asks each entry's own lstat to tell a page's folder, never is_dir()."""
    from core import scanner
    src = tmp_path / 'src'
    put(src / 'page.html')
    put(src / 'page_files' / 'a.css')  # declared a link to a folder on a share
    put(src / 'other.html')
    (src / 'other_files').mkdir()
    link = SimpleNamespace(st_mode=stat.S_IFLNK | 0o777, st_file_attributes=0x410,
                           st_reparse_tag=TAG_SYMLINK)
    seen = _ListerOs({'page_files': link})
    monkeypatch.setattr(scanner, 'os', seen)
    found = scan_folder(str(src), recursive=True)
    assert found.files == []
    assert sorted((below(i['path'], src), i['code']) for i in found.left_alone) == [
        ('other.html', 'saved_page'), ('other_files', 'saved_page_folder'),
        ('page.html', 'saved_page'), ('page_files', 'shortcut')]
    assert [c for c in seen.calls if c[2] or c[1] != 'stat'] == []


# --- Large plans ---

# Each case takes well under a second, so a slow machine still has a wide margin.
BUDGET_SECONDS = 10
# 10,000 saved pages take a quarter of a second. Checking every page folder against every
# other one took 10 seconds even with cheap comparisons, and over 3 minutes as first written.
PAGES_BUDGET_SECONDS = 3


def test_twenty_thousand_names_in_one_folder():
    root = os.path.normpath('/big')
    names = [f'clip{i:05d}{ext}' for i in range(5000) for ext in ('.mkv', '.en.srt')]
    names += [f'IMG_{i:05d}{ext}' for i in range(2500)
              for ext in ('.HEIC', '.MOV', '.AAE', '.JPG')]
    paths = [os.path.join(root, n) for n in names]
    started = time.perf_counter()
    fams = find_families(paths, root=root, list_dir=fake({root: names}))
    order = fams.order()
    assert time.perf_counter() - started < BUDGET_SECONDS
    assert len(names) == 20000 and len(order) == 20000 and len(fams.groups()) == 7500


def test_ten_thousand_saved_pages_in_one_folder():
    root = os.path.normpath('/big')
    names = [n for i in range(10000) for n in (f'page{i}.html', f'page{i}_files/')]
    started = time.perf_counter()
    fams = find_families([os.path.join(root, f'page{i}.html') for i in range(10000)], root=root,
                         list_dir=fake({root: names}))
    assert time.perf_counter() - started < PAGES_BUDGET_SECONDS
    assert len(fams.folders) == 10000


# --- Random layouts: properties that must always hold ---

STEMS = ['movie', 'Movie', 'IMG_0001', 'img_0001', 'DSC_1', 'Café', nfd('Café'), 'Straße',
         'STRASSE', '映画', 'a.b', 'show.S01E01', 'x', 'page']
TYPES = ['.mkv', '.mp4', '.mov', '.MOV', '.avi', '.srt', '.en.srt', '.eng.forced.srt',
         '.pt-BR.srt', '.vtt', '.ass', '.idx', '.sub', '.jpg', '.JPG', '.heic', '.png', '.dng',
         '.nef', '.cr2', '.cr2.xmp', '.xmp', '.aae', '.AAE', '.bin', '.cue', '.flac', '.iso',
         '.torrent', '.pdf', '.html', '.txt']
DESTINATIONS = {'.mkv': 'Video', '.mp4': 'Video', '.mov': 'Video', '.avi': 'Video',
                '.jpg': 'Image', '.png': 'Image', '.pdf': 'PDF', '.flac': 'Music', '.iso': 'ZIP'}


def random_layout(rng, root):
    """{folder: names}, the plan's paths, may_follow and the files left alone or excluded."""
    tree = {}
    folders = [root]
    for _ in range(rng.randint(0, 3)):
        parent = rng.choice(folders)
        child = os.path.join(parent, rng.choice(['a', 'b', 'Sub', 'page_files', 'x.files']))
        if child not in folders:
            folders.append(child)
            tree.setdefault(parent, set()).add(os.path.basename(child) + '/')
    for folder in folders:
        names = tree.setdefault(folder, set())
        for _ in range(rng.randint(1, 8)):
            stem = rng.choice(STEMS)
            names.update(stem + t for t in rng.sample(TYPES, rng.randint(1, 5)))
    every = [os.path.join(f, n) for f, names in tree.items() for n in sorted(names) if not n.endswith('/')]
    rng.shuffle(every)
    plan, may_follow = [], []
    for path in every:
        roll = rng.random()
        if roll < 0.65:
            plan.append(path)
        elif roll < 0.85:
            may_follow.append(path)
        # else: left alone by the scan, or excluded by the user
    return {f: sorted(n) for f, n in tree.items()}, plan, may_follow


def simulate(fams, plan):
    """Final folder of every file: leaders go by type, followers with their leader."""
    final = {}
    for path in fams.order():
        member = fams.member(path)
        if member.stays:
            continue
        if member.leader is not None:
            if member.leader in final:
                final[path] = final[member.leader]
            continue
        ext = os.path.splitext(path)[1].lower()
        final[path] = os.path.join('out', DESTINATIONS.get(ext, 'Other' + ext.upper()))
    return lambda p: final.get(p, os.path.dirname(p))


@pytest.mark.parametrize('seed', range(40))
def test_random_layouts_never_split_a_family(tmp_path, seed):
    rng = random.Random(seed)
    root = str(tmp_path / 'r')
    for _ in range(10):
        tree, plan, may_follow = random_layout(rng, root)
        lister = fake(tree)
        fams = find_families(plan, may_follow=may_follow, root=root, list_dir=lister)
        final = simulate(fams, plan)
        assert set(plan) <= set(fams.members) <= set(plan) | set(may_follow)

        for path, member in fams.members.items():
            # A file the plan left out is a member when it moves with its leader, or when it
            # stays with the saved page whose folder it is in.
            assert (path in plan or (member.leader in plan and not member.stays)
                    or (member.reason == SAVED_PAGE and member.stays))
            if member.leader is None or member.reason == SAVED_PAGE:
                continue
            assert not member.leader.lower().endswith('.torrent')
            assert not path.lower().endswith('.torrent')
            assert os.path.dirname(member.leader) == os.path.dirname(path)
            assert fams.member(member.leader).leader is None  # one level: no follower's follower
            assert final(path) == final(member.leader)
            assert member.stays or member.leader in plan
        for folder in fams.folders:
            for path in plan + may_follow:
                if inside(path, folder):
                    assert fams.member(path) == families.Member(fams.page_of(folder),
                                                                SAVED_PAGE, True), path
                    assert final(path) == os.path.dirname(path)

        # An oracle that does not use the module: a subtitle, sidecar or cue sheet always ends
        # up in the folder of some file it can belong to.
        for folder, names in tree.items():
            files = [n for n in names if not n.endswith('/')]
            for name in files:
                path = os.path.join(folder, name)
                stem, ext = os.path.splitext(name)
                partners = {'.srt': families.VIDEOS, '.cue': families.CUE_IMAGES,
                            '.aae': families.IMAGES}.get(ext.lower())
                if path not in plan or partners is None or '.' in stem:
                    continue
                owners = [os.path.join(folder, n) for n in files
                          if os.path.splitext(n)[1].lower() in partners
                          and name_key(os.path.splitext(n)[0]) == name_key(stem)]
                if owners:
                    assert any(final(o) == final(path) for o in owners), (seed, path, owners)

        shuffled = plan[:]
        rng.shuffle(shuffled)
        again = find_families(shuffled, may_follow=may_follow[::-1], root=root, list_dir=lister)
        assert ((again.members, again.folders, again.groups())
                == (fams.members, fams.folders, fams.groups()))

        # A split touches only the families it names, and their members are planned alone.
        split = [p for p in plan + may_follow if rng.random() < 0.05]
        apart = find_families(plan, may_follow=may_follow, root=root, list_dir=lister,
                              split=split)
        # As this system compares names: on macOS 'movie.mkv' is the file 'Movie.mkv'
        keys = {families.path_key(p) for p in split}
        for leader, followers in fams.groups().items():
            group = [leader, *followers]
            if any(families.path_key(p) in keys for p in group):
                assert all(apart.member(p) == families.ALONE for p in group)
            else:
                assert apart.groups()[leader] == followers
        for path in plan:
            before, after = fams.member(path), apart.member(path)
            assert after == before or (after == families.ALONE and before.reason != SAVED_PAGE)
        assert apart.folders == fams.folders
