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
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from core import config as cfg
from core import duplicates, journal, safety, scanner
from core.config import ConfigDict
from core.filters import apply_filters
from core.organizer import DestinationError, build_preview, organize_files, undo_run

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
_state_lock = threading.Lock()


JOB_WAIT_SECONDS = 2.0
STATUS_WAIT_SECONDS = 0.5  # two status calls may overlap; shorter than Electron's 2 second limit


def _categories() -> list[str]:
    return cfg.get_categories(_app_config)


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

class OrganizeRequest(BaseModel):
    folder: str
    recursive: bool = False
    filters: FilterParams = Field(default_factory=FilterParams)
    dup_strategy: str = "Rename"
    move_unknown: bool | None = None  # None: yes for one folder, no for subfolders
    dry_run: bool = False

class UndoRequest(BaseModel):
    run_id: str | None = None

class PreviewRequest(BaseModel):
    folder: str
    recursive: bool = False
    filters: FilterParams = Field(default_factory=FilterParams)
    dup_strategy: str = "Rename"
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

class ConfigUpdateRequest(BaseModel):
    categories: list[dict[str, Any]] = []


# --- Shared by preview and organize ---
def _collect(
    folder: str, recursive: bool, filters: FilterParams, move_unknown: bool | None,
    config: ConfigDict,
) -> tuple[list[str], dict[str, Any]]:
    """Files a run may move, and a summary of what it leaves alone.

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
    # Unknown types inside subfolders usually belong to something. Leave them by default.
    if not (move_unknown if move_unknown is not None else not recursive):
        files, unknown = scanner.split_unknown(files, config)
        for path in unknown:
            found.skip(path, 'unknown type')
    return files, found.summary()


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
    destinations = [
        cfg.normalize_destination(c.get('destination'), str(c.get('name', '')))
        for c in req.categories
    ]
    problems = [error for _, error in destinations if error]
    if problems:
        raise HTTPException(400, " ".join(problems))
    for category, (path, _) in zip(req.categories, destinations):
        category['destination'] = path
    with _state_lock:
        if req.categories:
            _app_config = cfg.update_config_from_categories(req.categories, _app_config)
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
    folder = _validate_folder(req.folder)
    with _state_lock:
        config = copy.deepcopy(_app_config)
    files, left_alone = _collect(folder, req.recursive, req.filters, req.move_unknown, config)
    result = build_preview(files, config, cfg.get_categories(config), req.dup_strategy)
    return {"preview": result, "total": len(result), "left_alone": left_alone}


@app.post("/api/organize")
def organize(req: OrganizeRequest) -> dict[str, Any]:
    folder = _validate_folder(req.folder)
    with _state_lock:
        config = copy.deepcopy(_app_config)
    with journal.job_lock(_runs_dir(), JOB_WAIT_SECONDS):
        journal.load_all(_runs_dir())  # settle an interrupted run before its files move again
        files, left_alone = _collect(folder, req.recursive, req.filters, req.move_unknown, config)
        try:
            result = organize_files(
                files, config, cfg.get_categories(config),
                dup_strategy=req.dup_strategy,
                dry_run=req.dry_run,
                journal_dir=_runs_dir(),
                folder=folder,
            )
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
    key = req.name.strip().lower().replace(' ', '_')
    destination, error = cfg.normalize_destination(req.destination, key)
    if error:
        raise HTTPException(400, error)
    with _state_lock:
        _app_config, error = cfg.add_category(_app_config, req.name, req.extensions, destination)
        if error:
            raise HTTPException(400, error)
        cfg.save_config(_config_path, _app_config)
        return {"config": _app_config, "categories": _categories()}


@app.delete("/api/categories/{name}")
def delete_category(name: str) -> dict[str, Any]:
    global _app_config
    with _state_lock:
        _app_config, error = cfg.delete_category(_app_config, name)
        if error:
            raise HTTPException(400, error)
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
