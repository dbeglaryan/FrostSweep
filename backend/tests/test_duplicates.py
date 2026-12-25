"""Tests for duplicate detection."""
import hashlib
import os
import random
import shutil
import threading
import time
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

import pytest

import main as app_module
from core import duplicates
from core.duplicates import detect_duplicates
from core.jobs import UNWATCHED
from tests.client import api_client

PART = duplicates.PART_SIZE
SMALL = duplicates.SMALL_FILE  # up to this size, a file is read in full at once, without parts


def _digest(path, then=None, whole=True):
    return duplicates._digest(str(path), then or os.lstat(path), whole, UNWATCHED,
                              threading.Lock())


def test_hash_consistency(tmp_path):
    (tmp_path / "a.txt").write_text("hello")
    (tmp_path / "b.txt").write_text("hello")
    assert _digest(tmp_path / "a.txt") == _digest(tmp_path / "b.txt") == _md5(b"hello")


def test_hash_different(tmp_path):
    (tmp_path / "a.txt").write_text("hello")
    (tmp_path / "b.txt").write_text("world")
    assert _digest(tmp_path / "a.txt") != _digest(tmp_path / "b.txt")


def test_hash_missing_file(tmp_path):
    (tmp_path / "a.txt").write_text("hello")
    then = os.lstat(tmp_path / "a.txt")
    (tmp_path / "a.txt").unlink()
    with pytest.raises(OSError):
        _digest(tmp_path / "a.txt", then)


def test_detect_name_dupes(tmp_path):
    sub = tmp_path / "sub"
    sub.mkdir()
    (tmp_path / "file.txt").write_text("a")
    (sub / "file.txt").write_text("b")
    files = [str(tmp_path / "file.txt"), str(sub / "file.txt")]
    result = detect_duplicates(files)
    assert result['summary']['name_dupe_groups'] == 1


def test_detect_content_dupes(tmp_path):
    (tmp_path / "a.txt").write_text("same")
    (tmp_path / "b.txt").write_text("same")
    files = [str(tmp_path / "a.txt"), str(tmp_path / "b.txt")]
    result = detect_duplicates(files)
    assert result['summary']['content_dupe_groups'] == 1


def test_no_dupes(tmp_path):
    (tmp_path / "a.txt").write_text("one")
    (tmp_path / "b.txt").write_text("two")
    files = [str(tmp_path / "a.txt"), str(tmp_path / "b.txt")]
    result = detect_duplicates(files)
    assert result['summary']['name_dupe_groups'] == 0
    assert result['summary']['content_dupe_groups'] == 0


# --- Exact copies: only what can tell files apart is read ---

def _write(folder, **contents):
    """folder/<name>.bin with the given bytes, for each name. The paths, in the order given."""
    folder.mkdir(parents=True, exist_ok=True)
    paths = []
    for name, data in contents.items():
        path = folder / f"{name}.bin"
        path.write_bytes(data)
        paths.append(str(path))
    return paths


def _md5(data):
    return hashlib.md5(data).hexdigest()


def _one_byte_changed(data, at):
    return data[:at] + bytes([data[at] ^ 1]) + data[at + 1:]


def _link_or_skip(target, link):
    try:
        os.link(target, link)
    except OSError as e:
        pytest.skip(f"this file system makes no hard links: {e}")


class _Reads:
    """Every file the duplicate finder opens, and how many bytes it reads of each, however it
    reads them: through os.read, or through a file object. Several threads read, so nothing says
    which file is opened first."""

    def __init__(self, monkeypatch):
        self.opened = []
        self.bytes = Counter()
        paths = {}
        real_open, real_read = os.open, os.read

        def os_open(path, *args, **kwargs):
            fd = real_open(path, *args, **kwargs)
            paths[fd] = os.fspath(path)
            self.opened.append(os.fspath(path))
            return fd

        def os_read(fd, n):
            data = real_read(fd, n)
            self.bytes[paths.get(fd)] += len(data)
            return data

        def file_object(fd, *args, **kwargs):
            return _CountedFile(open(fd, *args, **kwargs), self.bytes, paths.get(fd))

        monkeypatch.setattr(duplicates.os, 'open', os_open)
        monkeypatch.setattr(duplicates.os, 'read', os_read)
        monkeypatch.setattr(duplicates, 'open', file_object, raising=False)


class _CountedFile:
    def __init__(self, f, counts, path):
        self._f, self._counts, self._path = f, counts, path

    def read(self, *args):
        data = self._f.read(*args)
        self._counts[self._path] += len(data)
        return data

    def __getattr__(self, name):
        return getattr(self._f, name)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self._f.close()


