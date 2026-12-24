"""Promises about the user's files, tested through the HTTP API. Every test here failed before FS-T1."""
import errno
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.request

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import main as app_module
from tests.client import HEADERS, TOKEN, api_client

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _config(tmp_path, dest=None):
    dest = dest or tmp_path / "out"
    return {'documents': ['.pdf'], 'documents_location': str(dest / "PDF"),
            'other_files': [], 'other_files_location': str(dest / "Other")}


def _tree(folder):
    return {str(p.relative_to(folder)).replace("\\", "/"): p.read_text()
            for p in sorted(folder.rglob("*")) if p.is_file()}


@pytest.fixture()
def src(tmp_path):
    folder = tmp_path / "src"
    folder.mkdir()
    return folder


@pytest.fixture()
def api(tmp_path, monkeypatch):
    state = tmp_path / "state"
    state.mkdir()
    monkeypatch.setattr(app_module, '_config_path', str(state / "config.json"))
    monkeypatch.setattr(app_module, '_recent_path', str(state / "recent.json"))
    monkeypatch.setattr(app_module, '_app_config', _config(tmp_path))
    if hasattr(app_module, '_last_moves'):
        app_module._last_moves, app_module._last_log = [], None
    return api_client()


def _organize(api, folder, **kw):
    r = api.post("/api/organize", json={"folder": str(folder), **kw})
    assert r.status_code == 200, r.text
    return r.json()


def _undo(api):
    return api.post("/api/undo").json()


@pytest.fixture()
def other_drive(monkeypatch):
    """Make every move between folders look like a move between drives."""
    for name in ('rename', 'replace'):
        def fake(a, b, real=getattr(os, name)):
            if os.path.dirname(a) != os.path.dirname(b):
                raise OSError(errno.EXDEV, "different drive")
            real(a, b)
        monkeypatch.setattr(os, name, fake)


# --- FS-001, X13-02: undo never replaces a file ---

def test_undo_keeps_a_newer_file(api, src, tmp_path):
    (src / "report.pdf").write_text("old")
    _organize(api, src)
    (src / "report.pdf").write_text("new")
    result = _undo(api)
    assert _tree(src) == {"report.pdf": "new", "report (restored).pdf": "old"}
    assert result["success"] == 1
    assert [os.path.basename(c["restored_as"]) for c in result["conflicts"]] == ["report (restored).pdf"]


def test_undo_does_not_drop_a_file_into_a_folder_of_the_same_name(api, src):
    (src / "notes").write_text("n")
    _organize(api, src)
    (src / "notes").mkdir()
    result = _undo(api)
    assert _tree(src) == {"notes (restored)": "n"}
    assert len(result["conflicts"]) == 1


# --- FS-004: undo is not lost ---

def test_an_empty_second_run_keeps_undo(api, src):
    (src / "a.pdf").write_text("a")
    _organize(api, src)
    assert _organize(api, src)["total_moved"] == 0
    assert _undo(api)["success"] == 1
    assert _tree(src) == {"a.pdf": "a"}


@pytest.mark.skipif(os.name != 'nt', reason="only Windows locks open files")
def test_undo_of_an_open_file_can_be_retried(api, src, tmp_path):
    for name in ("a.pdf", "b.pdf"):
        (src / name).write_text(name)
    _organize(api, src)
    with open(tmp_path / "out" / "PDF" / "a.pdf"):
        first = _undo(api)
    assert (first["success"], first["failed"]) == (1, 1)
    assert _tree(src) == {"b.pdf": "b.pdf"}  # no stray copy
    assert _undo(api)["success"] == 1
    assert _tree(src) == {"a.pdf": "a.pdf", "b.pdf": "b.pdf"}


