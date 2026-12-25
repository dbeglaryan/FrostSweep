"""The plan the user approves must be the result they get (FS-T4).

Everything happens under tmp_path. No test here may use the real Downloads folder.
"""
import errno
import os
import random
import subprocess
import sys
import threading

import pytest

import main as app_module
from core import duplicates, journal, mover, organizer, safety
from core.config import get_categories, load_config
from tests.client import api_client

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


@pytest.fixture()
def box(tmp_path, monkeypatch):
    """An app whose destinations all sit in tmp_path, a source folder and a client."""
    out = tmp_path / "out"
    for name, value in {
        "_config_path": str(tmp_path / "config.json"),
        "_recent_path": str(tmp_path / "recent.json"),
        "_app_config": {
            "documents": [".pdf", ".txt"], "documents_location": str(out / "docs"),
            "image": [".jpg"], "image_location": str(out / "image"),
            "other_files": [], "other_files_location": str(out / "other"),
        },
        "_recent_folders": [],
        "_plan": None,
    }.items():
        monkeypatch.setattr(app_module, name, value)
    src = tmp_path / "src"
    src.mkdir()
    return src, out, api_client()


def put(root, files):
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)


def tree(root):
    return {str(p): p.read_text() for p in root.rglob("*") if p.is_file()}


