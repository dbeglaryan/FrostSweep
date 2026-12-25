"""How a plan finds the copies it leaves behind: the same ones as by comparing every file with
every other, but with little reading, several files at a time, and with Stop.

Everything happens under tmp_path, with invented files.
"""
import os
import random
import shutil
import threading
import time
from collections import Counter

import pytest

from core import duplicates, journal, organizer, safety, scanner
from core.jobs import Job, Stopped, Watch
from tests.test_leave_alone import make_link

SKIP = organizer.SKIP_IDENTICAL


def put(path, data=b'x'):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return str(path)


def rules(out):
    """Three folders, the first for two types, so that copies can have other names and types."""
    return {'documents': ['.pdf', '.txt', '.srt'], 'documents_location': str(out / 'docs'),
            'media': ['.mkv', '.jpg', '.heic', '.mov'], 'media_location': str(out / 'media'),
            'other_files': [], 'other_files_location': str(out / 'other')}


def plan_of(src, out, job=duplicates.UNWATCHED, strategy=SKIP):
    found = scanner.scan_folder(str(src), True, keep_listings=True)
    kept = organizer.plan_families(found.files, (), str(src), found.folder_id, found.listings)
    return organizer.build_plan(found.files, rules(out), [], strategy, folder=str(src),
                                folder_id=found.folder_id, families=kept, job=job)


def readers():
    return [t.name for t in threading.enumerate() if t.name.startswith('compare')]


def copies(plan):
    return {os.path.basename(s.source): os.path.basename(s.match) for s in plan.skipped
            if s.code == 'identical'}


@pytest.fixture()
def opened(monkeypatch):
    """The path of each file that is opened to be compared, once for each time."""
    paths = []
    real = os.open

    def os_open(path, *args, **kwargs):
        paths.append(os.fspath(path))
        return real(path, *args, **kwargs)
    monkeypatch.setattr(duplicates.os, 'open', os_open)
    return paths


# --- The same plan as by comparing every file with every other ---

def plain_plan(src, out):
    """The plan by the words of the README and nothing else: each file in turn is compared, byte
    by byte, with all that its folder holds by then. Slow, and with no name that is hard."""
    config = rules(out)
    found = scanner.scan_folder(str(src), True, keep_listings=True)
    kept = organizer.plan_families(found.files, (), str(src), found.folder_id, found.listings)
    groups = kept.groups()
    followers = {f for fs in groups.values() for f in fs}
    holds, taken, target_of = {}, {}, {}
    items, rows = [], []

    def content(path):
        with open(path, 'rb') as f:
            return f.read()

    def number(name, n):
        stem, suffix = os.path.splitext(name)
        return f'{stem}_{n}{suffix}' if n else name

    for lead in organizer._originals_first(found.files):
        if lead in followers:
            continue
        members = [lead, *groups.get(lead, ())]
        suffix = os.path.splitext(lead)[1].lower()
        folder = next(config[f'{c}_location'] for c in ('documents', 'media') if suffix in config[c])
        if folder not in holds:
            try:
                with os.scandir(folder) as entries:
                    holds[folder] = [e.path for e in sorted(entries, key=lambda e: e.name)]
            except FileNotFoundError:
                holds[folder] = []
            taken[folder] = {os.path.basename(p).lower() for p in holds[folder]}
        if os.path.dirname(lead) == folder:
            rows += [(m, 'in_place', None) for m in members]
            continue
        own = content(lead)
        match = next((c for c in holds[folder] if own and content(c) == own), None)
        if match is not None:
            says = organizer.IDENTICAL_MOVES if match in target_of else 'Identical copy'
            rows.append((lead, says, target_of.get(match, match)))
            rows += [(m, 'family', None) for m in members[1:]]
            continue
        names = [os.path.basename(m) for m in members]
        n = 0
        while any(number(name, n).lower() in taken[folder] for name in names):
            n += 1
        for m, name in zip(members, names):
            taken[folder].add(number(name, n).lower())
            holds[folder].append(m)
            target_of[m] = os.path.join(folder, number(name, n))
            items.append((m, target_of[m], members[0] if len(members) > 1 else None))
    return items, rows


