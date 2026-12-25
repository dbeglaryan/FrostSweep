"""safe_move, the undo journal and recovery, below the API."""
import errno
import io
import os
import stat
import subprocess
import sys
import threading

import pytest

from core import journal, mover
from core.organizer import build_plan, execute_plan, organize_files, undo_run

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


@pytest.fixture(params=[False, True], ids=["rename-refuses", "claim-then-replace"])
def primitive(request, monkeypatch):
    """Run on both move styles. The POSIX one also works on Windows; the reverse is not true."""
    if os.name != 'nt' and not request.param:
        pytest.skip("POSIX rename replaces its target")
    monkeypatch.setattr(mover, 'CLAIMS_NAMES', request.param)


@pytest.fixture()
def pair(tmp_path):
    (tmp_path / "a").mkdir()
    (tmp_path / "b").mkdir()
    src = tmp_path / "a" / "f.txt"
    src.write_text("mine")
    return src, tmp_path / "b" / "f.txt", tmp_path / "b" / "f.part"


@pytest.fixture()
def cross_drive(monkeypatch):
    real = mover.rename_exclusive

    def fake(a, b):
        if os.path.dirname(a) != os.path.dirname(b):
            raise OSError(errno.EXDEV, "different drive")
        real(a, b)
    monkeypatch.setattr(mover, 'rename_exclusive', fake)


def _names(folder):
    return sorted(os.listdir(folder))


def test_moves(pair, primitive):
    src, dst, part = pair
    mover.safe_move(str(src), str(dst), str(part))
    assert dst.read_text() == "mine" and not src.exists()


@pytest.mark.parametrize("taken_by", ["file", "folder"])
def test_refuses_a_taken_name(pair, primitive, taken_by):
    if os.name == 'nt' and mover.CLAIMS_NAMES and taken_by == "folder":
        pytest.skip("Windows reports EACCES here; POSIX open(2) gives EEXIST")
    src, dst, part = pair
    dst.mkdir() if taken_by == "folder" else dst.write_text("theirs")
    with pytest.raises(FileExistsError):
        mover.safe_move(str(src), str(dst), str(part))
    assert src.read_text() == "mine"
    assert dst.is_dir() or dst.read_text() == "theirs"


def test_refuses_a_taken_name_across_drives(pair, primitive, cross_drive):
    src, dst, part = pair
    dst.write_text("theirs")
    with pytest.raises(FileExistsError):
        mover.safe_move(str(src), str(dst), str(part))
    assert (src.read_text(), dst.read_text(), part.exists()) == ("mine", "theirs", False)


def test_a_failed_rename_leaves_no_claim(pair, primitive, monkeypatch):
    src, dst, part = pair

    def denied(a, b):
        raise PermissionError(errno.EACCES, "denied")
    monkeypatch.setattr(os, 'rename', denied)
    monkeypatch.setattr(os, 'replace', denied)
    with pytest.raises(PermissionError):
        mover.safe_move(str(src), str(dst), str(part))
    assert src.read_text() == "mine" and _names(dst.parent) == []


def test_across_drives_keeps_the_modified_time(pair, primitive, cross_drive):
    src, dst, part = pair
    os.utime(src, (1_000_000_000, 1_000_000_000))
    mover.safe_move(str(src), str(dst), str(part))
    assert dst.read_text() == "mine" and dst.stat().st_mtime == 1_000_000_000
    assert _names(src.parent) == [] and _names(dst.parent) == ["f.txt"]


def test_across_drives_a_source_that_cannot_be_deleted_leaves_no_copy(pair, primitive, cross_drive, monkeypatch):
    src, dst, part = pair
    real = mover._unlink

    def unlink(path):
        if path == str(src):
            raise PermissionError(errno.EACCES, "denied")
        real(path)
    monkeypatch.setattr(mover, '_unlink', unlink)
    with pytest.raises(PermissionError):
        mover.safe_move(str(src), str(dst), str(part))
    assert src.read_text() == "mine" and _names(dst.parent) == []


