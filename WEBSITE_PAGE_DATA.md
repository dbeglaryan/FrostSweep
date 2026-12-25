# FrostSweep — Website Page Data

---

## 1. TOOL IDENTITY

- **Tool name:** FrostSweep
- **One-line tagline:** Cross-platform app that tidies folders by your rules, with a plan to review and undo
- **GitHub repo URL:** https://github.com/dbeglaryan/FrostSweep
- **Author:** dbeglaryan
- **License:** MIT
- **Current version:** 2.0.0
- **Status:** Active

---

## 2. HERO SECTION

- **Large title text:** FrostSweep
- **Typing animation phrases:**
  1. `Which folder is messy?`
  2. `Moving report.pdf → ~/Downloads/Documents/`
  3. `23 files have exact copies. The extra copies use 1.4 GB.`
  4. `156 files can go into 6 folders. 4 will stay where they are.`
  5. `Put back 89 files.`
  6. `Changed after January 1, 2024 and at least 10 MB.`
  7. `Rule "3D Models": .obj .fbx .blend`
  8. `Moved 156 files. 4 stayed where they were.`

- **Tagline:** Look through a folder, review the plan, and move files into clean folders by your rules. Nothing moves before you approve the plan. Undo when you need to. Built with React, Electron, and Python.

- **Stats bar:**
  - `20,000+` Lines of Code
  - `18` API Endpoints
  - `2,400+` Tests Passing
  - `44` UI Components
  - `3` Platforms Supported
  - `16` Core Modules

- **Primary CTA:**
  - Label: `git clone`
  - Command: `git clone https://github.com/dbeglaryan/FrostSweep.git`

- **Secondary CTA:**
  - Label: `Explore Features`
  - Action: scroll to features section

---

## 3. FEATURES (14 cards)

