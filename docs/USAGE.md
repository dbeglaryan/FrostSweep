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
| Ctrl+F | Find a file, in the plan. Escape empties the field, and a second Escape closes the plan |
| Enter, Space | Open or close a group of the plan |
| Up, Down, Home, End | Move through the choices of the **Change folder** menu. Escape closes it |
| Ctrl+S | Save rules, in Rules |
| F6, Shift+F6 | Move between the pane, the page and the strip |

No key moves or puts back files on its own. Opening a view puts the focus on its heading, so a
screen reader reads the new page, and Tab goes on from there.

## 1) Choose a folder
**Tidy** starts with one question: "Which folder is messy?" Choose **Downloads**, **Desktop**, one
of the folders you looked through lately, or **Another folder…**, then press the button under the
list, such as **Look through Downloads**. A folder that OneDrive or a similar service syncs says
so, for example `C:\Users\you\OneDrive\Desktop, synced with OneDrive`. In the desktop app you can
also drop a folder on the window. In a browser, without the desktop app, Downloads and Desktop are
not offered, and **Another folder…** asks for the folder's path.

Once a folder is chosen, **Change folder** beside its name (Ctrl+O) chooses another one. It lists
the five folders you looked through last, and **Clear recent folders** empties that list.

FrostSweep refuses system, program and app data folders, such as `C:\Windows`, `C:\Program Files`,
your `AppData` folder, `~/Library` on a Mac or `/usr`. It also refuses a drive or folder that holds
Windows or your home folder, such as `C:\`, `C:\Users` or `/`. Your home folder itself, Downloads
and other drives are fine. The system drive is known only by its letter: a network path to it, such
as `\\localhost\C$`, is accepted, though the Windows and Program Files folders inside it are still
left alone. On Windows, a folder whose name ends in a dot or a space, or that Windows reads as a
device such as `NUL` or `CON`, is refused: Windows would open another folder in its place. Rename it
first.

## 2) Look through
FrostSweep looks through the folder as soon as you choose it, and makes a plan. Looking through
never changes anything. While it looks, **Stop** goes back to the folder you had before. If the
focus was in the summary, it moves to **Stop** while FrostSweep looks, and back into the summary
when the look is done or stopped.

Then the page sums up the plan, for example "Downloads has 265 items." and "212 files can go into 6
folders. 53 will stay where they are." The numbers always add up: every item either moves or stays.
**Where files will go** has a row for each folder that files go into, most files first, with the
number of files and their size, and a last row, **Stay where they are**, that says why the others
stay. When nothing needs to move, the page says "Nothing needs to move." and why each item stays.
**Look through again** (F5) looks again, for example after new downloads.

The **Options** line under the folder's name sums up the options, for example "with subfolders, all
file types, no filters". Click it to change them. There is nothing to apply: the plan updates a
moment after your last change.

- **Include subfolders** goes into the folders inside. It is on at first. Project folders inside
  stay whole.
- **File types to sort** has a box for each rule, with the number of files it would move. The
  files of a rule you untick stay where they are. **Select none** unticks them all, so you can pick
  the few you want.
- **Changed after**, **Changed before**, **Smallest size, in MB** and **Largest size, in MB** keep
  only the files within those limits. The other files stay where they are.
- **Only these file types** and **Never these file types** take types such as `.pdf .docx`.
- **Files that fit no rule**: **Leave them where they are**, the first choice, or **Move them to a
  folder called Other**. See section 3.

**Reset options** brings back the first choices.

## 3) Check the rules
Open **Rules** (Ctrl+4), or click **Edit rules** beside **Where files will go**. Each rule has a
list of file types and the folder they go to.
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

Files that fit no rule stay where they are, also in a run on one folder, because they often belong
to something. The plan counts them among the files that stay. To move them, choose **Move them to a
folder called Other** under **Files that fit no rule** in the options: they then go to **Other
Files**, into a folder named after their type, or `UNKNOWN` when they have none. If you untick
**Other Files** in **File types to sort**, they stay all the same. Text after the last dot counts
as a type only if it has no spaces and is not all digits, so `Invoice No. 45` and `app.log.1` have
none, unless a rule lists that ending. Older versions moved these files in a run on one folder.

## 4) Review and move
Click **Review the plan** under the summary. A window opens, for example "Move 212 files (1.2 GB)
into 6 folders". Its first lines say where the files come from, which filters apply, and how many
files stay and why, for example
`53 stay where they are: 3 project folders, 2 unfinished downloads and 48 already in place.`

Under them is a group for each folder files go into, most files first, for example
**Documents** `to Downloads\Documents` and `54 files · 86 MB`. A group lists its files with their
size. When a file's name is already taken there, it says so and gives the new name, for example
`Name taken. It will be called report_1.pdf`. The first group is open. Click a group, or press Enter
or Space on it, to open or close it, and **Expand all** opens every group (**Collapse all** closes
them). When the plan has 100 files or fewer, every group starts open. A group shows 200 files at
first: `Showing 200 of 456 files.` and **Show 200 more** adds the next ones.

**Find a file in this plan** (Ctrl+F) shows only the files whose name holds what you type, as the
list shows it with its subfolder, or whose new name does. They show in the groups they are in,
**Stay where they are** too, and a line says how many match: `3 files match.` or
`No file in this plan matches "invoice".` Capital letters do not matter. Escape empties the field,
and the groups are back as they were.

**See why** opens the last group, **Stay where they are**. It has a row for each reason, with the
number of items, why in plain words, and up to three of the names, for example **3 that fit no
rule.** "No rule says where they go, so they stay." `data.zzq, podcast.m4a, save-game.sav`.
**Add a rule** under that row opens **Rules**, and so does **Edit rules** under files whose rule
has no folder.

Nothing moves yet. Click **Move**, for example **Move 40 files**, to carry out the plan. **Cancel**
or Escape closes the window. Cancel has the focus when the window opens, so pressing Enter twice
moves nothing. When nothing would move, the window says "Nothing needs to move." and has only
**Close**. Older versions had **Preview**, **Organize** and **Dry Run**. **Review the plan** and
**Move** replace all three.

After the move, the page says, for example, "Downloads was tidied today at 14:02." and the focus
goes to the card at the top that names the run, with **Undo**. **Look through again** looks for
anything new.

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

When a file with the same name is already in the folder a file goes to, FrostSweep compares their
content. An exact copy stays where it is, and the plan counts it under **Stay where they are**, as
"exact copies already there". So does a file whose exact copy goes to that folder in the same plan.
A file with the same name but other content moves and gets the next free name: `report_1.pdf`,
`report_2.pdf` and so on. Names that differ only in capital letters count as the same name. Empty
files always move. Links, hidden files and cloud-only files are never opened to compare. This is not
an option. Older versions had a choice for it, and unless you changed it they moved exact copies
too, with a number.

Files that are already in their folder stay where they are, as "Already in the right folder". This
happens with **Include subfolders** when a rule's folder is inside the chosen folder.

### Files kept together
Some files only make sense beside another one, so FrostSweep keeps them together:

- a photo and the short video of its Live Photo, such as `IMG_0001.HEIC` with `IMG_0001.MOV`;
- a film and its subtitles, such as `movie.mkv` with `movie.srt` and `movie.en.forced.srt`;
- a photo and its RAW copy, such as `DSC_1.JPG` with `DSC_1.NEF`, or one photo saved as JPG and
  as HEIC;
- a photo or video and the file of its edits, such as `IMG_1.AAE` or `P1.CR2.xmp`;
- a disc image or an album and its cue sheet, such as `game.bin` with `game.cue`.

They must be in one folder and share a name, apart from the type and, for subtitles, a language
or a mark such as `.en` or `.forced`. Capital letters do not keep them apart, nor does the way an
accented letter is stored. The first file of each set, such as the photo or the film, finds its
category as usual, and the others go into the same folder, whatever their own type: a Live
Photo's `.mov` goes to Images, not Video, and the plan lists it under Images. They keep their
names, and when one name is taken they all get the same number, so `movie_1.mkv` keeps
`movie_1.en.srt`. A disc and its cue sheet keep their own names, because the sheet names the disc
inside it: when one name is taken, both stay.

A set moves whole or not at all. When one of its files stays, for example because it is still
downloading, all of them stay, and the plan says which file kept them. The filters judge a set by
its first file: subtitles smaller than the size you set, or of a type you switched off after the
scan, still go with their film, and when the film is left out, its subtitles stay too. A type you
list under **Never these extensions** never moves, not even with its set, so then the whole set
stays. If a file of a set cannot move during the run, the files that already moved go back. One
that cannot go back stays where it moved, the result says so, and Undo can still bring it back.
Undo puts every file back under its own name.

A `.mov` beside a photo of the same name is a Live Photo only while it is at most 20 MB and has
no subtitles. A bigger one is a film, and goes to Video on its own.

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
- **Saved web pages.** A page saved with its folder, such as `page.html` beside `page_files`,
  stays where it is, and so does the folder, whole: the page cannot show without it. If the
  folder you chose is such a folder, nothing in it moves. A folder inside it is sorted as usual.

A plan also leaves files that fit no rule, unless you chose **Move them to a folder called Other**.
The summary counts them among the files that stay.

The plan counts each of these under **Stay where they are**, in a row for its reason with the
reason in plain words and up to three of the names. A folder kept whole counts as one item. The
Activity log sums them up, for example
`Left alone: 2 project folders and 1 unfinished download.` It lists up to 20 projects and apps that
were kept whole, and names any folder it could not read.

These rules do not cover everything:

- A folder you choose inside a project is tidied, because you chose it.
- A project without one of the files above is not recognised. Its files that fit no rule still stay,
  unless you chose to move them.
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
  followed. The filters and **Look for copies** look at each file by its path, so they look
  through a folder that became a link after FrostSweep looked through it. The plan and **Move**
  still leave such a file where it is.
- On Windows, Undo cannot put back a file that an older version moved under a name that this
  version leaves alone, such as `aux.pdf` or `COM1.txt` (ordinary names on Windows 11, devices on
  Windows 10), or a file from a folder whose name ends in a space. Undo names the file, leaves it
  where it is and keeps offering that run. Move such a file back by hand.

## 5) Undo
**Undo** puts back the files of the latest run. On **Tidy**, the card at the top says when that run
was and what it moved, for example "Last run: today at 14:02" and "Moved 12 files out of
Downloads.", and its button shows how many files go back, for example **Undo 12 files**.
**History** (Ctrl+2) shows the same run, with the same button. After Undo, **Tidy** looks through
that folder again.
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
accented letter can be stored. The sets whose extra copies use the most space come first, and
empty files, or two names of one file such as a hard link, are never listed as copies. Only files
that have the same size as another file are read, and of a large one at first only its start and
end, so even a folder of large videos is checked quickly. It only reports. It does not delete
anything.

## When something goes wrong
A notice at the top of the page says what happened and what to do, with at most one button, such
as **Choose another folder…**, **Review a new plan** or **Try again**. For example, when the file
service that moves the files is not running, it says "FrostSweep's file service is not running.
Your files are safe." The notice goes by the kind of problem the file service reports, not by its
wording, so a file chosen instead of a folder says, for example, `C:\Users\you\notes.txt is not a
folder.`, and a full disk asks you to free some space there. The technical details go to the
developer console, not to the window. If the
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
