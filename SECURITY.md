# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability, please report it responsibly:

1. **Do not** open a public issue
2. Email the maintainers with details of the vulnerability
3. Include steps to reproduce, if possible
4. Allow reasonable time for a fix before public disclosure

## Scope

FrostSweep is a local desktop application. Security concerns include:
- Path traversal in file operations
- Symlink following during file moves
- Config file injection
- Local API endpoint abuse (the backend only binds to 127.0.0.1)

## Design Decisions

- The Python backend binds exclusively to `127.0.0.1` (localhost), never to `0.0.0.0`
- File operations validate paths before execution
- Links are neither followed nor moved: a symbolic link or NTFS junction is never entered during a subfolder run, and a symbolic link to a file stays where it is. The scan reads what a link is from the link itself and never looks at its target, because on Windows that alone can contact the computer a link names and offer the user's sign-in. Each folder is checked to be the same folder before and after it is listed, so a folder swapped for a link during the walk is not entered. Later steps (filters, statistics, the plan, the duplicate search and the move) look at the file itself without following a link that took its place, and leave alone one that is no longer a plain file. A folder on the way to the file can be swapped for a link after the scan listed it too. So before the plan looks at a file, before the run starts and again just before the file moves, the folder being sorted must still be the folder the scan listed, and no folder below it on the way to the file may now be a link. Just before the move, the same holds for the way to its destination. These checks look at each folder itself, never through it. A file that fails them stays where it is and is reported, and when the folder being sorted was replaced, every file stays
- A destination inside the folder being sorted must not go through a link there. An archive can leave a link named like a destination, such as `Downloads/PDF`, that points anywhere, even to `\\host\share`. A plan, the folder form of `/api/organize` and the approval of a plan refuse such a destination with 400 before anything looks through it, so a link put in place while a plan waits on screen stops the run before anything moves. Each file's own folder, such as `Other/PDF`, is checked too, and a blank or padded destination is checked as the folder it stands for. A destination outside the folder being sorted may be a link the user made
- Loading the settings at start, saving them and adding a category check a destination as written, without resolving links, so they never open one. Each plan resolves every destination after the link check and refuses a protected one. So a destination typed through a link to a system folder, such as `/etc` on macOS (really `/private/etc`), is refused when a plan is made, not when it is saved
- On Windows, a name that Windows reads as another name or as a device is never used: one that ends in a dot or a space, holds `< > : " | ? *` or a control character, or is a device name such as `NUL`, `CON`, `aux.pdf` or `COM1.txt`. A normal path to `invoice.pdf.` opens `invoice.pdf`, so acting on it would act on the other file. The scan leaves such names alone, a plan lists them without looking at them, the move refuses them, and such a chosen folder or destination is refused. The rule is the wider one of Windows 10, also on Windows 11
- System, program and app data folders are refused as a source and as a destination, and skipped inside a subfolder run. A drive or folder that holds Windows or the user's home folder is refused as a source. Paths are compared after resolving links, except inside the folder being sorted: there the walk compares the paths it builds, because it enters no link and checks each folder as above. Case is ignored on Windows and macOS, and on macOS so are the two ways of storing an accented letter. The `\\?\` and `\\.\` forms of a drive path or a network share are compared without that prefix
- Not covered: the system drive is known only by its letter, so a network path to it such as `\\localhost\C$` is accepted as a source, though the Windows and Program Files folders inside it are still skipped. App data in `~/snap` on Linux is not protected
- Not covered, links: a folder swapped for a link and back again while it is being listed is not noticed. A swap in the moment between a check and the step it guards is followed, for example between the last check of a file's way and its move, or between the check of the chosen folder and the scan's first look at it. The filters, the statistics of a scan and the duplicate search look at each file by its path, so they look through a folder above it that was swapped for a link after the scan listed it. After the filters, the plan and the run leave such a file alone. A link at a destination outside the folder being sorted is followed, for example a link left at `~/Downloads/PDF` when the Desktop is sorted with the default destinations. The link check compares paths as written, so it does not apply when the folder being sorted and a destination reach one folder by different paths, such as a mapped drive and its network path, or a home folder reached through a link. On Windows, a file swapped for a link just before it is opened to compare its content, or during a move to another drive, is read through the link. Undo moves files back by path, so it follows a link put in place of an original folder since the run
- A destination must be a full path. `~` is expanded, but `%VAR%` and `$VAR` are not
- The folders Other Files makes for each file type are named so they are safe on every system, whatever a file's name holds: characters Windows refuses and marks nobody sees become `_`, dots and spaces at the ends go, a name Windows reads as a device such as `AUX` or `COM1` gets `_` after it, a short name that Windows could take for another folder's 8.3 short name loses its `~`, and a name is cut to 32 characters. So a file's type cannot send files to a device or into another folder
- Undo removes only folders that the run itself created, only while they are empty, and never a link or junction put in their place. A folder that is now reached through a link or junction put in above it stays too
- The app's screen moves files only as a plan the user has reviewed and approved. `/api/organize` carries out a plan by its id, once, and only the newest plan. The backend makes every plan under the rules above, and a caller can never send its own list of paths to move. A plan made before the categories changed is refused. The run never picks a name or folder that is not in the plan: a file whose new name was taken after the plan was made stays where it is. For scripts, `/api/organize` still takes a folder instead of an id. Then it plans and moves in one step under the same rules, and no one reviews the plan before files move
- "Leave identical copies behind" reads files to compare their content, but never through a link, and never a hidden, cloud-only or other file that the scan leaves alone. Reading a cloud-only file would download it
- No external network calls are made
- Config files are JSON with no code execution