def test_across_drives_a_source_still_being_written_is_left_alone(pair, primitive, cross_drive, monkeypatch):
    import shutil
    src, dst, part = pair
    real = shutil.copy2

    def copy(a, b, **kw):
        real(a, b, **kw)
        with open(a, 'a') as f:
            f.write(" and more")
    monkeypatch.setattr(shutil, 'copy2', copy)
    with pytest.raises(OSError, match="changed while"):
        mover.safe_move(str(src), str(dst), str(part))
    assert src.read_text() == "mine and more" and _names(dst.parent) == []


CRASH = """
import errno, os, shutil, sys
sys.path.insert(0, {backend!r})
from core import mover
from core.organizer import organize_files
point, src, out, runs = sys.argv[1:]
real_rename, real_unlink = mover.rename_exclusive, mover._unlink
if point == 'claim':
    mover.CLAIMS_NAMES = True
    os.replace = lambda a, b: os._exit(9)
else:
    def rename(a, b):
        if os.path.dirname(a) != os.path.dirname(b):
            raise OSError(errno.EXDEV, 'different drive')
        if point == 'publish':
            os._exit(9)
        real_rename(a, b)
    mover.rename_exclusive = rename
if point == 'copy':
    def half(a, b):
        with open(b, 'w') as f:
            f.write('mi')
        os._exit(9)
    shutil.copy2 = half
def unlink(path):
    if path != src or point == 'record':
        real_unlink(path)
    if path == src:
        os._exit(9)
mover._unlink = unlink
cfg = {{'documents': ['.pdf'], 'documents_location': out, 'other_files': [], 'other_files_location': out}}
organize_files([src], cfg, ['documents', 'other_files'], journal_dir=runs)
"""


@pytest.mark.parametrize("point,left_in_source,left_in_dest", [
    ("claim", True, []),            # name claimed, not yet replaced (POSIX)
    ("copy", True, []),             # half a copy
    ("publish", True, []),          # full copy, not yet named
    ("unlink", True, []),           # both exist, both complete: the copy goes
    ("record", False, ["f.pdf"]),   # moved, result not written down
])
def test_recovery_after_a_crash_at_each_step(tmp_path, monkeypatch, point, left_in_source, left_in_dest):
    (tmp_path / "src").mkdir()
    out, runs, src = tmp_path / "out", tmp_path / "runs", tmp_path / "src" / "f.pdf"
    src.write_text("mine")
    p = subprocess.run([sys.executable, "-c", CRASH.format(backend=BACKEND), point, str(src), str(out), str(runs)])
    assert p.returncode == 9
    if point == "claim":
        monkeypatch.setattr(mover, 'CLAIMS_NAMES', True)

    [run] = journal.load_all(str(runs))
    assert src.exists() == left_in_source
    # When nothing reached it, the folder the run made is removed with the run.
    assert out.exists() == bool(left_in_dest)
    assert left_in_dest == [] or _names(out) == left_in_dest
    assert all((out / n).read_text() == "mine" for n in left_in_dest)
    assert bool(run.undoable()) == (not left_in_source)
    if not left_in_source:
        assert undo_run(run)["success"] == 1
    assert src.read_text() == "mine"


def _run_with(tmp_path, state="plan"):
    for d in ("src", "out"):
        (tmp_path / d).mkdir(exist_ok=True)
    item = {'src': str(tmp_path / "src" / "f.pdf"), 'dst': str(tmp_path / "out" / "f.pdf"), 'category': 'documents'}
    run = journal.start(str(tmp_path / "runs"), "", [item])
    if state != "plan":
        run.mark(0, state)
    run.close()
    return run, item


def test_recovery_finishes_a_copy_whose_rename_was_lost(tmp_path):
    """Power loss: the source delete reached the disk, the rename did not. The part file is the only copy."""
    run, item = _run_with(tmp_path)
    run.mark(0, 'plan', sync=True, copied=True)
    run.close()
    with open(run.part(0, item['dst']), 'w') as f:
        f.write("only copy")
    [run] = journal.load_all(str(tmp_path / "runs"))
    assert (tmp_path / "out" / "f.pdf").read_text() == "only copy"
    assert undo_run(run)["success"] == 1
    assert (tmp_path / "src" / "f.pdf").read_text() == "only copy"


