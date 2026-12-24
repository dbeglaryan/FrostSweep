"""FrostSweep FastAPI backend — local HTTP API for file organization."""

from __future__ import annotations

import argparse
import copy
import csv
import io
import logging
import os
import sys
import threading
import uuid
from dataclasses import asdict
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from core import config as cfg
from core import duplicates, journal, safety, scanner
from core.config import ConfigDict
from core.filters import apply_filters
from core.organizer import (
    DestinationError, Plan, build_plan, check_destinations, dry_run_result, execute_plan,
    folder_replaced, undo_run,
)

logger = logging.getLogger(__name__)

app = FastAPI(title="FrostSweep API", version="2.0.0")

# Restrict CORS to localhost origins only (Electron + Vite dev server)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:19542",
        "http://127.0.0.1:19542",
        "file://",
    ],
    allow_methods=["*"],
    allow_headers=["*"],
)

# --- App state (guarded by lock) ---
CONFIG_DIR: str = os.path.dirname(os.path.abspath(__file__))
_config_path: str = os.path.join(CONFIG_DIR, 'frostsweep_config.json')
_recent_path: str = os.path.join(CONFIG_DIR, 'recent_folders.json')
_app_config: ConfigDict = cfg.load_config(_config_path)
_recent_folders: list[str] = cfg.load_recent_folders(_recent_path)
# The newest plan only: (id, source folder, plan, left-alone summary). It runs once.
_plan: tuple[str, str, Plan, dict[str, Any]] | None = None
_categories_version = 0  # goes up whenever the categories change
_state_lock = threading.Lock()


JOB_WAIT_SECONDS = 2.0
STATUS_WAIT_SECONDS = 0.5  # two status calls may overlap; shorter than Electron's 2 second limit


def _categories() -> list[str]:
    return cfg.get_categories(_app_config)


def _categories_changed() -> None:
    """Call with _state_lock held. A plan made with the old categories must not run."""
    global _plan, _categories_version
    _plan = None
    _categories_version += 1


def _runs_dir() -> str:
    """Undo journals live beside the settings file."""
    return os.path.join(os.path.dirname(_config_path), 'runs')


@app.exception_handler(journal.Busy)
def _busy(_request: Request, _exc: journal.Busy) -> JSONResponse:
    return JSONResponse({"detail": "FrostSweep is already moving files. Try again when it has finished."}, 409)


@app.exception_handler(DestinationError)
def _bad_destination(_request: Request, exc: DestinationError) -> JSONResponse:
    return JSONResponse({"detail": str(exc)}, 400)


# --- Path validation ---
def _validate_folder(folder: str) -> str:
    """Validate and resolve a folder path. Raises HTTPException on invalid input."""
    if not folder.strip():
        # realpath('') is the backend's own working folder, which nobody chose.
        raise HTTPException(400, "Choose a folder")
    if safety.reserved_part(os.path.expanduser(folder)):
        # Resolving would turn 'photos.' into 'photos', and the run would sort the wrong folder.
        raise HTTPException(400, "Windows reads this folder's name as another name. Rename it first.")
    resolved = os.path.realpath(os.path.expanduser(folder))
    if not os.path.isdir(resolved):
        raise HTTPException(400, "Invalid folder path")
    refusal = safety.source_refusal(resolved)
    if refusal:
        raise HTTPException(403, refusal)
    return resolved


def _validate_save_path(save_path: str) -> str:
    """Validate an export save path. Must be in a user-writable location."""
    resolved = os.path.realpath(os.path.expanduser(save_path))
    parent = os.path.dirname(resolved)
    if not os.path.isdir(parent):
        raise HTTPException(400, f"Parent directory does not exist: {parent}")
    ext = os.path.splitext(resolved)[1].lower()
    if ext not in ('.csv', '.json', '.txt', '.log', '.xlsx'):
        raise HTTPException(400, "Export only supports .csv, .json, .txt, .log files")
    return resolved


# --- Pydantic models ---
class ScanRequest(BaseModel):
    folder: str
    recursive: bool = False

class FilterParams(BaseModel):
    min_size_mb: float | None = None
    max_size_mb: float | None = None
    after_date: str | None = None
    before_date: str | None = None
    ext_whitelist: list[str] | None = None
    ext_blacklist: list[str] | None = None