def make_plan(client, src, **extra):
    r = client.post("/api/preview", json={"folder": str(src), "recursive": True, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def approve(client, plan):
    return client.post("/api/organize", json={"plan_id": plan["plan_id"]})


@pytest.mark.parametrize("strategy", ["Rename", "Skip duplicates"])
@pytest.mark.parametrize("seed", range(25))
def test_plan_equals_result_on_random_trees(box, seed, strategy):
    src, out, client = box
    rnd = random.Random(seed)
    names = ["a.pdf", "A.pdf", "a_1.pdf", "b.txt", "c.jpg", "noext", "d.xyz", ".hidden"]
    for _ in range(40):
        folder = "/".join(rnd.choices(["x", "y", "z"], k=rnd.randint(0, 2)))
        put(src, {f"{folder}/{rnd.choice(names)}".lstrip("/"): rnd.choice(["", "1", "2", "333"])})
    put(out, {"docs/a.pdf": "1", "docs/a_1.pdf": "old", "image/c.jpg": "2"})
    before = {**tree(src), **tree(out)}

    plan = make_plan(client, src, dup_strategy=strategy)
    assert {**tree(src), **tree(out)} == before, "making a plan must not move anything"
    listed = [i["source"] for i in plan["items"]] + [s["source"] for s in plan["skipped"]]
    assert sorted(listed) == sorted(tree(src)), "every file is planned or explained"

    expected = dict(before)
    for item in plan["items"]:
        assert item["target"] not in expected
        expected[item["target"]] = expected.pop(item["source"])

    result = approve(client, plan).json()
    assert result["errors"] == []
    assert result["total_moved"] == len(plan["items"])
    assert {**tree(src), **tree(out)} == expected

    again = make_plan(client, src, dup_strategy=strategy)
    assert again["items"] == [], "a second run has nothing to do"
    assert client.post("/api/undo").json()["failed"] == 0
    assert {**tree(src), **tree(out)} == before


def test_the_plan_says_what_moves_where_and_how_much(box):
    src, out, client = box
    put(src, {"a.pdf": "12", "b.jpg": "345", "c.txt": "6"})
    plan = make_plan(client, src, filters={"ext_blacklist": [".jpg"]})
    assert (plan["folder"], plan["total"], plan["total_size_bytes"], plan["filtered_out"]) == (
        str(src), 2, 3, 1)
    [item] = [i for i in plan["items"] if i["source"] == str(src / "a.pdf")]
    assert item == {"source": str(src / "a.pdf"), "target": str(out / "docs" / "a.pdf"),
                    "category": "documents", "size": 2, "renamed": False,
                    # How the rule table matched it, for the plan's notes.
                    "how": "extension", "suffix": ".pdf", "subfolder": "",
                    "folder_renamed": False, "compound": None,
                    # Its name decided, and the folder it goes to is on its own drive.
                    "detected_type": None, "detected_kind": None, "name_type": None,
                    "cross_drive": None,
                    # It is kept together with no other file, and no synced folder holds it.
                    "unit": None, "leaves_sync": None}
    assert plan["skipped"] == [] and plan["left_alone"]["counts"] == {}


def test_same_names_get_the_next_free_numbers(box):
    src, out, client = box
    put(src, {"a/r.pdf": "1", "b/r.pdf": "2", "c/R.PDF": "3"})
    items = make_plan(client, src)["items"]
    # Case is ignored, as on Windows and macOS, so the plan is the same everywhere.
    assert sorted(os.path.basename(i["target"]).lower() for i in items) == ["r.pdf", "r_1.pdf", "r_2.pdf"]
    for i in items:  # each file keeps the case of its own name
        root, ext = os.path.splitext(os.path.basename(i["source"]))
        assert os.path.basename(i["target"]) in (f"{root}{ext}", f"{root}_1{ext}", f"{root}_2{ext}")


def test_file_that_arrives_after_the_plan_is_not_moved(box):
    src, out, client = box
    put(src, {"a.pdf": "1"})
    plan = make_plan(client, src)
    put(src, {"late.pdf": "2"})
    assert approve(client, plan).json()["total_moved"] == 1
    assert (src / "late.pdf").exists()


def test_changed_missing_and_blocked_files_are_left_and_reported(box):
    src, out, client = box
    put(src, {"ok.pdf": "1", "edited.pdf": "1", "gone.pdf": "1", "taken.pdf": "1"})
    plan = make_plan(client, src)
    (src / "edited.pdf").write_text("2")  # same size, newer date
    os.utime(src / "edited.pdf", (2_000_000_000, 2_000_000_000))
    (src / "gone.pdf").unlink()
    put(out, {"docs/taken.pdf": "someone else"})
    result = approve(client, plan).json()
    assert result["total_moved"] == 1
    reasons = {os.path.basename(s["source"]): s["reason"] for s in result["skipped"]}
    assert reasons == {
        "edited.pdf": "Changed after the plan was made",
        "gone.pdf": "No longer there",
        "taken.pdf": "Its new name was taken after the plan was made",
    }
    assert (src / "edited.pdf").read_text() == "2"
    assert (out / "docs/taken.pdf").read_text() == "someone else"
    assert (src / "taken.pdf").read_text() == "1"


def test_files_already_in_their_folder_stay(box):
    """The default destinations sit inside Downloads, so a run with subfolders sees sorted files."""
    src, out, client = box
    app_module._app_config["documents_location"] = str(src / "PDF")
    put(src, {"a.pdf": "1", "PDF/b.pdf": "2"})
    plan = make_plan(client, src)
    assert [os.path.basename(i["source"]) for i in plan["items"]] == ["a.pdf"]
    assert [s["reason"] for s in plan["skipped"]] == ["Already in the right folder"]
    approve(client, plan)
    assert make_plan(client, src)["items"] == []


@pytest.mark.parametrize("body", [{}, {"folder": ""}, {"folder": "  "}])
def test_organize_needs_a_plan_or_a_folder(box, body, tmp_path, monkeypatch):
    src, out, client = box
    cwd = tmp_path / "cwd"
    put(cwd, {"a.pdf": "1"})
    monkeypatch.chdir(cwd)
    r = client.post("/api/organize", json=body)
    assert r.status_code == 400 and r.json()["detail"] == "Choose a folder"
    assert (cwd / "a.pdf").exists()


def test_a_run_that_moves_nothing_keeps_the_last_undo(box):
    src, out, client = box
    put(src, {"a.pdf": "1"})
    approve(client, make_plan(client, src))
    approve(client, make_plan(client, src))
    assert client.post("/api/undo").json()["success"] == 1
    assert (src / "a.pdf").exists()


def test_a_plan_runs_once_and_only_the_newest_counts(box):
    src, out, client = box
    put(src, {"a.pdf": "1"})
    old, new = make_plan(client, src), make_plan(client, src)
    r = approve(client, old)
    assert r.status_code == 409 and r.json()["detail"] == "This plan is out of date. Review a new plan."
    assert approve(client, new).status_code == 200
    assert approve(client, new).status_code == 409


def test_changing_categories_cancels_the_plan(box):
    src, out, client = box
    put(src, {"a.pdf": "1"})
    plan = make_plan(client, src)
    client.put("/api/config", json={"categories": [
        {"name": "documents", "extensions": [".pdf"], "destination": str(out / "new")}]})
    assert approve(client, plan).status_code == 409
    assert (src / "a.pdf").exists()


def test_empty_whitelist_matches_nothing(box):
    src, out, client = box
    put(src, {"a.pdf": "1", "noext": "2"})
    # A type in no category stays in a run with subfolders unless asked (FS-T3).
    plan = make_plan(client, src, filters={"ext_whitelist": []}, move_unknown=True)
    assert plan["total"] == 0
    assert plan["filtered_out"] == 2
    assert make_plan(client, src, filters={"ext_whitelist": None}, move_unknown=True)["total"] == 2


def test_skip_needs_equal_content_and_names_the_match(box):
    src, out, client = box
    put(src, {"a/r.pdf": "1", "b/r.pdf": "2", "copy.pdf": "2", "same.pdf": "kept", "e1.txt": "", "e2.txt": ""})
    put(out, {"docs/anything.pdf": "kept"})
    plan = make_plan(client, src, dup_strategy="Skip duplicates")
    moved = {os.path.relpath(i["source"], src) for i in plan["items"]}
    assert {os.path.join("a", "r.pdf"), "e1.txt", "e2.txt"} <= moved
    skipped = {os.path.basename(s["source"]): (s["reason"], s["match"]) for s in plan["skipped"]}
    assert skipped["same.pdf"] == ("Identical copy", str(out / "docs/anything.pdf"))
    assert len(skipped) == 2  # same.pdf, and one of the two files holding "2"
    # A copy that moves in this run is named where it will be after the run.
    twins = {str(src / "b" / "r.pdf"), str(src / "copy.pdf")}
    [kept] = [i for i in plan["items"] if i["source"] in twins]
    [left] = [s for s in plan["skipped"] if s["source"] in twins]
    assert (left["reason"], left["match"], left["code"]) == (
        "Identical to a file that this plan moves", kept["target"], "identical")


@pytest.mark.parametrize("url", ["/api/preview", "/api/organize"])
def test_unknown_duplicate_choice_is_refused(box, url):
    src, out, client = box
    put(src, {"a.pdf": "1"})
    r = client.post(url, json={"folder": str(src), "dup_strategy": "Keep all"})
    assert r.status_code == 422
    assert (src / "a.pdf").exists()


def test_bad_destination_is_refused_before_anything_moves(box):
    """FS-T3 checks every destination before the planner runs, for a plan and for a run."""
    src, out, client = box
    app_module._app_config["image_location"] = None
    put(src, {"a.pdf": "1", "b.jpg": "2"})
    for url in ("/api/preview", "/api/organize"):
        r = client.post(url, json={"folder": str(src)})
        assert r.status_code == 400 and "'Image'" in r.json()["detail"]
    assert sorted(tree(src)) == [str(src / "a.pdf"), str(src / "b.jpg")]
    assert not out.exists()


def save(client, *cats):
    return client.put("/api/config", json={"categories": [
        {"name": n, "extensions": e, "destination": d} for n, e, d in cats]})


def test_blank_destination_gets_the_default_folder(box):
    src, out, client = box
    config = save(client, ("3D Models", ["obj"], " "), ("image", [".jpg"], "")).json()["config"]
    assert config["3d_models"] == [".obj"]
    assert config["3d_models_location"].endswith("3D Models")
    assert config["image_location"].endswith("Image")


@pytest.mark.parametrize("names", [("image", "Image"), ("  ",), ("image", "image_location")])
def test_bad_category_names_are_refused_and_nothing_changes(box, names):
    src, out, client = box
    before = dict(app_module._app_config)
    r = save(client, *[(n, [".heic"], "") for n in names])
    assert r.status_code == 400
    assert app_module._app_config == before


def test_deleted_default_category_stays_deleted_after_restart(box):
    src, out, client = box
    save(client, ("documents", [".pdf"], str(out)), ("other_files", [], str(out)))
    assert get_categories(load_config(app_module._config_path)) == ["documents", "other_files"]


def test_one_name_in_two_unicode_forms_gets_two_names(box):
    """macOS treats both spellings of an accented letter as one name."""
    src, out, client = box
    put(src, {"a/\u00e9.pdf": "1", "b/e\u0301.pdf": "2"})
    plan = make_plan(client, src)
    assert sorted(i["renamed"] for i in plan["items"]) == [False, True]
    assert approve(client, plan).json()["total_moved"] == 2


@pytest.mark.parametrize("link", ["src/link.pdf", "out/docs/link.pdf"])
def test_a_link_is_never_the_other_copy(box, monkeypatch, link):
    """Creating links needs special rights on Windows, so a plain file is reported as a link.

    The scan already leaves links in the source alone. The planner checks again for callers
    that give it files directly, so that one is reported by os.path.islink.
    """
    src, out, client = box
    put(src.parent, {"src/real.pdf": "only", link: "only"})
    if link.startswith("src/"):
        real = os.path.islink
        monkeypatch.setattr(os.path, "islink", lambda p: os.path.basename(p) == "link.pdf" or real(p))
    else:
        # What the listing says of an entry carries no name, so link.pdf gets a time of its own.
        marked = 1_000_000_000_000_000_000
        os.utime(out / "docs" / "link.pdf", ns=(marked, marked))
        real = safety.is_link
        monkeypatch.setattr(safety, "is_link", lambda st: st.st_mtime_ns == marked or real(st))
    plan = make_plan(client, src, dup_strategy="Skip duplicates")
    assert str(src / "real.pdf") in [i["source"] for i in plan["items"]]
    assert plan["skipped"] == []


@pytest.mark.parametrize("method, url", [("POST", "/api/categories"), ("DELETE", "/api/categories/image")])
def test_the_category_endpoints_cancel_the_plan(box, method, url):
    src, out, client = box
    put(src, {"a.pdf": "1"})
    plan = make_plan(client, src)
    body = {"name": "Fonts", "extensions": [".ttf"]} if method == "POST" else None
    assert client.request(method, url, json=body).status_code == 200
    assert approve(client, plan).status_code == 409


def test_a_plan_made_while_the_categories_change_is_not_kept(box, monkeypatch):
    src, out, client = box
    put(src, {"a.pdf": "1"})
    real = app_module.build_plan

    def change_the_categories_meanwhile(*args, **kwargs):
        assert client.delete("/api/categories/image").status_code == 200
        return real(*args, **kwargs)
    monkeypatch.setattr(app_module, "build_plan", change_the_categories_meanwhile)
    r = client.post("/api/preview", json={"folder": str(src)})
    assert r.status_code == 409 and "Review a new plan" in r.json()["detail"]
    assert app_module._plan is None


def test_what_the_scan_leaves_alone_is_listed_in_the_plan(box):
    """FS-T3's list becomes rows of the plan, so "Left where they are" is complete."""
    src, out, client = box
    put(src, {"a.pdf": "1", "proj/package.json": "{}", "proj/b.pdf": "2", ".env": "3",
              "x.zip.part": "4", "game/level1.pak": "5"})
    before = tree(src)
    plan = make_plan(client, src)
    assert [os.path.relpath(i["source"], src) for i in plan["items"]] == ["a.pdf"]
    assert {os.path.relpath(s["source"], src): s["reason"] for s in plan["skipped"]} == {
        "proj": "Project folder, kept whole (package.json)",  # one row for the whole folder
        ".env": "Hidden",
        "x.zip.part": "Unfinished download",
        os.path.join("game", "level1.pak"): "Type in no category",
    }
    assert plan["left_alone"]["counts"] == {"project": 1, "hidden": 1, "unfinished": 1, "unknown type": 1}
    result = approve(client, plan).json()
    assert (result["skipped"], result["left_alone"]) == (plan["skipped"], plan["left_alone"])
    del before[str(src / "a.pdf")]
    assert tree(src) == before


def test_identical_copies_are_never_looked_for_in_files_the_scan_leaves_alone(box, monkeypatch):
    """Reading a cloud-only file downloads it, so "Leave identical copies" must not open one."""
    src, out, client = box
    put(src, {"a.pdf": "same"})
    put(out, {"docs/cloud.pdf": "same", "docs/.hidden.pdf": "same"})
    if os.name == "nt":
        import ctypes
        assert ctypes.windll.kernel32.SetFileAttributesW(str(out / "docs" / "cloud.pdf"), 0x1020)
    else:
        real = safety.file_skip_reason
        monkeypatch.setattr(safety, "file_skip_reason", lambda name, st, siblings: (
            "cloud-only" if name == "cloud.pdf" else real(name, st, siblings)))
    read = []
    real_open = duplicates.os.open
    monkeypatch.setattr(duplicates.os, "open", lambda p, *a: (read.append(p), real_open(p, *a))[1])
    plan = make_plan(client, src, dup_strategy="Skip duplicates")
    assert [os.path.basename(i["target"]) for i in plan["items"]] == ["a.pdf"]
    assert [p for p in read if os.fspath(p).endswith(".pdf")] == []


def test_a_plan_writes_down_its_new_folders_and_removes_those_left_empty(box, monkeypatch):
    src, out, client = box
    put(src, {"a.pdf": "1", "b.jpg": "2"})
    plan = make_plan(client, src)
    real = organizer.safe_move

    def refuse_images(source, *args, **kwargs):
        if source.endswith("b.jpg"):
            raise PermissionError(errno.EACCES, "Access is denied", source)
        return real(source, *args, **kwargs)
    monkeypatch.setattr(organizer, "safe_move", refuse_images)
    result = approve(client, plan).json()
    assert result["total_moved"] == 1 and [e["file"] for e in result["errors"]] == ["b.jpg"]
    assert result["created_dirs"] == [str(out), str(out / "docs")]
    assert not (out / "image").exists()  # made for b.jpg, which stayed
    assert client.post("/api/undo").json()["success"] == 1
    assert not out.exists()


def test_a_busy_answer_keeps_the_plan(box, monkeypatch):
    """The job slot is taken before the plan is used up (FS-T1 lock, FS-T5 rule)."""
    src, out, client = box
    put(src, {"a.pdf": "1"})
    plan = make_plan(client, src)
    monkeypatch.setattr(app_module, "JOB_WAIT_SECONDS", 0.1)
    held, release = threading.Event(), threading.Event()

    def hold():
        with journal.job_lock(app_module._runs_dir()):
            held.set()
            release.wait(10)
    t = threading.Thread(target=hold)
    t.start()
    held.wait(10)
    try:
        r = approve(client, plan)
        assert r.status_code == 409 and "already moving" in r.json()["detail"]
    finally:
        release.set()
        t.join()
    assert approve(client, plan).json()["total_moved"] == 1


def test_a_plan_is_never_a_dry_run(box):
    src, out, client = box
    put(src, {"a.pdf": "1"})
    plan = make_plan(client, src)
    r = client.post("/api/organize", json={"plan_id": plan["plan_id"], "dry_run": True})
    assert r.status_code == 400
    assert (src / "a.pdf").exists()


def test_the_close_question_sees_a_plan_run(box, monkeypatch):
    """Electron asks GET /api/undo before closing; it must say busy while a plan runs."""
    src, out, client = box
    put(src, {"a.pdf": "1"})
    plan = make_plan(client, src)
    seen = []
    real = organizer.safe_move

    def slow(*a, **kw):
        seen.append(client.get("/api/undo").json()["busy"])
        return real(*a, **kw)
    monkeypatch.setattr(organizer, "safe_move", slow)
    assert approve(client, plan).json()["total_moved"] == 1
    assert seen == [True]


def test_a_setting_that_is_not_text_stops_the_plan_by_name(box):
    """A hand-edited value that is not a folder is refused before anything moves (FS-T3)."""
    src, out, client = box
    put(src, {"a.pdf": "1", "b.xyz": "2"})
    app_module._app_config["other_files_location"] = 5
    for url in ("/api/preview", "/api/organize"):
        r = client.post(url, json={"folder": str(src)})
        assert r.status_code == 400 and "'Other Files'" in r.json()["detail"]
    assert sorted(tree(src)) == [str(src / "a.pdf"), str(src / "b.xyz")]


def test_a_file_that_cannot_be_planned_skips_only_itself(box, monkeypatch):
    """One odd file must not fail the whole plan (FS-T1 kept this)."""
    src, out, client = box
    put(src, {"a.pdf": "1", "b.jpg": "2"})
    real = organizer.two_part_type  # the planner's own look at how the file matched

    def odd(path, match):
        if path.endswith("b.jpg"):
            raise TypeError("something odd")
        return real(path, match)
    monkeypatch.setattr(organizer, "two_part_type", odd)
    plan = make_plan(client, src)
    assert [os.path.basename(i["source"]) for i in plan["items"]] == ["a.pdf"]
    assert [(os.path.basename(s["source"]), s["reason"]) for s in plan["skipped"]] == [
        ("b.jpg", "Could not be planned: something odd")]
    assert approve(client, plan).json()["total_moved"] == 1
    assert (src / "b.jpg").exists()


def test_a_destination_that_became_unsafe_stops_an_approved_plan(box, monkeypatch):
    """The plan may wait on screen while a link is put in place of its folder (FS-T3 gate)."""
    from core import config
    src, out, client = box
    put(src, {"a.pdf": "1", "b.jpg": "2"})
    plan = make_plan(client, src)
    real = config.is_protected
    monkeypatch.setattr(config, "is_protected",
                        lambda p, resolve=True: p.startswith(str(out / "docs")) or real(p, resolve))
    r = approve(client, plan)
    assert r.status_code == 400 and "'Documents'" in r.json()["detail"]
    assert sorted(tree(src)) == [str(src / "a.pdf"), str(src / "b.jpg")]
    assert not out.exists() and journal.load_all(app_module._runs_dir()) == []


@pytest.mark.parametrize("name", ["../Desktop", "..", "...", ".", "a:b", "a/b", "a\\b"])
def test_a_name_that_leads_out_of_downloads_is_refused(box, name):
    """A blank destination is Downloads/<name>, so a name must stay one plain folder name."""
    src, out, client = box
    before = dict(app_module._app_config)
    for r in (save(client, ("documents", [".pdf"], ""), (name, [".heic"], "")),
              client.post("/api/categories", json={"name": name, "extensions": [".heic"]})):
        assert r.status_code == 400 and "cannot be used as a category name" in r.json()["detail"]
    assert app_module._app_config == before


def test_a_bad_name_saved_by_an_older_version_is_named_so_it_can_be_deleted(box):
    src, out, client = box
    app_module._app_config.update({"..": [".heic"], ".._location": str(out / "heic")})
    r = save(client, ("documents", [".pdf"], ""), ("..", [".heic"], str(out / "heic")))
    assert r.status_code == 400 and r.json()["detail"].startswith("'..' cannot be used")
    assert save(client, ("documents", [".pdf"], "")).status_code == 200
    assert ".." not in app_module._app_config


def test_a_blank_destination_is_checked_like_a_typed_one(box, monkeypatch):
    """The default folder is built from the name, so it must pass the same checks (FS-T3)."""
    from core import config
    src, out, client = box
    monkeypatch.setattr(config, "is_protected", lambda p, resolve=True: True)
    before = dict(app_module._app_config)
    for r in (save(client, ("fonts", [".ttf"], "")),
              client.post("/api/categories", json={"name": "Fonts", "extensions": [".ttf"]})):
        assert r.status_code == 400 and "'Fonts' must not be in a system" in r.json()["detail"]
    assert app_module._app_config == before


@pytest.mark.parametrize("category", [
    {"name": "fonts", "extensions": "ttf"},  # was read letter by letter: .t, .t, .f
    {"name": "fonts", "extensions": [["ttf"]]},
    {"name": ["fonts"], "extensions": []},
    {"name": "fonts", "destination": {"path": "x"}},
    {"extensions": [".ttf"]},
])
def test_category_fields_must_have_the_right_type(box, category):
    src, out, client = box
    before = dict(app_module._app_config)
    assert client.put("/api/config", json={"categories": [category]}).status_code == 422
    assert app_module._app_config == before


# --- A name taken while the plan waits, then a crash ---

STOPPED = """
import os, sys
sys.path.insert(0, {backend!r})
from core import journal, organizer
src, out, runs, when = sys.argv[1:]
docs = os.path.join(out, 'docs')
cfg = {{'documents': ['.pdf'], 'documents_location': docs,
        'other_files': [], 'other_files_location': os.path.join(out, 'other')}}
plan = organizer.build_plan(sorted(os.path.join(src, n) for n in os.listdir(src)),
                            cfg, ['documents', 'other_files'])

def take_b(text):  # another program, which knows nothing of the plan
    os.makedirs(docs, exist_ok=True)
    with open(os.path.join(docs, 'b.pdf'), 'w') as f:
        f.write(text)

if when != 'during':
    take_b('' if when == 'empty' else 'theirs')  # while the plan waits on screen

real_append = journal.Run._append
def append(self, records, sync):  # notes how much of the journal a power cut would keep
    real_append(self, records, sync)
    if sync:
        with open(os.path.join(runs, 'synced'), 'w') as f:
            f.write(str(os.path.getsize(self.path)))
journal.Run._append = append

real_move = organizer.safe_move
def move(source, *args):
    if source.endswith('c.pdf'):
        os._exit(9)
    real_move(source, *args)
    if when == 'during':
        take_b('theirs')
    else:
        os._exit(9)  # stops before the turn of b.pdf
organizer.safe_move = move
organizer.execute_plan(plan, journal_dir=runs, folder=src)
"""


@pytest.mark.parametrize("when", ["before", "empty", "during"])
def test_a_name_taken_by_another_program_stays_its_own_after_a_crash(tmp_path, monkeypatch, when):
    """The run stops, and a power cut loses what was not on disk yet.

    Recovery takes a file at a planned name for one the run moved. So Undo would move the other
    program's file, and on macOS and Linux an empty one would be deleted as an unused claim.
    """
    src, out, runs = tmp_path / "src", tmp_path / "out", tmp_path / "runs"
    put(src, {"a.pdf": "mine a", "b.pdf": "mine b", "c.pdf": "mine c"})
    p = subprocess.run([sys.executable, "-c", STOPPED.format(backend=BACKEND),
                        str(src), str(out), str(runs), when])
    assert p.returncode == 9
    [path] = runs.glob("*.jsonl")
    with open(path, "r+b") as f:
        f.truncate(int((runs / "synced").read_text()))
    theirs = "" if when == "empty" else "theirs"
    if when == "empty":
        monkeypatch.setattr(mover, "CLAIMS_NAMES", True)  # recover as on macOS and Linux
    else:
        (src / "b.pdf").unlink()  # the user deletes it after the crash
    [run] = journal.load_all(str(runs))
    assert (out / "docs" / "b.pdf").read_text() == theirs
    assert [run.items[n]["src"] for n in run.undoable()] == [str(src / "a.pdf")]
    assert organizer.undo_run(run)["success"] == 1
    assert (out / "docs" / "b.pdf").read_text() == theirs
    assert (src / "a.pdf").read_text() == "mine a" and (src / "c.pdf").read_text() == "mine c"


def test_what_cannot_be_moved_any_more_is_not_written_down(box):
    """Only what the run can still do is journaled, and the progress counts only that."""
    src, out, client = box
    put(src, {"a.pdf": "1", "b.pdf": "2", "c.pdf": "3"})
    make_plan(client, src)
    put(out, {"docs/b.pdf": "theirs"})
    (src / "c.pdf").unlink()
    progress = []
    result = organizer.execute_plan(app_module._plan[2], lambda *step: progress.append(step),
                                    journal_dir=app_module._runs_dir(), folder=str(src))
    assert progress == [(1, 1, "a.pdf")]
    assert {os.path.basename(s["source"]): (s["reason"], s["match"]) for s in result["skipped"]} == {
        "b.pdf": ("Its new name was taken after the plan was made", str(out / "docs" / "b.pdf")),
        "c.pdf": ("No longer there", None)}
    [run] = journal.load_all(app_module._runs_dir())
    assert [i["src"] for i in run.items.values()] == [str(src / "a.pdf")]