| # | Feature Name | Description | Icon |
|---|-------------|-------------|------|
| 1 | **Look Through a Folder** | Choose Downloads, Desktop, a recent folder or any other, or drop one on the window. FrostSweep looks through it at once and says how many files can go into how many folders and how many stay where they are. The numbers always add up, and looking through never changes anything. | ScanSearch |
| 2 | **Your Own Rules** | Create, edit, and delete rules in place: each names file types and the folder they go to. What cannot be saved is said under its field, and a file type in two rules is pointed out. Six built-in rules out of the box (Images, Documents, Installers, Archives, Music and Video), each with a folder of its own name, plus Other Files for everything else. Existing settings keep their own. | Layers |
| 3 | **Review the Plan** | See exactly where every file will move, and under which name, before anything moves. The plan groups files by the folder they go into, most files first, with their sizes, finds any file as you type (Ctrl+F) and shows big groups 200 files at a time. It points out files that would leave a folder OneDrive, Dropbox or iCloud Drive keeps in sync, files copied to another drive, files kept together, and the site a download came from. It says in one line how many stay where they are and why, and its last group gives each reason in plain words, with a few of the names. | Eye |
| 4 | **Moves Exactly as Approved** | The run carries out the plan you approved and never picks another name or folder. A file that changed, was removed, or whose new name was taken in the meantime stays where it is, and the receipt says so. Files that belong together, such as a film and its subtitles, move together or not at all. | FileOutput |
| 5 | **Undo** | Put the files of the last run back, from any view, also after a restart. It asks first, shows its progress and can be stopped and continued. Files return to where they were, with parent folders recreated as needed, and the folders the run created are removed once empty. History keeps every run: any of them can be undone, and Where did it go? finds a moved file by any part of its name, shows where it is now and can put that one file back. | ArchiveRestore |
| 6 | **Exact Copies** | Find files with the same content, whatever their names, compared with an MD5 checksum. Lists every place a copy is in, the most space first, and says how much the extra copies use. Show in folder opens the folder with the file selected. It only reports: FrostSweep never deletes a copy. | FileSearch |
| 7 | **Six-Dimension Filtering** | Filter by smallest and largest size, changed after and before dates, only these file types, and never these file types, in the options under the folder's name. All filters combine for precise targeting, the plan updates a moment after the last change, and it names them in one sentence and counts the files they left out. | ScanSearch |
| 8 | **File Types to Sort** | One box per rule, with the number of files each would move in this folder. Untick a rule and its files stay where they are. Select all, or Select none to pick the few you want. | Layers |
| 9 | **Live Progress, Stop and a Receipt** | While files move, the window counts them ("Moving 128 of 212 files"), names the file on its way and shows how far each folder is, and so does the taskbar button. Stop finishes the current file, so none is left half moved. The receipt then says how many files moved and where to, which could not move and why, opens each folder, and can be saved as a CSV file. | ReceiptText |
| 10 | **Where Files Will Go** | A row for each folder files go into, most files first, with the number of files, and their size, and a last row that says why the other files stay where they are. A strip over them shows the share of each folder. | Database |
| 11 | **Light & Dark Themes** | In Settings, choose Same as Windows (Same as macOS, or Same as the system on Linux), Light or Dark. The default follows the system. The choice is saved on this computer and applied before the window is drawn, so it never flashes the other theme. Clear black panels (white in light) for the work, frosted ones for what you only read, and one teal accent, bright in dark and deep in light; text and controls meet the WCAG AA contrast minimum in both themes, and the app follows the system's contrast and reduced motion settings. | Eye |
| 12 | **Native Desktop Dialogs** | OS-native folder picker and file save dialogs via Electron IPC. Falls back to browser prompts when running without Electron. | HardDrive |
| 13 | **Path Security** | System, program and app data folders are refused as a source, left alone inside a subfolder run, and refused as a destination. Every rule's folder is checked and must be a full path, and one that goes through a link inside the folder being sorted stops the run. Recognised projects, app bundles and saved web pages with their folders stay whole, links are never followed, not even to look, and on Windows, names that Windows reads as another name stay where they are. Export paths are validated. CORS restricted to localhost only. Backend binds exclusively to 127.0.0.1. | Shield |
| 14 | **Files That Fit No Rule Stay** | Files that fit no rule stay where they are in every run, because they often belong to something. Choose "Move them to a folder called Other" and they go to subfolders under "Other Files", named after their file type, with folder names that are safe on every system. Then, or in a run without subfolders, a file whose name says nothing, such as `invoice` or `download.php` from a browser, goes by what its first bytes show it is: PDFs, pictures, programs, archives and more. Nothing is left out silently: the plan counts what stays and why. | Radar |

---

## 4. USE CASES (5 cards)

### 4.1 Downloads Folder Cleanup
**Description:** Your Downloads folder has 500+ files accumulated over months — PDFs, images, installers, ZIPs, random documents. FrostSweep looks through it, shows you the breakdown and the plan, and moves everything into folders by rule in seconds.
**Command:**
```bash
cd backend && python main.py --port 19542
# Then open http://localhost:5173, choose Another folder… and give the path of your Downloads folder
# → Review the plan → Move
```
**Tags:** `file-cleanup` `downloads` `bulk-organize`

### 4.2 Project Asset Sorting
**Description:** A design project folder has hundreds of mixed assets — PSDs, SVGs, PNGs, fonts, 3D models. Add a rule for each asset type with its own folder, review the plan, then move.
**Command:**
```bash
# Add rules in the Rules view (Ctrl+4), then:
# Choose the project folder → Review the plan → Move
```
**Tags:** `design-assets` `custom-rules` `project-management`

### 4.3 Duplicate Hunting
**Description:** Multiple backup copies have left exact copies everywhere. Use the Duplicates view to find files with the same content, see how much space the extra copies use, then open their folders and decide what to keep.
**Command:**
```bash
# Choose a folder → open Duplicates (Ctrl+3) → tick "Include subfolders" → click "Look for copies"
# Read the report, the most space first → click "Show in folder" beside a copy to delete it yourself
```
**Tags:** `deduplication` `disk-cleanup` `exact-copies`

