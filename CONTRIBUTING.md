# Contributing to FrostSweep

Thank you for your interest in contributing!

## Development Setup

1. Fork and clone the repository
2. Install prerequisites: Python 3.10+, Node.js 22.18+
3. Follow the [Quick Start](README.md#quick-start) in README.md. It makes a virtual environment for the backend and installs every package at the version CI tests with

## Code Style

- **Python**: Follow PEP 8. CI type checks the backend with mypy in strict mode, so every function needs type hints.
- **TypeScript/React**: Use the existing patterns. Functional components with hooks.
- **CSS**: Colours, sizes and fonts come from the `--fr-` values in `frontend/src/frost`, a copy that is not edited here (`npm test` fails if a generated file changes). The app's own styles are in `App.css`, and Tailwind utility classes are for layout.

## Making Changes

Run each command from the top folder, with the virtual environment turned on.

1. Create a feature branch: `git checkout -b feature/your-feature`
2. Make your changes
3. Run the backend tests: `npm run test:backend`
4. Run the backend type check: `python -m mypy --config-file backend/pyproject.toml backend/core backend/main.py`
5. Run the desktop shell tests: `npm run test:electron`
6. Run the frontend unit tests: `npm test --prefix frontend`. Node reads the TypeScript directly, so no test framework is needed
7. Run the frontend lint: `npm run lint --prefix frontend`. CI fails on any error it reports
8. Run the frontend type check and build: `npm run build --prefix frontend`
9. Commit with a clear message describing the change
10. Open a Pull Request

## Adding Features

- **New API endpoint**: Add to `backend/main.py` and the relevant `core/` module. Add tests in `backend/tests/`, and a row to the API table in README.md, with its method: `backend/tests/test_docs.py` fails until every endpoint is listed there, in a row or a list item of the API section. A sentence that names an endpoint does not count. The test also fails when the README names a path or a method the backend does not have.
- **Work on files is a job**: an endpoint that moves files, or reads many, runs inside `_jobs.run(kind, PLAN_WAIT_SECONDS)` in `backend/main.py`, so only one runs at a time and a plan being made stops for it, and passes the job on to the work. The work tells it where it is (`job.at`, `job.look`), and asks it about Stop. Work that only looks calls `job.check()` often, which raises `Stopped`, so never catch that together with other errors. Work that moves files asks `job.stopping()` between two files, or two sets kept together, and records what it did not come to. Never hold `_state_lock` while files are read or moved: the settings must answer at once. The tests in `backend/tests/test_jobs.py` hold a job up at a known point and call in from another thread.
- **Who may call the API**: the checks at the top of `backend/main.py` cover every endpoint, so a new one needs none of its own. In a test, use `api_client()` from `backend/tests/client.py`, which sends the secret. Never print or store the secret. In the page, call the backend only through `request` in `frontend/src/api/client.ts`, and in the main process only through `callBackend` in `electron/python.ts`: both send the secret and refuse a redirect.
- **New call to the main process**: one that gives the page anything secret must check who asks with `isFromAppPage` in `electron/main.ts`. `electron/page.ts` says which address is the app's page.
- **New UI component**: Create in `frontend/src/components/`. Wire into `App.tsx`.
- **New file type category**: Update `DEFAULT_CONFIG` in `backend/core/config.py`. It reaches new installs only: saved settings are used as they are. Leave `OLD_DEFAULT_CONFIG` as it is, because installs that sorted with it keep it. A type must not be in two categories, so `rule_warnings` stays empty for the defaults; `backend/tests/test_default_rules.py` checks this.
- **How a file finds its category**: `backend/core/rules.py` builds one table from the categories, once per request, and every part of the backend asks it: the plan, the scan's counts, the leave-alone split and the type filters. Change matching there, never in one endpoint, and add a test in `backend/tests/test_rules.py`. The table looks at names only and must never touch the disk. Reading a file's first bytes happens only in `organizer.ContentTypes`, one per request, and only for a name the table cannot place; `backend/core/sniff.py` knows the formats. Filters, `scanner.scan_extensions`, duplicates, the mover and Undo stay name-based. A new format check goes in `sniff.py` with a test in `backend/tests/test_sniff.py` that builds its first bytes from invented data and shows that a shorter or nearly right head gives `None`.
- **What must not be moved**: The rules live in `backend/core/safety.py`, and `scanner.scan_folder` is the one walk that applies them. Scan, the plan and the duplicate search all use that walk, so change a rule there, never in one endpoint. Every skip gets a reason that the app reports, and every reason a code in `REASON_CODES` in `backend/core/scanner.py` and a sentence in `_LEFT_ALONE` in `backend/core/organizer.py`. Add a test in `backend/tests/test_leave_alone.py`.
- **Links and odd names**: Never follow a link, not even to look. Read an entry with `entry.stat(follow_symlinks=False)` or `os.lstat`, and a path the scan returned with `safety.file_stat`. On Windows, check a path with `safety.reserved_part` before any `abspath`, `realpath`, `stat` or `open` of it, because each of them already acts on the name Windows makes of an odd one: to them `invoice.pdf.` is `invoice.pdf`. A destination is checked with `config.link_problem` before anything resolves it. A folder on the way to a file can become a link after the scan, so a step that looks at the file later checks its way first, as the plan and the run do: the folder being sorted against the `folder_id` the scan recorded, and each folder below it with `safety.link_below`. Add a test in `backend/tests/test_names_and_links.py`.
- **Where a file goes**: `organizer.build_plan` decides every move, name and skip, and moves nothing. `execute_plan` carries out a plan exactly and never picks another name or folder, because the user approved that plan. A file that no longer fits it stays where it is and is reported. Add a test in `backend/tests/test_plan.py`.
- **What FrostSweep promises about files**: A change to how files are found, moved or put back needs a test in `backend/tests/test_promises.py`. That file checks what the README promises, on real folders, through the API only. Never weaken a promise test to make a change pass. If a promise really changes, change the README in the same commit.
- **Files kept together**: `backend/core/families.py` finds them, from names only, and `organizer.plan_families` calls it once per plan with the scan's own listings, so no folder is read twice. `build_plan` plans each set into its first file's folder, under names with one number, or leaves every file of it; `execute_plan` moves a set whole or puts back what moved. A new kind of set goes in `families.py` with a test in `backend/tests/test_families.py`, and what the API shows for it in `backend/tests/test_families_api.py`. Listing helpers judge an entry by its own `stat(follow_symlinks=False)`, never by `is_dir()`, which follows a link.
- **Synced folders and download sites**: `backend/core/syncroots.py` finds the synced folders, once per plan in `main.preview`, and one `syncroots.leaving_check` per plan sets `PlanItem.leaves_sync`, comparing folders, not files. `backend/core/origin.py` reads where a download came from, and only `/api/origins` calls it, for the rows a client asks about. Keep the host off `PlanItem` and out of the journal, the export and every log: it is browsing history. A new place to find a synced folder goes in `syncroots.py`, read-only and skipped quietly when it is missing or broken. Tests never read this computer's registry, variables or settings: `backend/tests/conftest.py` gives every plan no synced folders, and `backend/tests/test_syncroots.py` passes invented ones. Add a test there or in `backend/tests/test_origin.py`, and what the API shows in `backend/tests/test_sync_and_origin_api.py`.
- **Codes**: every row of a plan's `skipped` has a `code` (`PlanSkip` will not be made without one), and every error reply too: raise `ApiError(status, code, detail)` in `backend/main.py`, never a bare `HTTPException`. A code never changes once it is out, because scripts and the UI match on it; reword `reason` or `detail` freely instead. A new code goes in the README's lists, and a new error code also in `ERROR_CODES` in `backend/tests/test_codes.py`, with a test of its own. The tests there fail until it is listed.
- **Version**: `version` in `package.json` and `VERSION` in `backend/version.py` are the same number. Change both; a test checks them.
- **The oldest Node FrostSweep supports**: `engines` in both package.json files names it. To change it, change it there, in README.md, in this file and in the `node-version` list of the frontend check in `.github/workflows/ci.yml`, all at once. `backend/tests/test_docs.py` checks that they agree. It reads each version in CI only as a number, such as `22.18.0`, `26` or `26.x`, and fails on a name such as `lts/*`, which could be any release.

## Python package versions

CI installs the backend's packages at the exact versions in `backend/constraints.txt`, so a new release of FastAPI, pytest or any other package cannot change a run by itself. Every Monday a separate run tests the newest release of every package instead, without the file. It can also be started by hand from the Actions tab of the repository. When that run fails, or when a newer version is needed, update the file:

1. Make a new virtual environment with Python 3.10, and one with Python 3.14, the newest Python CI tests.
2. In each, ask pip what it would install today, without the constraints: `python -m pip install --dry-run --ignore-installed --report report.json -r backend/requirements-dev.txt -r backend/requirements-build.txt`. The `install` list in `report.json` names every package and its version.
3. Write each package and its version in `backend/constraints.txt`, in alphabetical order. Where the two lists differ, keep a line for each, with a marker for the first Python the newer release supports, such as `; python_version >= "3.11"`.
4. Keep the lines your system leaves out: the file's first lines name the packages that only some systems install. Give each the newest release that supports every Python CI tests.
5. Run the backend tests and the type check in both environments, after `python -m pip install -r backend/requirements-dev.txt -c backend/constraints.txt`.

## Tests and your own files

Tests create invented files under pytest's `tmp_path` and nowhere else. Never point a test at a real home, Downloads or system folder. A test about real system folders may call the check only, and must not list or move anything. `backend/tests/conftest.py` gives every test run a throwaway home folder, so a default destination such as `~/Downloads/Documents` never reaches yours. On Windows, a test makes and removes a name that Windows reads as another name, such as `invoice.pdf.`, only through the `\\?\` prefix: a normal path to it reaches `invoice.pdf`, so a normal delete would remove that file instead.

## Reporting Bugs

Open an issue with:
- Steps to reproduce
- Expected vs actual behavior
- OS and Python/Node versions

## Pull Request Process

1. Ensure all tests pass
2. Update documentation if needed
3. Keep PRs focused on a single change
4. Request review from maintainers
