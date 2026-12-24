# FrostSweep

A cross-platform app that tidies a folder: it looks through the folder, shows a plan of where each file will go, and moves the files only after you approve the plan. Built with React, Electron, and Python.

## Features

- **One window, five views** — The pane on the left opens **Tidy**, **History**, **Duplicates**, **Rules** and, at its bottom, **Settings**. In a narrow window it becomes a row of tabs at the top. The strip at the bottom of the window says that nothing moves until you approve a plan, and in Duplicates, Rules and Settings it names the last run. The window title says where you are and what FrostSweep is doing, for example "Looking through Downloads – FrostSweep". The window can be made as small as 400 × 500, and its menu bar shows when you press Alt
- **Keyboard** — Ctrl+1 to Ctrl+4 open Tidy, History, Duplicates and Rules, Ctrl+, opens Settings (Cmd on a Mac), and F6 moves between the pane, the page and the strip. Ctrl+O chooses a folder, F5 looks through it again, Ctrl+Enter reviews the plan and Ctrl+S saves the rules. No key moves or puts back files on its own. [docs/USAGE.md](docs/USAGE.md#keyboard) lists them
- **Look through a folder** — See the files and file types a folder holds, with or without its subfolders
- **Rules** — Each rule names file types and the folder they go to. Add, change and delete rules in the Rules view
- **Review before moving** — **Review the plan** lists every file that will move, with its new name and folder, and every file that stays where it is and why, in plain words. Nothing moves until you click **Move**, and the run does exactly what the plan says: a file that changed, or whose new name was taken in the meantime, stays where it is and is reported
- **Undo** — Put the files of the last run back with one click, on Tidy or in History, also after a restart. Undo never replaces a newer file: it keeps both. Folders the run created are removed once they are empty
- **Leaves alone what must not move** — Recognised projects (a folder that holds `.git`, `package.json`, `pyproject.toml` or a similar file), app bundles, and program folders with the `.exe` and `.dll` side by side stay whole. Links, hidden items, unfinished downloads, cloud-only files and, on Windows, names that Windows reads as another name (such as `invoice.pdf.` or `NUL`) stay where they are. A link is never followed, not even to see where it leads. The activity log says what was left alone and why
- **Protected folders** — System, program and app data folders are refused as a source and as a destination, and left alone inside a subfolder run. A rule's folder must be a full path, and must not go through a link inside the folder being sorted. [docs/USAGE.md](docs/USAGE.md#what-frostsweep-leaves-alone) lists these rules and what they do not cover
- **Exact copies** — The Duplicates view finds exact copies (files with the same content) and files with the same name, in the folder chosen in Tidy
- **Filters** — Only files changed after or before a date, of a smallest or largest size, or of chosen file types, or never these file types
- **What is in a folder** — File counts and sizes per rule after looking through a folder
- **Clear words and numbers** — Sizes, counts and times read the same everywhere: 4.2 MB, 1,204 files, today at 14:02. A problem says what happened and what to do, with at most one button, and keeps the technical details for the developer console. [docs/USAGE.md](docs/USAGE.md#when-something-goes-wrong) shows how
- **Appearance** — In Settings: Same as Windows (Same as macOS on a Mac, Same as the system on Linux), Light or Dark. The choice is saved on this computer and applied before the window is drawn, so it never flashes the other theme. Text and controls meet the WCAG AA contrast minimum in both themes, and the app follows the system's contrast and reduced motion settings
- **Cross-Platform** — Windows, macOS, and Linux

## Quick Start

### Prerequisites

- Python 3.10+
- Node.js 22.18+ (the frontend unit tests read TypeScript directly)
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

The **Appearance** choice is not in them. The page keeps it in its own storage, and the desktop app keeps a copy in `theme.json` in the same folder, so the window opens in the right colours. Choose it again after moving settings to another computer.

`frostsweep_config.json` holds the whole list of rules (the file calls them categories), so a rule you delete stays deleted after a restart. A file you write by hand is used as it is: rules it does not list are not added. Without any rules in it, the defaults are used.

### Running Tests

```bash
# Backend tests
cd backend && python -m pytest tests/ -v

# Desktop shell tests
npm run test:electron

# Frontend unit tests, including the check that the window says "look through" and "rule",
# never "scan" or "category" (frontend/tests/words.test.mjs lists every word it avoids)
cd frontend && npm test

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
| POST | `/api/preview` | Make a plan. Nothing moves |
| POST | `/api/organize` | Carry out a plan by its id, or plan a folder and move in one step |
| GET | `/api/undo` | What Undo would restore now |
| POST | `/api/undo` | Undo the latest run that still has moved files |
| POST | `/api/duplicates` | Detect duplicate files |
| POST | `/api/categories` | Add a category |
| DELETE | `/api/categories/{name}` | Remove a category |
| POST | `/api/export-log` | Export operation log to CSV |
| GET | `/api/recent-folders` | Get recently used folders |

`/api/preview` returns a plan: `plan_id`, `folder`, `total`, `total_size_bytes`, `filtered_out` (files the filters left out), `items` and `skipped`. Each item has `source`, `target`, `category`, `size` and `renamed`. Each skipped row has `source`, `reason` and `match`, which names the identical copy for "Identical copy" and is `null` on every other row of the plan. What the scan left alone is in `skipped` too, and a folder kept whole is one row. On Windows, a file or folder whose name Windows reads as another name is a row "Name Windows cannot use", and `left_alone` counts it as `reserved name`. A file is a row "A folder on its way is now a link" when a folder inside the folder being sorted, on the way to the file, was swapped for a link after the scan, and every file is a row "The folder being sorted was replaced" when that folder itself was. If the categories change while the plan is being made, it gives 409 and no plan is kept. Older versions answered with a `preview` list of `current_path`, `destination_path` and `duplicate`, so a script that reads this answer must change.

Send `{"plan_id": "..."}` to `/api/organize` to carry out that plan. Only the newest plan can run, and only once. An older id, or a plan made before the categories changed, gives 409 "This plan is out of date". The run never picks another name or folder: a file that changed, is gone, or whose new name was taken after the plan was made stays where it is. The result lists it in `skipped`, after the plan's own rows. A row for a name taken after the plan was made has the taken path in `match`. A file already in its destination folder is a row of `skipped` too, "Already in the right folder", where older versions only counted it in `already_organized`. A destination that became unsafe after the plan was made, for example through a link put in its place inside the folder being sorted, gives 400, and nothing moves. A file stays as a row "A folder on its way is now a link" when such a link takes the place of a folder on its way after the plan was made, or of its destination folder while the run goes on, and every file stays as "The folder being sorted was replaced" when that folder itself was. With `folder` instead of `plan_id`, `/api/organize` plans and moves in one step, and with `dry_run` it only returns that plan, as `log_data`. `plan_id` and `dry_run` together give 400. `dup_strategy` is `"Rename"` (a taken name gets a number, the default) or `"Skip duplicates"` (a file whose copy with the same content is already there stays where it is). Any other value gives 422.

Scan, preview, organize and duplicates also return `left_alone`: a count per reason, the total, and up to 200 of the files and folders left alone, folders first and kept projects and apps at the top. Organize also returns `created_dirs`, the folders the run made. Preview and organize take `move_unknown`: `true` or `false` decides whether file types that are in no category move, and `null` (the default) moves them in a run on one folder only. A blank folder gives 400, and so does, on Windows, a folder whose name Windows reads as another name. A folder that may not be organized gives 403. A destination that is not a full path, is in a protected folder as written, or whose name Windows reads as another name, gives 400 when it is saved, and a blank one is checked as the default folder it stands for. Saving opens no link in a destination, so one that reaches a protected folder through a link, or is on a drive or share that does not answer, is saved, and preview and organize give 400 for it instead. Preview, organize with `folder` and the approval of a plan give 400, naming the category and the link, when a destination goes through a link inside the folder being sorted. If an older settings file has a destination that is refused, preview and organize give 400 and nothing moves. A category name that holds `/`, `\` or `:`, or is only dots, gives 400, and so does any save while an older settings file holds one. In `PUT /api/config`, each category's `name` must be text, `destination` text or `null`, and `extensions` a list of text, or it gives 422.

## Project Structure

```
frostsweep/
├── backend/          Python FastAPI backend
│   ├── core/         Business logic modules
│   ├── tests/        Backend test suite
│   └── main.py       FastAPI application
├── frontend/         React + Vite frontend
│   ├── src/
│   │   ├── api/      API client
│   │   ├── components/  UI components, including the nav pane and the bottom strip
│   │   ├── views/    Tidy, History, Duplicates, Rules and Settings
│   │   ├── hooks/    The keyboard shortcuts
│   │   ├── lib/      Words, numbers, plans, problems and the shell, without React
│   │   └── types/    TypeScript types
│   └── tests/        Frontend unit tests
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
