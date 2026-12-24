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
- Links are neither followed nor moved: a symbolic link or NTFS junction is never entered during a subfolder run, and a symbolic link to a file stays where it is
- System, program and app data folders are refused as a source and as a destination, and skipped inside a subfolder run. A drive or folder that holds Windows or the user's home folder is refused as a source. Paths are compared after resolving links. The `\\?\` and `\\.\` forms of a drive path or a network share are compared without that prefix
- Not covered: the system drive is known only by its letter, so a network path to it such as `\\localhost\C$` is accepted as a source, though the Windows and Program Files folders inside it are still skipped. App data in `~/snap` on Linux is not protected
- A destination must be a full path. `~` is expanded, but `%VAR%` and `$VAR` are not
- Undo removes only folders that the run itself created, only while they are empty, and never a link or junction put in their place. A folder that is now reached through a link or junction put in above it stays too
- The app's screen moves files only as a plan the user has reviewed and approved. `/api/organize` carries out a plan by its id, once, and only the newest plan. The backend makes every plan under the rules above, and a caller can never send its own list of paths to move. A plan made before the categories changed is refused. The run never picks a name or folder that is not in the plan: a file whose new name was taken after the plan was made stays where it is. For scripts, `/api/organize` still takes a folder instead of an id. Then it plans and moves in one step under the same rules, and no one reviews the plan before files move
- "Leave identical copies behind" reads files to compare their content, but never through a link, and never a hidden, cloud-only or other file that the scan leaves alone. Reading a cloud-only file would download it
- No external network calls are made
- Config files are JSON with no code execution