def test_one_bad_category_does_not_lose_the_rest_of_the_run(api, src, tmp_path):
    # A file where the PDF folder should be. A missing or blank destination stops the whole run
    # before it starts (FS-T3), and a blank catch-all gets its default folder (FS-T4).
    (tmp_path / "out").mkdir()
    (tmp_path / "out" / "PDF").write_text("not a folder")
    (src / "a.pdf").write_text("a")
    (src / "b.xyz").write_text("b")
    result = _organize(api, src)
    assert (result["total_moved"], result["errors"]) == (1, [])
    assert [(os.path.basename(s["source"]), s["reason"].split(":")[0]) for s in result["skipped"]] == [
        ("a.pdf", "Its destination folder cannot be used")]
    assert _undo(api)["success"] == 1
    assert _tree(src) == {"a.pdf": "a", "b.xyz": "b"}


def test_two_runs_can_be_undone_newest_first(api, src):
    (src / "a.pdf").write_text("a")
    _organize(api, src)
    (src / "b.pdf").write_text("b")
    _organize(api, src)
    assert _undo(api)["success"] == 1
    assert _tree(src) == {"b.pdf": "b"}
    assert _undo(api)["success"] == 1
    assert _tree(src) == {"a.pdf": "a", "b.pdf": "b"}


class _Server:
    def __init__(self, state):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.proc = subprocess.Popen(
            [sys.executable, os.path.join(BACKEND, "main.py"), "--port", str(self.port), "--config-dir", str(state)],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            env={**os.environ, "FROSTSWEEP_TOKEN": TOKEN})
        for _ in range(600):
            try:
                self.call("GET", "/api/health")
                return
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("backend did not start")

    def call(self, method, path, body=None):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", method=method,
            data=None if body is None else json.dumps(body).encode(),
            headers={"Content-Type": "application/json", **HEADERS})
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)

    def kill(self):
        self.proc.kill()
        self.proc.wait()


def test_undo_after_the_backend_is_killed_mid_run(src, tmp_path):
    state = tmp_path / "state"
    state.mkdir()
    (state / "frostsweep_config.json").write_text(json.dumps(_config(tmp_path)))
    count = 3000
    for n in range(count):
        (src / f"{n}.pdf").write_text(str(n))
    server = _Server(state)

    def run():
        try:
            server.call("POST", "/api/organize", {"folder": str(src)})
        except OSError:
            pass
    client = threading.Thread(target=run)
    client.start()
    done = tmp_path / "out" / "PDF"
    while not done.is_dir() or len(os.listdir(done)) < 200:
        time.sleep(0.005)
    server.kill()
    client.join()
    left = len(os.listdir(src))
    assert 0 < left < count, "the kill missed the run"

    server = _Server(state)
    try:
        result = server.call("POST", "/api/undo")
    finally:
        server.kill()
    assert (result["success"], result["failed"]) == (count - left, 0)
    assert _tree(src) == {f"{n}.pdf": str(n) for n in range(count)}


# --- FS-008, X13-01: a file that cannot be moved is left alone ---

@pytest.mark.skipif(os.name != 'nt', reason="only Windows locks open files")
def test_an_open_file_is_reported_and_never_copied(api, src, tmp_path):
    (src / "essay.pdf").write_text("draft")
    with open(src / "essay.pdf", "r+"):
        for _ in range(3):
            result = _organize(api, src)
            assert result["total_moved"] == 0
            assert "in use" in result["errors"][0]["error"]
    assert _tree(tmp_path / "out") == {}
    assert _organize(api, src)["total_moved"] == 1
    assert _tree(tmp_path / "out") == {"PDF/essay.pdf": "draft"}


def test_a_read_only_file_moves_to_another_drive(api, src, tmp_path, other_drive):
    (src / "contract.pdf").write_text("c")
    os.chmod(src / "contract.pdf", 0o444)
    assert _organize(api, src)["total_moved"] == 1
    assert _tree(src) == {}
    assert _tree(tmp_path / "out") == {"PDF/contract.pdf": "c"}
    assert not os.access(tmp_path / "out" / "PDF" / "contract.pdf", os.W_OK)
    os.chmod(tmp_path / "out" / "PDF" / "contract.pdf", 0o644)


# --- FS-009: another program takes the name first ---

