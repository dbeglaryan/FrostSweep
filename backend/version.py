"""The version of FrostSweep. package.json holds the same number, and a test keeps them equal.

A plain module that main.py imports, so the packaged backend carries it: PyInstaller collects
what main.py imports, and package.json is not part of that build.
"""

VERSION = "2.0.0"