# "Rename" adds a number to a taken name. "Skip duplicates" leaves identical copies behind.
DupStrategy = Literal["Rename", "Skip duplicates"]

class OrganizeRequest(BaseModel):
    plan_id: str | None = None  # carry out this plan; everything else is then ignored
    folder: str = ""  # without a plan: plan this folder and carry it out in one step
    recursive: bool = False
    filters: FilterParams = Field(default_factory=FilterParams)
    dup_strategy: DupStrategy = "Rename"
    move_unknown: bool | None = None  # None: yes for one folder, no for subfolders
    dry_run: bool = False

class UndoRequest(BaseModel):
    run_id: str | None = None

class PreviewRequest(BaseModel):
    folder: str
    recursive: bool = False
    filters: FilterParams = Field(default_factory=FilterParams)
    dup_strategy: DupStrategy = "Rename"
    move_unknown: bool | None = None  # None: yes for one folder, no for subfolders

class DuplicatesRequest(BaseModel):
    folder: str
    recursive: bool = False

class AddCategoryRequest(BaseModel):
    name: str
    extensions: list[str] = []
    destination: str | None = None

class ExportLogRequest(BaseModel):
    save_path: str

class CategoryIn(BaseModel):
    # Typed, so a string sent as the extension list is refused instead of read letter by letter.
    name: str
    extensions: list[str] = []
    destination: str | None = None

class ConfigUpdateRequest(BaseModel):
    categories: list[CategoryIn] = []


# --- Shared by preview and organize ---
def _collect(
    folder: str, recursive: bool, filters: FilterParams, move_unknown: bool | None,
    config: ConfigDict,
) -> tuple[list[str], scanner.FolderScan, int]:
    """Files a run may move, what it leaves alone and why, and how many the filters left out.

    Preview and organize both use this, so they always start from the same list.
    """
    found = scanner.scan_folder(folder, recursive)
    files = apply_filters(
        found.files,
        min_size_mb=filters.min_size_mb,
        max_size_mb=filters.max_size_mb,
        after_date=filters.after_date,
        before_date=filters.before_date,
        ext_whitelist=filters.ext_whitelist,
        ext_blacklist=filters.ext_blacklist,
        known=scanner.known_extensions(config),
    )
    filtered_out = len(found.files) - len(files)
    # Unknown types inside subfolders usually belong to something. Leave them by default.
    if not (move_unknown if move_unknown is not None else not recursive):
        files, unknown = scanner.split_unknown(files, config)
        for path in unknown:
            found.skip(path, 'unknown type')
    return files, found, filtered_out


# --- Endpoints ---
@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "version": app.version}


@app.get("/api/config")
def get_config() -> dict[str, Any]:
    with _state_lock:
        return {
            "config": _app_config,
            "categories": _categories(),
        }


@app.put("/api/config")
def update_config(req: ConfigUpdateRequest) -> dict[str, Any]:
    global _app_config
    categories: list[dict[str, Any]] = [
        {'name': c.name, 'extensions': c.extensions, 'destination': c.destination}
        for c in req.categories
    ]
    # A name that cannot be used has no default folder to check. update_config_from_categories
    # refuses it by name. Not resolved: a destination may go through a link an archive left in
    # a folder FrostSweep sorts. Each run resolves its destinations only after checking for that.
    keys = [cfg.category_key(c['name']) for c in categories]
    destinations = [
        ('', None) if cfg.category_name_problem(key)
        else cfg.normalize_destination(c['destination'], key, resolve=False)
        for c, key in zip(categories, keys)
    ]
    problems = [error for _, error in destinations if error]
    if problems:
        raise HTTPException(400, " ".join(problems))
    for category, (path, _) in zip(categories, destinations):
        category['destination'] = path
    with _state_lock:
        if categories:
            try:
                _app_config = cfg.update_config_from_categories(categories, _app_config)
            except ValueError as e:
                raise HTTPException(400, str(e))
            _categories_changed()
        cfg.save_config(_config_path, _app_config)
        return {"config": _app_config, "categories": _categories()}


@app.get("/api/recent-folders")
def get_recent_folders() -> dict[str, list[str]]:
    with _state_lock:
        return {"folders": _recent_folders}