def random_folder(rng, src, out):
    """Files of few sizes, so that many share one, and many copies. Some are in their folder."""
    bodies = [b'']
    for size in (1, 5, 5, 40):  # read in full at once
        bodies += [rng.randbytes(size) for _ in range(3)]
    for size in (70, 200, 900):  # read through their parts first, and the biggest one at a time
        body = rng.randbytes(size)
        for at in (None, 0, size // 2, size // 2 + 1, size - 1):  # the middle is in no part
            changed = bytearray(body)
            if at is not None:
                changed[at] ^= 1
            bodies.append(bytes(changed))
    one_size = rng.random() < 0.3
    if one_size:
        bodies = [b for b in bodies if len(b) == 200] + [rng.randbytes(200) for _ in range(4)]
    folders = [src, src / 'a', src / 'b' / 'c', out / 'docs', out / 'media']
    for folder in folders:
        for n in range(rng.randrange(14)):
            stem = rng.choice(['x', 'y', 'x (1)', 'y - Copy', 'z copy 2', f'n{n}', 'z'])
            suffix = rng.choice(['.pdf', '.txt', '.jpg', '.PDF'])
            put(folder / (stem + suffix), rng.choice(bodies))
        if rng.random() < 0.6:  # kept together: a film with its subtitles, a photo and its video
            stem = rng.choice(['film', 'IMG_1'])
            for suffix in ('.mkv', '.srt') if stem == 'film' else ('.HEIC', '.MOV'):
                put(folder / (stem + suffix), rng.choice(bodies))


@pytest.mark.parametrize('seed', range(40))
def test_the_plan_is_that_of_comparing_every_file_with_every_other(tmp_path, monkeypatch, seed):
    # Small enough that a folder of small files goes through every way of reading one.
    for name, value in {'SMALL_FILE': 64, 'PART_SIZE': 16, 'LARGE_FILE': 500, '_CHUNK': 32}.items():
        monkeypatch.setattr(duplicates, name, value)
    # With few readers, it stops early among the files that are already there.
    monkeypatch.setattr(duplicates, 'READERS', (1, 2, 8)[seed % 3])
    rng = random.Random(seed)
    src = tmp_path / 'src'
    out = src / 'sorted' if seed % 2 else tmp_path / 'out'  # also inside the folder being sorted
    random_folder(rng, src, out)
    job = Listening()
    plan = plan_of(src, out, job)
    counts = [current for current, _ in job.seen]
    assert counts == sorted(counts) and all(1 <= current <= total for current, total in job.seen)
    items, rows = plain_plan(src, out)
    assert [(i.source, i.target, i.unit.family if i.unit else None) for i in plan.items] == items
    assert [(s.source, {'identical': s.reason}.get(s.code, s.code), s.match)
            for s in plan.skipped] == rows


def test_the_random_folders_hold_what_makes_a_plan_hard(tmp_path):
    """The test above proves little if its folders have no copies of each kind."""
    kinds = Counter()
    for seed in range(40):
        src = tmp_path / str(seed) / 'src'
        out = src / 'sorted' if seed % 2 else tmp_path / str(seed) / 'out'
        random_folder(random.Random(seed), src, out)
        items, rows = plain_plan(src, out)
        kinds.update(says for _, says, _ in rows)
        kinds['together'] += sum(1 for *_, family in items if family)
    assert min(kinds[k] for k in ('Identical copy', organizer.IDENTICAL_MOVES, 'family',
                                  'in_place', 'together')) >= 10, kinds


# --- Little work ---

class CountedMd5(str):
    """An md5 that counts how often it is compared with another."""
    compared = 0
    __hash__ = str.__hash__

    def __eq__(self, other):
        CountedMd5.compared += 1
        return str.__eq__(self, other)


def test_the_work_grows_with_the_files_and_not_with_their_square(tmp_path, monkeypatch, opened):
    """Of files of one size, each is opened once, and its md5 is looked up, not searched for."""
    real = duplicates._digest
    monkeypatch.setattr(duplicates, '_digest', lambda *args: CountedMd5(real(*args)))
    for n in (100, 400):
        src = tmp_path / str(n)
        for i in range(n):
            put(src / f'{i:04}.jpg', b'%06d' % (i // 2))  # each has one copy
        CountedMd5.compared = 0
        opened.clear()
        plan = plan_of(src, tmp_path / 'out')
        assert (len(plan.items), len(copies(plan))) == (n // 2, n // 2)
        assert len(opened) == n
        assert n / 2 <= CountedMd5.compared <= 8 * n


class NeverSearched(list):
    def __contains__(self, item):
        raise AssertionError('a list is searched for each item')


def test_undo_does_not_search_a_list_for_each_file(tmp_path):
    src, runs = tmp_path / 'src', str(tmp_path / 'runs')
    files = [put(src / f'{n}.pdf', b'%d' % n) for n in range(6)]
    plan = plan_of(src, tmp_path / 'out')
    organizer.execute_plan(plan, journal_dir=runs, folder=str(src))
    [run] = journal.load_all(runs)
    assert organizer.undo_run(run, only=NeverSearched([0, 1]))['success'] == 2
    journal.settle(run, [run], NeverSearched([0, 1]))
    assert organizer.undo_run(run)['success'] == 4
    assert all(map(os.path.exists, files))


def test_only_files_that_can_have_a_copy_where_they_go_are_opened(tmp_path, opened):
    src, out = tmp_path / 'src', tmp_path / 'out'
    put(src / 'alone.pdf', b'a size of its own')
    put(src / 'a.pdf', b'four')
    put(src / 'a.jpg', b'four')  # goes to another folder
    put(src / 'empty1.pdf', b'')
    put(src / 'empty2.pdf', b'')
    put(src / 'film.mkv', b'1' * 10)
    put(src / 'film.srt', b'2' * 11)  # only what leads is compared, and nothing leads with 11
    put(out / 'media' / 'other.srt', b'2' * 11)
    put(out / 'media' / 'other.mkv', b'1' * 12)
    assert len(plan_of(src, out).items) == 7
    assert opened == []
    there = put(out / 'docs' / 'there.pdf', b'four')
    assert copies(plan_of(src, out)) == {'a.pdf': 'there.pdf'}
    assert sorted(opened) == sorted([str(src / 'a.pdf'), there])


def test_a_big_file_is_read_in_full_only_when_its_start_and_end_match(tmp_path, monkeypatch):
    size = duplicates.SMALL_FILE + 50_000
    body = random.Random(1).randbytes(size)
    src = tmp_path / 'src'
    for name, data in {
        'a': body, 'b': body, 'middle': body[:size // 2] + b'!' + body[size // 2 + 1:],
        'start': b'!' + body[1:], 'end': body[:-1] + b'!',
    }.items():
        put(src / f'{name}.pdf', data)
    in_full = []
    real = duplicates._digest
    monkeypatch.setattr(duplicates, '_digest', lambda path, then, whole, *rest: (
        in_full.append(os.path.basename(path)) if whole else None,
        real(path, then, whole, *rest))[1])
    assert copies(plan_of(src, tmp_path / 'out')) == {'b.pdf': 'a.pdf'}
    assert sorted(in_full) == ['a.pdf', 'b.pdf', 'middle.pdf']


def test_a_full_destination_is_read_only_up_to_the_first_copy(tmp_path, monkeypatch, opened):
    monkeypatch.setattr(duplicates, 'READERS', 2)
    src, out = tmp_path / 'src', tmp_path / 'out'
    for i in range(200):
        put(out / 'docs' / f'{i:03}.pdf', b'%06d' % (i // 2))
    put(src / 'new.pdf', b'%06d' % 0)
    assert copies(plan_of(src, out)) == {'new.pdf': '000.pdf'}
    assert len(opened) <= 1 + 2 * duplicates.READERS
    # Of several files, the last to meet its copy decides, and the first copy is still named.
    put(src / 'other.pdf', b'%06d' % 20)
    opened.clear()
    assert copies(plan_of(src, out)) == {'new.pdf': '000.pdf', 'other.pdf': '040.pdf'}
    assert 2 + 41 <= len(opened) <= 2 + 41 + 2 * duplicates.READERS
    # A file with no copy there has to be compared with them all.
    put(src / 'none.pdf', b'unlike')
    opened.clear()
    assert len(plan_of(src, out).items) == 1
    assert len(opened) == 3 + 200


@pytest.mark.parametrize('large', [False, True])
def test_big_files_already_there_are_read_only_up_to_the_first_copy(
        tmp_path, monkeypatch, opened, large):
    for name, value in {'SMALL_FILE': 64, 'PART_SIZE': 16, 'READERS': 3,
                        'LARGE_FILE': 100 if large else 1000}.items():
        monkeypatch.setattr(duplicates, name, value)
    src, out = tmp_path / 'src', tmp_path / 'out'
    body = random.Random(5).randbytes(200)
    middle = body[:100] + bytes([body[100] ^ 1]) + body[101:]  # the same start and end
    for i in range(100):
        put(out / 'docs' / f'{i:03}.pdf', b'%016d' % i + body[16:] if i < 3 else
            middle if i == 3 else body)
    put(src / 'new.pdf', body)
    in_full = []
    real = duplicates._digest
    monkeypatch.setattr(duplicates, '_digest', lambda path, then, whole, *rest: (
        in_full.append(os.path.basename(path)) if whole else None,
        real(path, then, whole, *rest))[1])
    assert copies(plan_of(src, out)) == {'new.pdf': '004.pdf'}
    assert in_full[0] == 'new.pdf' and {'003.pdf', '004.pdf'} <= set(in_full)
    assert len(in_full) <= 3 + (0 if large else duplicates.READERS)
    assert len(opened) - len(in_full) <= 1 + 5 + 4 * duplicates.READERS


def test_no_copy_is_looked_for_of_a_file_that_goes_with_another(tmp_path, monkeypatch, opened):
    monkeypatch.setattr(duplicates, 'READERS', 1)
    src, out = tmp_path / 'src', tmp_path / 'out'
    for i in range(50):
        put(out / 'media' / f'{i:02}.jpg', b'%04d' % i)
    put(src / 'a.jpg', b'0000')
    put(src / 'film.mkv', b'0001')
    put(src / 'film.srt', b'none')  # it stays or goes with the film, whatever is there
    assert copies(plan_of(src, out)) == {'a.jpg': '00.jpg', 'film.mkv': '01.jpg'}
    assert len(opened) <= 3 + 2 + 2


# --- Several at a time ---

def test_several_files_are_read_at_a_time_and_never_more(tmp_path, monkeypatch):
    src = tmp_path / 'src'
    for i in range(5 * duplicates.READERS):
        put(src / f'{i}.pdf', b'%04d' % i)
    together = threading.Barrier(duplicates.READERS)
    lock, now, most = threading.Lock(), [], []
    real = duplicates._digest

    def digest(*args):
        with lock:
            now.append(1)
            most.append(len(now))
        together.wait(30)  # breaks unless so many files are read at a time
        with lock:
            now.pop()
        return real(*args)
    monkeypatch.setattr(duplicates, '_digest', digest)
    assert len(plan_of(src, tmp_path / 'out').items) == 5 * duplicates.READERS
    assert max(most) == duplicates.READERS
    assert readers() == []


def test_only_a_few_files_wait_for_a_slow_one(tmp_path, monkeypatch):
    """So the memory does not grow with the files, and the count is never far behind."""
    many = 200
    src = tmp_path / 'src'
    for i in range(many):
        put(src / f'{i:03}.pdf', b'%04d' % i)
    read, go = [], threading.Event()
    real = duplicates._digest

    def digest(path, *args):
        if path.endswith('000.pdf'):  # the first one, as folders are read by name
            assert go.wait(30)
        read.append(path)
        return real(path, *args)
    monkeypatch.setattr(duplicates, '_digest', digest)
    job = Job('preview')
    thread = threading.Thread(target=plan_of, args=(src, tmp_path / 'out', job))
    thread.start()
    try:
        deadline = time.monotonic() + 30
        while len(read) < 2 * duplicates.READERS - 1:
            assert time.monotonic() < deadline
            time.sleep(0.01)
        time.sleep(0.2)
        assert len(read) == 2 * duplicates.READERS - 1
        status = job.status()
        assert (status['current'], status['total']) == (1, many)  # compared 0 of 200 so far
        assert status['file'].endswith('000.pdf')
    finally:  # so that a failure here leaves no thread for the tests after it
        go.set()
        thread.join(30)
    assert len(read) == many


def test_long_files_are_read_one_after_the_other(tmp_path, monkeypatch):
    """A spinning disk would jump between two of them all the time."""
    monkeypatch.setattr(duplicates, 'LARGE_FILE', duplicates.SMALL_FILE)
    body = random.Random(2).randbytes(duplicates.SMALL_FILE + duplicates._CHUNK * 2)
    src = tmp_path / 'src'
    for i in range(6):
        put(src / f'{i}.pdf', body)
    order = []
    real = os.read

    def read(fd, n):
        if n > duplicates.PART_SIZE:
            order.append(threading.get_ident())
            time.sleep(0.002)  # time for another thread to come between
        return real(fd, n)
    monkeypatch.setattr(duplicates.os, 'read', read)
    plan = plan_of(src, tmp_path / 'out')
    assert len(copies(plan)) == 5
    pieces = len(order) // 6
    assert pieces >= 3
    assert all(len(set(order[at:at + pieces])) == 1 for at in range(0, len(order), pieces))


def test_the_plan_is_the_same_whatever_order_the_system_lists_a_folder_in(tmp_path, monkeypatch):
    """NTFS lists a folder by name. The drives of Linux and macOS do not."""
    src, out = tmp_path / 'src', tmp_path / 'out'
    for name in 'abcdef':
        put(src / f'{name}.pdf', b'one' if name in 'bdf' else name.encode())
        put(out / 'docs' / f'there {name}.pdf', b'a')
    expected = plan_of(src, out)
    real = os.scandir

    class Backwards:
        def __init__(self, path):
            with real(path) as entries:
                self.entries = sorted(entries, key=lambda e: e.name, reverse=True)

        def __enter__(self):
            return iter(self.entries)

        def __exit__(self, *exc):
            return None
    monkeypatch.setattr(os, 'scandir', Backwards)
    plan = plan_of(src, out)
    assert (plan.items, plan.skipped) == (expected.items, expected.skipped)
    assert copies(plan) == {'a.pdf': 'there a.pdf', 'd.pdf': 'b.pdf', 'f.pdf': 'b.pdf'}


# --- Progress and Stop ---

class Listening(Watch):
    def __init__(self):
        self.seen = []

    def at(self, current, total, file):
        self.seen.append((current, total))


def test_the_count_goes_up_to_the_files_that_are_compared(tmp_path):
    src, out = tmp_path / 'src', tmp_path / 'out'
    big = random.Random(3).randbytes(duplicates.SMALL_FILE + 9)
    for name, data in {'a': b'one', 'b': b'one', 'c': b'two', 'alone': b'other size', 'big1': big,
                       'big2': big, 'big3': b'!' + big[1:]}.items():
        put(src / f'{name}.pdf', data)
    put(out / 'docs' / 'there.txt', b'two')
    job = Listening()
    plan_of(src, out, job)
    counts = [current for current, _ in job.seen]
    assert {total for _, total in job.seen} == {7}  # a, b, c, there and the big ones
    assert counts == sorted(counts) and (counts[0], counts[-1]) == (1, 7)
    job = Listening()
    plan_of(src, out, job, organizer.RENAME)  # compares nothing
    assert job.seen == []


def test_stop_ends_it_at_once_also_in_large_files_and_leaves_no_thread(tmp_path, monkeypatch):
    src = tmp_path / 'src'
    # Read to their end, piece by piece as slowly as here, these take minutes.
    body = bytes(30 * duplicates._CHUNK)
    monkeypatch.setattr(duplicates, 'LARGE_FILE', len(body))  # so that all are read together
    for i in range(12):
        put(src / f'{i}.pdf', body)
    job, whole = Job('preview'), threading.Event()
    real = os.read

    def read(fd, n):
        if n == duplicates._CHUNK:
            whole.set()
            time.sleep(0.2)
        return real(fd, n)
    monkeypatch.setattr(duplicates.os, 'read', read)
    ended = []

    def plan():
        try:
            plan_of(src, tmp_path / 'out', job)
        except Stopped:
            ended.append(time.monotonic())
    thread = threading.Thread(target=plan)
    thread.start()
    assert whole.wait(30)
    assert len(readers()) > 1
    began = time.monotonic()
    job.stop()
    thread.join(30)
    assert ended and ended[0] - began < 1
    assert readers() == []


def test_stop_does_not_wait_for_a_look_at_every_file_already_there(tmp_path, monkeypatch):
    src, out = tmp_path / 'src', tmp_path / 'out'
    for i in range(300):
        put(out / 'docs' / f'{i:03}.pdf', b'%04d' % i)
    put(src / 'new.pdf', b'none')
    job, looks = Job('preview'), []
    real = safety.file_stat

    def file_stat(path, **kwargs):
        if os.path.dirname(path) == str(out / 'docs'):
            looks.append(path)
            job.stop()
        return real(path, **kwargs)
    monkeypatch.setattr(safety, 'file_stat', file_stat)
    monkeypatch.setattr(duplicates, 'file_stat', file_stat)
    with pytest.raises(Stopped):
        plan_of(src, out, job)
    # Each thread ends the file in its hands, which is looked at up to three times.
    assert 0 < len(looks) <= 3 * duplicates.READERS
    assert readers() == []


def test_stop_does_not_wait_for_the_sizes_of_every_file_already_there(tmp_path, monkeypatch):
    for i in range(50):
        put(tmp_path / f'{i}.pdf', b'four')
    job, looks = Job('preview'), []
    real = safety.file_skip_reason
    monkeypatch.setattr(safety, 'file_skip_reason', lambda *args: (
        looks.append(1), job.stop(), real(*args))[-1])
    with pytest.raises(Stopped):
        organizer._Destination(str(tmp_path)).files_of_size(4, job)
    assert len(looks) == 1


def test_an_error_leaves_no_thread_either(tmp_path, monkeypatch):
    src = tmp_path / 'src'
    for i in range(50):
        put(src / f'{i}.pdf', b'%04d' % i)
    read = []

    def digest(*args):
        read.append(1)
        raise MemoryError()
    monkeypatch.setattr(duplicates, '_digest', digest)
    with pytest.raises(MemoryError):
        plan_of(src, tmp_path / 'out')
    assert readers() == []
    assert len(read) <= 2 * duplicates.READERS  # the others are not read any more


# --- What changes between the look at a file and its read ---

def before_the_reads(monkeypatch, change):
    """change happens once every file was looked at, before the first is opened."""
    real = duplicates.compare

    def compare(*args):
        change()
        return real(*args)
    monkeypatch.setattr(duplicates, 'compare', compare)


def test_a_file_that_changes_before_it_is_read_is_no_copy(tmp_path, monkeypatch):
    src, out = tmp_path / 'src', tmp_path / 'out'
    put(out / 'docs' / 'there.pdf', b'same')
    put(src / 'a.pdf', b'same')
    late = src / 'b.pdf'
    put(late, b'else')

    def change():
        st = os.stat(late)
        late.write_bytes(b'same')
        os.utime(late, ns=(st.st_atime_ns, st.st_mtime_ns + 10**9))
    before_the_reads(monkeypatch, change)
    plan = plan_of(src, out)
    assert copies(plan) == {'a.pdf': 'there.pdf'}
    # The run looks at it again, and leaves it where it is.
    assert [os.path.basename(i.source) for i in plan.items] == ['b.pdf']
    assert organizer._why_not_now(plan.items[0]) == 'changed'


@pytest.mark.parametrize('where', ['in the folder being sorted', 'at the destination'])
def test_nothing_is_read_through_a_link_that_took_a_folders_place(
        tmp_path, monkeypatch, opened, where):
    src = tmp_path / 'src'
    out = src / 'sorted'
    put(src / 'sub' / 'a.pdf', b'same')
    put(src / 'b.pdf', b'same')
    put(out / 'docs' / 'there.pdf', b'same')
    swapped = src / 'sub' if where == 'in the folder being sorted' else out / 'docs'

    def change():
        elsewhere = tmp_path / 'elsewhere'
        shutil.move(swapped, elsewhere)  # the very same files, but behind a link
        make_link(swapped, elsewhere)
        opened.clear()
    before_the_reads(monkeypatch, change)
    found = copies(plan_of(src, out))
    assert [p for p in opened if p.startswith(str(swapped) + os.sep)] == []
    assert found == ({'b.pdf': 'there.pdf'} if swapped.name == 'sub' else {'a.pdf': 'b.pdf'})


def test_a_file_that_became_cloud_only_is_not_opened(tmp_path, monkeypatch, opened):
    """Reading it would download it."""
    src, out = tmp_path / 'src', tmp_path / 'out'
    for name in ('a', 'b', 'cloud'):
        put(src / f'{name}.pdf', b'same')
    number = os.lstat(src / 'cloud.pdf').st_ino
    before_the_reads(monkeypatch, lambda: monkeypatch.setattr(
        safety, 'is_cloud_only', lambda st: st.st_ino == number))
    plan = plan_of(src, out)
    assert copies(plan) == {'b.pdf': 'a.pdf'}
    assert len(plan.items) == 2
    assert sorted(map(os.path.basename, opened)) == ['a.pdf', 'b.pdf']


def test_a_file_that_cannot_be_read_is_planned_as_no_copy(tmp_path, monkeypatch):
    src = tmp_path / 'src'
    for name in 'abc':
        put(src / f'{name}.pdf', b'same')
    real = os.open

    def os_open(path, *args, **kwargs):
        if os.fspath(path).endswith('a.pdf'):
            raise PermissionError(13, 'in use by another program', path)
        return real(path, *args, **kwargs)
    monkeypatch.setattr(duplicates.os, 'open', os_open)
    plan = plan_of(src, tmp_path / 'out')
    assert copies(plan) == {'c.pdf': 'b.pdf'}
    assert [os.path.basename(i.source) for i in plan.items] == ['a.pdf', 'b.pdf']


def test_a_file_already_there_that_cannot_be_read_does_not_hide_the_next(tmp_path, monkeypatch):
    src, out = tmp_path / 'src', tmp_path / 'out'
    for name in ('1', '2'):
        put(out / 'docs' / f'{name}.pdf', b'same')
    put(src / 'a.pdf', b'same')
    real = os.open

    def os_open(path, *args, **kwargs):
        if os.fspath(path).endswith('1.pdf'):
            raise PermissionError(13, 'in use by another program', path)
        return real(path, *args, **kwargs)
    monkeypatch.setattr(duplicates.os, 'open', os_open)
    assert copies(plan_of(src, out)) == {'a.pdf': '2.pdf'}


def test_unreadable_files_keep_their_order_in_the_reply(tmp_path, monkeypatch):
    """The threads end in any order. The reply of the search for copies does not."""
    paths = [put(tmp_path / f'{i:02}', b'same') for i in range(30)]
    slow = random.Random(4)

    def digest(path, *args):
        time.sleep(slow.random() / 200)
        raise PermissionError(13, 'in use by another program', path)
    monkeypatch.setattr(duplicates, '_digest', digest)
    assert duplicates.detect_duplicates(paths)['unreadable'] == paths
