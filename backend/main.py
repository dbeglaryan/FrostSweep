"""FrostSweep FastAPI backend — local HTTP API for file organization."""

from __future__ import annotations

import argparse
import contextlib
import copy
import csv
import errno
import hmac
import io
import json
import logging
import math
import os
import re
import sys
import threading
import uuid
from collections.abc import Callable, Iterator, Mapping
from dataclasses import asdict
from datetime import datetime
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import ASGIApp, Receive, Scope, Send

from core import config as cfg
from core import duplicates, families, history, journal, parent, safety, scanner, syncroots
from core.config import ConfigDict
from core.families import Families
from core.filters import apply_filters
from core.jobs import JobBusy, JobSlot, Kind, LookingFirst, Stopped, Watch
from core.organizer import (
    ContentTypes, DestinationError, Plan, build_plan, check_destinations, download_origins,
    dry_run_result, execute_plan, folder_replaced, match_details, plan_families, undo_run,
)
from core.rules import RuleTable, compile_rules
from version import VERSION

logger = logging.getLogger(__name__)


class AsciiJSONResponse(JSONResponse):
    """JSON in which every other character than ASCII is written as its number. A file name on
    disk can hold half a character, which JSON sent as UTF-8 cannot, and one such name would turn
    the whole reply into an error. A client reads the same text either way."""

    def render(self, content: Any) -> bytes:
        return json.dumps(content, allow_nan=False, separators=(',', ':')).encode('ascii')


# No redirects: the address a redirect names comes from the call itself, and a client that
# follows it sends its headers along. A path with a slash too many is a 404.
app = FastAPI(title="FrostSweep API", version=VERSION, redirect_slashes=False,
              default_response_class=AsciiJSONResponse)


# --- Who may call ---
# Every program on this computer can reach this port, and so can any web page that a browser
# here shows. What they can do is move files, so three things are checked before anything else:
#
#   Host    must be this computer. A web page can point its own name at 127.0.0.1 after it has
#           loaded (DNS rebinding), and then the browser lets it read the replies. Its calls
#           still carry that name.
#   Origin  must be the app's own page, when a browser says which page is calling. A browser
#           sends some POSTs of any page without asking first, and only hides the reply.
#   secret  the desktop shell makes a new one for each start, and gives it to this process in
#           its environment and to its own page. Nothing else has it.
#
# A backend run from the source without a secret is in development mode: it checks the first two
# only, so that the page works in a plain browser. The packaged one does not start then.
TOKEN_HEADER = 'X-FrostSweep-Token'
TOKEN_VARIABLE = 'FROSTSWEEP_TOKEN'
# Taken out of the environment at once, so that nothing this process starts inherits it.
_token: str | None = os.environ.pop(TOKEN_VARIABLE, None) or None
_development = False  # set only at the end of this file. Without it and a secret, all is refused

_HOSTS = {b'127.0.0.1', b'localhost'}
PAGE_ORIGINS = ["file://"]  # the packaged app's page
if not getattr(sys, 'frozen', False):
    PAGE_ORIGINS += [  # the page server in development, and FastAPI's own /docs page
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:19542",
        "http://127.0.0.1:19542",
    ]


def _header(scope: Scope, name: bytes) -> list[bytes]:
    return [value for key, value in scope['headers'] if key == name]


def _host_allowed(scope: Scope) -> bool:
    hosts = _header(scope, b'host')
    if len(hosts) != 1:
        return False
    name, colon, port = hosts[0].lower().partition(b':')
    return name in _HOSTS and (port.isdigit() if colon else True)


def _page_allowed(scope: Scope) -> bool:
    allowed = {origin.encode() for origin in PAGE_ORIGINS}
    return all(origin in allowed for origin in _header(scope, b'origin'))


def _secret_given(scope: Scope) -> bool:
    if _token is None:
        return _development
    given = _header(scope, TOKEN_HEADER.lower().encode())
    # Compared in constant time, so that the time a refusal takes says nothing about the secret.
    return len(given) == 1 and hmac.compare_digest(given[0], os.fsencode(_token))


class _Check:
    """Refuses a call before any endpoint sees it. refusal gives the reply, or None to let the
    call through."""

    def __init__(self, app: ASGIApp, refusal: Callable[[Scope], JSONResponse | None]) -> None:
        self.app = app
        self.refusal = refusal

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope['type'] == 'websocket':
            await send({'type': 'websocket.close', 'code': 1008})  # there are none here
            return
        refused = self.refusal(scope) if scope['type'] == 'http' else None
        await (refused or self.app)(scope, receive, send)


def _refuse_other_places(scope: Scope) -> JSONResponse | None:
    if not _host_allowed(scope):
        return _reply(403, 'wrong_host', "FrostSweep answers only calls to this computer.")
    if not _page_allowed(scope):
        return _reply(403, 'wrong_origin', "FrostSweep answers only its own page.")
    return None


def _refuse_strangers(scope: Scope) -> JSONResponse | None:
    # The path as the router reads it. Health says only that the backend runs, and its version.
    if scope['path'] == '/api/health' or _secret_given(scope):
        return None
    return _reply(401, 'wrong_token', "This call is missing the secret of this FrostSweep.")


# The last one added is asked first. The secret comes after CORS, which answers the question a
# browser asks before a call (it carries no secret) and lets the app's page read a refusal.
app.add_middleware(_Check, refusal=_refuse_strangers)
app.add_middleware(CORSMiddleware, allow_origins=PAGE_ORIGINS, allow_methods=["*"],
                   allow_headers=["*"])
app.add_middleware(_Check, refusal=_refuse_other_places)

# --- App state (guarded by lock) ---
CONFIG_DIR: str = os.path.dirname(os.path.abspath(__file__))
_config_path: str = os.path.join(CONFIG_DIR, 'frostsweep_config.json')
_recent_path: str = os.path.join(CONFIG_DIR, 'recent_folders.json')


def _runs_dir() -> str:
    """Undo journals live beside the settings file."""
    return os.path.join(os.path.dirname(_config_path), 'runs')


def _used_before() -> bool:
    """True when FrostSweep was already used with this settings folder: it keeps the recent
    folders or the record of a run there, and only using it makes those. Such an install
    keeps the defaults it sorted with if it never saved rules of its own (load_config)."""
    return os.path.lexists(_recent_path) or journal.has_runs(_runs_dir())


