# Contributing to FrostSweep

Thank you for your interest in contributing!

## Development Setup

1. Fork and clone the repository
2. Install prerequisites: Python 3.10+, Node.js 22.18+
3. Follow the [Quick Start](#quick-start) in README.md

## Code Style

- **Python**: Follow PEP 8. No type stubs required, but type hints are welcome.
- **TypeScript/React**: Use the existing patterns. Functional components with hooks.
- **CSS**: Tailwind utility classes. Custom CSS variables for theming in `index.css`.

## Making Changes

1. Create a feature branch: `git checkout -b feature/your-feature`
2. Make your changes
3. Run the test suite: `cd backend && python -m pytest tests/ -v`
4. Run the desktop shell tests: `npm run test:electron`
5. Run the frontend unit tests: `cd frontend && npm test`. Node reads the TypeScript directly, so no test framework is needed
6. Run the frontend type check and build: `cd frontend && npm run build`
7. Commit with a clear message describing the change
8. Open a Pull Request

## Adding Features

- **New API endpoint**: Add to `backend/main.py` and the relevant `core/` module. Add tests in `backend/tests/`.
- **New UI component**: Create in `frontend/src/components/`. Wire into `App.tsx`.
- **New file type category**: Update `DEFAULT_CONFIG` in `backend/core/config.py`.
- **What must not be moved**: The rules live in `backend/core/safety.py`, and `scanner.scan_folder` is the one walk that applies them. Scan, the plan and the duplicate search all use that walk, so change a rule there, never in one endpoint. Every skip gets a reason that the app reports, and every reason a code in `REASON_CODES` in `backend/core/scanner.py` and a sentence in `_LEFT_ALONE` in `backend/core/organizer.py`. Add a test in `backend/tests/test_leave_alone.py`.
- **Links and odd names**: Never follow a link, not even to look. Read an entry with `entry.stat(follow_symlinks=False)` or `os.lstat`, and a path the scan returned with `safety.file_stat`. On Windows, check a path with `safety.reserved_part` before any `abspath`, `realpath`, `stat` or `open` of it, because each of them already acts on the name Windows makes of an odd one: to them `invoice.pdf.` is `invoice.pdf`. A destination is checked with `config.link_problem` before anything resolves it. A folder on the way to a file can become a link after the scan, so a step that looks at the file later checks its way first, as the plan and the run do: the folder being sorted against the `folder_id` the scan recorded, and each folder below it with `safety.link_below`. Add a test in `backend/tests/test_names_and_links.py`.
- **Where a file goes**: `organizer.build_plan` decides every move, name and skip, and moves nothing. `execute_plan` carries out a plan exactly and never picks another name or folder, because the user approved that plan. A file that no longer fits it stays where it is and is reported. Add a test in `backend/tests/test_plan.py`.
- **Codes**: every row of a plan's `skipped` has a `code` (`PlanSkip` will not be made without one), and every error reply too: raise `ApiError(status, code, detail)` in `backend/main.py`, never a bare `HTTPException`. A code never changes once it is out, because scripts and the UI match on it; reword `reason` or `detail` freely instead. A new code goes in the README's lists, and a new error code also in `ERROR_CODES` in `backend/tests/test_codes.py`, with a test of its own. The tests there fail until it is listed.
- **Version**: `version` in `package.json` and `VERSION` in `backend/version.py` are the same number. Change both; a test checks them.

## Tests and your own files

Tests create invented files under pytest's `tmp_path` and nowhere else. Never point a test at a real home, Downloads or system folder. A test about real system folders may call the check only, and must not list or move anything. `backend/tests/conftest.py` gives every test run a throwaway home folder, so a default destination such as `~/Downloads/PDF` never reaches yours. On Windows, a test makes and removes a name that Windows reads as another name, such as `invoice.pdf.`, only through the `\\?\` prefix: a normal path to it reaches `invoice.pdf`, so a normal delete would remove that file instead.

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