@app.post("/api/scan")
def scan_directory(req: ScanRequest) -> dict[str, Any]:
    global _recent_folders
    folder = _validate_folder(req.folder)
    with _state_lock:
        _recent_folders = cfg.save_recent_folder(_recent_path, folder, _recent_folders)
        config = copy.deepcopy(_app_config)
    # Reading every file takes a while, so it happens outside the lock that guards the settings.
    found = scanner.scan_folder(folder, req.recursive)
    extensions = scanner.scan_extensions(found.files, scanner.known_extensions(config))
    stats = scanner.compute_scan_stats(found.files, config, cfg.get_categories(config))
    return {"extensions": extensions, "stats": stats, "left_alone": found.summary()}


@app.post("/api/preview")
def preview(req: PreviewRequest) -> dict[str, Any]:
    """Make a plan and keep it under a new id. Nothing moves until the plan is approved."""
    global _plan
    folder = _validate_folder(req.folder)
    with _state_lock:
        config = copy.deepcopy(_app_config)
        version = _categories_version
    # Listing and comparing files takes a while, so it happens outside the lock.
    files, found, filtered_out = _collect(folder, req.recursive, req.filters, req.move_unknown, config)
    plan = build_plan(files, config, cfg.get_categories(config), req.dup_strategy, found.left_alone,
                      folder=folder, folder_id=found.folder_id)
    plan_id = uuid.uuid4().hex
    left_alone = found.summary()
    with _state_lock:
        if version != _categories_version:
            raise HTTPException(409, "The categories changed while the plan was being made. Review a new plan.")
        _plan = (plan_id, folder, plan, left_alone)
    return {
        "plan_id": plan_id,
        "folder": folder,
        "total": len(plan.items),
        "total_size_bytes": sum(i.size for i in plan.items),
        "filtered_out": filtered_out,
        "items": [
            {"source": i.source, "target": i.target, "category": i.category,
             "size": i.size, "renamed": i.renamed}
            for i in plan.items
        ],
        "skipped": [asdict(s) for s in plan.skipped],
        "left_alone": left_alone,
    }


@app.post("/api/organize")
def organize(req: OrganizeRequest) -> dict[str, Any]:
    """Carry out the plan with this id, or plan a folder and carry it out in one step."""
    global _plan
    if req.plan_id is not None and req.dry_run:
        # Moving files here would surprise a caller who asked for a dry run.
        raise HTTPException(400, "Send plan_id or dry_run, not both. A plan already shows what would move.")
    if req.plan_id is None:
        folder = _validate_folder(req.folder)
        with _state_lock:
            config = copy.deepcopy(_app_config)
    # The job slot is taken before the plan is used up, so a busy answer keeps the plan.
    with journal.job_lock(_runs_dir(), JOB_WAIT_SECONDS):
        journal.load_all(_runs_dir())  # settle an interrupted run before its files move again
        if req.plan_id is not None:
            with _state_lock:
                if _plan is None or _plan[0] != req.plan_id:
                    raise HTTPException(409, "This plan is out of date. Review a new plan.")
                _, folder, plan, left_alone = _plan
                _plan = None  # a plan runs once
                # Any change to the categories clears the plan, so these are the ones it was made with.
                config = copy.deepcopy(_app_config)
            # The plan may have waited on screen while a destination became unsafe, for example
            # through a link put in its place. Check again, as a new plan would. The run itself
            # checks the folder each file is in and the one it goes to, before it starts and
            # before each move. Not if the folder being sorted was replaced meanwhile: this
            # check would look below it through what took its place, and then the run moves
            # nothing anyway.
            if not folder_replaced(folder, plan.folder_id):
                check_destinations(config, folder)
        else:
            files, found, _ = _collect(folder, req.recursive, req.filters, req.move_unknown, config)
            left_alone = found.summary()
            plan = build_plan(files, config, cfg.get_categories(config), req.dup_strategy,
                              found.left_alone, folder=folder, folder_id=found.folder_id)
            if req.dry_run:
                return {**dry_run_result(plan), 'left_alone': left_alone}
        try:
            result = execute_plan(plan, journal_dir=_runs_dir(), folder=folder)
        except OSError as e:
            raise HTTPException(500, f"Nothing was moved, because the undo record could not be saved: {e}")
    result['left_alone'] = left_alone
    return result