def _old_defaults() -> bool:
    """Whether the defaults to use without usable settings are the old ones. Each start saves the
    settings, so when their file is there, use alone says nothing about which defaults this
    install has. Then what is left in the file decides, and after that where its runs moved files."""
    if not os.path.lexists(_config_path):
        return _used_before()
    old = cfg.had_old_defaults(_config_path)
    return bool(cfg.sorted_with_old_defaults(journal.sorted_into(_runs_dir())) if old is None else old)


_app_config: ConfigDict = cfg.load_config(_config_path, _used_before())
_recent_folders: list[str] = cfg.load_recent_folders(_recent_path)
# What was wrong with the settings file when it was read, as a row of the settings' warnings.
_settings_warning: dict[str, Any] | None = None
# True while the settings file is there and cannot be read. The defaults are in use then, and must
# not be saved over the user's own rules.
_settings_unread = False
# True once the user's rules could be read after all. Whoever loaded the settings before that still
# shows the defaults, and can send them as the whole list.
_defaults_were_shown = False
# The newest plan only: (id, source folder, plan, left-alone summary). It runs once.
_plan: tuple[str, str, Plan, dict[str, Any]] | None = None
_categories_version = 0  # goes up whenever the categories change
# Held only to read or change the settings and the plan kept above, never while files are read
# or moved, so the settings answer at once while a job runs.
_state_lock = threading.Lock()
_jobs = JobSlot()


# How long a job waits for the undo record while another FrostSweep, or a look at what Undo would
# do, has it. A second job in this backend does not wait: _jobs refuses it at once.
JOB_WAIT_SECONDS = 2.0
# How long the start waits for a settings file that another program holds.
SETTINGS_WAIT_SECONDS = 1.0
# How long a job waits for the plan being made to stop, which takes a moment only.
PLAN_WAIT_SECONDS = 5.0
STATUS_WAIT_SECONDS = 0.5  # two status calls may overlap; shorter than Electron's 2 second limit
# The most files /api/origins reads in one call. Each is read, and the plan shows its rows 200
# at a time, so the UI asks for the rows on screen.
MAX_ORIGINS = 200
# The most rows /api/history returns in one call. Each file among them is looked at on the disk.
MAX_HISTORY = 200


def _categories() -> list[str]:
    return cfg.get_categories(_app_config)


def _categories_changed() -> None:
    """Call with _state_lock held. A plan made with the old categories must not run."""
    global _plan, _categories_version
    _plan = None
    _categories_version += 1


def _config_reply() -> dict[str, Any]:
    """The settings as every settings endpoint returns them. Call with _state_lock held. A copy,
    because the reply is written after the lock is free again."""
    return {"config": copy.deepcopy(_app_config), "categories": _categories(),
            "warnings": [*([_settings_warning] if _settings_warning else []),
                         *cfg.rule_warnings(_app_config)]}


def _file_warning(code: str, detail: str) -> dict[str, Any]:
    """A row of the settings' warnings about the file, so about no type and no category."""
    return {'code': code, 'extension': '', 'categories': [], 'detail': detail}


def _read_settings(wait: float = 0) -> None:
    """Take the settings from their file. Call with _state_lock held, or at the start.

    A file that holds no settings is kept under another name, because the next save would take its
    place. One that cannot be read stays where it is, and nothing is saved until it can be.
    """
    global _app_config, _settings_warning, _settings_unread, _defaults_were_shown
    warning: dict[str, Any] | None = None
    unread = False
    saved: ConfigDict | None = None
    try:
        try:
            saved = cfg.read_config(_config_path, wait)
            old = saved is None and _old_defaults()
        except cfg.DamagedConfig as e:
            old = _old_defaults()  # before the file gets another name
            kept = cfg.keep_damaged(_config_path)
            logger.error(f"The settings file was damaged ({e}). It is kept as {kept}")
            warning = _file_warning('settings_damaged', (
                "The settings file was damaged, so FrostSweep started with its default rules. "
                f"The damaged file is kept as {os.path.basename(kept)} in the same folder."))
    except OSError as e:
        if _settings_unread:
            return  # as it was, so a plan made with the defaults meanwhile can still run
        logger.error(f"The settings file cannot be read: {e}")
        old = _old_defaults()
        unread = True
        warning = _file_warning('settings_unreadable', (
            "The settings file cannot be read, so the default rules are in use and no change can "
            "be saved. Another program may have the file open."))
    # The defaults in use since the file could not be read stay: files may be sorted with them.
    if saved is not None or not _settings_unread:
        _app_config = cfg.config_to_use(saved, old)
    _defaults_were_shown = _settings_unread and saved is not None
    _settings_warning, _settings_unread = warning, unread
    _categories_changed()


def _use_settings(config: ConfigDict) -> None:
    """Save these settings, and only then use them. Call with _state_lock held. Raises ApiError
    when they cannot be saved, and then nothing has changed."""
    global _app_config
    if _settings_unread:
        # Also once it can be read again: these settings were made from the defaults, and whoever
        # sent them has not seen the user's own rules yet. get_config reads those.
        raise ApiError(500, 'settings_not_saved',
                       "Nothing was changed, because the settings file could not be read. "
                       "Load the settings again first.", cause='other')
    try:
        cfg.save_config(_config_path, config)
    except OSError as e:
        raise ApiError(500, 'settings_not_saved',
                       f"Nothing was changed, because the settings could not be saved: {e}",
                       cause=_write_cause(e)) from e
    if config is not _app_config:
        _app_config = config
        _categories_changed()


def _keep_rules_not_shown(config: ConfigDict) -> str | None:
    """Keep a copy of the settings file when this whole list of rules changes or leaves out one of
    the user's own, and may have been made from the defaults. Returns the path of the copy, or None
    when none is needed. Call with _state_lock held.

    Who reads the settings proves nothing about who sends them: the page keeps what it loaded, and
    the desktop shell asks for them too. So the first such list is saved, as it can be right, and
    nothing is lost if it is not.
    """
    if not _defaults_were_shown or all(config.get(k) == v for k, v in _app_config.items()):
        return None
    try:
        return cfg.keep_copy(_config_path)
    except OSError as e:
        raise ApiError(500, 'settings_not_saved',
                       "Nothing was changed, because the rules saved before could not be kept: "
                       f"{e}", cause=_write_cause(e)) from e