def test_recovery_keeps_the_only_copy_when_its_name_was_taken(tmp_path):
    run, item = _run_with(tmp_path)
    run.mark(0, 'plan', sync=True, copied=True)
    run.close()
    with open(run.part(0, item['dst']), 'w') as f:
        f.write("only copy")
    (tmp_path / "out" / "f.pdf").write_text("theirs")
    [run] = journal.load_all(str(tmp_path / "runs"))
    assert {p.name: p.read_text() for p in (tmp_path / "out").iterdir()} == {"f.pdf": "theirs", "f_1.pdf": "only copy"}
    assert undo_run(run)["success"] == 1
    assert (tmp_path / "src" / "f.pdf").read_text() == "only copy"


def test_recovery_deletes_only_the_copy_that_the_move_made(tmp_path):
    """The crash came before the original was deleted. What is at the new name may not be the copy."""
    run, item = _run_with(tmp_path)
    (tmp_path / "src" / "f.pdf").write_text("mine")
    (tmp_path / "out" / "f.pdf").write_text("mine")
    run.mark(0, 'plan', sync=True, copied=True, was=journal.file_id(item['src']), copy=[1, 4, 5])
    run.close()
    journal.load_all(str(tmp_path / "runs"))
    assert (tmp_path / "src" / "f.pdf").exists() and (tmp_path / "out" / "f.pdf").exists()


def test_recovery_leaves_both_files_when_the_original_changed_since(tmp_path):
    run, item = _run_with(tmp_path)
    (tmp_path / "src" / "f.pdf").write_text("mine, edited since")
    (tmp_path / "out" / "f.pdf").write_text("mine")
    run.mark(0, 'plan', sync=True, copied=True, was=[1, 4, 5], copy=journal.file_id(item['dst']))
    run.close()
    journal.load_all(str(tmp_path / "runs"))
    assert (tmp_path / "src" / "f.pdf").exists() and (tmp_path / "out" / "f.pdf").exists()


@pytest.mark.parametrize("named", [False, True])
@pytest.mark.parametrize("state", ["plan", "undoing"])
def test_recovery_keeps_the_copy_when_another_file_got_the_old_name(tmp_path, state, named):
    """The power went after the original was deleted. Before the next start a new download got its
    name. The copy is all that is left of the file, whether it had its name already or not."""
    run, item = _run_with(tmp_path)
    old, new = (item['src'], item['dst']) if state == 'plan' else (item['dst'], item['src'])
    part = run.part(0, new)
    for path in (old, part):
        with open(path, 'w') as f:
            f.write("the only copy")
    extra = {} if state == 'plan' else {'to': new}
    run.mark(0, state, sync=True, **extra, **journal.copy_made(old, part))
    run.close()
    if named:
        os.rename(part, new)
    os.remove(old)
    with open(old, 'w') as f:
        f.write("a new download of the same name")
    for _ in range(2):  # and the start after that
        [loaded] = journal.load_all(str(tmp_path / "runs"))
        assert loaded.items[0]['s'] == ('moved' if state == 'plan' else 'undone')
        assert _names(os.path.dirname(new)) == ["f.pdf"] and _names(os.path.dirname(old)) == ["f.pdf"]
        assert open(new).read() == "the only copy" and open(old).read() == "a new download of the same name"


@pytest.mark.parametrize("state", ["moved", "plan"])
def test_a_record_that_names_another_file_as_its_scratch_copy_deletes_nothing(tmp_path, state):
    run, item = _run_with(tmp_path)
    (tmp_path / "out" / "f.pdf").write_text("mine")
    theirs = [tmp_path / "thesis.docx", tmp_path / "out" / f".frostsweep-{run.id}-7.part"]
    for path in theirs:
        path.write_text("not a scratch copy of this file")
        run.mark(0, state, part=str(path))
        run.close()
        [loaded] = journal.load_all(str(tmp_path / "runs"))
        assert path.exists() and not loaded.items[0].get('part')