@app.get("/api/undo")
def undo_status() -> dict[str, Any]:
    """What Undo would do now. The UI asks on load and after every run."""
    try:
        with journal.job_lock(_runs_dir(), STATUS_WAIT_SECONDS):
            run = journal.newest_undoable(journal.load_all(_runs_dir()))
    except journal.Busy:
        return {"busy": True, "run": None}
    if run is None:
        return {"busy": False, "run": None}
    return {"busy": False, "run": {
        "id": run.id, "started": run.info.get('started', ''),
        "folder": run.info.get('folder', ''), "count": len(run.undoable()),
    }}


@app.post("/api/undo")
def undo(req: UndoRequest | None = None) -> dict[str, Any]:
    with journal.job_lock(_runs_dir(), JOB_WAIT_SECONDS):
        run = journal.newest_undoable(journal.load_all(_runs_dir()))
        if run is None:
            return {"success": 0, "failed": 0, "errors": ["Nothing to undo"], "conflicts": [], "remaining": 0}
        if req and req.run_id and req.run_id != run.id:
            raise HTTPException(409, "Another run is now the latest one. Check it and press Undo again.")
        return undo_run(run)


@app.post("/api/duplicates")
def find_duplicates(req: DuplicatesRequest) -> dict[str, Any]:
    folder = _validate_folder(req.folder)
    found = scanner.scan_folder(folder, req.recursive)
    return {**duplicates.detect_duplicates(found.files), "left_alone": found.summary()}


@app.post("/api/categories")
def add_category(req: AddCategoryRequest) -> dict[str, Any]:
    global _app_config
    key = cfg.category_key(req.name)
    # A name that cannot be used has no default folder to check. add_category refuses it.
    # Not resolved, as in update_config.
    destination, error = (
        ('', None) if cfg.category_name_problem(key)
        else cfg.normalize_destination(req.destination, key, resolve=False))
    if error:
        raise HTTPException(400, error)
    with _state_lock:
        _app_config, error = cfg.add_category(_app_config, req.name, req.extensions, destination)
        if error:
            raise HTTPException(400, error)
        _categories_changed()
        cfg.save_config(_config_path, _app_config)
        return {"config": _app_config, "categories": _categories()}


@app.delete("/api/categories/{name}")
def delete_category(name: str) -> dict[str, Any]:
    global _app_config
    with _state_lock:
        _app_config, error = cfg.delete_category(_app_config, name)
        if error:
            raise HTTPException(400, error)
        _categories_changed()
        cfg.save_config(_config_path, _app_config)
        return {"config": _app_config, "categories": _categories()}


@app.post("/api/export-log")
def export_log(req: ExportLogRequest) -> dict[str, str]:
    with journal.job_lock(_runs_dir(), JOB_WAIT_SECONDS):
        logs = (journal.log_rows(run) for run in journal.load_all(_runs_dir()))
        log_data = next((rows for rows in logs if rows), None)
    if not log_data:
        raise HTTPException(400, "No log data to export")

    save_path = _validate_save_path(req.save_path)
    try:
        output = io.StringIO()
        if log_data:
            writer = csv.DictWriter(output, fieldnames=log_data[0].keys())
            writer.writeheader()
            writer.writerows(log_data)
        with open(save_path, 'w', newline='') as f:
            f.write(output.getvalue())
        return {"saved": save_path}
    except PermissionError:
        raise HTTPException(403, f"Permission denied writing to: {save_path}")
    except OSError as e:
        raise HTTPException(500, f"Failed to export: {e}")


if __name__ == "__main__":
    import uvicorn
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=19542)
    parser.add_argument("--config-dir", type=str, default=None)
    args = parser.parse_args()
    if getattr(sys, 'frozen', False) and not args.config_dir:
        # Without it, settings would be written inside the program folder.
        parser.error("--config-dir is required in the packaged backend")
    if args.config_dir:
        CONFIG_DIR = os.path.abspath(args.config_dir)
        os.makedirs(CONFIG_DIR, exist_ok=True)
        _config_path = os.path.join(CONFIG_DIR, 'frostsweep_config.json')
        _recent_path = os.path.join(CONFIG_DIR, 'recent_folders.json')
        _app_config = cfg.load_config(_config_path)
        _recent_folders = cfg.load_recent_folders(_recent_path)
    uvicorn.run(app, host="127.0.0.1", port=args.port)