def _save_first_rules() -> None:
    """Save the rules of an install that has none saved yet. Called whenever its file was read.

    Which defaults an install starts with depends on whether it was used before
    (_used_before). Using it leaves recent folders and runs behind, so unless its rules are
    saved now, a new install would be taken for an older one at its next start and its files
    would go to other folders.
    """
    if not _settings_unread and not os.path.lexists(_config_path):
        try:
            cfg.save_config(_config_path, _app_config)
        except OSError as e:  # FrostSweep still works, and each change says that it is not saved
            logger.error(f"The first settings could not be saved: {e}")


# --- Error replies ---
# Every error reply is {"detail": ..., "code": ...}. detail is the sentence older clients show,
# so it stays as it was. code never changes, so scripts and the UI can tell errors apart
# without reading the sentence. The README lists every code.

class ApiError(HTTPException):
    """An error reply with its code. extra goes into the reply too, such as the cause of a
    failed write."""

    def __init__(self, status_code: int, code: str, detail: str, **extra: str) -> None:
        super().__init__(status_code, detail)
        self.code = code
        self.extra = extra


# Replies that FastAPI makes by itself, for a path or method no endpoint has.
_STATUS_CODES = {404: 'not_found', 405: 'method_not_allowed'}


def _reply(status: int, code: str, detail: Any, headers: Mapping[str, str] | None = None,
           **extra: str) -> JSONResponse:
    return AsciiJSONResponse({"detail": detail, "code": code, **extra}, status, headers=headers)