def test_a_scratch_copy_that_was_left_is_deleted_at_the_next_look(tmp_path):
    run, item = _run_with(tmp_path)
    (tmp_path / "out" / "f.pdf").write_text("mine")
    part = run.part(0, item['dst'])
    with open(part, 'w') as f:
        f.write("half")
    run.mark(0, "moved", part=part)
    run.close()
    [loaded] = journal.load_all(str(tmp_path / "runs"))
    assert _names(tmp_path / "out") == ["f.pdf"] and not loaded.items[0].get('part')


def test_a_folder_that_cannot_be_read_now_leaves_the_move_unsettled(tmp_path, monkeypatch):
    run, item = _run_with(tmp_path)
    (tmp_path / "out" / "f.pdf").write_text("mine")
    real = os.lstat

    def denied(path, **kw):
        if os.path.dirname(os.fspath(path)) == str(tmp_path / "out"):
            raise PermissionError(errno.EACCES, "access denied")
        return real(path, **kw)
    with monkeypatch.context() as m:
        m.setattr(os, 'lstat', denied)
        [waiting] = journal.load_all(str(tmp_path / "runs"))
        assert not waiting.settled()
    [run] = journal.load_all(str(tmp_path / "runs"))
    assert run.undoable() == [0]


def test_recovery_never_names_an_unfinished_copy(tmp_path):
    """The user moved the source away by hand after the crash. The half copy must not become f.pdf."""
    run, item = _run_with(tmp_path)
    with open(run.part(0, item['dst']), 'w') as f:
        f.write("half")
    [run] = journal.load_all(str(tmp_path / "runs"))
    assert run.undoable() == [] and _names(tmp_path / "out") == []


@pytest.mark.skipif(os.name != 'nt', reason="only Windows locks open files")
def test_a_part_file_that_is_in_use_is_cleaned_later(tmp_path):
    run, item = _run_with(tmp_path)
    (tmp_path / "src" / "f.pdf").write_text("mine")
    part = run.part(0, item['dst'])
    with open(part, 'w'):
        journal.load_all(str(tmp_path / "runs"))
        assert os.path.exists(part)
    journal.load_all(str(tmp_path / "runs"))
    assert _names(tmp_path / "out") == [] and (tmp_path / "src" / "f.pdf").exists()


def test_a_missing_drive_is_not_forgotten(tmp_path):
    run, item = _run_with(tmp_path, "moved")
    os.rmdir(tmp_path / "out")
    [run] = journal.load_all(str(tmp_path / "runs"))
    assert undo_run(run)["failed"] == 1
    (tmp_path / "out").mkdir()
    (tmp_path / "out" / "f.pdf").write_text("back")
    [run] = journal.load_all(str(tmp_path / "runs"))
    assert undo_run(run)["success"] == 1


def test_a_deleted_file_is_reported_once(tmp_path):
    _run_with(tmp_path, "moved")
    [run] = journal.load_all(str(tmp_path / "runs"))
    assert undo_run(run)["errors"] == ["f.pdf no longer exists"]
    (tmp_path / "out" / "f.pdf").write_text("a later, unrelated file")
    [run] = journal.load_all(str(tmp_path / "runs"))
    assert run.undoable() == []


def test_a_torn_last_line_is_ignored_and_appending_still_works(tmp_path):
    run, item = _run_with(tmp_path)
    with open(run.path, 'a') as f:
        f.write('{"n": 0, "s": "mo')
    (tmp_path / "out" / "f.pdf").write_text("x")
    journal.load_all(str(tmp_path / "runs"))
    [run] = journal.load_all(str(tmp_path / "runs"))
    assert run.undoable() == [0]


