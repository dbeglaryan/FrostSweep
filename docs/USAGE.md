# FrostSweep: Usage Guide

FrostSweep moves files. Try it on a copy of a folder first.

## The window
The pane on the left opens the views:

- **Tidy**, where you choose a folder, look through it and move its files. The window opens here.
- **History**, the latest run that can be undone: when it was, from which folder, and how many
  files moved, with **Undo**.
- **Duplicates**, which finds exact copies in the folder chosen in Tidy.
- **Rules**, where you add, change and delete rules.
- **Settings**, at the bottom of the pane, with **Appearance**.

In a window narrower than about 700 pixels, or when you zoom in, the pane becomes a row of tabs at
the top, and **Settings** moves beside the name. The window can be made as small as 400 × 500. Its
menu bar is hidden: press Alt to show it.

The strip at the bottom of the window says "Nothing moves until you approve a plan. Every run can be
undone, even after a restart." In Duplicates, Rules and Settings it names the last run instead, for
example "Last run today at 14:02: moved 40 files out of Downloads. Every run can be undone.", with
**Undo all…**, which opens History. When the file service that moves the files is not running, the
strip says so in every view.

The window title says where you are and what FrostSweep is doing, for example
"Downloads – FrostSweep", "Looking through Downloads – FrostSweep" or "Rules – FrostSweep".

## Keyboard
On a Mac, use Cmd instead of Ctrl.

| Keys | What it does |
|---|---|
| Ctrl+1, Ctrl+2, Ctrl+3, Ctrl+4 | Open Tidy, History, Duplicates or Rules |
| Ctrl+, | Open Settings |
| Ctrl+O | Choose a folder |
| F5 | Look through the folder again, on Tidy |
| Ctrl+Enter | Review the plan, on Tidy. It only opens the plan: **Move** is still a button |
| Ctrl+S | Save rules, in Rules |
| F6, Shift+F6 | Move between the pane, the page and the strip |

No key moves or puts back files on its own. Opening a view puts the focus on its heading, so a
screen reader reads the new page, and Tab goes on from there.