@app.exception_handler(StarletteHTTPException)
def _http_error(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
    if isinstance(exc, ApiError):
        return _reply(exc.status_code, exc.code, exc.detail, exc.headers, **exc.extra)
    return _reply(exc.status_code, _STATUS_CODES.get(exc.status_code, 'http_error'),
                  exc.detail, exc.headers)


@app.exception_handler(RequestValidationError)
def _invalid_request(_request: Request, exc: RequestValidationError) -> JSONResponse:
    # detail keeps FastAPI's own list of what is wrong with the request, as before.
    # It repeats what was sent, and JSON has no NaN or infinity.
    return _reply(422, 'invalid_request', jsonable_encoder(exc.errors(), custom_encoder={
        float: lambda number: number if math.isfinite(number) else str(number)}))


@app.exception_handler(Exception)
def _unexpected(_request: Request, _exc: Exception) -> JSONResponse:
    # Any error no other handler takes. Without this the reply is the bare text "Internal
    # Server Error", which has no code. The error is still raised again afterwards, so it is
    # logged as before.
    return _reply(500, 'internal_error', "Something unexpected went wrong in FrostSweep.")


@app.exception_handler(journal.Busy)
def _busy(_request: Request, _exc: journal.Busy) -> JSONResponse:
    return _reply(409, 'busy',
                  "FrostSweep is already moving files. Try again when it has finished.")


# What a job that is refused is told about the one that runs.
_RUNNING: dict[Kind, str] = {
    'organize': "FrostSweep is already moving files.",
    'undo': "FrostSweep is putting files back.",
    'duplicates': "FrostSweep is looking for copies.",
    'preview': "FrostSweep is looking through a folder.",
}


@app.exception_handler(JobBusy)
def _job_running(_request: Request, exc: JobBusy) -> JSONResponse:
    return _reply(409, 'busy', f"{_RUNNING[exc.kind]} Try again when it has finished.")


@app.exception_handler(Stopped)
def _job_stopped(_request: Request, _exc: Stopped) -> JSONResponse:
    # Only a job that looks ends this way. A stopped run or Undo has a result, which says so.
    return _reply(409, 'stopped', "Stopped before it had finished. Nothing was moved.")


@app.exception_handler(DestinationError)
def _bad_destination(_request: Request, exc: DestinationError) -> JSONResponse:
    return _reply(400, 'bad_destination', str(exc))


# A full disk. EDQUOT is a full quota, which the user fixes the same way.
_NO_SPACE = {errno.ENOSPC, getattr(errno, 'EDQUOT', errno.ENOSPC)}


def _write_cause(e: OSError) -> str:
    """Why a write failed, as the UI tells it: no_space, no_permission or other."""
    winerror = getattr(e, 'winerror', None)
    if e.errno in _NO_SPACE or winerror in (39, 112):  # Windows: the disk is full
        return 'no_space'
    if winerror in (32, 33):
        # Python calls a file another program holds open "permission denied". The
        # permissions are fine, and trying again later usually works.
        return 'other'
    if isinstance(e, PermissionError) or e.errno == errno.EROFS:
        return 'no_permission'
    return 'other'


# How each job's reply begins when its undo record cannot be saved or opened.
_NOT_MOVED = "Nothing was moved, because the undo record could not be saved"
_NOT_PUT_BACK = "Nothing was put back, because the undo record could not be opened"
_NOT_EXPORTED = "No log was exported, because the undo record could not be opened"
_NOT_CHECKED = "The undo record could not be opened"
_NOT_FORGOTTEN = "The history was not cleared, because the undo record could not be opened"


@contextlib.contextmanager
def _undo_record(wait: float, refusal: str,
                 broken: list[str] | None = None) -> Iterator[list[journal.Run]]:
    """The undo record to ourselves, also from another FrostSweep that uses the same settings
    folder, with every run in it, settled (journal.load_all).

    Its lock file lives in the runs folder beside the settings. When FrostSweep may not
    write there, the folder cannot be made or the lock file opened, and loading the runs
    can fail the same way. That is a 500 journal_write_failed with its cause, beginning with
    refusal, as a failed save of the record is. Nothing has started then. A record in use is still
    journal.Busy, and an error inside the with block is not relabelled. broken gets the names of
    the records that cannot be read.
    """
    with contextlib.ExitStack() as stack:
        try:
            stack.enter_context(journal.job_lock(_runs_dir(), wait))
            runs = journal.load_all(_runs_dir(), broken)
        except OSError as e:
            raise ApiError(500, 'journal_write_failed', f"{refusal}: {e}",
                           cause=_write_cause(e)) from e
        yield runs


# --- Path validation ---
def _validate_folder(folder: str) -> str:
    """Validate and resolve a folder path. Raises ApiError on invalid input."""
    if not folder.strip():
        # realpath('') is the backend's own working folder, which nobody chose.
        raise ApiError(400, 'no_folder', "Choose a folder")
    if safety.reserved_part(os.path.expanduser(folder)):
        # Resolving would turn 'photos.' into 'photos', and the run would sort the wrong folder.
        raise ApiError(400, 'reserved_name',
                       "Windows reads this folder's name as another name. Rename it first.")
    resolved = os.path.realpath(os.path.expanduser(folder))
    if not os.path.isdir(resolved):
        # The UI says the folder is no longer there only when nothing is there. An lstat:
        # resolved is the end of every link already.
        code = 'not_a_folder' if os.path.lexists(resolved) else 'folder_missing'
        raise ApiError(400, code, "Invalid folder path")
    refusal = safety.source_refusal(resolved)
    if refusal:
        raise ApiError(403, 'protected_folder', refusal)
    return resolved


def _validate_save_path(save_path: str) -> str:
    """Validate an export save path. Must be in a user-writable location."""
    path = os.path.expanduser(save_path)
    # Without a folder, or on Windows without a drive, it would land wherever this process works.
    if not os.path.isabs(path) or (os.name == 'nt' and not os.path.splitdrive(path)[0]):
        raise ApiError(400, 'export_folder_missing',
                       f"Give the full path to save the log at. '{save_path}' is not one.")
    resolved = os.path.realpath(path)
    folder = os.path.dirname(resolved)
    if not os.path.isdir(folder):
        raise ApiError(400, 'export_folder_missing', f"Parent directory does not exist: {folder}")
    ext = os.path.splitext(resolved)[1].lower()
    # The log is CSV text. As .json it could also take the place of FrostSweep's own settings.
    if ext not in ('.csv', '.txt', '.log'):
        why = "Export only supports .csv, .txt, .log files"
        raise ApiError(400, 'export_file_type', why)
    return resolved


# --- Pydantic models ---
class Strict(BaseModel):
    """For a request that moves files or changes settings. A misspelled field is refused: left out
    without a word, a filter or a list of items would let more files move than were asked for."""
    model_config = {'extra': 'forbid'}

class ScanRequest(BaseModel):
    folder: str
    recursive: bool = False

class FilterParams(Strict):
    min_size_mb: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    max_size_mb: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    after_date: str | None = None  # such as 2024-12-31. Blank is no filter
    before_date: str | None = None
    ext_whitelist: list[str] | None = None
    ext_blacklist: list[str] | None = None
    # Categories whose files stay where they are: the one the plan finds for each file, or for
    # the file that leads the files kept together with it.
    leave_categories: list[str] | None = None

    @field_validator('after_date', 'before_date')
    @classmethod
    def _is_a_day(cls, value: str | None) -> str | None:
        if value:
            datetime.strptime(value, '%Y-%m-%d')  # as the filter reads it
        return value

# "Rename" adds a number to a taken name. "Skip duplicates" leaves identical copies behind.
DupStrategy = Literal["Rename", "Skip duplicates"]

class OrganizeRequest(Strict):
    plan_id: str | None = None  # carry out this plan; everything else is then ignored
    folder: str = ""  # without a plan: plan this folder and carry it out in one step
    recursive: bool = False
    filters: FilterParams = Field(default_factory=FilterParams)
    dup_strategy: DupStrategy = "Rename"
    move_unknown: bool | None = None  # None: yes for one folder, no for subfolders
    dry_run: bool = False

class CancelRequest(BaseModel):
    id: str  # the job as /api/job names it

class UndoRequest(Strict):
    run_id: str | None = None  # the run to undo, or None for the latest with files to put back
    items: list[int] | None = None  # only these files of that run, by their number in it

class PreviewRequest(Strict):
    folder: str
    recursive: bool = False
    filters: FilterParams = Field(default_factory=FilterParams)
    dup_strategy: DupStrategy = "Rename"
    move_unknown: bool | None = None  # None: yes for one folder, no for subfolders

class OriginsRequest(BaseModel):
    plan_id: str
    sources: list[str] = Field(max_length=MAX_ORIGINS)  # sources of the plan's items

class DuplicatesRequest(BaseModel):
    folder: str
    recursive: bool = False

class AddCategoryRequest(Strict):
    name: str
    extensions: list[str] = []
    destination: str | None = None

class ExportLogRequest(Strict):
    save_path: str
    run_id: str | None = None  # None: the latest run that moved a file

class CategoryIn(Strict):
    # Typed, so a string sent as the extension list is refused instead of read letter by letter.
    name: str
    extensions: list[str] = []
    destination: str | None = None

class ConfigUpdateRequest(Strict):
    categories: list[CategoryIn] = []


# --- Shared by preview and organize ---
def _collect(
    folder: str, recursive: bool, filters: FilterParams, move_unknown: bool | None,
    config: ConfigDict, table: RuleTable, job: Watch,
) -> tuple[list[str], scanner.FolderScan, list[str], ContentTypes | None, Families]:
    """Files a run may move, what it leaves alone and why, the files the filters left out, the
    request's look at file contents for its plan, or None when the plan reads none, and the
    files of the plan that are kept together.

    Preview and organize both use this, so they always start from the same list. table is
    the request's rule table, the one its plan uses too. The files come in the order the plan
    takes them: each file that leads a family is followed by the files that go with it, which
    may be files the filters or the unknown-type rule left out. The family is judged by the
    file that leads it. job hears how far this is and can stop it, by jobs.Stopped.
    """
    leave = set(filters.leave_categories or ())
    unknown_names = sorted(leave.difference(cfg.get_categories(config)))
    if unknown_names:
        # Dropping the name would move files the caller asked to leave.
        named = ', '.join(f"'{name}'" for name in unknown_names)
        raise ApiError(400, 'unknown_category', f"There is no category named {named}.")
    found = scanner.scan_folder(folder, recursive, keep_listings=True, job=job)
    files = apply_filters(
        found.files,
        min_size_mb=filters.min_size_mb,
        max_size_mb=filters.max_size_mb,
        after_date=filters.after_date,
        before_date=filters.before_date,
        ext_whitelist=filters.ext_whitelist,
        ext_blacklist=filters.ext_blacklist,
        job=job,
    )
    passed = set(files)
    # A shortcut points at something else, so it says nothing about where it belongs. It stays,
    # also in a run that moves unknown types, unless a category lists its type.
    shortcuts = [p for p in files if scanner.link_file(p) and not table.match(p).listed]
    if shortcuts:
        staying_links = set(shortcuts)
        files = [p for p in files if p not in staying_links]
    # Unknown types inside subfolders usually belong to something. Leave them by default.
    moves_unknown = move_unknown if move_unknown is not None else not recursive
    # A name such as 'invoice' or 'download.php' says nothing, but the file's first bytes
    # often do. They are read in a run on one folder, where such names are downloads, and in a
    # run that moves files no category takes anyway. Never in a subfolder run that leaves
    # them: there such a file usually belongs to something.
    content = ContentTypes(table, folder, found.folder_id, job) if (
        not recursive or moves_unknown) else None
    unknown: list[str] = []
    if not moves_unknown:
        files, unknown = scanner.split_unknown(files, config, table,
                                               content.match if content else None)
    # A file left out may still move with the file it belongs with: subtitles under the size
    # filter, or the .aae of a photo's edits, which no category takes, go with their film or
    # photo. Never a type the user listed under "Never these extensions".
    chosen = set(files)
    never = compile_rules({'never': filters.ext_blacklist}) if filters.ext_blacklist else None
    left_out = [p for p in found.files if p not in chosen
                and (never is None or never.match(p).category != 'never')]
    # Once per plan, from the scan's own listings: no folder is read again.
    job.check()
    kept = plan_families(files, left_out, folder, found.folder_id, found.listings)
    job.check()
    order: list[str] = []
    staying: list[str] = []
    for path in kept.order():
        (staying if kept.member(path).stays else order).append(path)
    carried = set(order) - chosen
    left: set[str] = set()
    if leave:
        # By the category the plan itself finds, also from a file's first bytes, and for files
        # kept together by the one that leads: none of them goes anywhere without it.
        category_of = content.match if content else table.match
        left = {p for p in order if category_of(kept.member(p).leader or p).category in leave}
        order = [p for p in order if p not in left]
    for path in [*shortcuts, *unknown]:
        if path in carried:
            continue
        if kept.member(path).reason == families.SAVED_PAGE:
            staying.append(path)  # it stays with the page, as the files of the plan there do
        elif link := scanner.link_file(path):
            found.skip(path, 'link', detail=link)
        else:
            found.skip(path, 'unknown type')
    for path in staying:
        member = kept.member(path)
        if member.reason == families.SAVED_PAGE:
            # The folder being sorted is the folder of a saved web page, and this file is in
            # it. A page beside its folder is never planned: the scan left both alone already.
            found.skip(path, 'saved web page folder', 'file',
                       os.path.basename(member.leader or ''))
        else:
            found.skip(path, 'family', 'file', kept.kept_with(path))
    filtered_out = [p for p in found.files
                    if p in left or (p not in passed and p not in carried)]
    return order, found, filtered_out, content, kept


def _staying_size(found: scanner.FolderScan, plan: Plan, filtered_out: list[str]) -> dict[str, int]:
    """How big the files are that this plan leaves where they are, from the scan's own look at
    them. No file or folder is looked at again, so a folder that is one row is not measured."""
    folders = sum(1 for i in found.left_alone if i['kind'] == 'folder')
    staying = [*(s.source for s in plan.skipped), *filtered_out]
    known = [found.sizes[path] for path in staying if path in found.sizes]
    return {'bytes': sum(known), 'files': len(known), 'folders_not_measured': folders,
            'files_not_measured': len(staying) - len(known) - folders}


# --- Endpoints ---
# These three run on the server's own thread, which no job uses, so they answer at once even when
# every thread that serves the other endpoints is taken.
@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "version": VERSION}


