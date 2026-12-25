# FrostSweep: Usage Guide

FrostSweep moves files. Try it on a copy of a folder first.

## The window
The pane on the left opens the views:

- **Tidy**, where you choose a folder, look through it and move its files. The window opens here.
- **History**, every run, and **Where did it go?**, which finds a file that moved.
- **Duplicates**, which finds exact copies in the folder chosen in Tidy.
- **Rules**, where you add, change and delete rules.
- **Settings**, at the bottom of the pane: the appearance, the history, the keyboard shortcuts and help.

In a window narrower than about 760 pixels, or when you zoom in, the pane becomes a bar at the bottom.
When the window is also very low, the bar stands at the top. The window can be made as small as 400 × 500. Its
menu bar is hidden: press Alt or F10 to show it. It has **Choose folder…**, **Look through again**,
**Open settings folder** and **Exit** under File, typing under Edit, the zoom and full screen under
View, and the keyboard shortcuts, **About FrostSweep**, **Source code** and **Report a problem** under
Help. What cannot be used right now is grey. On a Mac it is the menu bar of the system.

**Where did it go?** at the top of the window finds a file that moved: type part of its name and press
Enter. In a narrow window, the magnifying glass at the top right opens the same field in History.

The strip under the page says "Nothing moves until you approve a plan. Every run can be
undone, even after a restart." In Duplicates, Rules and Settings it names the last run instead, for
example "Last run today at 2:02 PM: moved 40 files from Downloads. Every run can be undone.", with
**Undo all…**, or **Put back the rest…** once some of its files are back. When the file service that moves the files is not running, the
strip says so in every view.

The window title says where you are and what FrostSweep is doing, for example
"Downloads – FrostSweep", "Looking through Downloads – FrostSweep", "Moving 128 of 212 – FrostSweep" or
"Rules – FrostSweep". While files move or go back, the button in the taskbar shows how far they are, on
Windows and macOS. It flashes when they are done and the window is in the background.

## Keyboard
On a Mac, use Cmd instead of Ctrl.

| Keys | What it does |
|---|---|
| Ctrl+1, Ctrl+2, Ctrl+3, Ctrl+4 | Open Tidy, History, Duplicates or Rules |
| Ctrl+, | Open Settings |
| Ctrl+O | Choose a folder |
| F5 | Look through the folder again, on Tidy |
| Ctrl+Enter | Review the plan, on Tidy. It only opens the plan: **Move** is still a button |
| Ctrl+F | Go to **Where did it go?** In the plan, find a file. Escape empties the field, and a second Escape closes the plan |
| Enter, Space | Open or close a group of the plan |
| Up, Down, Home, End | Move through the choices of the **Change folder** menu. Escape closes it |
| Ctrl+S | Save rules, in Rules. In the receipt, save the receipt |
| Escape | Close the plan or the receipt. While files move, it goes to **Stop** |
| F1 | Show the keyboard shortcuts |
| F6, Shift+F6 | Move between the pane, the page and the strip |
| Alt or F10 | Show the menu bar, on Windows and Linux |
| Ctrl+Z | Take back typing. It never undoes a run |

No key moves or puts back files on its own. Opening a view puts the focus on its heading, so a
screen reader reads the new page, and Tab goes on from there.

## 1) Choose a folder
The first time, **Tidy** starts with one question: "Which folder is messy?" After a run that can be undone
it opens on the folder of that run instead, and **Change folder** chooses another. Choose **Downloads**, **Desktop**, one
of the folders you looked through lately, or **Another folder…**, then press the button under the
list, such as **Look through Downloads**. Downloads or Desktop says so when OneDrive or a similar service
syncs it, for example `C:\Users\you\OneDrive\Desktop, synced with OneDrive`. In the desktop app you can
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
never changes anything. While it looks, the page counts the files it has come to, for example
"Looked at 1,204 files so far.", and **Stop** ends the look and goes back to the folder you had before. If the
focus was in the summary, it moves to **Stop** while FrostSweep looks, and back into the summary
when the look is done or stopped.

