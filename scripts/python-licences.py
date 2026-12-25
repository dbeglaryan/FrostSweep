"""Collect the licences of the Python packages in the packaged backend, and of Python itself.

    python scripts/python-licences.py

"npm run build:backend" runs it right after PyInstaller, with the same Python. It reads which files
went into the backend from PyInstaller's own lists, so a new package cannot be forgotten: the build
stops when a file belongs to no package, or a package has no licence text.
"""
import ast
import os
import re
import sys
from importlib import metadata

BACKEND = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'backend')
LISTS = os.path.join(BACKEND, 'build', 'frostsweep-backend')
OUTPUT = os.path.join(BACKEND, 'dist', 'python-licences.txt')
LICENCE = re.compile(r'(licen[cs]e|copying|notice)[^/\\]*$', re.IGNORECASE)
APACHE = re.compile(r'Apache License\s+Version 2\.0.*END OF TERMS AND CONDITIONS', re.DOTALL)


def key(path):
    return os.path.normcase(os.path.realpath(path))


def bundled():
    """The files that PyInstaller put in the backend: modules, libraries and data."""
    found = set()
    for name in ('PYZ-00.toc', 'COLLECT-00.toc'):
        with open(os.path.join(LISTS, name), encoding='utf-8') as f:
            parts = [ast.literal_eval(f.read())]
        while parts:
            part = parts.pop()
            if isinstance(part, tuple) and len(part) == 3 and all(isinstance(p, str) for p in part):
                found.add(part[1])
            elif isinstance(part, (tuple, list)):
                parts += part
    return found


def read(path):
    with open(path, encoding='utf-8', errors='replace') as f:
        return f.read().strip()


def python_licence():
    for folder in (sys.base_prefix, os.path.dirname(os.__file__)):
        if os.path.isfile(path := os.path.join(folder, 'LICENSE.txt')):
            return read(path)
    sys.exit('The licence of Python itself was not found.')


def main():
    files = bundled()
    owner, texts = {}, {}
    for package in metadata.distributions():
        title = f"{package.metadata['Name']} {package.version}"
        for file in package.files or ():
            path = package.locate_file(file)
            owner[key(path)] = title
            if LICENCE.search(file.name) and '.dist-info' in file.parts[0]:
                texts.setdefault(title, []).append(read(path))
    used, unknown = set(), []
    for path in map(key, files):
        if path in owner:
            used.add(owner[path])
        elif re.search(r'[/\\](site|dist)-packages[/\\]', path):  # else it is Python's own, or of the system
            unknown.append(path)
    if unknown:
        sys.exit(f"No installed package has these files of the backend: {', '.join(sorted(unknown)[:5])}")
    if missing := sorted(title for title in used if title not in texts):
        sys.exit(f"These packages of the backend have no licence text: {', '.join(missing)}")
    parts = {f'Python {sys.version.split()[0]}': [python_licence()]}
    if any(re.match(r'lib(ssl|crypto)', os.path.basename(path)) for path in files):
        # Its library comes with Python or the system, without a text of its own.
        apache = next((m[0] for all_of in texts.values() for text in all_of if (m := APACHE.search(text))), None)
        if apache is None:
            sys.exit('The text of the Apache License 2.0, for OpenSSL, was not found.')
        parts['OpenSSL'] = [f'Copyright (c) The OpenSSL Project Authors. Under the Apache License 2.0.\n\n{apache}']
    parts.update((title, texts[title]) for title in sorted(used, key=str.lower))
    with open(OUTPUT, 'w', encoding='utf-8', newline='\n') as f:
        for title, found in parts.items():
            line = '=' * 80
            f.write(f'{line}\n{title}\n{line}\n\n' + '\n\n'.join(dict.fromkeys(found)) + '\n\n')
    print(f'{len(parts)} licences in {OUTPUT}: {", ".join(parts)}')


if __name__ == '__main__':
    main()