@app.get("/api/job")
async def job_status() -> dict[str, Any]:
    """The job that is running now, and how far it is."""
    return _jobs.status()


@app.post("/api/job/cancel")
async def cancel_job(req: CancelRequest) -> dict[str, bool]:
    """Tell this job to stop, if it is still the one running."""
    return {"cancelled": _jobs.cancel(req.id)}


# The settings, the counts of a scan and the sets of copies are keyed by names a person or a disk
# chose. response_model is off for them, because pydantic refuses half a character in a key (AsciiJSONResponse).
@app.get("/api/config", response_model=None)
def get_config() -> dict[str, Any]:
    with _state_lock:
        if _settings_unread:
            _read_settings()  # the program that held the file may be done with it
            _save_first_rules()  # as the start would have, had it found no file or a damaged one
        return _config_reply()


@app.put("/api/config", response_model=None)
def update_config(req: ConfigUpdateRequest) -> dict[str, Any]:
    global _settings_warning, _defaults_were_shown
    categories: list[dict[str, Any]] = [
        {'name': c.name, 'extensions': c.extensions, 'destination': c.destination}
        for c in req.categories
    ]
    # A name that cannot be used has no default folder to check. update_config_from_categories
    # refuses it by name. Not resolved: a destination may go through a link an archive left in
    # a folder FrostSweep sorts. Each run resolves its destinations only after checking for that.
    # A blank one is the folder of the rules the settings started with, which no save changes.
    with _state_lock:
        old = cfg.has_old_defaults(_app_config)
    keys = [cfg.category_key(c['name']) for c in categories]
    destinations = [
        ('', None) if cfg.category_name_problem(key)
        else cfg.normalize_destination(c['destination'], key, resolve=False, old=old)
        for c, key in zip(categories, keys)
    ]
    problems = [error for _, error in destinations if error]
    if problems:
        raise ApiError(400, 'bad_destination', " ".join(problems))
    for category, (path, _) in zip(categories, destinations):
        category['destination'] = path
    with _state_lock:
        config = _app_config
        if categories:
            try:
                config = cfg.update_config_from_categories(categories, config)
            except ValueError as e:
                # A name it refuses, or one name twice.
                raise ApiError(400, 'bad_category_name', str(e))
        kept = _keep_rules_not_shown(config)
        try:
            _use_settings(config)
        except ApiError:
            if kept is not None:
                with contextlib.suppress(OSError):
                    os.unlink(kept)  # the file still holds the same
            raise
        if kept is not None:
            _defaults_were_shown = False  # the reply shows the rules that hold now
            logger.warning(f"The rules saved before are kept as {kept}")
            _settings_warning = _file_warning('settings_kept', (
                "The settings file could not be read at first, so these rules may have been made "
                "from the default rules. The file with the rules saved before is kept as "
                f"{os.path.basename(kept)} in the same folder."))
        return _config_reply()


