# FrostSweep

A cross-platform app that tidies a folder: it looks through the folder, shows a plan of where each file will go, and moves the files only after you approve the plan. Built with React, Electron, and Python.

## Features

- **One window, five views** — The pane on the left opens **Tidy**, **History**, **Duplicates**, **Rules** and, at its bottom, **Settings**. In a narrow window it becomes a bar at the bottom. The strip at the bottom of the window says that nothing moves until you approve a plan, and in Duplicates, Rules and Settings it names the last run. The window title says where you are and what FrostSweep is doing, for example "Looking through Downloads – FrostSweep". The window can be made as small as 400 × 500, and its menu bar shows when you press Alt or F10
- **Keyboard** — Ctrl+1 to Ctrl+4 open Tidy, History, Duplicates and Rules, Ctrl+, opens Settings (Cmd on a Mac), and F6 moves between the pane, the page and the strip. Ctrl+O chooses a folder, F5 looks through it again, Ctrl+Enter reviews the plan, Ctrl+F finds a moved file, or a file in the plan, Ctrl+S saves the rules, and F1 shows all the keys. No key moves or puts back files on its own. [docs/USAGE.md](docs/USAGE.md#keyboard) lists them
- **Choose a folder, see the plan** — Tidy asks "Which folder is messy?" and offers Downloads, Desktop, the folders you looked through lately and any other folder. In the desktop app you can also drop a folder on the window. FrostSweep looks through it at once and says how many files can go into how many folders and how many stay where they are, with a row for each folder files go into and the reasons the others stay. The numbers always add up. Looking through never changes anything
- **Rules** — Each rule names file types and the folder they go to. A new install starts with Images, Documents, Installers, Archives, Music, Video and Other Files. Add, change and delete rules in the Rules view, each in place, with a bar to save or discard the changes. A message under the field says what cannot be saved, and a line beside a rule says when another rule lists the same file type and which one gets the files. Settings from an earlier version keep their rules and folders
- **Finds the right rule** — `backup.tar.gz` goes by `.tar.gz` before `.gz`, `app.log.1` goes with the `.log` files, and a download saved as `invoice` or `download.php` can go by its first bytes, such as those of a PDF. [docs/USAGE.md](docs/USAGE.md#how-a-file-finds-its-rule) says when
- **Files kept together** — A Live Photo and its video, a film and its subtitles, a photo and its RAW copy, or a disc image and its cue sheet go to one folder and move together or not at all. The plan lists each set under the file that leads it. [docs/USAGE.md](docs/USAGE.md#files-kept-together) lists them
- **Review before moving** — **Review the plan** shows a group for each folder files go into, most files first, with every file, its size and, when its name is taken there, the name it will get. It also says which files leave a folder that OneDrive, Dropbox or iCloud Drive keeps in sync, which are copied to another drive, what a file without a type in its name holds, and the site a download came from. A file whose exact copy is already there stays where it is. Find a file with Ctrl+F, open every group with **Expand all**, and see the files of a group 200 at a time. The last group, **Stay where they are**, has a row for each reason a file stays, with a few of the names, and **See why** opens it. Nothing moves until you click **Move**, and the run does exactly what the plan says: a file that changed, or whose new name was taken in the meantime, stays where it is and is reported
- **Undo** — **Undo all…** puts the files of the last run back, from every view and from the receipt, also after a restart. It asks first, shows how far it is, and can be stopped: the files that are not back yet can go back later. Undo never replaces a newer file: it keeps both. Folders the run created are removed once they are empty
- **History, and "Where did it go?"** — History lists every run, newest first, with how many files it moved, whether they can still go back, and its receipt. Type any part of a file's old name to see where it is now, open its folder, or put that one file back. Any run can be undone, not only the last one: a file that a later run moved on is followed to where it is now. The records stay on your computer. [docs/USAGE.md](docs/USAGE.md#history) says more
- **Leaves alone what must not move** — Recognised projects (a folder that holds `.git`, `package.json`, `pyproject.toml` or a similar file), app bundles, and program folders with the `.exe` and `.dll` side by side stay whole, and so does a saved web page with its folder. Links, hidden items, unfinished downloads, cloud-only files and, on Windows, names that Windows reads as another name (such as `invoice.pdf.` or `NUL`) stay where they are. A link is never followed, not even to see where it leads. The plan says what was left alone and why
- **Protected folders** — System, program and app data folders are refused as a source and as a destination, and left alone inside a subfolder run. A rule's folder must be a full path, and must not go through a link inside the folder being sorted. [docs/USAGE.md](docs/USAGE.md#what-frostsweep-leaves-alone) lists these rules and what they do not cover
- **Exact copies** — The Duplicates view finds exact copies, files with the same content, in the folder chosen in Tidy. It lists each file with every place a copy is in, the most space first, and says how much the extra copies use. **Show in folder** opens the folder of a copy with the file selected. FrostSweep never deletes a copy
- **Options** — Include subfolders, the rules to sort by, with the number of files each would move, files changed after or before a date, of a smallest or largest size, only these or never these file types, and what to do with files that fit no rule. The plan updates as you change them
- **Files that fit no rule stay** — They stay where they are, also in a run on one folder, unless you choose, in Rules or in the options, to move them to a folder called Other. The choice is kept on your computer
- **Clear words and numbers** — Sizes, counts and times read the same in every view: 4.2 MB, 1,204 files, today at 2:02 PM. Dates and the clock follow the format of your computer. A problem says what happened and what to do, with at most one button, and does not show technical details. If the file service that moves the files stops, **Restart file service** starts it again, and the page goes on where it was. [docs/USAGE.md](docs/USAGE.md#when-something-goes-wrong) shows how
- **Appearance** — In Settings: Same as Windows (Same as macOS on a Mac, Same as the system on Linux), Light or Dark. The choice is saved on this computer and applied before the window is drawn, so it never flashes the other theme. Text and controls meet the WCAG AA contrast minimum in both themes, and the app follows the system's contrast and reduced motion settings
- **Settings and About** — Settings also says how many runs are kept and can clear them, which touches no file, opens the folder with your settings, and opens the project's list of problems in your browser. About shows the version of the app and of its file service, says when they differ, and copies both with the name of your system for a problem report. [docs/USAGE.md](docs/USAGE.md#settings) says more
- **Cross-Platform** — Windows 10 or later, macOS 13 or later, and Linux

## Download

Get the newest version from [Releases](https://github.com/dbeglaryan/FrostSweep/releases/latest). Nothing else needs to be installed.

| System | File | First start |
|---|---|---|
| Windows 10 or later, 64-bit | `FrostSweep-Setup-2.1.0.exe` | Windows warns about an unknown publisher. Choose **More info**, then **Run anyway** |
| macOS 13 or later, Apple silicon (M1 and newer) | `FrostSweep-2.1.0-arm64.dmg` | Drag FrostSweep to Applications and open it. When macOS blocks it, go to **System Settings > Privacy & Security** and choose **Open Anyway** |
| Linux, 64-bit | `FrostSweep-2.1.0.AppImage` | Allow it to run as a program (`chmod +x`), then open it. If nothing opens, install `libfuse2` (`libfuse2t64` on Ubuntu 24.04 and later) |

The warnings appear because the files are not signed with a paid certificate. `SHA256SUMS.txt` on the same page holds the checksum of each file, so you can check that yours is the one GitHub built. For an Intel Mac, build it from the code as below.

## Quick Start

### Prerequisites

- Python 3.10+
- Node.js 22.18+, which comes with npm. The frontend unit tests read TypeScript directly, which Node does from this version on

### Development Setup

Get the code:

```bash
git clone https://github.com/dbeglaryan/FrostSweep.git
cd FrostSweep
```

Make a virtual environment for the backend in `.venv` and turn it on. Turn it on again in every new terminal, so that `python` is the one with the backend's packages.

In Windows PowerShell:

```powershell
python -m venv .venv
Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned -Force
.venv\Scripts\Activate.ps1
```

The second line lets this window run scripts: the one that turns the environment on, and `npm`, which PowerShell also runs as a script. It changes nothing outside this window, so a new window needs the last two lines again.

In a macOS or Linux shell:

```bash
python3 -m venv .venv
source .venv/bin/activate
```

Then install the packages, at the versions CI tests with:

```bash
python -m pip install -r backend/requirements-dev.txt -c backend/constraints.txt
npm ci
npm ci --prefix frontend
```

### Running in Development

One command starts the page server, the window and the Python backend:

```bash
npm run dev
```

Set `FROSTSWEEP_PYTHON` to the full path of an interpreter if `python` (`python3` on macOS and Linux) is not the one with the backend dependencies.

Port 5173 must be free. If another project uses it, the command stops and says so.

To work in a browser instead, run `npm run dev:backend` and `npm run dev:frontend` in two terminals and open `http://localhost:5173`. The backend then runs in development mode, because nobody gave it a secret: any program on this computer can call it while it runs (see [Who may call](#who-may-call)). It prints a line that says so.

### Where settings are stored

| How it runs | Folder |
|---|---|
| Installed app | Windows `%APPDATA%\frostsweep`, macOS `~/Library/Application Support/frostsweep`, Linux `~/.config/frostsweep` |
| `npm run dev` | The same place, in `frostsweep-dev` |
| Browser mode | `backend/` in the source folder, or the folder given with `--config-dir` |

The files are `frostsweep_config.json` and `recent_folders.json`. To move settings, close the app and copy them. The window keeps its own list of recent folders, in its own storage, and reads `recent_folders.json` only the first time.

The **Appearance** choice is not in them. The page keeps it in its own storage, and the desktop app keeps a copy in `theme.json` in the same folder, so the window opens in the right colours. Choose it again after moving settings to another computer.

`frostsweep_config.json` holds the whole list of rules (the file calls them categories), so a rule you delete stays deleted after a restart. A file you write by hand is used as it is: rules it does not list are not added. Without any rules in it, the defaults are used.

A save writes the file whole or not at all, so a full disk or a power cut never leaves half of one, and a save that fails is an error and changes nothing. If the file is damaged when FrostSweep starts, it is kept beside the new one, as `frostsweep_config.json.damaged-` with the date and time, and FrostSweep starts with the default rules: the new ones, unless what is left in the file, or else the folders its runs moved files to, shows that this install had the earlier ones (see below). If it is there but cannot be read, for example because another program has it open, the default rules are in use, chosen the same way, and nothing is saved until it can be read again. A page that loaded the default rules before that could still send them as the whole list, so the first `PUT /api/config` after it that changes or leaves out one of your own rules keeps a copy of the file first, as `frostsweep_config.json.before-` with the date and time. `warnings` says so in each case (see [Warnings about the categories](#warnings-about-the-categories)).

A new install starts with the rules Images, Documents, Installers, Archives, Music and Video, each moving files into a folder of the same name in Downloads, and Other Files for the files that fit none of them. Settings saved by an earlier version keep their rules, names and folders exactly. An install that has already been used, which shows in `recent_folders.json` or a run in the `runs` folder, but never saved settings keeps the earlier defaults (documents, image, music, video, setup_files and compressed_files, into `Downloads/PDF`, `Image`, `Music`, `Video`, `EXE` and `ZIP`), because its files are already in those folders. The backend saves the settings when it first starts, so a later start never takes a new install for an older one.

A new install's settings also hold `"frostsweep:defaults": 2`, which says that they started with the new defaults. It is no rule, because its value is not a list, and every save keeps it. A folder left blank or out stands for the default folder of the defaults the settings started with. So in settings without that mark, such as those an earlier version saved, Documents gets `Downloads/PDF`, beside the files that version put there, and not a second folder, `Downloads/Documents`. A rule only one of the defaults has, such as `setup_files` or `installers`, gets that one's folder, and any other rule `Downloads/<Name>`, such as `Downloads/3D Models`.

### Running Tests

Each command works from the top folder, in PowerShell as in a macOS or Linux shell:

```bash
# Backend tests, and the type check CI runs
npm run test:backend
python -m mypy --config-file backend/pyproject.toml backend/core backend/main.py

# Desktop shell tests
npm run test:electron

# Frontend unit tests, including the check that the window says "look through" and "rule",
# never "scan" or "category" (frontend/tests/words.test.mjs lists every word it avoids)
npm test --prefix frontend

# Frontend lint, type check and build
npm run lint --prefix frontend
npm run build --prefix frontend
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
- **Communication**: JSON over HTTP between React and Python, only for a caller that has the secret of this start
- **Content security policy**: the page runs only its own scripts and talks only to this computer. `frontend/csp.ts` writes the policy into the page when it is built. In development it also allows what Vite needs, and inline scripts only by their hashes
- **Menu and links**: `electron/menu.ts` holds the menu bar. The packaged app has no Reload and no developer tools in it. The two pages that open in the browser have their addresses in `package.json` (`homepage` and `bugs`), and the page can only name one of them

## API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/health` | Health check, with the backend's version |
| GET | `/api/config` | Get configuration, categories and warnings about them |
| PUT | `/api/config` | Update configuration |
| POST | `/api/scan` | Scan a directory. The window no longer uses it: choosing a folder makes its plan |
| POST | `/api/preview` | Make a plan. Nothing moves |
| POST | `/api/origins` | The site each file of the newest plan was downloaded from |
| POST | `/api/organize` | Carry out a plan by its id, or plan a folder and move in one step |
| GET | `/api/undo` | What Undo would restore now |
| POST | `/api/undo` | Undo the latest run that still has moved files, or any run, or some of its files |
| GET | `/api/history` | The runs, newest first, the files of one run, or the moved files with a name |
| DELETE | `/api/history` | Forget every run. No file is touched |
| POST | `/api/duplicates` | Detect duplicate files |
| POST | `/api/categories` | Add a category |
| DELETE | `/api/categories/{name}` | Remove a category |
| POST | `/api/export-log` | Export the log of the latest run, or of any run, to CSV |
| GET | `/api/recent-folders` | Get recently used folders |
| GET | `/api/job` | The job that is running now, and how far it is |
| POST | `/api/job/cancel` | Stop that job |

### Who may call

Every call except `/api/health` must send the backend's secret in the header `X-FrostSweep-Token`, or it gets 401 `wrong_token`. The secret comes from whoever starts the backend, in the environment variable `FROSTSWEEP_TOKEN`: the desktop shell makes a new one for each start and gives it to its own page, through one call (`getApiInfo`) that answers no other page. The backend takes it out of its environment at once, compares it in constant time, and never writes it to a log, a file, an address or a reply. To call the API from a script, start a backend of your own and choose the secret:

```bash
FROSTSWEEP_TOKEN="choose something long" python backend/main.py --port 19600 --config-dir ./my-settings
```

With `--port 0` the backend takes any free port. Once it listens, it prints `FrostSweep listens on port` and the number on a line of its own. The desktop shell starts it that way and calls it only after that line, so it never sends the secret to another program that took a port first.

With `--parent-pid` and the number of a process, the backend ends when that process is gone. The desktop shell passes its own number, because it cannot stop the backend when it crashes or is killed. A run or an Undo is stopped then as by `/api/job/cancel`: the file in hand is finished, and so is the record. Without `--parent-pid`, as when you start it by hand, the backend stays until you stop it.

Two more things are checked first, for `/api/health` too:

- The `Host` header must be `127.0.0.1` or `localhost`, with or without a port, or the call gets 403 `wrong_host`. A web page can point its own name at this computer after it has loaded, and its calls still carry that name.
- A browser says in `Origin` which page is calling. It must be the app's own page, or the call gets 403 `wrong_origin`. A backend run from the source also takes the page server's address, `http://localhost:5173`.

Without `FROSTSWEEP_TOKEN`, a backend run from the source starts in development mode: it checks `Host` and `Origin` but asks for no secret, so that the page works in a plain browser. The packaged backend does not start without it, unless it is started with `--dev`, which turns the same mode on. A secret that is set is always asked for. The backend never redirects: `/api/config/`, with a slash too many, is a 404.

### Jobs

Making a plan, moving files, putting them back and looking for copies are jobs, and the backend does one at a time. A second one gets 409 `busy` at once, and `detail` says what is running. A plan is not used up by that. Settings, recent folders, `/api/health`, `/api/job` and `GET /api/undo` answer at once while a job runs. `GET /api/undo` then says `"busy": true` while files move or go back, and the export and the history give 409 `busy`.

Only a plan that is being made makes way, because it changes nothing and can be made again. A new `/api/preview` (or a dry run), a run, an Undo and a search for copies each stop it and take its place, which takes a moment, so nobody waits for a large folder to get files back. The older request gets 409 `stopped`, and so does any other plan that waited in between. A plan that does not stop within 5 seconds, for example on a network drive that does not answer, gives the new job 409 `busy`. Another FrostSweep that uses the same settings folder still counts too: when it moves files, a run or an Undo here waits up to 2 seconds and then gives 409 `busy`.

`GET /api/job` says how far the job is:

```json
{"running": true, "id": "5f0c...", "kind": "organize", "current": 312, "total": 2847,
 "file": "C:\\Users\\me\\Downloads\\report.pdf", "cancelled": false}
```

- `kind` is `preview` (also for a dry run), `organize`, `undo` or `duplicates`.
- `current` is the number of the file the job has come to, counted from 1, so `current` - 1 are done with: moved, or left with a reason. `total` is how many there are, or `null` while that is not known. Both are counts of files, never estimates.
- While a folder is looked through, for a plan, a run in one step or a search for copies, `total` is `null` and `current` is how many files were looked at so far. Files in folders kept whole are not looked at. A plan keeps that count while it works out where the files go. A run in one step keeps it until its plan is made, and then starts to count again, with the files it moves.
- For `duplicates`, `total` is the number of files that must be read, because another file has the same size. One that is read twice counts once. A plan with `"Skip duplicates"` counts the same way once it knows where the files go: then `total` is the number of files it compares, those of the same size as another file that is in, or goes to, the same folder. A file already there also counts as done when it need not be read, because each file that goes there has met its copy. Up to 8 files are read at a time, and `file` is the first of them.
- `file` is the full path of the file the job is at: of a file that moves, the path it moves from, as `source` in the plan, and of one that goes back, the path it goes back to.
- `cancelled` is `true` once the job was told to stop and has not ended yet.
- When nothing runs, `running` and `cancelled` are `false`, `current` is 0 and the others are `null`.

`POST /api/job/cancel` with `{"id": "..."}` tells that job to stop, and returns `{"cancelled": true}`. When that job has ended already, it returns `false` and does nothing, so a Stop that comes late never stops the next job.

- **Moving** stops after the file on its way, also when that file is copied to another drive: its original is removed only after the copy is complete and checked. Files kept together are never split: the set is finished, or put back if it cannot be. The reply is that of any run, with `stopped` `true`, and the files the run did not come to are in `skipped` with the code `stopped`. Undo puts back what moved, and the record of the run never says that the others moved. `stopped` is `false` when Stop came too late to leave a file behind.
- **Putting back** stops the same way. Its reply has `stopped` too, `remaining` is how many files are still to go back, and the next Undo carries on with them.
- **Making a plan** and **looking for copies** stop at once, in the middle of reading a file too. They have no result then: the request gets 409 `stopped`. The plan made before stays the newest one and can still run. A run in one step that is stopped while it still makes its plan answers the same way, and has moved nothing.

The window asks `GET /api/job` about three times a second while it waits for a job. It shows the counts as they are and never a percentage or a time left, because the size and the drive of each file decide that. When the page loads and files are already on their way, it finds the run through `GET /api/job` and shows it. The reply of the run went to the page before, so the number of files that moved, or that are still to go back, then comes from the record of the run. Closing the window while files move or go back asks first, then cancels the job and waits for it to end. The desktop shell opens a folder of a receipt only when `GET /api/history` lists a run and the folder is that of a rule in `GET /api/config`, or inside one.

`/api/preview` returns a plan: `plan_id`, `folder`, `total`, `total_size_bytes`, `filtered_out` (files the filters left out, not counting a file that moves with the file it is kept together with), `staying_size`, `leaving_sync`, `sync_warning` and `synced` (see [Synced folders](#synced-folders)), `items` and `skipped`. Each item has `source`, `target`, `category`, `size` and `renamed`, and says how its category was found, for the notes a plan can show: `how`, `suffix`, `subfolder`, `folder_renamed`, `compound`, `detected_type`, `detected_kind` and `name_type` (see [How a file finds its category](#how-a-file-finds-its-category)). Its `cross_drive` names the drive the file goes to when that is another drive than its own, and is `null` otherwise (see [Moves to another drive](#moves-to-another-drive)). Its `unit` names the files it is kept together with, such as a photo and its Live Photo video, and is `null` for a file on its own (see [Files kept together](#files-kept-together)). Its `leaves_sync` names the service, such as `OneDrive`, when the move takes the file out of a folder that service keeps in sync, and is `null` otherwise. Where a file was downloaded from is not in the plan: `/api/origins` gives it for the rows a client asks about (see [Where a download came from](#where-a-download-came-from)). Each skipped row has `source`, `reason`, `match` and `code`: `match` names the identical copy on a row with the code `identical` and is `null` on every other row of the plan, and `code` says why in a word, as listed below. What the scan left alone is in `skipped` too, and a folder kept whole is one row. On Windows, a file or folder whose name Windows reads as another name is a row "Name Windows cannot use" (code `reserved_name`), and `left_alone` counts it as `reserved name`. A file is a row "A folder on its way is now a link" (`link_on_the_way`) when a folder inside the folder being sorted, on the way to the file, was swapped for a link after the scan, and every file is a row "The folder being sorted was replaced" (`folder_replaced`) when that folder itself was. If the categories change while the plan is being made, it gives 409 and no plan is kept. `staying_size` says how big the files are that the plan leaves where they are, in `skipped` or left out by the filters: `bytes`, their size together, `files`, how many files that counts, `folders_not_measured`, the folders that are one row, such as a project kept whole, whose files are not in `bytes`, and `files_not_measured`, files whose size the scan could not read. `total_size_bytes` and `staying_size.bytes` together are the size of the folder's files, apart from those folders and, in a run on one folder, its subfolders. The sizes are the ones the scan saw, so nothing is read for them: a cloud-only file counts with its full size, and a link with its own, not that of what it leads to. Older versions answered with a `preview` list of `current_path`, `destination_path` and `duplicate`, so a script that reads this answer must change.

The window shows `cross_drive`, `unit`, `leaves_sync`, `detected_kind`, `name_type`, `compound` and the answer of `/api/origins` as details of a file, at most two on a row, and `synced` where it names the service. It asks `/api/origins` only for rows that are on screen and have room for the answer. It has words of its own for files that leave a synced folder, so it does not show `sync_warning`. It shows the `warnings` of the settings beside the rule they are about, and those about the settings file at the top of **Rules** and of **Tidy**. It asks `GET /api/config` again when **Try again** is pressed, when **Rules** opens, when the window gets the focus and when the file service is back. After `settings_unreadable` it also asks before it saves or deletes a rule, because a file service that started again since does not know that the window shows the default rules. It adds `total_size_bytes` and `staying_size.bytes` for the size of the folder, and says what that leaves out. A row with the code `identical` whose `match` is the `target` of one of the items is shown as a copy of a file that moves.

Send `{"plan_id": "..."}` to `/api/organize` to carry out that plan. Only the newest plan can run, and only once. An older id, or a plan made before the categories changed, gives 409 "This plan is out of date". The run never picks another name or folder: a file that changed, is gone, or whose new name was taken after the plan was made stays where it is. The result lists it in `skipped`, after the plan's own rows. A row for a name taken after the plan was made has the taken path in `match`. The files kept together move together or not at all: when one of them can no longer move, the others stay too, and when one fails to move, the ones that moved go back (`put_back`). A file already in its destination folder is a row of `skipped` too, "Already in the right folder", where older versions only counted it in `already_organized`. A destination that became unsafe after the plan was made, for example through a link put in its place inside the folder being sorted, gives 400, and nothing moves. A file stays as a row "A folder on its way is now a link" when such a link takes the place of a folder on its way after the plan was made, or of its destination folder while the run goes on, and every file stays as "The folder being sorted was replaced" when that folder itself was. With `folder` instead of `plan_id`, `/api/organize` plans and moves in one step, and with `dry_run` it only returns that plan, as `log_data`. `plan_id` and `dry_run` together give 400. `dup_strategy` is `"Rename"` (a taken name gets a number, the default) or `"Skip duplicates"` (a file whose copy with the same content is already there, or goes there in this plan, stays where it is). Files are compared as `/api/duplicates` compares them, and only when another file of the same size is in the same destination folder or goes there too. Any other value gives 422. The window always sends `"Skip duplicates"`.

Scan, preview, organize and duplicates also return `left_alone`: a count per reason, the total, and up to 200 of the files and folders left alone, folders first and kept projects and apps at the top. Organize also returns `created_dirs`, the folders the run made. Preview and organize take `move_unknown`: `true` or `false` decides whether files that no category takes move (`how` `unlisted` or `no_type`), and `null` (the default) moves them in a run on one folder only. The window always sends it, `false` unless the person chose to move files that fit no rule. A numbered copy or a packed `.tar` of a type a category lists is taken by that category, so it moves either way, and so is a file whose first bytes show such a type, where they are read (see [Reading the first bytes](#reading-the-first-bytes)). A blank folder gives 400, and so does, on Windows, a folder whose name Windows reads as another name. A folder that may not be organized gives 403. A destination that is not a full path, is in a protected folder as written, or whose name Windows reads as another name, gives 400 when it is saved, and a blank one is checked as the default folder it stands for. Saving opens no link in a destination, so one that reaches a protected folder through a link, or is on a drive or share that does not answer, is saved, and preview and organize give 400 for it instead. Preview, organize with `folder` and the approval of a plan give 400, naming the category and the link, when a destination goes through a link inside the folder being sorted. If an older settings file has a destination that is refused, preview and organize give 400 and nothing moves. A category name that holds `/`, `\` or `:`, or is only dots, gives 400, and so does any save while an older settings file holds one. In `PUT /api/config`, each category's `name` must be text, `destination` text or `null`, and `extensions` a list of text, or it gives 422.

`GET /api/config`, `PUT /api/config`, `POST /api/categories` and `DELETE /api/categories/{name}` all return `config` (the saved settings: each category's list of types and its `<name>_location`, and in a new install's settings `frostsweep:defaults`, which is no category; see [Where settings are stored](#where-settings-are-stored)), `categories` and `warnings`, a list of what a settings page can point out about the categories (see [Warnings about the categories](#warnings-about-the-categories)). Saving takes types the way the rules read them and saves them so: lower case, with one leading dot, without a `*`, spaces or marks nobody sees, and each once. `*.PDF` and `pdf` are saved as `.pdf`. All of them are 500 `settings_not_saved` when the settings cannot be saved, and then nothing has changed.

Where a request moves files, puts them back, saves a log or changes settings, and in `filters`, a field that the endpoint does not know is refused with 422, so a misspelled filter never lets more files move than you asked for. `after_date` and `before_date` are days such as `2024-12-31`, and blank is no filter. Any other text, and a size that is negative or no number, gives 422 too. Replies are JSON in ASCII, with any other character as `\u` and its number, because a file name can hold what is no text in UTF-8.

`/api/scan` and `/api/duplicates` leave a saved web page and its folder alone, as a plan does, and count them in `left_alone`. `/api/scan` returns `extensions`, the last extension of each file it found, composed (NFC) so that `é` is spelled one way, and `stats`, whose `breakdown` counts each file in the category the plan would give it. A scan of one folder reads first bytes where a plan of that folder does by default, so `invoice` holding a PDF counts under the category that lists `.pdf`. A scan with subfolders opens no file and counts by names only, as does `extensions`. The type filters of preview and organize, `ext_whitelist` and `ext_blacklist` in `filters`, read a list of types the way a category does: a file passes exactly when a category with just those types would take it. So `.log` keeps `app.log.1` too, `.tar.gz` keeps `backup.tar.gz`, `*.pdf` works, and leaving out `.exe` leaves out `setup.exe.1`. A typed number such as `.001` counts as a type, and an empty `ext_whitelist` keeps nothing, as before. Filters read names only: `invoice` has no type there, even when its first bytes sort it with the PDFs.

`leave_categories` in `filters` is a list of categories whose files stay where they are. It goes by the category the plan finds, not by names: with `documents` in it, `invoice` holding a PDF stays wherever a plan would read its first bytes, and files kept together follow the category of the file that leads them, so with `video` in it a Live Photo still moves with its photo, and with `image` in it both stay. Files left this way have no row and count in `filtered_out`. With `other_files` in it, a file that no category takes stays too. A name that is no category gives 400 `unknown_category`. The window sends the rules that are not ticked in **File types to sort** this way.

`/api/duplicates` returns `name_duplicates`, `content_duplicates`, `files`, `unreadable`, `summary` and `left_alone`. Each set in `content_duplicates` is keyed by the md5 of its content, as before, and the sets come with the most wasted space first: the size of the file times the number of copies after the first. `files` has the `size` in bytes and the `modified` time, in seconds since 1970, of every path in a set, of names or of content. `unreadable` lists the paths that could not be compared: a file that could not be looked at or read, was gone, or changed while it was compared. `summary` keeps its four counts and adds `files_checked`, the files compared, each once, not counting those in `unreadable`; `wasted_bytes`, the wasted space of all sets, which is the most that removing the extra copies can free, because on APFS, Btrfs, XFS or ReFS copies can share their blocks on the disk; `empty_files`, which are all alike, so they are counted and never put in a set of copies, though they can share a name with another file; and `linked_files`, the other paths to a file already counted, such as a hard link, which are in no set, because removing them frees nothing. When the first path to such a file cannot be read, it is in `unreadable`, and the next path to the file is compared in its place. Only files that share a size with another file are opened. One of up to 128 KiB is read in full at once, and a bigger one is read in full only when its first and last 4 KiB match another file's. Up to 8 files are read at a time, but only one file of more than 1 MiB in full, so that a spinning disk need not jump between two long files.

`/api/health` returns `status` and the backend's `version`, such as `{"status": "ok", "version": "2.1.0"}`. The number is `VERSION` in `backend/version.py`, which the packaged backend carries, and a test keeps it equal to `version` in package.json, so a client can tell whether the backend it reaches is the one it was built with.

### Codes for what stays

Every row of `skipped` also has `code`, after `match`: why the file or folder stays, as a word that never changes. `reason` is the sentence for people and may be reworded, so a script groups and matches on `code`. This holds for `/api/preview`, for a dry run and for the result of `/api/organize`. Each item `left_alone` lists has the same `code` beside its `path`, `reason`, `kind` and `detail`. The counts in `left_alone` stay keyed by `reason` as before: a file Windows marks as a system file still counts under `hidden`, with the code `system`, and a system, program or app data folder counts under `system`, with the code `protected`.

| `code` | Why it stays |
|--------|--------------|
| `project` | A project folder, kept whole |
| `app` | An app, a program folder or a bundle, kept whole |
| `unfinished` | A download that has not finished |
| `shortcut` | A link or junction, which is never followed, or a `.lnk`, `.url` or `.webloc` file whose type no category lists, which is never opened. Such a file stays whatever `move_unknown` says |
| `hidden` | A hidden file or folder |
| `system` | A file Windows marks as a system file, such as `desktop.ini` |
| `cloud_only` | Its content is only in the cloud. It is never opened |
| `protected` | A system, program or app data folder inside the folder being sorted |
| `in_place` | Already in the right folder |
| `identical` | An identical copy is already in its destination folder, or goes there in this plan: then `reason` is "Identical to a file that this plan moves", and `match` is the path the copy will have, which is the `target` of one of the plan's items |
| `no_rule` | Its type is in no category, in a run that leaves such files. Where its first bytes were read, they showed no such type either |
| `reserved_name` | Windows reads its name as another name |
| `special` | Not a regular file, such as a device or a pipe |
| `unreadable` | It could not be read: a folder the scan could not list, or a file the plan could not look at |
| `scratch_copy` | A copy FrostSweep makes while it moves a file. Only a plan made without a scan meets one |
| `no_destination` | Its category has no destination folder |
| `destination_unusable` | Its destination folder cannot be used |
| `not_planned` | Something about this file stopped its plan. The other files are planned |
| `family` | It is kept together with a file that is not moving, which `reason` names. See [Files kept together](#files-kept-together) |
| `family_no_name` | It and the files kept together with it stay: in their destination folder they cannot all get names with one number, or a cue sheet's own name is taken |
| `saved_page` | A saved web page, kept beside its folder, which `reason` names |
| `saved_page_folder` | The folder of a saved web page, kept whole beside the page, which `reason` names. Inside a folder being sorted that is such a folder, each of its files has this code |
| `link_on_the_way` | A folder on its way is now a link |
| `folder_replaced` | Something else now stands where the folder being sorted stood |
| `changed` | It changed after the plan was made. Only in the result of a run |
| `gone` | It is no longer there. Only in the result of a run |
| `name_taken` | Its new name was taken after the plan was made. `match` names the taken path. Only in the result of a run |
| `stopped` | The run was stopped before it came to this file. Only in the result of a run |
| `put_back` | It moved, then went back, because a file kept together with it could not move, which `reason` names. `match` names where it went back to when its own name was taken in the meantime, and is `null` otherwise. Only in the result of a run |
| `left_alone` | Left alone for a reason this version has no code of its own for |

### How a file finds its category

Preview, organize, the scan's counts and the leave-alone split all ask one table, built once per request from the categories, so they agree about every file. The name decides first. Only when it gives no type a category lists may the file's first bytes decide (rule 6), and one request reads each file at most once.

1. Of the last two parts of a name, the longest one a category lists wins: `.tar.gz` before `.gz`.
2. An inner part never overrides the last one: `invoice.pdf.exe` is a program.
3. A `.tar` packed with something no category lists, such as `site.tar.lz4`, goes with the category that lists `.tar` (or else `.tgz`). Only packers count: `x.tar.scr` is a program.
4. When the last part is a number, rules 1 to 3 look at the rest of the name once: `app.log.1` goes with `.log` and `movie.7z.001` with `.7z`, if a category lists them.
5. A type that two categories list goes to the first of them. Other Files always comes last, so a category you made for one of its types wins.
6. A file whose name gives no type a category lists goes with the type its first bytes show, if a category lists that type: `invoice`, `download.php` and `Invoice No. 45` holding a PDF go with `.pdf`. See [Reading the first bytes](#reading-the-first-bytes) for when they are read.
7. Everything else goes to Other Files, into a folder named after its type, or `UNKNOWN` when it has none. Text after the last dot is a type only if it has no spaces and is not all digits: `Invoice No. 45` has none.

Each item of a plan says which rule found its category:

| `how` | The category was found by |
|-------|---------------------------|
| `extension` | the file's extension, such as `.pdf`. No note needed |
| `compound` | a two-part extension a category lists, such as `.tar.gz` |
| `tar` | rule 3: a `.tar` packed with something no category lists |
| `numbered` | rule 4: the type before a number, for a numbered copy or part |
| `content` | rule 6: the file's first bytes, which show a type a category lists. `detected_type` names it, and `name_type` the type in the file's name, if it has one |
| `unlisted` | nothing: no category lists its type, so it goes to Other Files |
| `no_type` | nothing: it has no type, so it goes to Other Files, `UNKNOWN` |
| `family` | the file it is kept together with: it goes with the file that leads, into that file's category and folder, whatever its own type says. `suffix` is its own type |

`suffix` is the extension that decided, in lower case, with its dot, and `''` for `no_type`. For `content` it is the type the first bytes showed. `subfolder` is, for Other Files, the folder for the file's type inside the Other Files folder, such as `PSD` or `UNKNOWN`, and `''` for every other category. That folder is made safe on every system, and `folder_renamed` is `true` when it needed a safer name than the type: `.aux` files go in `AUX_`, because Windows reads `AUX` as a device, characters Windows refuses or nobody sees become `_`, and a type longer than 32 characters is cut. `compound` is the two-part type read as one, for the note "Recognised as one archive (.tar.gz)": the listed type for `compound`, such as `.tar.gz`, the file's own `.tar` and packer for `tar`, such as `.tar.lz4`, and either of them before a number for `numbered`, such as `.tar.gz` for `backup.tar.gz.001`. It is `null` for every other match, and for `content` too: the first bytes of `backup` show gzip, and nothing reads further to see a tar inside.

`detected_type` is, for `content` only, the type the first bytes showed, as a category lists it: `.pdf`, or `.jpeg` when a category lists `.jpeg` but not `.jpg`. `detected_kind` says that type in plain words with an article, such as `a PDF`, `a Windows program` or `an MP3 audio file`. `name_type` is, for `content` only, the type the file's own name gives, which no category lists, written as `suffix` is: `.php` for `download.php`, `.dat` for `attachment.DAT`, `.bak` for `report.pdf.bak`, and `''` for `invoice` and `Invoice No. 45`, whose names give none. So the note "No file type in its name. Its content is a PDF." fits only where `name_type` is `''`. All three are `null` when the name decided.

### Reading the first bytes

A name such as `invoice`, `download.php` or `Invoice No. 45` says nothing about the file, but the first bytes of most binary formats do: PDF, Office and OpenDocument files, images, audio, video, archives, Windows programs and installers, fonts and SQLite databases. The types are listed in `KINDS` in `backend/core/sniff.py`. Text carries no such mark, so a text file is never guessed and keeps going by its name.

- **Which files.** Only a file the scan listed whose name gives no type a category lists. A type a category lists is never second-guessed, and such a file is not even opened. Nor is one piece of a file cut into parts, such as `movie.mkv.001`: only the first piece has a header, and the pieces must stay together. An archive or video type counts only for a name with no type, a web server's type such as `.php`, or another name of the same type: `app.apk` is a ZIP file, but its own type says more.
- **When.** In a run on one folder, whatever `move_unknown` says, and in a run with subfolders that moves files no category takes (`move_unknown` `true`). Never in a run with subfolders that leaves them: there such a file usually belongs to something. The window looks through subfolders and leaves such files unless the person chooses otherwise, so by default it reads none. A scan of one folder reads them too, so its counts match the plan. Filters go by names only, and the duplicate finder, the move itself and Undo never ask what a file's first bytes show.
- **How much.** At most the first 4 KB, opened read-only. Nothing is written, renamed or created, and the file keeps its name.
- **Never.** A link, a cloud-only file (reading it would download it), anything else the scan leaves alone, an empty file, a name Windows reads as another name, or a file in a folder that was replaced since the scan. The file is looked at again just before it is opened, and once more when it is open, so one that became a link or went cloud-only in the meantime is not read either. Any error reading it leaves it to its name, as before.

### Moves to another drive

`cross_drive` is set when a file's destination is on another drive than the file itself. Such a move cannot rename the file: it copies it, checks the copy, then removes the original. It names where the destination's drive starts, for the note "Copied to drive D:, checked, then removed here": `D:` for a whole drive on Windows, `\\server\share` for a network share, or the folder the drive is mounted at, such as `/Volumes/Backup` or `/media/usb`. It is `null` when the destination is on the file's own drive, and when the plan cannot tell: the plan compares the drive of the file with the drive of the nearest folder of the destination that exists, never looks through a link to do so, and makes no claim when that folder is a link. The move itself does not depend on it: it finds out from the system, as before.

### Files kept together

Some files only make sense beside another file, so a plan keeps them together: they go to one folder and move together or not at all. Each item of such a set has `unit`, three fields:

- `family`: the `source` of the file that leads the set. It is the same on every item of the set, and the items of a set come one after the other in `items`, the one that leads first.
- `role`: `leader` for the file that leads, `follower` for a file that goes with it.
- `kind`: what the set is, for the note "Live Photo, kept together".

| `kind` | The file that leads, and the files that go with it |
|--------|----------------------------------------------------|
| `live_photo` | A photo and the short `.mov` of its Live Photo, with any `.aae` or `.xmp` |
| `film_with_subtitles` | A video and its subtitles, such as `movie.en.srt` beside `movie.mkv` |
| `photo_with_raw` | A photo and its RAW copy, such as `DSC_1.JPG` with `DSC_1.NEF` |
| `photo_in_two_formats` | One photo saved twice, such as `IMG_4.JPG` with `IMG_4.HEIC` |
| `disc_with_cue_sheet` | A disc image or an album file and its cue sheet, such as `game.bin` with `game.cue` |
| `subtitle_pair` | The `.idx` and `.sub` of one subtitle, with no video |
| `photo_with_edits` | A photo and the `.aae` or `.xmp` file of its edits |
| `video_with_edits` | A video and the `.aae` or `.xmp` file of its edits |

Files belong together when they are in one folder and their names are the same but for the type, and for subtitles a language or a mark such as `.en` or `.forced`. Capital letters and how an accent is stored do not count. A plan finds them from the names the scan listed, opens no file and follows no link. The one other look is an lstat of a `.mov` beside a photo, for its size: a `.mov` of more than 20 MB, or one with subtitles, is a film, not the video of a Live Photo, and is planned on its own.

- **Where they go.** The file that leads finds its category as any file does. The files that go with it go into the same folder (`how` `family`), keep their own names and types, and are given new names together: when one name is taken, all get the same number, so `movie_1.mkv` keeps `movie_1.en.srt`. A set with a cue sheet keeps its names, because the sheet names its disc inside it, so when one of them is taken the set stays, with `family_no_name`.
- **All or none.** When one file of a set stays, all of them stay. The one that stays says why with its own code, and each of the others has `family`, with the file it is kept with in `reason`. When the file that leads is already in its folder, all of them have `in_place`. With `"Skip duplicates"` only the file that leads is compared: a set whose leader has an identical copy there stays, and one that goes there moves whole, renamed if a name is taken.
- **Filters.** The filters and the rule for types that are in no category judge a set by the file that leads it. A file they leave out still moves with it, and is not counted in `filtered_out`, but never a type listed in `ext_blacklist`: then the whole set stays. `leave_categories` judges a set by the category of the file that leads it, and then all of it is counted in `filtered_out`. When the file that leads is left out, the others stay.
- **The run.** Just before a set moves, every file of it is checked again. When one of them cannot move, none moves. When one fails while others have moved, those go back to where they were, each with a `put_back` row, and the files not yet moved have `family`. When the backend or the computer stops in the middle of a set, the rest of it stays where it was, and Undo or the next run brings the files together. One that cannot go back stays where it moved: it is counted in `total_moved` and `moves`, `errors` says so, and Undo can still put it back. Undo puts every file back under its own name, also after a set was renamed.
- **Saved web pages.** A page saved with its folder, such as `page.html` beside `page_files` or `page.files`, stays where it is, with `saved_page`, and its folder stays whole: a run with subfolders lists it as one row with `saved_page_folder` and lists nothing inside it, and a run on one folder lists no folders. When the folder being sorted is itself the folder of a saved page, every file in it stays with `saved_page_folder`, also one of a type no category takes. Only then does a plan list the folder above the one being sorted, to find the page, so a folder inside a page's folder is sorted as any other. Moving a page with its folder needs folder moves in Undo, which this version does not have.

`left_alone` counts these by `reason` as `family`, `saved web page` and `saved web page folder`, with the codes `family`, `saved_page` and `saved_page_folder`. A file that moves with the file it is kept together with is counted with the files that move, and nowhere else.

### Synced folders

OneDrive, Dropbox, iCloud Drive and similar services keep a folder in sync with the cloud and with the user's other devices. A file moved out of that folder is removed from both. The reply of `/api/preview` says so, and never stops the move: the run, its record, the export and Undo are as before, and Undo brings the files back into the synced folder, which uploads them again.

- `leaves_sync`, on each item, names the service whose synced folder the move takes the file out of, such as `OneDrive`, or is `null`. A file in a synced folder inside another one, such as a Dropbox folder inside OneDrive, is in the inner one. A move within a synced folder, or into one, leaves none.
- `leaving_sync` counts those items for each service, most first, then by name, such as `{"OneDrive": 12, "Dropbox": 3}`, and is `{}` when no file leaves a synced folder. Each file kept together with another counts as one.
- `sync_warning` is a line for a plan's header, or `null` when no file leaves one: "12 files will move out of your OneDrive folder. OneDrive will remove them from the cloud and your other devices." With two services: "15 files will move out of your OneDrive and Dropbox folders. OneDrive and Dropbox will remove them from the cloud and your other devices."
- `synced` is the innermost synced folder that holds the folder being sorted, as `{"service": "OneDrive", "folder": "C:\\Users\\me\\OneDrive"}`, and is `null` when none does. `folder` is spelled as the service gives it.

The folders are looked for each time a plan is made, so a service set up while FrostSweep runs counts too:

| System | Where |
|--------|-------|
| Windows | Each OneDrive account's `UserFolder` in the registry, under `HKEY_CURRENT_USER\Software\Microsoft\OneDrive\Accounts`. The variables `OneDrive`, `OneDriveConsumer` and `OneDriveCommercial`. Dropbox's `info.json` in `%APPDATA%\Dropbox` and `%LOCALAPPDATA%\Dropbox`. `iCloudDrive` in the home folder |
| macOS | Each folder in `~/Library/CloudStorage`, named by the part of its name before the dash: OneDrive for `OneDrive-Personal`, Google Drive for `GoogleDrive-someone@example.com`. iCloud Drive (`~/Library/Mobile Documents/com~apple~CloudDocs`), and the folders its `Desktop` and `Documents` links lead to, when iCloud Drive keeps those. `~/.dropbox/info.json`, for Dropbox versions from before File Provider |
| Linux | `~/.dropbox/info.json` |

All of it is only read: registry keys are opened for reading, an `info.json` is read up to 64 KB, never through a link and never when it is cloud-only, and nothing is written or made. A source that is missing or broken is skipped without a word, and so is a folder that is not there, a relative path, or a name Windows reads as another.

Paths are compared as written, with the system's rules for capital letters, and on macOS for how an accented letter is stored, at folder boundaries: `C:\OneDrive2` is not inside `C:\OneDrive`. Nothing in the plan is resolved for this: the API resolves the folder being sorted, and the scan enters no link. A synced folder counts by each way it is reached instead: as the service names it, with the links above it resolved, and, when it is itself a link, as the link says where it leads, which is never looked at. A destination inside the synced folder that a link inside it is on the way to leaves the folder, because the services do not follow links: the way is looked at with lstat, from the synced folder down. A destination outside the synced folder counts as outside, even when a link there leads back in, because telling would mean following the link. Then the note is one too many, never one too few. A plan looks at each folder once, not at each file, and without a synced folder it looks at nothing.

Not found: Google Drive and Box on Windows, SharePoint and Teams libraries synced outside the OneDrive folder, Nextcloud, ownCloud, Syncthing, MEGA and pCloud on Windows and Linux, the old standalone OneDrive on macOS (`~/OneDrive`), and a synced folder on a drive that is not connected. A folder that is not found only means a missing note.

### Where a download came from

`POST /api/origins` with `{"plan_id": "...", "sources": [...]}` gives the site each of these files of the newest plan was downloaded from, for the note "from example.com" on its row. `sources` are items' `source` paths, as the plan gives them, at most 200 in one call, so a client asks only for the rows it shows:

```json
{"plan_id": "...",
 "items": [{"source": "C:\\Users\\me\\Downloads\\report.pdf", "origin_domain": "example.com"}],
 "not_in_plan": []}
```

- `items` has each source that is an item of the plan, once, in the order asked. `origin_domain` is a host name: lower case, without `www.`, a port, a user or a password, and a name in another script in its ASCII form (`xn--...`), so a look-alike cannot pass for a known site. It is `null` when the system recorded no site, or the file is not read. Many downloads have none: private windows, many programs and files taken out of archives record nothing.
- `not_in_plan` lists, once each, the sources that are no item of the plan, such as files the plan leaves alone. They are never read.
- An id that is not the newest plan's gives 409 `plan_out_of_date`, and so does a plan that has run or was made before the categories changed. More than 200 sources, or no `plan_id` or `sources`, gives 422 `invalid_request`.

The site is read from what the browser recorded, and only the host leaves the backend, never the address, which can hold private tokens such as signed download links:

| System | Record | Order |
|--------|--------|-------|
| Windows | The `Zone.Identifier` stream, at most 8 KB of it. A line the limit cuts is dropped, so half a host is never shown | `HostUrl` (the file), then `ReferrerUrl` (the page that linked it) |
| macOS | The `kMDItemWhereFroms` attribute. One of more than 64 KB is not read | The file, then the page |
| Linux | The attributes `user.xdg.origin.url` and `user.xdg.referrer.url` | The file, then the page |

Only a regular file whose content is on this computer is read, as its own lstat shows it: never a cloud-only file (reading it would download it), a link, a name Windows reads as another, or a file below a folder that became a link, or was replaced, since the plan was made. On Windows the stream that is opened must have the number of the file the lstat saw, and it is opened so that others may still rename or remove the file: a run that moves the file while the plan asks where it came from still moves it. Nothing is written: the record also carries the system's "this came from the internet" warning, and stays as it is. Nothing is kept either. A host is part of the user's browsing history, so it goes into no plan, run record, export or log, and asking again reads the file again. Any program can write such a record, so the site is a hint for the screen, never a reason to trust a file.

The record goes with the file when it moves within a drive. A move to another drive copies the file: on Windows, Python 3.12 and later copy the stream too, and the installers CI builds use 3.14. A backend run on Python 3.10 or 3.11 leaves such a copy without it.

### Undo and the history

Every run writes a record before its first file moves, in the `runs` folder beside the settings. Undo and the history read those records and nothing else, so they work after a restart and after a crash. FrostSweep keeps the last 500 runs. No answer is kept in memory. The records of earlier versions work too. They say less, as noted below, and version 2.0.0 kept none.

`GET /api/undo` returns `busy` and `run`, the latest run with files that can go back, or `null`. The run has `id`, `started`, `folder`, `count` (the files Undo would put back now), `moved` (the files the run moved in all), `back` (those that are back already) and `stayed`, the files it was to move and left where they were, or `null` when its record does not say. `not_reached` is how many of those a Stop kept it from.

`POST /api/undo` puts back the files of that run. With `{"run_id": "..."}` it puts back those of any run, and with `items` too, only those files, by their number in the run: `{"run_id": "...", "items": [3]}`. Whichever run it is:

- No file is ever replaced. When a newer file has the old name, the one put back is called `name (restored).ext`, and `conflicts` lists both paths.
- A file that a later run moved on is followed through the records and goes back from where it is now. The records must prove that it is the same file: its number on the drive, its size and its time of change are written down with each move. If they do not, as for a file edited in between or in a record of an earlier version, it stays, and the reply names the later run. Undo that run first, then this one.
- A file that has left its place is never taken for another one there, such as a new file of that name that a later run moved in.
- Nothing is looked up or moved through a link that took the place of a folder in the folder that was sorted. Elsewhere, such as where a sorted folder was moved to another drive and a link left behind, only the very file the run moved is taken.
- When a whole run goes back, files kept together go back together, or stay together when one of them was moved on by a later run or is behind such a link. Of files asked for by number, only those go back.
- Each step is written down before it happens, so a crash in the middle loses nothing, also in the records of the later runs.

The reply has `success`, `failed`, `errors` (a sentence for each file that did not go back), `not_put_back`, `conflicts`, `remaining` (the files of the run that can still go back) and `stopped`. Each row of `not_put_back` has `item`, `original_path`, `path`, `error`, `later_run` (`run_id` and `started`, or `null`) and `code`:

| `code` | Why it did not go back |
|--------|------------------------|
| `gone` | It is no longer where the run put it. Undo does not look for it again |
| `moved_again` | `later_run` moved it, or another file from its place, and nothing proves which |
| `link_on_the_way` | A folder on its way is now a link |
| `family` | A file kept together with it cannot go back |
| `other_drive` | Another drive is connected in place of the one it was moved to, such as another USB stick with the same letter (Windows only). It can go back once the right one is there |
| `failed` | The move failed, for example because another program has the file open. `error` says why |

`GET /api/history` has three forms. All take `offset` and `limit` (50, and at most 200), and all return `total` and `unreadable`, how many records could not be read. Such a record is left out and never deleted.

- Without anything else: `runs`, newest first. Each has `id`, `started`, `folder`, `moved`, `can_go_back`, `back`, `gone`, `stayed` and `put_back` (when Undo last put a file back, or `null`). These counts are what the record knows. Nothing is looked up on the disk for them, so a file you removed yourself still counts in `can_go_back` until Undo looks for it.
- With `query`: `files`, the moved files whose old or new name holds it, in any case, newest run first. The folders do not count. `total` stops at 1,000, or further on if the page asked for is, and `more` is then `true`.
- With `run_id`: `run`, which has `not_reached` too, `folders` (each `folder` the run moved files to, with its `categories` and the number of `files`) and `files`, those of that run.

Each of `files` has `run_id`, `item`, `started`, `name`, `was` (its old path), `now`, `category`, `put_back`, `later_run` and `state`. Only the files in the reply are looked up on the disk, and never through a link.

| `state` | Where the file is |
|---------|-------------------|
| `moved` | At `now`, and Undo can put it back. `later_run` names the run that moved it on last, if one did |
| `back` | Put back, at `now` |
| `moved_again` | `later_run` moved it after that. `now` is `null` when nothing proves where to |
| `missing` | It should be at `now`, and is not there |

`DELETE /api/history` deletes the records and returns `forgotten` and `kept`. After that, nothing can be put back or found. It is refused with 409 `busy` while any job runs. It keeps a record that cannot be read, and that of a run with a file on its way to a drive that is not connected, because only the record knows where that file is.

`POST /api/export-log` takes `run_id` beside `save_path`, for the log of that run. Without it, the log is that of the latest run that moved a file. `save_path` is a full path that ends in `.csv`, `.txt` or `.log`. The log is written whole or not at all, so a log that is there already survives a failed export. One that you made read-only is not replaced, and the export gives 403 `export_failed`.

The log is CSV in UTF-8, with the mark at its start that Excel needs. Where a file name would start a formula in a spreadsheet, with `=`, `+`, `-` or `@` at the start of a cell or after a semicolon, it has an apostrophe before that sign. It has a row for each file the run set out to move:

| Column | What it holds |
|--------|---------------|
| `time` | When the file moved |
| `original_path`, `new_path` | Where it was, and where the run put it. `new_path` is blank for a file that stayed |
| `category` | The category that took it |
| `dry_run` | Always `False` |
| `state` | `moved`, `back` (Undo put it back), `gone` (Undo did not find it) or `not_moved` |
| `put_back` | When Undo put it back |
| `why` | Why it did not move. Blank for a run of an earlier version |
| `put_back_as` | Where Undo put it when its old name was taken by then, so that another file is at `original_path`. Blank otherwise |

A file that no longer fitted the plan when the run began, such as one that was gone or edited by then, is in the reply of the run only.

### Warnings about the categories

Each row of `warnings` has `code`, `extension`, `categories` and `detail`, a sentence for people. Saving still works when there are warnings, so a settings file from an earlier version can always be saved. Three of them are about the settings file itself, with a blank `extension` and no `categories`: see [Where settings are stored](#where-settings-are-stored).

| `code` | What it points out |
|--------|--------------------|
| `overlap` | Two or more categories list `extension`, in `categories`, the one its files go to first. Other Files is always last |
| `never_matches` | `extension` has more than two parts, such as `.js.map.gz`. Only the last two parts of a name are read, so no file matches it |
| `settings_damaged` | The settings file was damaged when it was read. `detail` names the file it is kept as |
| `settings_unreadable` | The settings file cannot be read now, so the default rules are in use and nothing can be saved. `GET /api/config` tries to read it again |
| `settings_kept` | The settings file could not be read at first, and then a whole list of rules took the place of the rules in it. `detail` names the copy that is kept of it |

### Error replies

Every error reply has `detail` and `code`. `detail` is the same text as before: a sentence, or for 422 FastAPI's list of what is wrong with the request. `code` never changes, so a script or the UI can tell errors apart without reading the sentence.

| Status | `code` | When |
|--------|--------|------|
| 400 | `no_folder` | No folder was given |
| 400 | `folder_missing` | Nothing is there, such as a folder that was moved, renamed or is on a drive that is not connected |
| 400 | `not_a_folder` | Something other than a folder is there, such as a file |
| 400 | `reserved_name` | Windows reads the folder's name as another name |
| 403 | `protected_folder` | FrostSweep does not sort this folder: a system, program or app data folder, the root of the disk, or a folder that holds Windows or the home folder |
| 400 | `bad_destination` | A destination is not a full path, is in a protected folder, or goes through a link inside the folder being sorted. When saved, or when a plan is made or approved |
| 400 | `bad_category_name` | A category name cannot be used, or is taken |
| 400 | `unknown_category` | `leave_categories` names a category there is not |
| 400 | `catch_all_category` | `other_files` cannot be deleted |
| 400 | `plan_with_dry_run` | `plan_id` and `dry_run` were sent together |
| 401 | `wrong_token` | The call has no secret in `X-FrostSweep-Token`, or not this backend's. See [Who may call](#who-may-call) |
| 403 | `wrong_host` | The `Host` header is not `127.0.0.1` or `localhost` |
| 403 | `wrong_origin` | A web page that is not the app's own made the call |
| 409 | `busy` | Another job is running, and `detail` says which, or another FrostSweep with the same settings folder is moving files. See [Jobs](#jobs) |
| 409 | `stopped` | A plan, a dry run or a search for copies was stopped, or a plan made way for what was asked next. Nothing was moved |
| 409 | `plan_out_of_date` | The plan is not the newest, has run already, or the categories changed after it was made |
| 409 | `categories_changed` | The categories changed while the plan was being made. No plan is kept |
| 404 | `run_missing` | No run in the history has this `run_id` |
| 400 | `unknown_items` | `items` has a number that the run does not have, or came without `run_id` |
| 500 | `journal_write_failed` | The undo record could not be saved or opened, for example in a settings folder FrostSweep may not write to. Organize then moves nothing, Undo puts nothing back and the export writes no log. `GET /api/undo` and the history give it too. Has `cause` |
| 500 | `settings_not_saved` | The settings could not be saved, or their file could not be read before. Nothing was changed. Has `cause` |
| 400 | `nothing_to_export` | No run has a log to export yet |
| 400 | `export_folder_missing` | The folder to save the log in does not exist, or `save_path` is not a full path |
| 400 | `export_file_type` | The log can only be saved as `.csv`, `.txt` or `.log` |
| 403 or 500 | `export_failed` | The log could not be written. Has `cause` |
| 422 | `invalid_request` | The request has the wrong shape, a field that is not known, or a value that cannot be used, such as a date that is none |
| 404 | `not_found` | No endpoint has this path |
| 405 | `method_not_allowed` | The endpoint does not take this method |
| 500 | `internal_error` | Something unexpected went wrong. The backend's log has the details |
| any | `http_error` | Any other HTTP error |

A failed write also has `cause`, for the advice to give: `no_space` when the disk or the user's quota is full, `no_permission` when FrostSweep may not write there, and `other` for anything else, such as a file another program holds open.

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
│   │   ├── hooks/    The plan, the history, the progress of a job and the keyboard shortcuts
│   │   ├── lib/      Words, numbers, plans, problems and the shell, without React
│   │   ├── frost/    The shared Frost look: colours, fonts and parts. A copy, never edited here
│   │   └── types/    TypeScript types
│   └── tests/        Frontend unit tests
├── electron/         Electron main process
└── package.json      Root project config
```

## Building for Distribution

```bash
# Once: tools for building the backend program, at the versions CI builds with
python -m pip install -r backend/requirements-build.txt -c backend/constraints.txt

# Build the UI, the desktop shell and the backend, then make the installer
npm run package

# Check that the packaged app starts, works under its content security policy, reaches its
# backend, refuses calls without the secret and keeps settings
npm run smoke
```

Installers are output to the `release/` directory. Build on the operating system you are building for: the backend program cannot be made on another one. Installers are not signed yet, so Windows and macOS show a warning.

## License

MIT - see [LICENSE](LICENSE).

The fonts Figtree and Geist Mono are under the SIL Open Font License 1.1. Their licence texts are in
[frontend/src/frost/fonts](frontend/src/frost/fonts). The icons are from [Lucide](https://lucide.dev), under
the ISC License, and some of them under the MIT License of Feather. The installed app has all of these texts
in its folder `licenses`, with this project's own. `THIRD-PARTY-NOTICES.txt` there has the licences of the
packages it is built with: Python, OpenSSL, the Python packages of the backend, React and the others of the
page. `npm run package` writes it from what is installed. The licences of Electron and Chromium are beside
the program.