Then the page sums up the plan, for example "Downloads has 265 items (1.4 GB)." and "212 files can go into 6
folders. 53 will stay where they are." The numbers always add up: every item either moves or stays.
The size is that of the files. FrostSweep does not look inside a folder that stays whole, so then it says
"without 3 folders that stay whole".
**Where files will go** has a row for each folder that files go into, most files first, with the
number of files and their size, and a last row, **Stay where they are**, that says why the others
stay. A line under them says what is kept together, for example "Kept together: 12 Live Photos and 1
film with its subtitles." When nothing needs to move, the page says "Nothing needs to move." and why each item stays, and
**See why** opens the list with their names.
**Look through again** (F5) looks again, for example after new downloads.

When files would leave a folder that OneDrive, Dropbox or iCloud Drive keeps in sync, the page says
so before you open the plan, for example "Desktop is synced with OneDrive. 9 files would leave
OneDrive, because Images go to C:\Users\you\Pictures." **Change where Images go** opens **Rules** at
the folder of that rule. The rows of those files say "Leaves OneDrive", and rows of files that go to
another drive say "Another drive".

The **Options** line under the folder's name sums up the options, for example "with subfolders, all
file types, no filters". Click it to change them. There is nothing to apply: the plan updates a
moment after your last change.

- **Include subfolders** goes into the folders inside. It is on at first. Project folders inside
  stay whole.
- **File types to sort** has a box for each rule, with the number of files it would move. The
  files of a rule you untick stay where they are. **Select none** unticks them all, so you can pick
  the few you want. The boxes go by the rule the plan finds for each file. So when you untick
  Documents, a PDF named just `invoice` stays too, and when you untick Video, a Live Photo still
  goes to Images with its photo (see "Files kept together" below).
- **Changed after**, **Changed before**, **Smallest size, in MB** and **Largest size, in MB** keep
  only the files within those limits. The other files stay where they are.
- **Only these file types** and **Never these file types** take types such as `.pdf .docx`. They go
  by names only: a PDF named just `invoice` has no type here. A file kept together with another one, such as a film's subtitles, can still go with
  it (see "Files kept together" below).
- **Files that fit no rule**: **Leave them where they are**, the first choice, or **Move them to a
  folder called Other**. It is the same choice as in **Rules**, and it is kept on this computer. See
  section 3.

**Reset options** brings back the first choices.

## 3) Check the rules
Open **Rules** (Ctrl+4), or click **Edit rules** beside **Where files will go**. Each rule has a row
with its name, the folder its files go to and its file types. Under the rules are what to do with
**Files that fit no rule**, what happens when a name is taken, and what is **Always left alone**.

A new install starts with Images, Documents, Installers, Archives, Music and Video, each moving
files into a folder of the same name in Downloads, such as `Downloads/Images`, and Other Files for
the files that fit none of them. Settings saved by an earlier version keep their names and folders,
such as Documents in `Downloads/PDF`. An earlier install that never saved settings keeps the old
rules too, if its recent folders or the record of a run are where it keeps its settings (see the
README).

Click **Edit** to change a rule in place, or **Add a rule** to make a new one:
- **Name** is what the rule is called. **Other Files** keeps its name and cannot be deleted.
- **Folder** is where its files go. Type it, or click **Choose folder…**.
- **File types** shows each type with a button that removes it. Type another, such as `.opus`, and
  press Enter. Several can be pasted at once. In the empty field, Backspace removes the last one. A
  type starts with a dot, which `pdf` gets by itself, and `*.PDF` becomes `.pdf`. One that another rule has already is not
  added: remove it there first.

While there are changes that are not saved, a bar at the bottom of the page says so. **Save rules**
(Ctrl+S) saves them all, also a file type that is typed and not added yet, and **Discard** brings back
the saved rules. **Close** only closes the fields. When something cannot be saved, nothing is, and the
reason is under the field to change. Opening another view asks first whether to keep editing, discard
the changes or save them. A plan always uses the saved rules.

**Delete rule** asks first, and **Keep the rule** changes nothing. The rule is then gone at once and stays gone. Its files stay where they
are the next time you tidy, or go to the folder of **Other Files** if you chose to move files that fit
no rule.

Settings from an earlier version, or changed by hand, can hold a file type in two rules, or one that
no file can match, such as `.js.map.gz`. A line beside the rule says so, and which rule gets the files.

A rule's folder must be a full path, such as `D:\Sorted\Models` or `~/Sorted/Models` (`~` is your
home folder). Leave it blank to get the default folder in Downloads, such as `Downloads/Images` for
Images, or `Downloads/3D Models` for a new rule named 3D Models. In settings saved by an earlier
version, the default folder is the one that version used: a blank Documents gets `Downloads/PDF`,
beside the files it already put there, not a second folder. Older versions did not use the default
for a blank folder, so after an upgrade, use **Review the plan** to see where those files go now.

