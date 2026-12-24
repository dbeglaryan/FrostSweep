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
- **What must not be moved**: The rules live in `backend/core/safety.py`, and `scanner.scan_folder` is the one walk that applies them. Scan, the plan and the duplicate search all use that walk, so change a rule there, never in one endpoint. Every skip gets a reason that the app reports. Add a test in `backend/tests/test_leave_alone.py`.
- **Where a file goes**: `organizer.build_plan` decides every move, name and skip, and moves nothing. `execute_plan` carries out a plan exactly and never picks another name or folder, because the user approved that plan. A file that no longer fits it stays where it is and is reported. Add a test in `backend/tests/test_plan.py`.

## Tests and your own files

Tests create invented files under pytest's `tmp_path` and nowhere else. Never point a test at a real home, Downloads or system folder. A test about real system folders may call the check only, and must not list or move anything. `backend/tests/conftest.py` gives every test run a throwaway home folder, so a default destination such as `~/Downloads/PDF` never reaches yours.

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