## 1) Choose a folder
Click **Choose folder…** at the top of **Tidy**, type the folder's path, or pick one from
**Recent folders**. Tick **Include subfolders** to go into the folders inside it.
FrostSweep refuses system, program and app data folders, such as `C:\Windows`, `C:\Program Files`,
your `AppData` folder, `~/Library` on a Mac or `/usr`. It also refuses a drive or folder that holds
Windows or your home folder, such as `C:\`, `C:\Users` or `/`. Your home folder itself, Downloads
and other drives are fine. The system drive is known only by its letter: a network path to it, such
as `\\localhost\C$`, is accepted, though the Windows and Program Files folders inside it are still
left alone. On Windows, a folder whose name ends in a dot or a space, or that Windows reads as a
device such as `NUL` or `CON`, is refused: Windows would open another folder in its place. Rename it
first.

## 2) Look through
Click **Look through**. FrostSweep shows the number of files, their size and the file types it
found. Switch off any file type you want to leave alone. **Select none** switches them all off, so
you can pick the few you want.

## 3) Check the rules
Open **Rules** (Ctrl+4). Each rule has a list of file types and the folder they go to.
Click **Add a rule** to make a new one. Changes you have not saved are marked. They are saved when
you click **Save rules**, and also when you click **Review the plan**, so a plan always uses the
rules on screen. **Discard** brings back the saved ones. A rule you delete stays deleted.

A rule's folder must be a full path, such as `D:\Sorted\Models` or `~/Sorted/Models` (`~` is your
home folder). Leave it blank to get the default folder in Downloads, such as `Downloads/PDF` for
Documents, or `Downloads/3D Models` for a new rule named 3D Models. Older versions did not use the
default for a blank folder, so after an upgrade, use **Review the plan** to see where those files go
now.
A path that is not full, or that lies in a system, program or app data folder, is refused when you
save. So is one that Windows reads as another name, such as `D:\Sorted\docs.`, which Windows opens
as `D:\Sorted\docs`. Saving checks a rule's folder as it is written and never opens a link in it,
so a folder that reaches a system folder through a link is refused by **Review the plan** instead.
If an older settings file has a folder like these, **Review the plan** stops, names the rule to fix
and moves nothing. A rule name cannot hold `/`, `\` or `:`, or be only dots, because the default
folder is named after it. If an older version saved such a name, saving names it: delete that rule.

A rule's folder inside the folder you tidy must not go through a link or junction in that folder.
An archive can leave a link named like a rule's folder, such as `Downloads/PDF`, that leads
anywhere, even to another computer. Then **Review the plan** and **Move** stop, name the rule and
the link, and move nothing, also when the link appeared while the plan waited on screen. Remove the
link, or set the rule's folder to the folder it leads to. A link outside the folder you tidy, such
as one you made to another drive, is fine.

In a run on one folder, files that fit no rule go to **Other Files**, into a folder named after
their type, or `UNKNOWN` when they have none. Text after the last dot counts as a type only if it
has no spaces and is not all digits, so `Invoice No. 45` and `app.log.1` have none, unless a rule
lists that ending. With **Include subfolders**, such files stay where they are, because they usually
belong to something. Tick **Also move files that fit no rule** to move them too.

## 4) Review and move
Click **Review the plan**. A window lists every file that will move, grouped by rule, with its new
name and folder, and under **Stay where they are** every file that stays and why. Its first lines
say where the files come from, which filters apply, and how many files stay and why, for example
`53 stay where they are: 3 project folders, 2 unfinished downloads and 48 already in place.`
Nothing moves yet. Click **Move**, for example **Move 40 files**, to carry out the plan. **Cancel**
or Escape closes the window. Cancel has the focus when the window opens, so pressing Enter twice
moves nothing. When nothing would move, the window says "Nothing needs to move." and has only
**Close**. Older versions had **Preview**, **Organize** and **Dry Run**. **Review the plan** and
**Move** replace all three.

The move does exactly what the plan says. It never picks another name or folder. A file that
changed, was removed, or whose new name was taken after the plan was made stays where it is, and
the Activity log names it. So does a file when the folder it is in, or one above it inside the
folder you tidy, became a link or junction after FrostSweep looked through it, or when its
destination folder did while files were moving. If the folder you tidy was itself replaced, every
file stays. FrostSweep does not look through such a link. The last line says what happened,
for example `Moved 40 files. 3 stayed where they were. 1 could not move.` A notice at the top then says why and
what to do, for example "1 file stayed where it was. report.pdf is open in another program. Close
it, then tidy Downloads again." A plan is carried out once. Changing the rules, or reviewing a new
plan, makes the old one out of date: FrostSweep then says "This plan is out of date." with
**Review a new plan**.

The list beside the buttons decides what happens when a file of the same name is already in the
folder it goes to:

- **Add a number to the name** gives the file the next free name: `report_1.pdf`, `report_2.pdf`
  and so on. Names that differ only in capital letters count as the same name.
- **Leave exact copies where they are** compares content, not names. A file whose exact copy is
  already in the folder it goes to, or goes there in the same plan, stays where it is, and the plan
  names that copy. A file with the same name but other content still gets a number. Empty files
  always move. Links, hidden files and cloud-only files are never opened to compare.

Files that are already in their folder stay where they are, as "Already in the right folder". This
happens with **Include subfolders** when a rule's folder is inside the chosen folder.

### What FrostSweep leaves alone
**Look through**, **Review the plan** and **Look for copies** all leave these alone:

- **Projects.** A folder that holds `.git`, `package.json`, `pyproject.toml`, `setup.py`,
  `Cargo.toml`, `go.mod`, a `.sln` file or another project file stays whole. If the folder you chose
  is one, nothing moves and the log names the file. Move that file away, or choose a folder inside.
- **Apps and bundles.** `node_modules`, `.git`, macOS apps, libraries and documents that are really
  folders (`.app`, `.photoslibrary`, `.logicx`, `.pages` and others), and a subfolder that holds a
  program with its `.dll` files beside the `.exe`.
- **Links.** Symbolic links and junctions are neither followed nor moved. FrostSweep does not even
  look at where a link leads: on Windows, that alone can contact the computer the link names. A
  folder that is replaced by a link while FrostSweep looks through it is left alone as a link too.
- **Names Windows cannot use** (Windows only). A name that ends in a dot or a space, holds a
  character such as `?`, `:` or `*`, or that Windows reads as a device, such as `NUL`, `CON`,
  `aux.pdf` or `COM1.txt`. Windows would open another file in its place: `invoice.pdf.` opens
  `invoice.pdf`. On macOS and Linux these are ordinary names.
- **Hidden items.** Names that start with a dot, and anything marked hidden. Files marked as system
  files too.
- **Unfinished downloads.** `.crdownload`, `.part`, `.partial`, `.download`, `.tmp` and similar,
  Office lock files that start with `~$`, and a file whose unfinished twin sits beside it, such as
  the empty `x.zip` that Firefox keeps beside `x.zip.part`.
- **Cloud-only files.** OneDrive, iCloud and similar files whose content is not on this computer.
  FrostSweep does not open them.
- **System, program and app data folders** inside the folder you chose.
- **Folders that cannot be read.**

With **Include subfolders**, a plan also leaves files that fit no rule, unless you ticked **Also
move files that fit no rule**. **Look through** still counts them.

The plan lists each of these under **Stay where they are**, with the reason in plain words. A
folder kept whole is one row, and counts as one item. The Activity log sums them up, for example
`Left alone: 2 project folders and 1 unfinished download.` It lists up to 20 projects and apps that
were kept whole, and names any folder it could not read.

These rules do not cover everything:

- A folder you choose inside a project is tidied, because you chose it.
- A project without one of the files above is not recognised. Its files that fit no rule still stay
  in a run with **Include subfolders**.
- A program that keeps its `.dll` files in a subfolder, such as a PyInstaller folder with
  `_internal`, is not recognised. Its `.exe` and pictures are moved.
- A hidden folder that you choose yourself, such as `.ssh`, is tidied like any other folder.
- When the part file of an unfinished download has a random piece in its name, such as
  `x.Ab3dEf.iso.part` beside an empty `x.iso`, the part file stays but the empty `x.iso` moves.
- A network path to the system drive, such as `\\localhost\C$`, is accepted. See section 1.
- App data in `~/snap` on Linux is not protected.
- A saved web page and its `_files` folder, a photo and its RAW copy, or a video and its subtitles
  can end up in different folders.
- Only links inside the folder you tidy are refused as a way to a rule's folder, because one outside
  it may be your own. So when you tidy, say, the Desktop with the default folders, a link that an
  archive left at `Downloads/PDF` is followed.
- The link check compares paths as they are written. When the folder you tidy and a rule's folder
  reach one folder by different paths, such as a mapped drive and its network path, or a home
  folder reached through a link, the check does not see that the rule's folder is inside.
- A folder that becomes a link in the very moment between FrostSweep's last check and a move is
  followed. The filters, the figures **Look through** shows and **Look for copies** look at each
  file by its path, so they look through a folder that became a link after FrostSweep looked
  through it. **Review the plan** and **Move** still leave such a file where it is.
- On Windows, Undo cannot put back a file that an older version moved under a name that this
  version leaves alone, such as `aux.pdf` or `COM1.txt` (ordinary names on Windows 11, devices on
  Windows 10), or a file from a folder whose name ends in a space. Undo names the file, leaves it
  where it is and keeps offering that run. Move such a file back by hand.

## 5) Undo
**Undo** puts back the files of the latest run. The button shows how many, for example **Undo 12 files**,
and pointing at it shows when that run was, for example "Last run: today at 14:02".
**History** (Ctrl+2) shows the same run, with the same button.
It still works after FrostSweep is closed and opened again.
If a file's old place is taken, it comes back as `name (restored).ext`, so nothing is replaced.
Undo also removes the folders the run created, once they are empty. A folder that you put
something in stays, and so does one that is now reached through a link or junction you put in its
place or above it. A folder made for a move that failed is removed at once if it stayed empty.
When a file cannot go back, for example because another program has it open, FrostSweep says how
many could not be put back: close that program, then press **Undo** again, or **Try again** in the
notice.

## 6) The receipt
The download button of the Activity log, **Save receipt…**, saves the moves of the latest run as a
CSV file. It offers a name such as `FrostSweep receipt 2026-12-24 14-02.csv`.

## Duplicates
Open **Duplicates** (Ctrl+3) and click **Look for copies** to list exact copies (files with the same
content) and files with the same name. It looks in the folder chosen in Tidy. When none is chosen
yet, **Choose folder…** in Duplicates chooses one. On Windows and macOS, names that differ only in
capital letters are the same name, as they are to the system, and on macOS so are the two ways an
accented letter can be stored. It only reports. It does not delete anything.

## When something goes wrong
A notice at the top of the page says what happened and what to do, with at most one button, such
as **Choose another folder…**, **Review a new plan** or **Try again**. For example, when the file
service that moves the files is not running, it says "FrostSweep's file service is not running.
Your files are safe." The technical details go to the developer console, not to the window. If the
window itself fails, it shows "Something went wrong in this window" with **Reload window** and
**Copy details**, which copies those details for a problem report.

## Numbers and dates
Sizes count in steps of 1,024 and show one decimal below 10, such as 4.2 MB and 18 MB. Counts use
the digit grouping of your system, such as 1,204 files. A time is "today at 14:02", "yesterday at
09:15" or "18 Dec 2026, 09:15", in the 12 or 24-hour clock of your system's language.

## Settings
Settings are kept in `frostsweep_config.json`. See "Where settings are stored" in the README.
The file holds the whole list of rules. A file you edit by hand is used as it is, so rules it does
not list are not added back.

## Appearance
**Appearance**, in **Settings** (Ctrl+,), sets the colours of the window:

- **Same as Windows** follows the system and changes when it does. On a Mac it is called
  **Same as macOS**, on Linux **Same as the system**. This is the choice until you pick another.
- **Light** and **Dark** stay as you chose them.

The choice is saved on this computer, not in `frostsweep_config.json`. FrostSweep applies it before
the window is drawn, so it never flashes the other theme. Text and controls meet the WCAG AA contrast
minimum in both themes. FrostSweep also follows the system's settings for more contrast, contrast
themes and reduced motion.