@app.get("/api/recent-folders")
def get_recent_folders() -> dict[str, list[str]]:
    with _state_lock:
        return {"folders": _recent_folders}


@app.post("/api/scan", response_model=None)
def scan_directory(req: ScanRequest) -> dict[str, Any]:
    global _recent_folders
    folder = _validate_folder(req.folder)
    with _state_lock:
        _recent_folders = cfg.save_recent_folder(_recent_path, folder, _recent_folders)
        config = copy.deepcopy(_app_config)
    # Reading every file takes a while, so it happens outside the lock that guards the settings.
    table = compile_rules(config)  # one per request, so the counts are by the plan's own rules
    found = scanner.scan_folder(folder, req.recursive)
    extensions = scanner.scan_extensions(found.files, table.suffixes)  # names only, as filters
    # Counted by first bytes only where a plan of this folder reads them by default: in a run
    # on one folder (_collect). A scan with subfolders opens no file.
    content = None if req.recursive else ContentTypes(table, folder, found.folder_id)
    stats = scanner.compute_scan_stats(found.files, config, cfg.get_categories(config), table,
                                       content.match if content else None)
    return {"extensions": extensions, "stats": stats, "left_alone": found.summary()}


@app.post("/api/preview")
def preview(req: PreviewRequest) -> dict[str, Any]:
    """Make a plan and keep it under a new id. Nothing moves until the plan is approved."""
    folder = _validate_folder(req.folder)
    # A newer request takes the place of this one: the window asks again when a choice changes,
    # and after a reload it does not know of the plan being made.
    with _jobs.run('preview', PLAN_WAIT_SECONDS) as job:
        return _make_plan(req, folder, job)


def _make_plan(req: PreviewRequest, folder: str, job: Watch) -> dict[str, Any]:
    global _plan
    with _state_lock:
        config = copy.deepcopy(_app_config)
        version = _categories_version
    # Listing and comparing files takes a while, so it happens outside the lock.
    table = compile_rules(config)  # one per request: the split and the plan agree on every file
    files, found, filtered_out, content, kept = _collect(
        folder, req.recursive, req.filters, req.move_unknown, config, table, job)
    # Found again for each plan, so a service set up while FrostSweep runs counts too: a few
    # registry values and small settings files.
    roots = syncroots.find_sync_roots()
    plan = build_plan(files, config, cfg.get_categories(config), req.dup_strategy, found.left_alone,
                      folder=folder, folder_id=found.folder_id, table=table, content=content,
                      families=kept, sync_roots=roots, job=job)
    plan_id = uuid.uuid4().hex
    left_alone = found.summary()
    job.check()  # a plan that was stopped does not take the place of the one before
    with _state_lock:
        if version != _categories_version:
            why = "The categories changed while the plan was being made. Review a new plan."
            raise ApiError(409, 'categories_changed', why)
        _plan = (plan_id, folder, plan, left_alone)
    leaving = syncroots.count_services(i.leaves_sync for i in plan.items)
    synced = syncroots.sync_root_of(folder, roots)
    return {
        "plan_id": plan_id,
        "folder": folder,
        "total": len(plan.items),
        "total_size_bytes": sum(i.size for i in plan.items),
        "filtered_out": len(filtered_out),
        "staying_size": _staying_size(found, plan, filtered_out),
        # The plan's notice about synced folders: how many files leave each, most first.
        "leaving_sync": leaving,
        "sync_warning": syncroots.leaving_warning(leaving),
        "synced": {"service": synced.service, "folder": synced.folder} if synced else None,
        "items": [
            {"source": i.source, "target": i.target, "category": i.category,
             "size": i.size, "renamed": i.renamed, **match_details(i)}
            for i in plan.items
        ],
        "skipped": [asdict(s) for s in plan.skipped],
        "left_alone": left_alone,
    }


@app.post("/api/origins")
def origins(req: OriginsRequest) -> dict[str, Any]:
    """The site each of these files of the newest plan was downloaded from, as a host name.

    For the rows the plan shows: only files the plan moves are read, at most MAX_ORIGINS in a
    call. Nothing is kept: a host goes into no plan, journal, export or log.
    """
    with _state_lock:
        if _plan is None or _plan[0] != req.plan_id:
            raise ApiError(409, 'plan_out_of_date',
                           "This plan is out of date. Review a new plan.")
        folder, plan = _plan[1], _plan[2]
    # Reading takes a moment for each file, so it happens outside the lock, as planning does.
    found = download_origins(plan, folder, req.sources)
    return {
        "plan_id": req.plan_id,
        "items": [{"source": s, "origin_domain": host} for s, host in found.items()],
        "not_in_plan": [s for s in dict.fromkeys(req.sources) if s not in found],
    }


@app.post("/api/organize")
def organize(req: OrganizeRequest) -> dict[str, Any]:
    """Carry out the plan with this id, or plan a folder and carry it out in one step."""
    if req.plan_id is not None and req.dry_run:
        # Moving files here would surprise a caller who asked for a dry run.
        raise ApiError(400, 'plan_with_dry_run',
                       "Send plan_id or dry_run, not both. A plan already shows what would move.")
    if req.plan_id is not None:
        with _jobs.run('organize', PLAN_WAIT_SECONDS) as job:
            return _carry_out(req, '', job)
    folder = _validate_folder(req.folder)
    if req.dry_run:
        # It only makes a plan, so it needs no undo record.
        with _jobs.run('preview', PLAN_WAIT_SECONDS) as job:
            plan, left_alone = _plan_in_one_step(req, folder, job)
            job.check()
        return {**dry_run_result(plan), 'left_alone': left_alone}
    with _jobs.run('organize', PLAN_WAIT_SECONDS) as job:
        return _carry_out(req, folder, job)