def test_a_name_taken_at_the_last_moment_is_not_replaced(api, src, tmp_path, monkeypatch):
    (src / "a.pdf").write_text("mine")
    rival = tmp_path / "out" / "PDF" / "a.pdf"
    real = os.makedirs

    def makedirs(path, *a, **kw):
        real(path, *a, **kw)
        if str(path) == str(rival.parent) and not hasattr(makedirs, 'done'):
            makedirs.done = True
            makedirs.armed = True
    monkeypatch.setattr(os, 'makedirs', makedirs)
    # Write the rival file after the free-name check, right before the rename.
    for name in ('rename', 'replace'):
        def move(a, b, real_move=getattr(os, name)):
            if getattr(makedirs, 'armed', False):
                makedirs.armed = False
                rival.write_text("rival")
            real_move(a, b)
        monkeypatch.setattr(os, name, move)
    if os.name != 'nt':
        pytest.skip("on POSIX the name is already claimed here; see test_mover")
    result = _organize(api, src)
    # The approved name is gone, so the file stays: no other name is picked (FS-T4).
    assert [(s["reason"], s["match"]) for s in result["skipped"]] == [
        ("Its new name was taken after the plan was made", str(rival))]
    assert _tree(tmp_path / "out") == {"PDF/a.pdf": "rival"}
    assert _tree(src) == {"a.pdf": "mine"}
    assert _undo(api)["success"] == 0
    assert _tree(tmp_path / "out") == {"PDF/a.pdf": "rival"}


# --- FS-010: a cross-drive copy that stops half way ---

def test_a_failed_copy_leaves_nothing_behind(api, src, tmp_path, other_drive, monkeypatch):
    import shutil
    (src / "big.pdf").write_text("x" * 1000)

    def half(a, b, **kw):
        with open(b, 'w') as f:
            f.write("x" * 400)
        raise OSError(errno.ENOSPC, "No space left on device")
    monkeypatch.setattr(shutil, 'copy2', half)
    result = _organize(api, src)
    assert result["errors"][0]["error"] == "No space left on device"
    assert _tree(tmp_path / "out") == {}
    assert _tree(src) == {"big.pdf": "x" * 1000}


# --- FS-011: a second run changes nothing ---

def test_a_second_recursive_run_renames_nothing(api, tmp_path):
    downloads = tmp_path / "out"
    downloads.mkdir()
    (downloads / "a.pdf").write_text("a")
    (downloads / "b.xyz").write_text("b")
    # A type in no category stays put in a subfolder run unless asked (FS-T3).
    _organize(api, downloads, recursive=True, move_unknown=True)
    tidy = _tree(downloads)
    assert tidy == {"PDF/a.pdf": "a", "Other/XYZ/b.xyz": "b"}
    for _ in range(2):
        body = {"folder": str(downloads), "recursive": True, "move_unknown": True}
        assert api.post("/api/preview", json=body).json()["total"] == 0
        result = _organize(api, downloads, recursive=True, move_unknown=True)
        in_place = [s for s in result["skipped"] if s["reason"] == "Already in the right folder"]
        assert (result["total_moved"], len(in_place)) == (0, 2)
        assert _tree(downloads) == tidy


def test_preview_shows_the_names_the_run_uses(api, tmp_path, src):
    for d in ("x", "y"):
        (src / d).mkdir()
        (src / d / "same.pdf").write_text(d)
    body = {"folder": str(src), "recursive": True}
    planned = [(p["source"], p["target"]) for p in api.post("/api/preview", json=body).json()["items"]]
    assert [tuple(m) for m in _organize(api, src, recursive=True)["moves"]] == planned
    assert len({dst for _, dst in planned}) == 2


def test_overlapping_status_calls_do_not_look_busy(api, src):
    (src / "a.pdf").write_text("a")
    _organize(api, src)
    seen = []
    threads = [threading.Thread(target=lambda: seen.append(api.get("/api/undo").json())) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert [(s["busy"], s["run"]["count"]) for s in seen] == [(False, 1)] * 4