def test_nothing_moves_if_the_journal_cannot_be_written(tmp_path):
    (tmp_path / "src").mkdir()
    src = tmp_path / "src" / "f.pdf"
    src.write_text("mine")
    (tmp_path / "runs").write_text("a file where the folder should be")
    cfg = {'documents': ['.pdf'], 'documents_location': str(tmp_path / "out"), 'other_files': []}
    with pytest.raises(OSError):
        organize_files([str(src)], cfg, ['documents'], journal_dir=str(tmp_path / "runs"))
    assert src.exists()


def test_a_file_where_the_destination_folder_should_be(tmp_path):
    (tmp_path / "f.pdf").write_text("mine")
    cfg = {'documents': ['.pdf'], 'documents_location': str(tmp_path / "out"), 'other_files': []}
    plan = build_plan([str(tmp_path / "f.pdf")], cfg, ['documents'])
    (tmp_path / "out").write_text("not a folder")
    # Already there when the plan is made: the file is listed as left where it is.
    result = organize_files([str(tmp_path / "f.pdf")], cfg, ['documents'])
    assert result['total_moved'] == 0 and result['errors'] == [] and (tmp_path / "f.pdf").exists()
    assert [s['reason'].split(':')[0] for s in result['skipped']] == ["Its destination folder cannot be used"]
    # Put there after the plan was made: the move fails and says so.
    result = execute_plan(plan)
    assert result['total_moved'] == 0 and len(result['errors']) == 1 and (tmp_path / "f.pdf").exists()


def test_scratch_copies_are_not_organized(tmp_path):
    part = tmp_path / ".frostsweep-000001-ab-0.part"
    part.write_text("half")
    # A category with no destination stops the run, so this one gets one.
    cfg = {'documents': [], 'documents_location': str(tmp_path / "out"),
           'other_files': [], 'other_files_location': str(tmp_path / "out")}
    assert organize_files([str(part)], cfg, ['other_files'])['total_moved'] == 0
    assert part.exists()


def test_old_runs_are_dropped(tmp_path, monkeypatch):
    monkeypatch.setattr(journal, 'KEEP_RUNS', 3)
    ids = [_run_with(tmp_path, "moved")[0].id for _ in range(5)]
    assert [r.id for r in journal.load_all(str(tmp_path / "runs"))] == ids[:1:-1]


def test_job_lock_refuses_a_second_job(tmp_path):
    seen = []

    def second():
        try:
            with journal.job_lock(str(tmp_path)):
                seen.append("ran")
        except journal.Busy:
            seen.append("busy")
    with journal.job_lock(str(tmp_path)):
        t = threading.Thread(target=second)
        t.start()
        t.join()
        code = f"import sys; sys.path.insert(0, {BACKEND!r})\nfrom core import journal\nwith journal.job_lock({str(tmp_path)!r}): pass"
        other = subprocess.run([sys.executable, "-c", code], stderr=subprocess.PIPE, text=True)
        assert "Busy" in other.stderr
    second()
    assert seen == ["busy", "ran"]


RACE = """
import json, os, sys
sys.path.insert(0, {backend!r})
from core.organizer import NAME_TAKEN, organize_files
src, out = sys.argv[1:]
cfg = {{'documents': ['.pdf'], 'documents_location': out, 'other_files': []}}
sys.stdin.readline()
r = organize_files([os.path.join(src, f) for f in os.listdir(src)], cfg, ['documents'])
print(r['total_moved'], len(r['errors']), sum(s['reason'] == NAME_TAKEN for s in r['skipped']))
"""


def test_two_processes_filling_one_folder_lose_nothing(tmp_path):
    count = 200
    workers = []
    for who in ("one", "two"):
        (tmp_path / who).mkdir()
        for n in range(count):
            (tmp_path / who / f"{n}.pdf").write_text(f"{who} {n}")
        workers.append(subprocess.Popen(
            [sys.executable, "-c", RACE.format(backend=BACKEND), str(tmp_path / who), str(tmp_path / "out")],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True))
    for w in workers:
        w.stdin.write("\n")
        w.stdin.flush()
    # Both may plan the same free names. Each name goes to one of them, and the other leaves its
    # file where it is: a run never picks a name the user did not approve.
    for moved, failed, taken in (map(int, w.communicate()[0].split()) for w in workers):
        assert failed == 0 and moved + taken == count
    files = [p for d in ("one", "two", "out") for p in (tmp_path / d).iterdir()]
    assert sorted(p.read_text() for p in files) == sorted(f"{who} {n}" for who in ("one", "two") for n in range(count))


