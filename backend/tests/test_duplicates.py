"""Tests for duplicate detection."""
import hashlib
import os
import random
import shutil
import time
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import main as app_module
from core import duplicates
from core.duplicates import file_hash, detect_duplicates

PART = duplicates.PART_SIZE


def test_hash_consistency(tmp_path):
    (tmp_path / "a.txt").write_text("hello")
    (tmp_path / "b.txt").write_text("hello")
    h1 = file_hash(str(tmp_path / "a.txt"))
    h2 = file_hash(str(tmp_path / "b.txt"))
    assert h1 == h2
    assert h1 is not None


def test_hash_different(tmp_path):
    (tmp_path / "a.txt").write_text("hello")
    (tmp_path / "b.txt").write_text("world")
    assert file_hash(str(tmp_path / "a.txt")) != file_hash(str(tmp_path / "b.txt"))


def test_hash_missing_file():
    assert file_hash("/nonexistent/file.txt") is None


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


class _Reads:
    """Every file the duplicate finder opens, and how many bytes it reads of each, however it
    reads them: through os.read, or through a file object as file_hash does."""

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
    assert reads.opened == files[3:]
    assert list(result['content_duplicates'].values()) == [files[3:]]
    assert result['summary']['files_checked'] == 5


def test_the_same_size_with_other_content_is_no_copy(tmp_path):
    result = detect_duplicates(_write(tmp_path, a=b"xxxx", b=b"yyyy"))
    assert result['content_duplicates'] == {} and result['files'] == {}
    assert result['summary']['wasted_bytes'] == 0
    assert result['summary']['files_checked'] == 2


def test_an_equal_start_with_another_end_or_middle_is_no_copy(tmp_path, monkeypatch):
    size = 3 * PART + 7  # more than both parts together, so it has a middle that they leave out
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


def test_groups_are_those_of_hashing_every_file_in_full(tmp_path):
    rng = random.Random(6)
    sizes = [0, 1, 2, 100, PART - 1, PART, PART + 1, 2 * PART, 2 * PART + 1, 3 * PART + 5]
    originals = {size: [rng.randbytes(size) for _ in range(2)] for size in sizes}
    files = []
    for i in range(150):
        size = rng.choice(sizes)
        data = rng.choice(originals[size])
        if size and rng.random() < 0.5:
            data = _one_byte_changed(data, rng.choice([0, size // 2, size - 1]))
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


def test_a_hard_link_is_one_file(tmp_path):
    a, copy = _write(tmp_path, a=b"data", copy=b"data")
    link = str(tmp_path / "link.bin")
    try:
        os.link(a, link)
    except OSError as e:
        pytest.skip(f"this file system makes no hard links: {e}")
    result = detect_duplicates([a, link, copy])
    assert list(result['content_duplicates'].values()) == [[a, copy]]
    assert set(result['files']) == {a, copy}
    assert result['summary']['linked_files'] == 1
    assert result['summary']['files_checked'] == 2
    assert result['summary']['wasted_bytes'] == 4  # removing the link would free nothing


def test_a_reused_file_number_does_not_hide_a_copy(tmp_path, monkeypatch):
    a, = _write(tmp_path, a=b"data")
    time.sleep(0.1)  # so that the copy's ctime differs from the original's on every system
    b = str(tmp_path / "b.bin")
    shutil.copy2(a, b)
    st = os.stat(a)
    os.utime(b, ns=(st.st_atime_ns, st.st_mtime_ns))  # the same modified time, to the nanosecond
    real = duplicates.file_stat

    def one_number(path, **kwargs):
        """file_stat as on a file system that gives both files one number."""
        found = real(path, **kwargs)
        if found is None:
            return None
        fields = {k: getattr(found, k) for k in dir(found) if k.startswith('st_')}
        return SimpleNamespace(**{**fields, 'st_ino': 7})

    monkeypatch.setattr(duplicates, 'file_stat', one_number)
    looks = [one_number(p) for p in (a, b)]
    assert len({(s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns) for s in looks}) == 1
    assert looks[0].st_ctime_ns != looks[1].st_ctime_ns  # only this tells them apart
    result = detect_duplicates([a, b])
    assert list(result['content_duplicates'].values()) == [[a, b]]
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
    size = 3 * PART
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
    files = _write(tmp_path, a=b"", b=b"", c=b"")
    reads = _Reads(monkeypatch)
    result = detect_duplicates(files)
    assert result['content_duplicates'] == {} and reads.opened == []
    assert result['summary']['empty_files'] == 3
    assert result['summary']['files_checked'] == 3


def test_copies_come_with_the_most_space_first(tmp_path):
    small = _write(tmp_path / "s", a=b"x" * 10, b=b"x" * 10, c=b"x" * 10)
    middle = _write(tmp_path / "m", d=b"y" * 100, e=b"y" * 100, f=b"y" * 100, g=b"y" * 100)
    big = _write(tmp_path / "b", h=b"z" * 1000, i=b"z" * 1000)
    named = _write(tmp_path / "n", a=b"other")  # the name of s/a.bin, other content
    result = detect_duplicates(small + middle + big + named)
    assert list(result['content_duplicates'].items()) == [
        (_md5(b"z" * 1000), big), (_md5(b"y" * 100), middle), (_md5(b"x" * 10), small)]
    assert result['summary']['wasted_bytes'] == 1000 + 300 + 20
    assert result['name_duplicates'] == {'a.bin': [small[0], named[0]]}
    # Every path in a group, and only those, with its size and modified time.
    assert result['files'] == {
        p: {'size': os.path.getsize(p), 'modified': os.stat(p).st_mtime}
        for p in small + middle + big + named}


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
    r = TestClient(app_module.app).post('/api/duplicates', json={'folder': str(src)})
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