def test_unique_sizes_are_never_opened(tmp_path, monkeypatch):
    files = _write(tmp_path, one=b"a", two=b"bb", three=b"ccc", same1=b"dddd", same2=b"dddd")
    reads = _Reads(monkeypatch)
    result = detect_duplicates(files)
    assert sorted(reads.opened) == files[3:]
    assert list(result['content_duplicates'].values()) == [files[3:]]
    assert result['summary']['files_checked'] == 5


def test_the_same_size_with_other_content_is_no_copy(tmp_path):
    result = detect_duplicates(_write(tmp_path, a=b"xxxx", b=b"yyyy"))
    assert result['content_duplicates'] == {} and result['files'] == {}
    assert result['summary']['wasted_bytes'] == 0
    assert result['summary']['files_checked'] == 2


def test_an_equal_start_with_another_end_or_middle_is_no_copy(tmp_path, monkeypatch):
    size = SMALL + 3 * PART + 7  # read through its parts, which leave out its middle
    data = random.Random(1).randbytes(size)
    a, end, middle = _write(tmp_path, a=data, end=_one_byte_changed(data, size - 1),
                            middle=_one_byte_changed(data, size // 2))
    reads = _Reads(monkeypatch)
    result = detect_duplicates([a, end, middle])
    assert result['content_duplicates'] == {} and result['unreadable'] == []
    assert reads.bytes[end] <= 2 * PART  # its end differs, so it is not read in full
    assert reads.bytes[a] >= size and reads.bytes[middle] >= size  # their parts match


def test_files_of_one_size_that_differ_at_the_start_are_not_read_in_full(tmp_path, monkeypatch):
    size = 1024 * 1024
    data = random.Random(2).randbytes(size)
    differ = _write(tmp_path / "differ",
                    **{f"f{i}": bytes([data[0] ^ (i + 1)]) + data[1:] for i in range(8)})
    copies = _write(tmp_path / "copies", c1=data, c2=data)
    reads = _Reads(monkeypatch)
    result = detect_duplicates(differ + copies)
    assert list(result['content_duplicates'].values()) == [copies]
    assert [p for p in differ if reads.bytes[p] > 2 * PART] == []  # only their parts are read
    assert [p for p in copies if reads.bytes[p] < size] == []  # their parts match: all is read
    # Hashing every file in full reads 10 MiB here.
    assert sum(reads.bytes.values()) < size * len(differ + copies) / 2


def test_a_copy_is_read_little_more_than_once(tmp_path, monkeypatch):
    # Above SMALL_FILE, a copy is read in full after its parts, which must add little to that.
    files = []
    for size in (SMALL, SMALL + 1, 4 * SMALL):
        data = random.Random(size).randbytes(size)
        files += _write(tmp_path / str(size), a=data, b=data)
    reads = _Reads(monkeypatch)
    result = detect_duplicates(files)
    assert sorted(result['content_duplicates'].values()) == sorted(
        files[i:i + 2] for i in range(0, len(files), 2))
    assert [p for p in files if reads.bytes[p] > 1.1 * os.path.getsize(p)] == []


def test_groups_are_those_of_hashing_every_file_in_full(tmp_path):
    rng = random.Random(6)
    # Sizes read in full at once and sizes read through their parts first, around each edge.
    sizes = [0, 1, 2, 100, PART - 1, PART, PART + 1, 2 * PART, 2 * PART + 1, SMALL - 1, SMALL,
             SMALL + 1, SMALL + 2 * PART, SMALL + 3 * PART + 5]
    originals = {size: [rng.randbytes(size) for _ in range(2)] for size in sizes}
    files = []
    for i in range(150):
        size = rng.choice(sizes)
        data = rng.choice(originals[size])
        if size and rng.random() < 0.5:
            # At the start, in the middle or at the end, and just inside or outside the parts.
            at = rng.choice([0, PART - 1, PART, size // 2, size - PART - 1, size - PART, size - 1])
            data = _one_byte_changed(data, min(max(at, 0), size - 1))
        files += _write(tmp_path / str(i % 7), **{f"f{i}": data})
    by_md5 = {}
    for path in files:
        data = Path(path).read_bytes()
        if data:  # empty files are counted, never grouped
            by_md5.setdefault(_md5(data), set()).add(path)
    expected = {k: v for k, v in by_md5.items() if len(v) > 1}
    empty = sum(1 for path in files if os.path.getsize(path) == 0)
    assert len(expected) > 5 and empty > 1  # the mix has copies, and empty files to leave out

    result = detect_duplicates(files)

    assert {k: set(v) for k, v in result['content_duplicates'].items()} == expected
    assert result['summary']['wasted_bytes'] == sum(
        os.path.getsize(next(iter(v))) * (len(v) - 1) for v in expected.values())
    assert result['summary']['empty_files'] == empty
    assert result['summary']['files_checked'] == len(files)


@pytest.mark.parametrize('platform', ['win32', 'linux'])
def test_a_hard_link_is_one_file(tmp_path, monkeypatch, platform):
    a, copy = _write(tmp_path, a=b"data", copy=b"data")
    link = str(tmp_path / "link.bin")
    _link_or_skip(a, link)
    monkeypatch.setattr(duplicates, 'sys', SimpleNamespace(platform=platform))  # its rule
    result = detect_duplicates([a, link, copy])
    assert list(result['content_duplicates'].values()) == [[a, copy]]
    assert set(result['files']) == {a, copy}
    assert result['summary']['linked_files'] == 1
    assert result['summary']['files_checked'] == 2
    assert result['summary']['wasted_bytes'] == 4  # removing the link would free nothing


@pytest.mark.parametrize('platform, ctime, one_file', [
    ('linux', 'its own', False),  # a copy gets its own ctime
    ('win32', 'its own', False),
    # Windows gives the creation time as the ctime, and robocopy keeps it, but a copy has one
    # name, and two names of one file make st_nlink 2.
    ('win32', 'the same', False),
    # Elsewhere no copy keeps the ctime: this is one file at two paths, as a bind mount shows it.
    ('linux', 'the same', True),
])
def test_a_reused_file_number_does_not_hide_a_copy(tmp_path, monkeypatch, platform, ctime,
                                                    one_file):
    a, = _write(tmp_path, a=b"data")
    time.sleep(0.1)  # so that the copy's ctime differs from the original's on every system
    b = str(tmp_path / "b.bin")
    shutil.copy2(a, b)
    st = os.stat(a)
    os.utime(b, ns=(st.st_atime_ns, st.st_mtime_ns))  # the same modified time, to the nanosecond
    real = duplicates.file_stat

    def one_number(path, **kwargs):
        """file_stat as on a file system that gives both files one number, and, for 'the same',
        that gives the copy the original's ctime, as a copy by robocopy has on Windows."""
        found = real(path, **kwargs)
        if found is None:
            return None
        fields = {k: getattr(found, k) for k in dir(found) if k.startswith('st_')}
        fields['st_ino'] = 7
        if ctime == 'the same':
            fields['st_ctime_ns'] = st.st_ctime_ns
        return SimpleNamespace(**fields)

    monkeypatch.setattr(duplicates, 'file_stat', one_number)
    monkeypatch.setattr(duplicates, 'sys', SimpleNamespace(platform=platform))
    looks = [one_number(p) for p in (a, b)]
    assert len({(s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns) for s in looks}) == 1
    assert [s.st_nlink for s in looks] == [1, 1]
    if ctime == 'its own':
        assert looks[0].st_ctime_ns != looks[1].st_ctime_ns  # only this tells them apart
    result = detect_duplicates([a, b])
    assert list(result['content_duplicates'].values()) == ([] if one_file else [[a, b]])
    assert result['summary']['linked_files'] == (1 if one_file else 0)
    assert result['summary']['files_checked'] == (1 if one_file else 2)


@pytest.mark.parametrize('size, at_open, change', [
    (5000, 1, 'moved away'),
    (5000, 1, 'replaced by a new version'),
    (SMALL + 5000, 1, 'moved away'),  # before its parts are read
    (SMALL + 5000, 2, 'moved away'),  # between its parts and its full read
    (SMALL + 5000, 2, 'replaced by a new version'),
])
def test_another_path_to_a_file_is_compared_when_the_first_cannot_be(
        tmp_path, monkeypatch, size, at_open, change):
    data = random.Random(size).randbytes(size)
    a, copy = _write(tmp_path / "files", a=data, copy=data)
    link = str(tmp_path / "files" / "link.bin")
    _link_or_skip(a, link)
    newer, = _write(tmp_path / "elsewhere", newer=random.Random(size + 1).randbytes(size))
    st = os.stat(a)
    os.utime(newer, ns=(st.st_atime_ns, st.st_mtime_ns + 10**9))  # saved a second later
    opened = Counter()
    real_open = os.open

    def os_open(path, *args, **kwargs):
        opened[path] += 1
        if path == a and opened[a] == at_open:  # after every look, before this read
            if change == 'moved away':
                os.replace(a, str(tmp_path / "elsewhere" / "a.bin"))
            else:
                os.replace(newer, a)
        return real_open(path, *args, **kwargs)

    monkeypatch.setattr(duplicates.os, 'open', os_open)
    result = detect_duplicates([a, link, copy])
    # The link still is the file that was looked at, and a copy of the other.
    assert list(result['content_duplicates'].values()) == [[link, copy]]
    assert result['unreadable'] == [a]
    assert set(result['files']) == {link, copy}
    assert result['summary']['files_checked'] == 2
    assert result['summary']['linked_files'] == 0  # the link was used, so it is not counted
    assert result['summary']['wasted_bytes'] == size


def test_every_path_to_a_file_that_cannot_be_read_is_reported(tmp_path, monkeypatch):
    a, copy = _write(tmp_path, a=b"data", copy=b"data")
    link = str(tmp_path / "link.bin")
    _link_or_skip(a, link)
    real_open = os.open

    def os_open(path, *args, **kwargs):
        if path in (a, link):
            raise PermissionError(13, "in use by another program", path)
        return real_open(path, *args, **kwargs)

    monkeypatch.setattr(duplicates.os, 'open', os_open)
    result = detect_duplicates([a, link, copy])
    assert result['content_duplicates'] == {}
    assert result['unreadable'] == [a, link]
    assert result['summary']['files_checked'] == 1
    assert result['summary']['linked_files'] == 0


def test_what_cannot_be_looked_at_or_read_is_reported(tmp_path, monkeypatch):
    a, b, locked, removed, grown, no_look = _write(
        tmp_path, a=b"data", b=b"data", locked=b"data", removed=b"data", grown=b"data",
        no_look=b"data")
    gone = str(tmp_path / "gone.bin")  # never made
    real_open, real_lstat = os.open, os.lstat

    def os_open(path, *args, **kwargs):
        if path == locked:
            raise PermissionError(13, "in use by another program", path)
        if path == removed:
            os.remove(path)  # gone between the look and the read
        if path == grown:
            with open(path, 'ab') as f:  # written to between the look and the read
                f.write(b"more")
        return real_open(path, *args, **kwargs)

    def os_lstat(path, *args, **kwargs):
        if path == no_look:
            raise PermissionError(13, "access denied", path)
        return real_lstat(path, *args, **kwargs)

    monkeypatch.setattr(duplicates.os, 'open', os_open)
    monkeypatch.setattr(duplicates.os, 'lstat', os_lstat)
    result = detect_duplicates([gone, a, b, locked, removed, grown, no_look])
    assert result['unreadable'] == [gone, no_look, locked, removed, grown]
    assert list(result['content_duplicates'].values()) == [[a, b]]
    assert result['summary']['files_checked'] == 2


@pytest.mark.parametrize('when', ['before its full read', 'while it is read'])
def test_a_file_that_changes_is_not_compared(tmp_path, monkeypatch, when):
    size = SMALL + 3 * PART  # read through its parts first
    data = random.Random(3).randbytes(size)
    other = _one_byte_changed(data, size // 2)  # the same parts as data
    # Before its full read, b becomes a copy of a. While it is read, it stops being one.
    a, b = _write(tmp_path, a=data, b=other if when == 'before its full read' else data)
    before = os.stat(b)
    opened, fds = Counter(), {}
    real_open, real_read = os.open, os.read

    def edit_b():
        with open(b, 'r+b') as f:
            f.write(data if when == 'before its full read' else other)
        os.utime(b, ns=(before.st_atime_ns, before.st_mtime_ns + 10**9))  # saving moves it on

    def os_open(path, *args, **kwargs):
        opened[path] += 1
        if path == b and opened[b] == 2 and when == 'before its full read':
            edit_b()
        fd = real_open(path, *args, **kwargs)
        fds[fd] = (path, opened[path])
        return fd

    def os_read(fd, n):
        data_read = real_read(fd, n)
        if fds.get(fd) == (b, 2) and data_read and when == 'while it is read':
            edit_b()
        return data_read

    monkeypatch.setattr(duplicates.os, 'open', os_open)
    monkeypatch.setattr(duplicates.os, 'read', os_read)
    result = detect_duplicates([a, b])
    assert opened[b] == 2  # its parts, then all of it
    assert result['content_duplicates'] == {}
    assert result['unreadable'] == [b]


def test_empty_files_are_counted_and_never_grouped(tmp_path, monkeypatch):
    files = _write(tmp_path, a=b"", b=b"", c=b"") + _write(tmp_path / "sub", a=b"")
    reads = _Reads(monkeypatch)
    result = detect_duplicates(files)
    assert result['content_duplicates'] == {} and reads.opened == []
    assert result['summary']['empty_files'] == 4
    assert result['summary']['files_checked'] == 4
    # No set of copies, but a set of names can hold empty files.
    assert result['name_duplicates'] == {'a.bin': [files[0], files[3]]}
    assert result['files'] == {
        p: {'size': 0, 'modified': os.stat(p).st_mtime} for p in (files[0], files[3])}


def test_copies_come_with_the_most_space_first(tmp_path):
    small = _write(tmp_path / "s", a=b"x" * 10, b=b"x" * 10, c=b"x" * 10)
    middle = _write(tmp_path / "m", d=b"y" * 100, e=b"y" * 100, f=b"y" * 100, g=b"y" * 100)
    big = _write(tmp_path / "b", h=b"z" * 1000, i=b"z" * 1000)
    # 40 bytes of extra copies, before the 30 of two, though they are smaller files, with fewer
    # bytes in all. So neither the size of a file nor that of a set decides.
    many = _write(tmp_path / "p", **{f"p{i}": b"p" * 10 for i in range(5)})
    two = _write(tmp_path / "q", q0=b"q" * 30, q1=b"q" * 30)
    named = _write(tmp_path / "n", a=b"other")  # the name of s/a.bin, other content
    result = detect_duplicates(small + two + many + middle + big + named)
    assert list(result['content_duplicates'].items()) == [
        (_md5(b"z" * 1000), big), (_md5(b"y" * 100), middle), (_md5(b"p" * 10), many),
        (_md5(b"q" * 30), two), (_md5(b"x" * 10), small)]
    assert result['summary']['wasted_bytes'] == 1000 + 300 + 40 + 30 + 20
    assert result['name_duplicates'] == {'a.bin': [small[0], named[0]]}
    # Every path in a group, and only those, with its size and modified time.
    assert result['files'] == {
        p: {'size': os.path.getsize(p), 'modified': os.stat(p).st_mtime}
        for p in small + two + many + middle + big + named}


def test_the_api_gives_sizes_and_what_could_not_be_compared(tmp_path, monkeypatch):
    src = tmp_path / "src"
    _write(src, a=b"same", b=b"same", locked=b"same", alone=b"a size of its own", e1=b"",
           e2=b"")
    (src / ".hidden").write_bytes(b"same")  # the scan leaves it alone, so it is not compared
    found = os.path.realpath(src)
    a, b, locked = (os.path.join(found, f"{name}.bin") for name in ("a", "b", "locked"))
    real_open = os.open

    def os_open(path, *args, **kwargs):
        if path == locked:
            raise PermissionError(13, "in use by another program", path)
        return real_open(path, *args, **kwargs)

    monkeypatch.setattr(duplicates.os, 'open', os_open)
    r = api_client().post('/api/duplicates', json={'folder': str(src)})
    assert r.status_code == 200, r.text
    body = r.json()
    assert {k: sorted(v) for k, v in body['content_duplicates'].items()} == {_md5(b"same"): [a, b]}
    assert body['files'] == {p: {'size': 4, 'modified': os.stat(p).st_mtime} for p in (a, b)}
    assert body['unreadable'] == [locked]
    assert body['summary'] == {
        'name_dupe_files': 0, 'name_dupe_groups': 0, 'content_dupe_files': 2,
        'content_dupe_groups': 1, 'files_checked': 5, 'wasted_bytes': 4, 'empty_files': 2,
        'linked_files': 0}
    assert body['name_duplicates'] == {}
    assert body['left_alone']['counts'] == {'hidden': 1}


def test_the_api_lists_the_copies_with_the_most_space_first(tmp_path):
    src = tmp_path / "src"
    # Extra copies of 200, 40 and 30 bytes. By the size of a file, the bytes of a set or the
    # number of copies, or as listed by name, the order would be another.
    _write(src, a1=b"q" * 30, a2=b"q" * 30, **{f"b{i}": b"p" * 10 for i in range(5)},
           c1=b"r" * 100, c2=b"r" * 100, c3=b"r" * 100)
    r = api_client().post('/api/duplicates', json={'folder': str(src)})
    assert r.status_code == 200, r.text
    assert list(r.json()['content_duplicates']) == [
        _md5(b"r" * 100), _md5(b"p" * 10), _md5(b"q" * 30)]