def test_across_drives_an_edit_saved_just_before_the_delete_is_kept(pair, primitive, cross_drive):
    src, dst, part = pair
    with pytest.raises(OSError, match="changed while"):
        mover.safe_move(str(src), str(dst), str(part), lambda: src.write_text("newer text") and None)
    assert src.read_text() == "newer text" and _names(dst.parent) == []


@pytest.mark.skipif(os.name != 'nt' or sys.version_info < (3, 12), reason="shutil.copy2 keeps streams on Windows from 3.12")
def test_across_drives_keeps_the_mark_of_the_web(pair, cross_drive):
    src, dst, part = pair
    with open(f"{src}:Zone.Identifier", "w") as f:
        f.write("[ZoneTransfer]\nZoneId=3\n")
    mover.safe_move(str(src), str(dst), str(part))
    with open(f"{dst}:Zone.Identifier") as f:
        assert "ZoneId=3" in f.read()


def test_across_drives_a_file_locked_in_finder_is_left_alone(pair, primitive, cross_drive, monkeypatch):
    src, dst, part = pair
    real = os.lstat

    class Locked:
        st_mode = stat.S_IFREG | 0o644
        st_flags = stat.UF_IMMUTABLE
    monkeypatch.setattr(os, 'lstat', lambda p, **kw: Locked() if str(p) == str(src) else real(p, **kw))
    with pytest.raises(PermissionError):
        mover.safe_move(str(src), str(dst), str(part))
    assert _names(dst.parent) == []


class _FullDisk(io.RawIOBase):
    def writable(self):
        return True

    def write(self, data):
        raise OSError(errno.ENOSPC, "No space left on device")


def test_a_journal_disk_that_fills_up_does_not_hide_the_moves(tmp_path, monkeypatch):
    real = journal.start

    def start(*args):
        run = real(*args)
        run.close()
        run._file = io.TextIOWrapper(io.BufferedWriter(_FullDisk()), encoding="utf-8")
        return run
    monkeypatch.setattr(journal, 'start', start)
    (tmp_path / "f.pdf").write_text("mine")
    cfg = {'documents': ['.pdf'], 'documents_location': str(tmp_path / "out"), 'other_files': []}
    result = organize_files([str(tmp_path / "f.pdf")], cfg, ['documents'], journal_dir=str(tmp_path / "runs"))
    assert result['total_moved'] == 1
    [run] = journal.load_all(str(tmp_path / "runs"))
    assert undo_run(run)["success"] == 1


def test_runs_that_moved_nothing_do_not_push_out_older_ones(tmp_path, monkeypatch):
    monkeypatch.setattr(journal, 'KEEP_RUNS', 3)
    good = _run_with(tmp_path, "moved")[0].id
    for _ in range(5):
        _run_with(tmp_path, "failed")
        journal.load_all(str(tmp_path / "runs"))
    assert [r.id for r in journal.load_all(str(tmp_path / "runs"))] == [good]


def test_a_run_waiting_for_an_unplugged_drive_is_never_dropped(tmp_path, monkeypatch):
    monkeypatch.setattr(journal, 'KEEP_RUNS', 1)
    run, item = _run_with(tmp_path)
    os.rmdir(tmp_path / "out")  # source gone, target folder gone: unknown
    waiting = run.id
    for _ in range(3):
        _run_with(tmp_path, "moved")
        os.rmdir(tmp_path / "out")
        ids = [r.id for r in journal.load_all(str(tmp_path / "runs"))]
    assert waiting in ids and len(ids) == 2
