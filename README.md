# FrostSweep

A cross-platform file organizer that scans, categorizes, and moves files into organized folders. Built with React, Electron, and Python.

## Features

- **Smart Scanning** — Scan any folder to discover file types, with optional subdirectory recursion
- **Category System** — Define custom categories with extension rules and destination folders
- **Preview Mode** — See exactly what will happen before any files move
- **Dry Run** — Simulate organization without touching files
- **Undo** — Reverse the last organization with one click, also after a restart. Undo never replaces a newer file: it keeps both. Folders the run created are removed once they are empty
- **Leaves alone what must not move** — Recognised projects (a folder that holds `.git`, `package.json`, `pyproject.toml` or a similar file), app bundles, and program folders with the `.exe` and `.dll` side by side stay whole. Links, hidden items, unfinished downloads and cloud-only files stay where they are. The activity log says what was left alone and why
- **Protected folders** — System, program and app data folders are refused as a source and as a destination, and skipped inside a subfolder run. A destination must be a full path. [docs/USAGE.md](docs/USAGE.md#what-frostsweep-leaves-alone) lists these rules and what they do not cover
- **Duplicate Detection** — Find files with identical names or content (MD5 hash)
- **Filters** — Filter by file size, modification date, extension whitelist/blacklist
- **Statistics** — View file counts, sizes, and category breakdowns after scanning
- **Dark/Light Theme** — Modern UI with theme toggle
- **Cross-Platform** — Windows, macOS, and Linux

## Quick Start

### Prerequisites

- Python 3.10+
- Node.js 22.12+
- npm

### Development Setup

```bash
# Clone the repository
git clone https://github.com/dbeglaryan/FrostSweep.git
cd FrostSweep

# Install Python backend dependencies
cd backend
pip install -r requirements.txt
cd ..

# Install frontend dependencies
cd frontend
npm install
cd ..

# Install root dependencies (Electron)
npm install
```

### Running in Development

One command starts the page server, the window and the Python backend:

```bash
npm run dev
```

Set `FROSTSWEEP_PYTHON` to the full path of an interpreter if `python` (`python3` on macOS and Linux) is not the one with the backend dependencies.

Port 5173 must be free. If another project uses it, the command stops and says so.

To work in a browser instead, run `npm run dev:backend` and `npm run dev:frontend` in two terminals and open `http://localhost:5173`.

### Where settings are stored

| How it runs | Folder |
|---|---|
| Installed app | Windows `%APPDATA%\frostsweep`, macOS `~/Library/Application Support/frostsweep`, Linux `~/.config/frostsweep` |
| `npm run dev` | The same place, in `frostsweep-dev` |
| Browser mode | `backend/` in the source folder, or the folder given with `--config-dir` |

The files are `frostsweep_config.json` and `recent_folders.json`. To move settings, close the app and copy them.

### Running Tests

```bash
# Backend tests
cd backend && python -m pytest tests/ -v

# Desktop shell tests
npm run test:electron

# Frontend type check and build
cd frontend && npm run build
```

## Architecture

```
React (Vite + Tailwind)  <--HTTP/JSON-->  Python (FastAPI)
         |                                      |
   Electron window                       File operations
   Native dialogs                        Config management
```

- **Frontend**: React + TypeScript + Tailwind CSS, built with Vite
- **Backend**: Python FastAPI serving a local REST API on localhost
- **Desktop**: Electron wraps the frontend and spawns the Python backend
- **Communication**: JSON over HTTP between React and Python

## API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/health` | Health check |
| GET | `/api/config` | Get configuration and categories |
| PUT | `/api/config` | Update configuration |
| POST | `/api/scan` | Scan a directory |
| POST | `/api/preview` | Preview file organization |
| POST | `/api/organize` | Execute file organization |
| GET | `/api/undo` | What Undo would restore now |
| POST | `/api/undo` | Undo the latest run that still has moved files |
| POST | `/api/duplicates` | Detect duplicate files |
| POST | `/api/categories` | Add a category |
| DELETE | `/api/categories/{name}` | Remove a category |
| POST | `/api/export-log` | Export operation log to CSV |
| GET | `/api/recent-folders` | Get recently used folders |

Scan, preview, organize and duplicates also return `left_alone`: a count per reason, the total, and up to 200 of the files and folders left alone, folders first and kept projects and apps at the top. Organize also returns `created_dirs`, the folders the run made. Preview and organize take `move_unknown`: `true` or `false` decides whether file types that are in no category move, and `null` (the default) moves them in a run on one folder only. A folder that may not be organized gives 403. A destination that is not a full path, or is in a protected folder, gives 400 when it is saved. If an older settings file has one, preview and organize give 400 and nothing moves.

## Project Structure

```
frostsweep/
├── backend/          Python FastAPI backend
│   ├── core/         Business logic modules
│   ├── tests/        Backend test suite
│   └── main.py       FastAPI application
├── frontend/         React + Vite frontend
│   └── src/
│       ├── api/      API client
│       ├── components/  UI components
│       └── types/    TypeScript types
├── electron/         Electron main process
└── package.json      Root project config
```

## Building for Distribution

```bash
# Once: tools for building the backend program
pip install -r backend/requirements-build.txt

# Build the UI, the desktop shell and the backend, then make the installer
npm run package

# Check that the packaged app starts, reaches its backend and keeps settings
npm run smoke
```

Installers are output to the `release/` directory. Build on the operating system you are building for: the backend program cannot be made on another one. Installers are not signed yet, so Windows and macOS show a warning.

## License

MIT - see [LICENSE](LICENSE).
