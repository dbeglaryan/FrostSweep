# FrostSweep: Usage Guide

FrostSweep moves files. Try it on a copy of a folder first.

## 1) Choose a folder
Pick the folder at the top of the window, or choose one from the recent list.
Tick **Subdirectories** to go into the folders inside it.
FrostSweep refuses system, program and app data folders, such as `C:\Windows`, `C:\Program Files`,
your `AppData` folder, `~/Library` on a Mac or `/usr`. It also refuses a drive or folder that holds
Windows or your home folder, such as `C:\`, `C:\Users` or `/`. Your home folder itself, Downloads
and other drives are fine. The system drive is known only by its letter: a network path to it, such
as `\\localhost\C$`, is accepted, though the Windows and Program Files folders inside it are still
skipped.

## 2) Scan
Click **Scan**. FrostSweep shows the number of files, their size and the file types it found.
Switch off any file type you want to leave alone.

## 3) Check categories and destinations
Each category has a list of extensions and a destination folder.
Click **Add** to make a new one, then **Save Settings**. Changes are not used until they are saved.

A destination must be a full path, such as `D:\Sorted\Models` or `~/Sorted/Models` (`~` is your
home folder). Leave it blank to get the default folder in Downloads. Older versions did not use the
default for a blank destination, so after an upgrade, use Preview to see where those files go now.
A path that is not full, or that lies in a system, program or app data folder, is refused when you
save. If an older settings file has one, Preview and Organize stop, move nothing and name the
category to fix.

In a run on one folder, files that match no category go to **Other Files**, into a folder named
after their type, or `UNKNOWN` when they have none. Text after the last dot counts as a type only
if it has no spaces and is not all digits, so `Invoice No. 45` and `app.log.1` have none, unless a
category lists that ending. With **Subdirectories**, such files stay where they are, because they
usually belong to something. Tick **Also move file types that are in no category** to move them too.

## 4) Preview
Click **Preview** to list every planned move in the Activity Log. Nothing is moved.
Tick **Dry Run** to make the Organize button do the same.

## 5) Organize
Click **Organize**, read the message, then click **Yes, Organize**.
A file whose name is already taken gets `_1`, `_2` and so on, unless you choose **Skip Duplicates**.

### What FrostSweep leaves alone
Scan, Preview, Organize and Duplicates all skip these:

- **Projects.** A folder that holds `.git`, `package.json`, `pyproject.toml`, `setup.py`,
  `Cargo.toml`, `go.mod`, a `.sln` file or another project file stays whole. If the folder you chose
  is one, nothing moves and the log names the file. Move that file away, or choose a folder inside.
- **Apps and bundles.** `node_modules`, `.git`, macOS apps, libraries and documents that are really
  folders (`.app`, `.photoslibrary`, `.logicx`, `.pages` and others), and a subfolder that holds a
  program with its `.dll` files beside the `.exe`.
- **Links.** Symbolic links and junctions are neither followed nor moved.
- **Hidden items.** Names that start with a dot, and anything marked hidden. Files marked as system
  files too.
- **Unfinished downloads.** `.crdownload`, `.part`, `.partial`, `.download`, `.tmp` and similar,
  Office lock files that start with `~$`, and a file whose unfinished twin sits beside it, such as
  the empty `x.zip` that Firefox keeps beside `x.zip.part`.
- **Cloud-only files.** OneDrive, iCloud and similar files whose content is not on this computer.
  FrostSweep does not open them.
- **System, program and app data folders** inside the folder you chose.
- **Folders that cannot be read.**

With **Subdirectories**, Preview and Organize also leave files of a type that is in no category,
unless you ticked **Also move file types that are in no category**. Scan still counts them.

The Activity Log says what was left alone and why, for example
`Left alone. projects: 2, unfinished downloads: 1`. It lists up to 20 projects and apps that were
kept whole, and names any folder it could not read.

These rules do not cover everything:

- A folder you choose inside a project is organized, because you chose it.
- A project without one of the files above is not recognised. Its files of a type in no category
  still stay in a run with **Subdirectories**.
- A program that keeps its `.dll` files in a subfolder, such as a PyInstaller folder with
  `_internal`, is not recognised. Its `.exe` and pictures are moved.
- A hidden folder that you choose yourself, such as `.ssh`, is organized like any other folder.
- When the part file of an unfinished download has a random piece in its name, such as
  `x.Ab3dEf.iso.part` beside an empty `x.iso`, the part file stays but the empty `x.iso` moves.
- A network path to the system drive, such as `\\localhost\C$`, is accepted. See section 1.
- App data in `~/snap` on Linux is not protected.
- A saved web page and its `_files` folder, a photo and its RAW copy, or a video and its subtitles
  can end up in different folders.

## 6) Undo
**Undo** puts back the files of the latest run. The button shows how many, for example **Undo 12 files**.
It still works after FrostSweep is closed and opened again.
If a file's old place is taken, it comes back as `name (restored).ext`, so nothing is replaced.
Undo also removes the folders the run created, once they are empty. A folder that you put
something in stays, and so does one that is now reached through a link or junction you put in its
place or above it. A folder made for a move that failed is removed at once if it stayed empty.

## Duplicates
Open **Duplicates** and click **Scan for Duplicates** to list files with the same name or the same content.
It only reports. It does not delete anything.

## Settings
Settings are kept in `frostsweep_config.json`. See "Where settings are stored" in the README.