A path that is not full, or that lies in a system, program or app data folder, is refused when you
save, under the folder. So is one that Windows reads as another name, such as `D:\Sorted\docs.`, which Windows opens
as `D:\Sorted\docs`. Saving checks a rule's folder as it is written and never opens a link in it,
so a folder that reaches a system folder through a link is refused by **Review the plan** instead.
If an older settings file has a folder like these, **Review the plan** stops, names the rule to fix
and moves nothing. A rule name cannot hold `/`, `\` or `:`, or be only dots, because the default
folder is named after it. If an older version saved such a name, saving says so under it: rename or
delete that rule.

A rule's folder inside the folder you tidy must not go through a link or junction in that folder.
An archive can leave a link named like a rule's folder, such as `Downloads/Documents`, that leads
anywhere, even to another computer. Then **Review the plan** and **Move** stop, name the rule and
the link, and move nothing, also when the link appeared while the plan waited on screen. Remove the
link, or set the rule's folder to the folder it leads to. A link outside the folder you tidy, such
as one you made to another drive, is fine.

Files that fit no rule stay where they are, also in a run on one folder, because they often belong
to something. The plan counts them among the files that stay. To move them, choose **Move them to a
folder called Other** under **Files that fit no rule**, in **Rules** or in the options: they then go to **Other
Files**, into a folder named after their type, or `UNKNOWN` when they have none. If you untick
**Other Files** in **File types to sort**, they stay all the same. Text after the last dot counts
as a type only if it has no spaces and is not all digits, so `Invoice No. 45` has none, unless a
rule lists that ending. A type that would make a poor folder name gets a safer one: `.aux` files go
in `AUX_`, because Windows reads `AUX` as a device, and characters that Windows refuses become `_`.
Older versions moved these files in a run on one folder. If you give **Other Files** another folder,
the choice names that folder instead.

A new install's Other Files lists no file types of its own. The one in older settings lists `.psd`,
`.ai` and `.eps`, so there those files do fit a rule. They go to Other Files even when files that fit no rule stay.

### How a file finds its rule
- The end of its name decides. Of the last two parts, the longest one a rule lists wins, so
  `backup.tar.gz` goes to a rule that lists `.tar.gz` before one that lists `.gz`. An inner part
  never wins over the last one: `invoice.pdf.exe` is a program, not a document.
- A `.tar` archive packed with something no rule lists, such as `site.tar.lz4`, goes with the `.tar`
  files.
- A number at the end is looked past once: `app.log.1` goes with `.log` files and `movie.7z.001`
  with `.7z` files, if a rule lists those.
- A file type in two rules goes to the first one. Other Files always comes last, so a rule you make
  for one of its types wins.
- A file whose name gives no type a rule lists, such as `invoice`, `download.php` or
  `Invoice No. 45` saved by a browser, can go with the type its first bytes show, if a rule lists
  that type: a PDF goes with `.pdf` files and keeps its name. FrostSweep reads at most the first
  4 KB and never changes the file.

FrostSweep reads those first bytes only when **Include subfolders** is off, or when you chose **Move
them to a folder called Other**. Otherwise such a file stays where it is, because inside subfolders
it usually belongs to something. It never second-guesses a type a rule lists, and text has no such
mark, so a text file keeps going by its name. Links, hidden files and cloud-only files are never
opened, and neither is one piece of a file cut into parts, such as `movie.mkv.001`.

## 4) Review and move
Click **Review the plan** under the summary. A window opens, for example "Move 212 files (1.2 GB)
into 6 folders". Its first lines say where the files come from, which filters apply, and how many
files stay and why, for example
`53 stay where they are: 3 project folders, 2 unfinished downloads and 48 already in place.`

Under them is a group for each folder files go into, most files first, for example
**Documents** `to Downloads\Documents` and `54 files · 86 MB`. A group lists its files with their
size, in the order of their names. When a file's name is already taken there, it says so and gives the new name, for example
`Name taken. It will be called report_1.pdf`. See "What the plan says about a file" below. The first group is open. Click a group, or press Enter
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
rule.** "No rule says where they go, so they stay." `data.zzq, book.m4b, save-game.sav`. When there are
more, **Show all 12** lists every name. For a project it also says what makes it one, such as `.git`.
**Add a rule** under that row opens **Rules** with a new empty rule, and **Edit rules** under files
whose rule has no folder opens **Rules**.

### What the plan says about a file
Beside its name, a file can have up to two details, the first of these that apply:

- `Leaves OneDrive`: it leaves a folder that the service keeps in sync.
- `Copied to drive D:, checked, then removed here`: it goes to another drive.
- `Name taken. It will be called report_1.pdf`.
- `Live Photo, kept together`, `Film with its subtitles, kept together` and the like. The other files
  of the set are listed under it, indented, and go where it goes.
- `No file type in its name. Its content is a PDF.`, or `Its name says .php. Its content is a PDF.`:
  its first bytes decided its rule.
- `Recognised as one archive (.tar.gz)`: a file type in two parts, read as one.
- `from example.com`: the site it was downloaded from, when the browser recorded it. FrostSweep looks
  this up only for files you have on screen, shows only the name of the site, and keeps it nowhere.

When files leave a synced folder, or go to another drive, a notice at the top of the plan says how
many and where they go. A line there also counts what is kept together.

### Move
Nothing moves yet. Click **Move**, for example **Move 40 files**, to carry out the plan. **Cancel**
or Escape closes the window. Cancel has the focus when the window opens, so pressing Enter twice
moves nothing. When nothing would move, the window says "Nothing needs to move." and has only
**Close**. Older versions had **Preview**, **Organize** and **Dry Run**. **Review the plan** and
**Move** replace all three.

The same window then shows the move. Its title counts the files, for example "Moving 128 of 212 files",
and the line under it names the file on its way and where it goes. Under that, squares fill up as
files are done. A line says how many files one square is: one, or more when there are over 320. Each folder has a row that says how
many of its files are done, or "Waiting". There is no time left or percentage, because a few big files
can take longer than hundreds of small ones.

**Stop** ends the move after the file on its way, so no file is ever left half moved. Files kept
together are finished as a set. The files it did not come to stay where they were. Nothing else closes
the window: Escape only goes to **Stop**. If the page is loaded again meanwhile, it finds the move and
shows it again, without the rows.

When you close FrostSweep while files move, it asks "Stop moving and close FrostSweep?" **Keep moving**
goes on. **Stop and close** finishes the current file, then closes. While files go back after Undo, it
asks the same about that.

The move does exactly what the plan says. It never picks another name or folder. A file that
changed, was removed, or whose new name was taken after the plan was made stays where it is, and
the receipt says so. So does a file when the folder it is in, or one above it inside the
folder you tidy, became a link or junction after FrostSweep looked through it, or when its
destination folder did while files were moving. If the folder you tidy was itself replaced, every
file stays. FrostSweep does not look through such a link. Files kept together, such as a film and
its subtitles, move together or not at all.

A plan is carried out once. Changing the rules, or reviewing a new plan, makes the old one out of date.
**Move** then moves nothing and says "This plan is out of date." with **Review a new plan**. When
FrostSweep is busy with something else, the plan stays, and you can press **Move** again.

When a file with the same name is already in the folder a file goes to, FrostSweep compares their
content. An exact copy stays where it is, and the plan counts it under **Stay where they are**, as
"exact copies already there". A file whose exact copy goes to that folder in the same plan stays too.
Such a file is counted as an "exact copy of a file that moves".
Of `report.pdf` and an identical `report (1).pdf`, the one that moves is `report.pdf`.
A file with the same name but other content moves and gets the next free name: `report_1.pdf`,
`report_2.pdf` and so on. Names that differ only in capital letters count as the same name. Empty
files always move. Links, hidden files and cloud-only files are never opened to compare. This is not
an option. Older versions had a choice for it, and unless you changed it they moved exact copies
too, with a number.

A file that goes to another drive, such as a video going from `C:` to `D:\Videos`, cannot simply
change folders. FrostSweep copies it, checks the copy, then removes the original, so big files take
longer.

A folder that OneDrive, Dropbox or iCloud Drive keeps in sync is also in the cloud and on your other
devices. When a file moves out of it, the service removes it from the cloud and from those devices.
FrostSweep says so before anything moves, on **Tidy** and in the plan, for example "9 files would
leave OneDrive.", but does not stop such a move. If those files should stay in the cloud, choose a folder
inside the synced one for their rule. Undo brings them back, and the service uploads them again. A
move within the synced folder, or into it, takes nothing out of the cloud.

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
rule as usual, and the others go into the same folder, whatever their own type: a Live Photo's
`.mov` goes to Images, not Video, and the plan lists it under Images. They keep their
names, and when one name is taken they all get the same number, so `movie_1.mkv` keeps
`movie_1.en.srt`. A disc and its cue sheet keep their own names, because the sheet names the disc
inside it: when one name is taken, both stay.

A set moves whole or not at all. When one of its files stays, for example because it is still
downloading, all of them stay, and the plan names the file that kept them, for example **1 kept with
a file that stays.** "It is kept together with movie.mkv, which stays, so it stays too." The options judge a set
by its first file: subtitles smaller than the size you set, or missing from **Only these file
types**, still go with their film, and when the film is left out, its subtitles stay too. So do
files that fit no rule of their own, such as the `.aae` file of a photo's edits: they go with their
photo. When an exact copy of the first file is already in the folder it would go to, the whole set
stays.

A type you list under **Never these file types** never moves, not even with its set, so then the
whole set stays: with `.mov` there, a Live Photo stays whole. The boxes in **File types to sort**
judge a set by the rule of its first file: untick Images and the photo stays with its video, untick
Video and both go to Images.

If a file of a set cannot move during the run, the files that already moved go back. One that cannot
go back stays where it moved, the receipt names it, and Undo can still bring it back. Undo puts
every file back under its own name. If FrostSweep or the computer stops in the middle of a set, for
example in a power cut, the rest of the set stays where it was. Undo, or tidying that folder again,
brings them together.

A `.mov` beside a photo of the same name is a Live Photo only while it is at most 20 MB and has
no subtitles. A bigger one is a film, and goes to Video on its own.

### What FrostSweep leaves alone
**Look through**, **Review the plan** and **Look for copies** all leave these alone:

- **Projects.** A folder that holds `.git`, `package.json`, `pyproject.toml`, `setup.py`,
  `Cargo.toml`, `go.mod`, a `.sln` file or another project file stays whole. If the folder you chose
  is one, nothing moves, and **See why** names the file. Move that file away, or choose a folder inside.
- **Apps and bundles.** `node_modules`, `.git`, macOS apps, libraries and documents that are really
  folders (`.app`, `.photoslibrary`, `.logicx`, `.pages` and others), older macOS installers that
  are folders (`.pkg`, `.mpkg`; a `.pkg` file is sorted with Installers), and a subfolder that holds
  a program with its `.dll` files beside the `.exe`.
- **Links.** Symbolic links and junctions are neither followed nor moved. FrostSweep does not even
  look at where a link leads: on Windows, that alone can contact the computer the link names. A
  folder that is replaced by a link while FrostSweep looks through it is left alone as a link too.
- **Names Windows cannot use** (Windows only). A name that ends in a dot or a space, holds a
  character such as `?`, `:` or `*`, or that Windows reads as a device, such as `NUL`, `CON`,
  `aux.pdf` or `COM1.txt`. Windows would open another file in its place: `invoice.pdf.` opens
  `invoice.pdf`. On macOS and Linux these are ordinary names.
- **Shortcuts.** A Windows shortcut (`.lnk`) and a saved web address (`.url`, or `.webloc` on a Mac)
  stay where they are, also when files that fit no rule move, unless a rule lists their type.
- **Hidden items.** Names that start with a dot, and anything marked hidden. Files marked as system
  files too.
- **Unfinished downloads.** `.crdownload`, `.part`, `.partial`, `.download`, `.tmp` and similar,
  Office lock files that start with `~$`, and a file whose unfinished twin sits beside it, such as
  the empty `x.zip` that Firefox keeps beside `x.zip.part`.
- **Cloud-only files.** OneDrive, iCloud and similar files whose content is not on this computer.
  FrostSweep does not open them. The plan names the service when it knows it: "4 only in OneDrive".
- **System, program and app data folders** inside the folder you chose.
- **Folders that cannot be read.**
- **Saved web pages.** A page saved with its folder, such as `page.html` beside `page_files`,
  stays where it is, and so does the folder, whole: the page cannot show without it. If the
  folder you chose is such a folder, nothing in it moves. A folder inside it is sorted as usual.

A plan also leaves files that fit no rule, unless you chose **Move them to a folder called Other**.
The summary counts them among the files that stay.
A numbered copy or a packed `.tar` of a type that a rule lists is not one of these: it moves with its
type. A PDF named just `invoice` is one of them when subfolders are included, because its first
bytes are not read then (see "How a file finds its rule" in section 3).

The plan counts each of these under **Stay where they are**, in a row for its reason with the
reason in plain words, up to three of the names, and **Show all** when there are more. A folder kept
whole counts as one item. **Duplicates** sums them up under its report, for example "Left alone, so not
compared: 2 project folders and 1 unfinished download.", and **Show which** lists them.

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
- Only links inside the folder you tidy are refused as a way to a rule's folder, because one outside
  it may be your own. So when you tidy, say, the Desktop with the default folders, a link that an
  archive left at `Downloads/Documents` is followed.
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
- Files kept together must sit in one folder: subtitles in a `Subs` folder beside the film are
  sorted on their own. Apple's edited copies such as `IMG_E1234.HEIC` are not seen as part of
  `IMG_1234.HEIC`, a cue sheet that names other disc files than its own name is not kept with
  them, and the extra files a video downloader saves beside a video, such as `.info.json`, are
  sorted on their own.
- A saved web page is found by its folder's English name, `_files` or `.files`. A page saved by
  a browser in another language, with a folder such as `_Dateien` or `_fichiers`, is not, so the
  page and the files in its folder are sorted on their own.
- A short `.mov` beside a photo of the same name is taken for a Live Photo, also when it is a
  clip of its own. It goes to the photo's folder.
- Where first bytes are read, only the start of a file is. A `.tar.gz` saved as `backup` goes with
  `.gz` files, if a rule lists them, and most Windows installers saved without `.msi` are not recognised.
  A copy with a type no rule lists, such as `report.pdf.bak`, goes with what it holds: here, with
  the PDFs.

## 5) Undo
**Undo all…** puts back the files of the latest run. On **Tidy**, the card at the top says when that run
was and what it moved, for example "Last run: today at 2:02 PM" and "Moved 12 files from Downloads into 3
folders." When files that were to move did not, it says how many, and whether you stopped the run. **See what moved** on that card opens the receipt again, also after a restart. **History**
(Ctrl+2) has **Undo all…** for every run that can be undone, not only the latest (see
[History](#history)). The receipt and the strip at the bottom of **Duplicates**, **Rules** and **Settings** have **Undo all…** too. It works after FrostSweep is
closed and opened again, and while a folder is being looked through.

1. It asks first, for example "Put 12 files back?" **Put back 12 files** starts it, and **Cancel** changes
   nothing.
2. While files go back, the same window counts them, for example "Putting back 5 of 12 files". Do not move
   these files by hand until it has finished. **Stop** ends it after the file on its way. Files kept
   together go back as a set. Nothing else closes the window.
3. Then it says how many files are back and where. After **Stop** it also says how many are still to go
   back, and **Put back 7 files** goes on with them. You can do that later too: the card and **History** then
   have **Put back the rest…**.
4. **Done** opens **Tidy**, which looks through the folder again, so you never see old numbers. If you have
   changes on **Rules** that are not saved, **Rules** stays open, and **Tidy** looks when you go there.

If a newer file has the old name, both are kept: the one put back is called `name (restored).ext`. The
window says so, and **Show in folder** shows it. In a browser, **Copy path** copies its path instead.
Undo also removes the folders the run created, once they are empty. A folder that you put
something in stays, and so does one that is now reached through a link or junction you put in its
place or above it. A folder made for a move that failed is removed at once if it stayed empty.
When a file cannot go back, for example because another program has it open, FrostSweep says how
many could not be put back, and **Show which** lists them. Close that program, then press **Put back**
again. When another drive is connected in place of the one the files went to, such as another USB stick with
the same letter, FrostSweep leaves that drive alone and says so: connect the right one, then press **Put
back** again. When FrostSweep is busy with something else, the window says with what, for example "FrostSweep is
looking for copies.", and stays open so you can try again.
When FrostSweep cannot open its record of the runs, for example because it may not write to its
settings folder, it says "FrostSweep could not check which files can be put back." and what to do.
No file has moved because of that, and **Try again** checks once more.

## 6) The receipt
The window of the move ends as its receipt, for example "Moved 211 files" and "Today at 2:02 PM, from
C:\Users\you\Downloads. Nothing was replaced or deleted." After **Stop** it says, for example, "Stopped
after 121 files", and how many did not move.

- When a file could not move, a notice comes first and says why and what to do, for example "1 file
  stayed where it was. report.pdf is open in another program. Close it, then tidy Downloads again."
  **Show in folder** shows that file. When there are several, **Show which** lists each with its reason.
- **Where they went** has a row for each folder with the number of files. **Open folder** opens it. In a
  browser, **Copy path** copies its path instead.
- The last line says how many files stayed, as the plan said.
- **Undo all…** asks once, then puts the files of this run back.
- **Save receipt…** (Ctrl+S) saves the moves of the run as a CSV file. It offers a name such as
  `FrostSweep receipt 2026-12-24 14-02.csv`.

**Done** closes the receipt. **Tidy** then says, for example, "Downloads was tidied today at 2:02 PM." and the
focus goes to the card that names the run, with **Undo all…**. **Look through again** looks for anything new.
After **Stop** it says instead "You stopped tidying Downloads today at 2:02 PM.", with how many files are left, and
**Look through again** goes on with them.

**See what moved** on that card, and **Receipt** in **History**, open it again later. After a restart it comes
from the record of the run: when it was, where the files went, how many did not move, without the reasons, and
whether you stopped it.

If the page was loaded again while files moved, the receipt first has the number of files only. **Receipt** in
**History** lists the folders.

## History
**History** (Ctrl+2) keeps every run on this computer, up to the last 500, so you can find a file or put
files back at any time.

**Where did it go?** (Ctrl+F) takes any part of a file's old name, in capital or small letters. Its new name
works too, when the old one was taken. The list says where each file is now, where it was, and when it moved:

- **Show in folder** opens the folder with the file selected. In a browser, **Copy path** copies its path.
- **Put back** moves that one file back. It asks nothing, because it is safe: a newer file with the old name
  is kept, and the one put back is called `name (restored).ext`.
- A file that is back says so. One that you moved or deleted yourself says that it is no longer there, because
  FrostSweep knows only what it moved itself.

**Runs** lists every run with its folder, how many files moved, how many were to move and did not, and what can be done:

- **Can be undone** comes with **Undo all…**, which asks first, as for the latest run.
- **Partly put back** says how many files are back, and **Put back the rest…** goes on with the others.
- **Put back** says when.
- **Receipt** shows where the files of that run went, and saves the list with **Save receipt…**.

You can undo runs in any order. When a later run moved a file on, FrostSweep follows it to where it is now and
puts it back from there. Sometimes nothing proves that it is the same file, for example because you edited it in
between. Then it stays, and FrostSweep names the later run: undo that one first, then this one. Files kept
together go back together or stay together.

**Clear history…** in **Settings** forgets every run (see [Settings](#settings)).

A record that cannot be read, for example after a disk problem, is left as it is, and History says how many
there are.

## Duplicates
Open **Duplicates** (Ctrl+3) and click **Look for copies** to list exact copies: files with the same
content, whatever their names. It looks in the folder chosen in Tidy, and in its subfolders while
**Include subfolders** is ticked. While it looks, the page says how far it is, and **Stop** ends it. When no folder is chosen yet, **Choose folder…** in Duplicates
chooses one.

The report starts with the total, such as "4 files have exact copies. The extra copies use 296 MB."
Under it is one row per file, the one whose extra copies use the most space first, with every place
a copy is in. A long list shows 200 at a time, and **Show 200 more** adds the next ones.

FrostSweep only shows copies. It never deletes anything. To remove a copy, click **Show in folder**
(**Show in Finder** on a Mac). It opens the folder with the file selected and never opens the file,
and you delete it there. If the file is gone, or is on a network drive, a line under it says that it
cannot be shown. When FrostSweep runs in a browser, **Copy path** copies the full path instead.

- The size is the most that removing the extra copies can free. Some drives let copies share their
  space, so there it can be less.
- Empty files, or two names of one file such as a hard link, are never listed as copies.
- Files that could not be read are counted, and **Show which files** lists them.
  They may be open in another program, need a permission, or have changed meanwhile.
- Only files that have the same size as another file are read, and of a large one at first only its
  start and end, so even a folder of large videos is checked quickly.

Choosing another folder, moving files or putting them back clears the report, because it may no
longer be true.

## When something goes wrong
A notice at the top of the page says what happened and what to do, with at most one button, such
as **Choose another folder…**, **Review a new plan** or **Try again**. The notice goes by the kind of problem the file service reports, not by its
wording, so a file chosen instead of a folder says, for example, `C:\Users\you\notes.txt is not a
folder.`, and a full disk asks you to free some space there. The technical details are not shown:
they go to the console, which you see when you run FrostSweep from the source.

A separate part of FrostSweep, the file service, moves the files. If it stops, the desktop app asks
whether to restart it or quit. No file is lost: the files that did not move yet stay where they are, and
those that did can be put back from **History**. While it is not running, or no longer answers, every
view says "FrostSweep's file service is not running." with **Restart file service**. After the restart
the page goes on where it was: rules you changed and did not save are still there, and a new plan is made.
A file service that no longer answers, but may still be moving files, is never ended for this. The
notice then says so, and what to do.

If something is wrong with the file that holds your rules, **Tidy** and **Rules** say so at the top:
- **Your saved rules were damaged.** FrostSweep started with its default rules. The damaged file is kept
  in the settings folder, and the notice names it.
- **Your own rules are not in use.** The file cannot be read now, for example because another program has
  it open. FrostSweep uses its default rules and saves nothing until it can read yours again. **Try again**
  does that, and so does opening **Rules** or coming back to the window. If you changed a rule meanwhile,
  FrostSweep asks before your saved rules take the place of your changes, and before your changes take
  the place of your saved rules. If you keep editing, a notice says that the page does not show your saved
  rules, and **Show saved rules…** asks again.
- **A copy of your earlier rules is kept.** You saved rules that were made while yours could not be read.
  The notice names the copy, which is in the settings folder.

**Open settings folder** in **Settings** opens that folder. If a change to a rule cannot be saved, a notice
says why, your changes stay on screen, and **Try again** saves them once the file can be used.

If the window itself fails, it shows "Something went wrong in this window" with **Reload window** and
**Copy details**, which copies what went wrong for a problem report. It leaves out where FrostSweep is
installed, as that can hold your name.

## Numbers and dates
Sizes count in steps of 1,024 and show one decimal below 10, such as 4.2 MB and 18 MB. Counts use
the digit grouping of your system, such as 1,204 files. Dates and
times follow the format of your computer too: "today at 2:02 PM" and "December 18, 2026, 9:15 AM" in the
United States, "today at 14:02" and "18 December 2026, 09:15" in Britain. The month is always a word.

## Settings
**Settings** (Ctrl+,) has:

- **Appearance**: see below.
- **History**: how many runs are kept, and **Clear history…**. It asks first, and **Keep the history** changes
  nothing. Afterwards you can no
  longer put the files of those runs back or find where they went. Your files stay where they are. A
  record FrostSweep could not finish checking, for example because its drive is not connected, is kept,
  and the page says so.
- **Keyboard shortcuts**: the list of keys (F1).
- **Settings folder**: opens the folder with your rules and the history.
- **Report a problem**: opens the project's list of problems in your browser. FrostSweep itself sends nothing.
- **About FrostSweep**: the version of the app and of its file service, which must be the same. If they
  are not, Tidy says so too, and reinstalling FrostSweep fixes it. **Copy details** copies the two
  versions and the name of your system, and nothing else, for a problem report.

In a browser, **Settings folder**, **Report a problem** and **Source code** are missing, because only the
desktop app can open them.

The rules are kept in `frostsweep_config.json`. See "Where settings are stored" in the README.
The file holds the whole list of rules. A file you edit by hand is used as it is, so rules it does
not list are not added back. FrostSweep writes the file when it first starts, so it always starts
again with the same rules.

## Appearance
**Appearance**, in **Settings** (Ctrl+,), sets the colours of the window:

- **Same as Windows** follows the system and changes when it does. On a Mac it is called
  **Same as macOS**, on Linux **Same as the system**. This is the choice until you pick another.
- **Light** and **Dark** stay as you chose them.

The choice is saved on this computer, not in `frostsweep_config.json`. FrostSweep applies it before
the window is drawn, so it never flashes the other theme. On Windows the title bar has the colour of
the page too. Text and controls meet the WCAG AA contrast
minimum in both themes. FrostSweep also follows the system's settings for more contrast, contrast
themes and reduced motion.
