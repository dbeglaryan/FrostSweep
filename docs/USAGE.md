# FrostSweep: Usage Guide

FrostSweep moves files. Try it on a copy of a folder first.

## 1) Choose a folder
Pick the folder at the top of the window, or choose one from the recent list.
Tick **Subdirectories** to go into the folders inside it.

## 2) Scan
Click **Scan**. FrostSweep shows the number of files, their size and the file types it found.
Switch off any file type you want to leave alone.

## 3) Check categories and destinations
Each category has a list of extensions and a destination folder.
Click **Add** to make a new one, then **Save Settings**. Changes are not used until they are saved.
Files that match no category go to **Other Files**.

## 4) Preview
Click **Preview** to list every planned move in the Activity Log. Nothing is moved.
Tick **Dry Run** to make the Organize button do the same.

## 5) Organize
Click **Organize**, read the message, then click **Yes, Organize**.
A file whose name is already taken gets `_1`, `_2` and so on, unless you choose **Skip Duplicates**.

## 6) Undo
**Undo** puts back the files of the latest run. The button shows how many, for example **Undo 12 files**.
It still works after FrostSweep is closed and opened again.
If a file's old place is taken, it comes back as `name (restored).ext`, so nothing is replaced.

## Duplicates
Open **Duplicates** and click **Scan for Duplicates** to list files with the same name or the same content.
It only reports. It does not delete anything.

## Settings
Settings are kept in `frostsweep_config.json`. See "Where settings are stored" in the README.