### 4.4 Selective File Migration
**Description:** Moving to a new machine and need to take only files changed in the last 6 months that are at least 1 MB, leaving out temporary files. Set date and size filters, leave out the .tmp and .log file types, then move.
**Command:**
```bash
# Click the Options line under the folder's name:
# Smallest size, in MB: 1 | Changed after: 2024-09-01
# Never these file types: .tmp .log .cache
# Click Review the plan, then Move
```
**Tags:** `migration` `filtering` `selective-move`

### 4.5 Safe Reorganization with Undo
**Description:** Tidying a shared folder but not sure if the new structure works for everyone. Review the plan, move the files, and if it doesn't work out — click Undo all to put the files back where they were.
**Command:**
```bash
# Review the plan → Move → Read the receipt
# Not happy? Click Undo all → Put back 841 files
```
**Tags:** `undo` `safe-operations` `reversible`

---

## 5. INSTALLATION / QUICK START

### Clone & Run (Development)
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

# Install Electron dependencies
npm install
```

### Start Development Servers
```bash
# Terminal 1: Python backend
cd backend && python main.py --port 19542

# Terminal 2: React frontend
cd frontend && npm run dev

# Open http://localhost:5173 in your browser
```

### Start as Desktop App
```bash
# After installing all dependencies:
npm run dev
```

### Build for Distribution
```bash
# Once: tools for building the backend program
pip install -r backend/requirements-build.txt

# Build everything and make the installer
npm run package
```

### Run Tests
```bash
# Backend
cd backend && python -m pytest tests/ -v

# Frontend unit tests (Node 22.18 or newer)
cd frontend && npm test