def _plan_in_one_step(
    req: OrganizeRequest, folder: str, job: Watch,
) -> tuple[Plan, dict[str, Any]]:
    with _state_lock:
        config = copy.deepcopy(_app_config)
    table = compile_rules(config)
    files, found, _, content, kept = _collect(folder, req.recursive, req.filters,
                                              req.move_unknown, config, table, job)
    plan = build_plan(files, config, cfg.get_categories(config), req.dup_strategy,
                      found.left_alone, folder=folder, folder_id=found.folder_id,
                      table=table, content=content, families=kept, job=job)
    return plan, found.summary()


def _carry_out(req: OrganizeRequest, folder: str, job: Watch) -> dict[str, Any]:
    """Move the files of the plan the request names, or of a plan of folder made now."""
    global _plan
    # The undo record is opened before the plan is used up, so a busy answer keeps the plan, and
    # so does a record that cannot be opened. Opening it settles an interrupted run before its
    # files move again.
    with _undo_record(JOB_WAIT_SECONDS, _NOT_MOVED):
        if req.plan_id is not None:
            with _state_lock:
                if _plan is None or _plan[0] != req.plan_id:
                    raise ApiError(409, 'plan_out_of_date',
                                   "This plan is out of date. Review a new plan.")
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
            plan, left_alone = _plan_in_one_step(req, folder, LookingFirst(job))
        try:
            result = execute_plan(plan, journal_dir=_runs_dir(), folder=folder, job=job)
        except OSError as e:
            raise ApiError(500, 'journal_write_failed', f"{_NOT_MOVED}: {e}",
                           cause=_write_cause(e))
    result['left_alone'] = left_alone
    return result


@app.get("/api/undo")
def undo_status() -> dict[str, Any]:
    """What Undo would do now. The UI asks on load and after every run."""
    if _jobs.kind() in ('organize', 'undo'):
        return {"busy": True, "run": None}  # that job has the undo record until it ends
    try:
        with _undo_record(STATUS_WAIT_SECONDS, _NOT_CHECKED) as runs:
            found = history.History(runs).newest()
    except journal.Busy:
        return {"busy": True, "run": None}
    if found is None:
        return {"busy": False, "run": None}
    run, count = found
    known = history.summary(run)
    return {"busy": False, "run": {
        "id": run.id, "started": known['started'], "folder": known['folder'],
        # count is what Undo would put back now, moved what the run moved in all, back what is
        # back already, and stayed what it was to move and left, or None if it is not recorded.
        # not_reached is how many of those a Stop kept it from.
        "count": count, "moved": known['moved'], "back": known['back'], "stayed": known['stayed'],
        "not_reached": history.not_reached(run),
    }}


def _run_named(runs: list[journal.Run], run_id: str) -> journal.Run:
    run = next((r for r in runs if r.id == run_id), None)
    if run is None:
        raise ApiError(404, 'run_missing', "This run is not in the history.")
    return run


@app.post("/api/undo")
def undo(req: UndoRequest | None = None) -> dict[str, Any]:
    """Put back the files of a run, or some of them. Without a run, those of the latest one."""
    run_id, items = (req.run_id, req.items) if req else (None, None)
    if items is not None and run_id is None:
        raise ApiError(400, 'unknown_items', "Items are numbers within a run. Send run_id too.")
    with (_jobs.run('undo', PLAN_WAIT_SECONDS) as job,
          _undo_record(JOB_WAIT_SECONDS, _NOT_PUT_BACK) as runs):
        if run_id is not None:
            run = _run_named(runs, run_id)
            unknown = sorted(set(items or ()).difference(run.items))
            if unknown:
                raise ApiError(400, 'unknown_items',
                               f"This run has no item {', '.join(map(str, unknown[:5]))}.")
        elif found := history.History(runs).newest():
            run = found[0]
        else:
            run = None
        if run is None or not run.tally.moved:
            return {"success": 0, "failed": 0, "errors": ["Nothing to undo"], "not_put_back": [],
                    "conflicts": [], "remaining": 0, "stopped": False}
        return undo_run(run, job, runs, items)


@app.get("/api/history")
def get_history(
    query: str = Query("", max_length=500),
    run_id: str | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=MAX_HISTORY),
) -> dict[str, Any]:
    """The runs, newest first. With query, the moved files whose old or new name holds it, and
    with run_id, the files of that run and the folders they went to.

    Read from the records for each call, and nothing of it is kept.
    """
    if (running := _jobs.kind()) in ('organize', 'undo'):
        raise JobBusy(running)  # that job has the undo record until it ends
    broken: list[str] = []
    with _undo_record(JOB_WAIT_SECONDS, _NOT_CHECKED, broken) as runs:
        record = history.History(runs)
        reply: dict[str, Any] = {"unreadable": len(broken)}
        if run_id is not None:
            run = _run_named(runs, run_id)
            numbers = history.moved_files(run)
            page = [(run, n, run.items[n]) for n in numbers[offset:offset + limit]]
            return {**reply, "run": {**history.summary(run), "not_reached": history.not_reached(run)},
                    "folders": history.folders_of(run),
                    "files": record.describe(page), "total": len(numbers), "more": False}
        if query.strip():
            page, total, more = record.search(query.strip(), offset, limit)
            return {**reply, "files": record.describe(page), "total": total, "more": more}
        return {**reply, "runs": [history.summary(run) for run in runs[offset:offset + limit]],
                "total": len(runs)}


@app.delete("/api/history")
def clear_history() -> dict[str, int]:
    """Forget every run. No file is touched: they stay where they are now."""
    if (running := _jobs.kind()) is not None:
        raise JobBusy(running)
    broken: list[str] = []
    with _undo_record(JOB_WAIT_SECONDS, _NOT_FORGOTTEN, broken) as runs:
        forgotten = history.forget(runs)
        return {"forgotten": forgotten, "kept": len(runs) - forgotten + len(broken)}


@app.post("/api/duplicates", response_model=None)
def find_duplicates(req: DuplicatesRequest) -> dict[str, Any]:
    folder = _validate_folder(req.folder)
    with _jobs.run('duplicates', PLAN_WAIT_SECONDS) as job:
        found = scanner.scan_folder(folder, req.recursive, job=job)
        return {**duplicates.detect_duplicates(found.files, job), "left_alone": found.summary()}


@app.post("/api/categories", response_model=None)
def add_category(req: AddCategoryRequest) -> dict[str, Any]:
    key = cfg.category_key(req.name)
    with _state_lock:
        old = cfg.has_old_defaults(_app_config)
    # A name that cannot be used has no default folder to check. add_category refuses it.
    # Not resolved, as in update_config.
    destination, error = (
        ('', None) if cfg.category_name_problem(key)
        else cfg.normalize_destination(req.destination, key, resolve=False, old=old))
    if error:
        raise ApiError(400, 'bad_destination', error)
    with _state_lock:
        config, error = cfg.add_category(copy.deepcopy(_app_config), req.name, req.extensions,
                                         destination)
        if error:
            # Every refusal here is of the name: blank, unusable, the catch-all's, or taken.
            raise ApiError(400, 'bad_category_name', error)
        _use_settings(config)
        return _config_reply()


@app.delete("/api/categories/{name}", response_model=None)
def delete_category(name: str) -> dict[str, Any]:
    with _state_lock:
        config, error = cfg.delete_category(copy.deepcopy(_app_config), name)
        if error:
            # The only refusal: the catch-all category stays.
            raise ApiError(400, 'catch_all_category', error)
        _use_settings(config)
        return _config_reply()


# Where a cell of the log could start a formula: at its start, and also after a semicolon or a line
# end in a file name, because Excel splits a CSV at semicolons in many countries.
_FORMULA = re.compile(r'((?:^|[;\r\n])[ "]*)(?=[=+\-@\t\r])')


def _as_text(cell: Any) -> Any:
    """A cell that no spreadsheet reads as a formula: somebody else may have chosen the name of a
    file. An apostrophe before the sign makes it text."""
    return _FORMULA.sub(r"\1'", cell) if isinstance(cell, str) else cell


@app.post("/api/export-log")
def export_log(req: ExportLogRequest) -> dict[str, str]:
    running = _jobs.kind()
    if running in ('organize', 'undo'):
        raise JobBusy(running)  # that job has the undo record until it ends
    with _undo_record(JOB_WAIT_SECONDS, _NOT_EXPORTED) as runs:
        run = (_run_named(runs, req.run_id) if req.run_id is not None
               else next((r for r in runs if r.tally.total), None))
        log_data = journal.log_rows(run) if run is not None else []
    if not log_data:
        raise ApiError(400, 'nothing_to_export', "No log data to export")

    save_path = _validate_save_path(req.save_path)
    try:
        output = io.StringIO()
        writer = csv.DictWriter(output, fieldnames=log_data[0].keys())
        writer.writeheader()
        writer.writerows({k: _as_text(v) for k, v in row.items()} for row in log_data)
        # With the mark that Excel needs to read UTF-8. Half a character in a file name, which no
        # encoding can write, becomes its number.
        cfg.write_whole(save_path, output.getvalue(), encoding='utf-8-sig',
                        errors='backslashreplace', newline='')
        return {"saved": save_path}
    except PermissionError as e:
        raise ApiError(403, 'export_failed', f"Permission denied writing to: {save_path}",
                       cause=_write_cause(e))
    except OSError as e:
        raise ApiError(500, 'export_failed', f"Failed to export: {e}", cause=_write_cause(e))


if __name__ == "__main__":
    import uvicorn

    class _Server(uvicorn.Server):
        """Says which port it has once it has it. The desktop shell starts this on port 0, which
        is any free one, and reads the line from this process alone. So it never has to guess who
        listens on a port, and never tells its secret to another program that took it first."""

        async def startup(self, *args: Any, **kwargs: Any) -> None:
            await super().startup(*args, **kwargs)
            port = self.servers[0].sockets[0].getsockname()[1]
            print(f"FrostSweep listens on port {port}", flush=True)

    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=19542, help="0 takes any free one")
    parser.add_argument("--config-dir", type=str, default=None)
    parser.add_argument("--dev", action="store_true",
                        help=f"let any program on this computer call the API when {TOKEN_VARIABLE} "
                             "is not set. A backend run from the source does so without this")
    parser.add_argument("--parent-pid", type=int, default=None,
                        help="end when the process with this number is gone, once the file in "
                             "hand has moved. The desktop shell passes its own")
    args = parser.parse_args()
    if getattr(sys, 'frozen', False) and not args.config_dir:
        # Without it, settings would be written inside the program folder.
        parser.error("--config-dir is required in the packaged backend")
    if args.parent_pid is not None and args.parent_pid < 1:
        parser.error("--parent-pid must be the number of a process")
    if _token is None:
        if getattr(sys, 'frozen', False) and not args.dev:
            parser.error(f"{TOKEN_VARIABLE} is required in the packaged backend")
        _development = True
        print(f"Development mode: {TOKEN_VARIABLE} is not set, so any program on this computer "
              "can call the API.", file=sys.stderr, flush=True)
    if args.config_dir:
        CONFIG_DIR = os.path.abspath(args.config_dir)
        os.makedirs(CONFIG_DIR, exist_ok=True)
        _config_path = os.path.join(CONFIG_DIR, 'frostsweep_config.json')
        _recent_path = os.path.join(CONFIG_DIR, 'recent_folders.json')
        _recent_folders = cfg.load_recent_folders(_recent_path)
    _read_settings(SETTINGS_WAIT_SECONDS)
    _save_first_rules()
    # Without the line for each call: the address of a search holds what the person looks for, and
    # the desktop shell prints what comes from here.
    server = _Server(uvicorn.Config(app, host="127.0.0.1", port=args.port, access_log=False))
    if args.parent_pid is not None:
        def stop_server() -> None:
            server.should_exit = True
        threading.Thread(target=parent.end_with, daemon=True,
                         args=(parent.Parent(args.parent_pid), _jobs, stop_server)).start()
    with contextlib.suppress(KeyboardInterrupt):  # Ctrl+C, in development
        server.run()
    if not server.started:
        sys.exit(3)  # as uvicorn itself ends then