# Frontend type check and build
cd frontend && npm run build
```

---

## 6. ARCHITECTURE / PIPELINE

### Phase 1: Electron Shell
**Description:** Electron spawns the Python backend as a child process on a dynamically allocated free port. Creates the BrowserWindow (1100 × 800, down to 400 × 500, menu bar hidden until Alt, title taken from the page) and keeps it on the app's own page. Restarts the backend when it stops, and never while files may be on their way. Makes a new secret for each start of the backend and gives it, with the API URL, to that page only.
**Icon:** HardDrive

### Phase 2: React Frontend
**Description:** Vite-built React SPA with 44 components and 5 views (Tidy, History, Duplicates, Rules, Settings) behind one nav pane, which becomes a bar at the bottom in a narrow window. Communicates with the backend over HTTP/JSON. Manages UI state, theme, filters, keyboard shortcuts and the progress of a run. Wraps everything in an ErrorBoundary. A content security policy lets the page run only its own scripts and talk only to this computer.
**Icon:** Layers

### Phase 3: FastAPI Backend
**Description:** 18 REST endpoints handling scan, preview, download origins, organize, undo, history, duplicates, job progress and Stop, categories, config, and log export. One job at a time, while settings and status always answer at once. Every call but the health check needs a secret made for this start, and calls from other addresses or web pages are refused.
**Icon:** Cpu

### Phase 4: Core Engine
**Description:** Python modules, among them scanner (file enumeration + stats), rules (one table that matches every file to its rule), sniff (what a file is by its first bytes, when its name does not say), families (files that belong together, such as a photo and its Live Photo video), syncroots (the folders OneDrive, Dropbox and iCloud Drive keep in sync), origin (the site a download came from, as the browser recorded it), organizer (planning + moving + undo), journal (a record of every run, written before anything moves), history (where each moved file is now, and search by name), filters (size/date/extension filtering), duplicates (MD5 hashing), config (persistence). Zero external dependencies beyond FastAPI/uvicorn.
**Icon:** Code

### Phase 5: File Operations
**Description:** Files are matched to rules by one rule table, built once per plan: the longest listed file type wins (`.tar.gz` before `.gz`), numbered copies such as `app.log.1` go with their type, and a rule you make wins over Other Files. In a run without subfolders, or one that moves files that fit no rule, a download saved as `invoice` or `download.php` goes by what its first 4 KB show it is, such as a PDF, and keeps its name. Every destination and new name is then decided before anything moves, and the run carries out exactly that plan. A file whose exact copy is already there stays behind, and a different file with a taken name gets a number. Files that belong together, such as a film and its subtitles or a photo and its RAW copy, go to one folder and move together or not at all, and a saved web page stays with its folder. A file bound for another drive is copied, checked, then removed. Folders are created as needed. All moves are recorded for undo support. The plan also names each file that would leave a folder OneDrive, Dropbox or iCloud Drive keeps in sync, which the service would then remove from the cloud, and the site a download came from, by its name only, looked up only for files on screen and stored nowhere.
**Icon:** FileOutput

---

## 7. COMPARISON TABLE

| Feature | FrostSweep | File Juggler | DropIt | Organize (CLI) |
|---------|-----------|--------------|--------|----------------|
| Cross-platform desktop app | Yes | Windows only | Windows only | macOS only |
| Custom rules | Yes | Yes | Yes | Yes |
| Plan to review before moving | Yes | No | No | Yes |
| Undo | Yes | No | No | No |
| Exact copies (by content) | Yes | No | No | No |
| Six-dimension filtering | Yes | Partial | Partial | Partial |
| Dark/light theme | Yes | No | No | N/A (CLI) |
| REST API backend | Yes | No | No | No |
| Open source | Yes | No | Yes | Yes |
| Choose the file types to sort | Yes | No | No | No |
| Save a receipt as CSV | Yes | No | No | No |
| Price | Free | $40+ | Free | Free |

---

## 8. SUPPORTED PLATFORMS / INTEGRATIONS

| Platform | Support | Notes |
|----------|---------|-------|
| Windows 10/11 | Full | NSIS installer via electron-builder. Windows, Program Files, ProgramData and AppData are never tidied. |
| macOS 13+ | Full | DMG packaging. Standard macOS window lifecycle (stays open on close). |
| Linux (Ubuntu, Fedora, Arch) | Full | AppImage packaging. Unix signal handling for graceful shutdown. |
| Browser (no Electron) | Development | Run backend + Vite dev server, open localhost:5173. Falls back to prompt() for dialogs. |

**SVG logos needed:** Windows, macOS, Linux icons (standard platform logos).

---

## 9. INTERACTIVE PREVIEW

**Dashboard mockup description:**

- **The look:** pure black (pure white in the light theme) where you work, and frosted panels for what you only read. The work area, the one main panel of a page and a window on top each have a large rounded top left corner with a thin cold light on its edge. One teal accent, for the main button, finished work and the icon of the open view. Text is in Figtree, and paths are in Geist Mono. Nothing glows, and no panel has a shadow.

- **Top bar:** the FrostSweep mark (a pale rounded square with a teal quarter circle in its lower right corner, swept clear at the very corner) and the name, then the field "Where did it go?" with its key Ctrl+F. In a narrow window the field becomes a search button.

- **Nav pane (left):** four views: Tidy (current: a clear panel with a thin light edge, and its icon in the accent), History, Duplicates, Rules, and Settings at the bottom. In a window of 760 px or less it becomes a bar at the bottom, where every view keeps its icon and its word.

- **Main content area (Tidy):**
  - **Before a folder is chosen:** the main panel with the mark, "Which folder is messy?" and "FrostSweep looks through a folder and suggests where each file should go. Nothing moves until you approve the plan.", then the choices: Downloads with its path (chosen: a stronger outline and a filled round choice), Desktop ("C:\Users\you\OneDrive\Desktop, synced with OneDrive"), two recent folders and "Another folder…". Under it the main button "Look through Downloads", "You can also drop a folder on this window." and a frosted panel "How it works" in three numbered steps: Look through, Check the plan, Approve.
  - **Folder card:** a folder icon, "Downloads" and its path, and "Change folder" (a menu: "Choose another folder…" with Ctrl+O, "Recent folders", "Clear recent folders"). Under them the Options line: "Options: with subfolders, all file types, no filters", which opens the options.
  - **Notice (only when something needs the person):** a clear box with an outline and an icon in the colour of its kind, one bold sentence and one plain one, for example "FrostSweep is already moving files." / "Try again when it has finished."
  - **Summary (the main panel):** "Downloads has 847 items." over the large sentence "842 files can go into 6 folders." and the quiet one "5 will stay where they are.". Under them one strip with a piece for each folder, wider for more files, and a grey piece for what stays, with the words "Each piece is a folder. Wider means more files." and "These stay". Then Review the plan (the one main button, filled with the accent), a lock and "Nothing moves until you approve the plan.", and "Look through again" on the right.
  - **Where files will go:** with "Edit rules" beside it, one row per folder, for example an image icon, "Images", "to Downloads\Images", "320 files" and "1.1 GB", and a last row "Stay where they are": "3 unfinished downloads and 2 hidden or system files." Under them a link icon with "Kept together: 12 Live Photos and 1 film with its subtitles." In a synced folder, a notice in the summary says "Desktop is synced with OneDrive." and which files would leave it, and their row says "Leaves OneDrive" in amber
  - **Last run card (while a run can be undone):** a green check, "Last run: today at 2:23 PM", "Moved 841 files out of Downloads into 6 folders. 1 file stayed where it was.", "Undo all…" and "See what moved". The same after a restart. Below the folder card: "Downloads was tidied today at 2:23 PM.", "Look through it again to see if anything new needs sorting." and the main button "Look through again".
  - **Undo (a small window over the page):** "Put 841 files back?", "They go back to where they were in ~/Downloads. If a newer file now has the same name, FrostSweep keeps both.", with Cancel and "Put back 841 files" (the main button, not red). Then "Putting back 140 of 841 files", "Now putting back invoice-0423.pdf.", squares that fill one after the other, and Stop beside the title. Then a green check with "Put back 841 files", "All 841 files are back where they were in ~/Downloads.", a notice "1 newer file was kept. A newer report.pdf was already in Downloads, so the one put back is called report (restored).pdf." with "Show in folder", "Downloads has changed, so FrostSweep looks through it again." and Done.
  - **History (in the History view):** "Every run is kept on this PC, so you can find a moved file or put files back.", the field "Where did it go?" ("Type any part of the old name.") with "Clear", then "3 files match "invoice"" over a row per file: an icon, its name, "Now in C:\Users\you\Downloads\Documents", "Was in C:\Users\you\Downloads · moved today at 2:23 PM", "Show in folder" and "Put back". One that is back says "Back in C:\Users\you\Downloads". Under them "Runs", newest first: "Today at 2:23 PM", "Downloads · 841 moved, 1 stayed", a green check with "Can be undone", "Undo all…" and "Receipt"; an older one "Put back on December 10, 2026, 6:52 PM" or "Partly put back: 12 of 140" with "Put back the rest…". Before the first run: "No runs yet" and the main button "Choose a folder to tidy"
  - **Rules list (in the Rules view):** 7 rows, each with an icon, the rule name, "Goes to" and its folder, its first seven file types ("and 6 more") and an "Edit" button. The rule being edited is a clear panel with the fields Name, Folder (with "Choose folder…") and File types (one tag per type, each with a remove button), "Close" and "Delete rule" in red words. Deleting asks first, with "Keep the rule" and "Delete rule". While changes are not saved, a bar at the bottom of the page says "You have unsaved changes." with "Discard" and "Save rules". Under the list: "Add a rule", "Files that fit no rule", what happens when a name is taken, and "Always left alone" with seven kinds of files and why
  - **Settings (in the Settings view):** a panel "Appearance" with three choices (Same as Windows, Light, Dark), then rows with a button at the end: "History" ("4 runs are kept.") with "Clear history…" in red words, which asks first, with "Keep the history" and "Clear history", "Keyboard shortcuts" with "Show shortcuts", "Settings folder" with "Open settings folder", "Report a problem", and "About" ("FrostSweep 2.0.0. Works offline.") with "About FrostSweep"
  - **About (a small window over the page):** the mark, "FrostSweep", "Version 2.0.0", "Sorts a folder into folders, shows the plan first, and can undo it.", then "App 2.0.0", "File service 2.0.0, matches the app" and "Privacy: Works offline. Your files and their names never leave this PC.", with "Copy details", "Source code" and "Close"
  - **Duplicates (in the Duplicates view):** a panel with the folder and its path, the checkbox "Include subfolders" and the main button "Look for copies". Under it "4 files have exact copies. The extra copies use 296 MB.", then one panel with a row per file: a copy icon, its name, "3 copies · 2 extra copies use 186 MB" and a line per place, such as "Downloads\old\setup-notes-app-3.2.exe", each with the button "Show in folder". Files that could not be read have an amber notice. The last line reads "Largest first. To remove a copy, use Show in folder and delete it there. Removing every extra copy frees at most 296 MB." When there are none: a green check, "No copies found in Downloads." and "Looked at 265 items, including subfolders."
  - **Plan window (over the page):** Title "Move 842 files (2.3 GB) into 6 folders", then "From ~/Downloads, with its subfolders. No filters. If a name is taken, a number is added.", a green shield-check with "**Nothing has moved yet.** Nothing is replaced or deleted, and you can undo the whole run later." and a shield with "5 stay where they are: 3 unfinished downloads and 2 hidden or system files." and the link "See why", and a link icon with "Kept together: 12 Live Photos and 1 film with its subtitles." When files leave a synced folder, an amber notice above them says "9 files would leave OneDrive.", where they go, and "Change where Images go". Under them the field "Find a file in this plan" and "Expand all", which stay at the top while the list scrolls. Then one collapsible group per folder, most files first: an icon, "Documents", "to Downloads\Documents", "120 files", "340 MB" and an arrow at the end. A closed group is frosted, and an open one is clear, over a table of File, Details and Size, where a taken name shows "Name taken. It will be called report_1.pdf", a photo "Live Photo, kept together" with its video indented under it, a download "from example.com", and long groups end with "Showing 200 of 456 files." and "Show 200 more". The last group, "Stay where they are" ("nothing here moves", "5 items"), has a row per reason with an icon, for example "**3 unfinished downloads.** Still downloading. They can move once they finish." and up to three names under it. The footer reads "842 files will move. 5 stay where they are." with Cancel and Move 842 files (the main button). In a narrow window it fills almost the whole screen, the folder goes under the group's name and each file takes two lines.
  - **While files move (the same window):** Title "Moving 128 of 842 files", "Now moving meeting-notes.docx to Downloads\Documents.", squares that fill one after the other over "One square is 5 files." (up to 320 files, one square is one file), then a row per folder with a bar and "88 of 88 done" (with a green check), "33 of 54 done" or "Waiting". Stop, the only button, stands beside the title and stays in sight. The footer reads "Stop waits for the current file. Moved files can be put back later."
  - **Receipt (the same window):** a green check with "Moved 841 files", "Today at 2:23 PM, from ~/Downloads. Nothing was replaced or deleted.", an amber notice "1 file stayed where it was. locked_file.docx is open in another program. Close it, then tidy Downloads again." with "Show in folder", then "Where they went": a row per folder with its path, "320 files" and "Open folder". The footer reads "You can undo this run from History, even after a restart." with "Undo all…", "Save receipt…" and Done (the main button).

---

## 10. SEO

- **Page title:** FrostSweep — Cross-Platform File Organizer
- **Meta description:** FrostSweep looks through a folder, shows a plan of where each file will go, and moves files by your rules, with undo, exact-copy detection and filters. Built with React, Electron, and Python. Free and open source.
- **Keywords:** file organizer, file manager, duplicate finder, file categorizer, desktop app, electron app, cross-platform, open source

---

## 11. TECH STACK PILLS

- Python
- FastAPI
- React
- TypeScript
- Tailwind CSS
- Vite
- Electron
- Node.js

---

## 12. PROJECT CARD (for landing page)

- **Short description:** Cross-platform app that tidies folders by your rules, with exact-copy detection, filtering, and undo. Look through any folder, review the plan, then move.
- **Status:** Active
- **Lucide icon:** FileOutput
- **Link label:** Explore FrostSweep →
- **Route:** /frostsweep
