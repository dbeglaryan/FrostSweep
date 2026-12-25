"""The README must stay true: where to get FrostSweep, which Node it needs, which calls it answers.

These tests read the documents, the package files and the CI file as they are. They look for
what a sentence says, such as the version after "Node.js", not for its exact wording, so a
reworded sentence passes and a wrong address, version or route fails. The last tests give each
reader sample lines, so that the wordings it reads, and the ones it must leave alone, stay so.
"""
import json
import re
from pathlib import Path

import pytest
import yaml

import main as app_module
from core import journal

ROOT = Path(__file__).resolve().parents[2]
OWNER, NAME = 'dbeglaryan', 'FrostSweep'
REPOSITORY = f'{OWNER}/{NAME}'
CLONE_URLS = {f'https://github.com/{REPOSITORY}.git', f'https://github.com/{REPOSITORY}',
              f'git@github.com:{REPOSITORY}.git'}

# The address after "git clone" on the same line, also when options come first.
CLONE = re.compile(r'git clone[^\n]*?((?:https?://|git@)[^\s`\'"<>)]+)')
# Any GitHub address of a project of the owner, such as the one this was before it was renamed,
# or of a project called FrostSweep, in any case, such as a fork.
GITHUB_PROJECT = re.compile(rf'github\.com[/:]({OWNER}/[\w.-]+|[\w.-]+/{NAME}\b)', re.IGNORECASE)
# The first version within 25 characters after the name, as in "Node.js 22.18+", "**Node.js** —
# 22.18 or newer", "Node.js, version 22.18", "Node.js at least 22.18" or "| nodejs | v22.18 |".
# Never across a line break, so the number of the next list item is not taken for a version. A
# number after Python, npm or Electron is theirs, and node_modules, node-version and Node-RED are
# other names.
NODE_STATED = re.compile(
    r'\b(?:node\.js|nodejs|node(?!\.js))(?![\w-])'
    r'(?:(?!python|npm|electron)[^\n\d]){0,25}?(?<![\w.])v?(\d+(?:\.\d+){0,2})\b',
    re.IGNORECASE)
# A Node version in CI that can be compared: "22.18.0", "v22.18.0", "26" or "26.x". A major
# alone, or with ".x", means the newest release of that major.
CI_NODE = re.compile(r'v?(\d+(?:\.\d+){0,2})(?:\.x)?')

METHOD = r'(?:GET|POST|PUT|PATCH|DELETE)'
# One method or several, as in "GET", "GET, POST", "GET / POST" or "GET or POST".
METHODS = rf'{METHOD}(?:\s*[,/&]\s*{METHOD}|\s+(?:or|and)\s+{METHOD})*'
PATH = r'/api/[\w\-/{}]*[\w}]'
API_PATH = re.compile(PATH)
# A method right before a path, as in "`PUT /api/config`", "**GET** /api/undo" or "curl -X DELETE
# http://127.0.0.1:19542/api/categories/Photos".
NAMED_ROUTE = re.compile(rf'\b({METHOD})\b[ \t|`*_:()]*(?:https?://[^\s/`\'"<>]+)?({PATH})')
# The start of an entry in the API table or list: the methods, then the path, or the path, then
# the methods, with only spaces and punctuation between, as in "GET /api/health" or "/api/undo
# (GET, POST)".
ENTRY = re.compile(rf'({METHODS})[\s:\u2013\u2014-]*({PATH})'
                   rf'|({PATH})[\s:,()\[\]\u2013\u2014-]*({METHODS})\b')


def read(name):
    return (ROOT / name).read_text(encoding='utf-8')


def markdown_files():
    return sorted([*ROOT.glob('*.md'), *ROOT.glob('docs/**/*.md')])


def numbers(version):
    return tuple(int(part) for part in version.split('.'))


def full(version):
    """22.18 and 22.18.0 are the same release."""
    return (numbers(version) + (0, 0))[:3]


def node_minimum():
    """The one Node version both package.json files ask for, as in ">=22.18.0"."""
    wanted = {json.loads(read(name)).get('engines', {}).get('node')
              for name in ('package.json', 'frontend/package.json')}
    assert len(wanted) == 1, f'the two package.json files ask for different Node versions: {wanted}'
    [spec] = wanted
    match = re.fullmatch(r'>=\s*(\d+\.\d+\.\d+)', spec or '')
    assert match, f'engines.node must be ">=" and one version, not {spec!r}'
    return match.group(1)


def ci_node_versions():
    """Every Node version a CI job sets up, with each value of a matrix it takes them from."""
    jobs = yaml.safe_load(read('.github/workflows/ci.yml'))['jobs']
    found = []
    for job in jobs.values():
        matrix = (job.get('strategy') or {}).get('matrix') or {}
        for step in job.get('steps', []):
            if not str(step.get('uses', '')).startswith('actions/setup-node@'):
                continue
            value = (step.get('with') or {}).get('node-version')
            # Without node-version, setup-node reads a version file or keeps the runner's Node.
            value = '(no node-version)' if value is None else str(value).strip()
            key = re.fullmatch(r'\$\{\{\s*matrix\.([\w-]+)\s*\}\}', value)
            if not key:
                found.append(value)
                continue
            name = key.group(1)
            values = [*matrix.get(name, []), *(entry[name] for entry in matrix.get('include', [])
                                               if name in entry)]
            found += [str(v).strip() for v in values] or [f'(no value for matrix.{name})']
    return found


def ci_node_problem(versions, minimum):
    """What is wrong with the Node versions CI sets up, in a sentence, or None."""
    # "lts/*", ">=18", a version file or no version at all can be any release, so CI names its
    # versions in a form that can be compared, and this test reads every one of them.
    unreadable = [v for v in versions if not CI_NODE.fullmatch(v)]
    if unreadable:
        return f'CI names a Node version this test cannot read: {unreadable}'
    found = [CI_NODE.fullmatch(v).group(1) for v in versions]
    # CI must install exactly the minimum, or nobody knows whether it still works.
    if not any(full(v) == full(minimum) for v in found):
        return f'CI never sets up Node {minimum}: {versions}'
    # A major alone, such as '26', means its newest release, so only the parts given count.
    too_old = [v for v, given in zip(versions, map(numbers, found)) if given < full(minimum)[:len(given)]]
    if too_old:
        return f'CI sets up a Node older than {minimum}: {too_old}'
    return None


def served_routes():
    routes = set()
    for route in app_module.app.routes:
        path = getattr(route, 'path', '')
        if path.startswith('/api/'):
            # A plain Starlette route answers HEAD by itself beside GET. The README lists only
            # the methods the app declares.
            routes |= {(method, path) for method in getattr(route, 'methods', None) or ()
                       if method not in ('HEAD', 'OPTIONS')}
    return routes


def same_route(path):
    """/api/categories/{name} and /api/categories/{category} are one route."""
    return re.sub(r'\{[^/}]*\}', '{}', path)


def fits(path):
    """A pattern for the paths a route answers: any one name in place of {name}."""
    return re.compile(re.sub(r'\\\{[^/]*?\\\}', '[^/]+', re.escape(path)))


def plain(text):
    """Text without the marks for bold, italics and code."""
    return re.sub(r'[*`]', '', text).strip()


def api_lines(readme):
    """The README's sections about the API, each from a "## " heading with the word API in it to
    the next "## " or "# " heading, without code blocks."""
    lines, inside, code = [], False, False
    for line in readme.splitlines():
        if line.lstrip().startswith(('```', '~~~')):
            code = not code
        elif not code and re.match(r'#{1,2}[ \t]', line):
            inside = re.search(r'\bAPIs?\b', line) is not None
        elif inside and not code:
            lines.append(line.strip())
    return lines


def entry_routes(text):
    """The routes an entry starts with: "GET, POST /api/undo" gives two, "/api/health (GET)" one."""
    entry = ENTRY.match(plain(text))
    if not entry:
        return set()
    methods_first, path, path_first, methods = entry.groups()
    return {(method, path or path_first) for method in re.findall(METHOD, methods_first or methods)}


def api_entries(readme):
    """The routes that the API sections list, in table rows and list items.

    In a table row, a cell with only methods goes with a cell with only a path, in either order,
    and one cell may hold both. A list item lists the route it starts with. A sentence that names a
    route lists nothing, so a route left out of the table is noticed even when a sentence names it.
    """
    entries = set()
    for line in api_lines(readme):
        if line.startswith('|'):
            cells = [plain(cell) for cell in line.strip('|').split('|')]
            methods = [re.findall(METHOD, cell) for cell in cells if re.fullmatch(METHODS, cell)]
            paths = [cell for cell in cells if re.fullmatch(PATH, cell)]
            entries |= {(method, path) for group in methods for method in group for path in paths}
            for cell in cells:
                entries |= entry_routes(cell)
        elif item := re.match(r'(?:[-*+]|\d+[.)])\s+(.*)', line):
            entries |= entry_routes(item.group(1))
    return entries


def unlisted(readme, served):
    """The routes the backend serves that the API sections do not list, with their method."""
    listed = {(method, same_route(path)) for method, path in api_entries(readme)}
    return sorted(f'{method} {path}' for method, path in served
                  if (method, same_route(path)) not in listed)


def unserved(readme, served):
    """What the README names that the backend does not serve: paths, and paths with a method.

    A path is served when it fits a route, so /api/categories/Photos is /api/categories/{name}.
    """
    routes = [(method, fits(path)) for method, path in served]
    paths = sorted({path for path in API_PATH.findall(readme)
                    if not any(pattern.fullmatch(path) for _, pattern in routes)})
    named = set(NAMED_ROUTE.findall(readme)) | api_entries(readme)
    wrong = sorted(f'{method} {path}' for method, path in named
                   if not any(method == m and pattern.fullmatch(path) for m, pattern in routes))
    return paths, wrong


def test_the_docs_name_the_real_repository():
    clones, links = [], []
    for doc in markdown_files():
        text = doc.read_text(encoding='utf-8')
        # The full stop of a sentence that ends with the address is not part of it.
        clones += [(doc.name, url.rstrip('.,;:')) for url in CLONE.findall(text)]
        links += [(doc.name, project.rstrip('.').removesuffix('.git'))
                  for project in GITHUB_PROJECT.findall(text)]
    assert any(name == 'README.md' for name, _ in clones), 'README.md has no clone command'
    assert [clone for clone in clones if clone[1] not in CLONE_URLS] == []
    assert [link for link in links if link[1] != REPOSITORY] == []


def test_one_node_minimum_everywhere():
    minimum = node_minimum()
    # Stated once in each, so that a second number cannot drift away from the first.
    for name in ('README.md', 'CONTRIBUTING.md'):
        stated = NODE_STATED.findall(read(name))
        assert [full(v) for v in stated] == [full(minimum)], \
            f'{name} must state Node {minimum} once, and states {stated or "none"}'
    # Any other document that names a version names the same one.
    for doc in markdown_files():
        stated = NODE_STATED.findall(doc.read_text(encoding='utf-8'))
        assert [v for v in stated if full(v) != full(minimum)] == [], f'{doc.name} names another Node'
    problem = ci_node_problem(ci_node_versions(), minimum)
    assert problem is None, problem


def test_the_readme_names_every_route_and_only_those():
    readme = read('README.md')
    served = served_routes()
    assert api_lines(readme), 'README.md has no "## " section about the API to list the routes in'
    assert unlisted(readme, served) == [], 'served, but not in the API table of README.md'
    paths, routes = unserved(readme, served)
    assert paths == [], 'named in README.md, but not served'
    assert routes == [], 'named in README.md with a method the backend does not take there'


@pytest.mark.parametrize('line, stated', [
    ('- Node.js 22.18+, which comes with npm', ['22.18']),
    ('- **Node.js** \u2014 22.18 or newer', ['22.18']),
    ('Node.js, version 22.18.0 or newer', ['22.18.0']),
    ('Node.js at least 22.18', ['22.18']),
    ('Node.js LTS 22.18 or newer', ['22.18']),
    ('Node.js (the LTS, 22.18 or newer)', ['22.18']),
    ('| Node.js | v22.18 |', ['22.18']),
    ('Install Node.js. Use 22.18 or newer.', ['22.18']),
    ('Python 3.10+, nodejs >= 22.18', ['22.18']),
    ('It needs Node.js, version 20 or newer.', ['20']),
    ('Node.js and Python 3.10 or newer', []),
    ('Node.js, which comes with npm 10', []),
    ('Electron 33 has a Node of its own', []),
    ('`node_modules`, the `node-version` list and Node-RED 3', []),
    ('Node reads the TypeScript directly', []),
])
def test_the_node_version_is_read_in_any_wording(line, stated):
    assert NODE_STATED.findall(line) == stated


@pytest.mark.parametrize('versions, problem', [
    (['22.18.0', '26', '24'], None),
    (['v22.18.0', '26.x', '22.18.x'], None),
    (['22.12.0', '26'], 'never sets up'),
    (['22.18.0', '20.x'], 'older than'),
    (['22.18.0', 'v20'], 'older than'),
    (['22.18.0', '22.1'], 'older than'),  # YAML reads an unquoted 22.10 as the number 22.1
    (['22.18.0', 'lts/*'], 'cannot read'),
    (['22.18.0', '>=18'], 'cannot read'),
    (['22.18.0', '(no node-version)'], 'cannot read'),
])
def test_every_node_version_in_ci_is_read(versions, problem):
    found = ci_node_problem(versions, '22.18.0')
    if problem is None:
        assert found is None
    else:
        assert problem in found


def test_the_page_says_how_many_runs_are_kept():
    text = read('frontend/src/lib/history.ts')
    assert int(re.search(r'KEPT_RUNS = (\d+);', text)[1]) == journal.KEEP_RUNS
    assert f'the last {journal.KEEP_RUNS} runs' in read('README.md')


SAMPLE_API = '''# A README

## The HTTP API

| Endpoint | Method | What it does |
|---|---|---|
| `/api/health` | **GET** | Health check |
| GET, POST | `/api/undo` | What Undo would restore, and Undo |
| `DELETE /api/categories/{category}` | Remove a rule |

- `PUT /api/config`: Save the settings
- **POST** `/api/scan` - Look through a folder
- `/api/preview` (POST): Make a plan

In `POST /api/organize`, a sentence names a route. It lists nothing.

```bash
# A comment in a code block is no heading
curl -X DELETE http://127.0.0.1:19542/api/categories/Photos
```

| POST | `/api/duplicates` | Still in the API section |

## Next

| POST | `/api/export-log` | Not in an API section |
'''


def test_the_api_table_is_read_in_any_layout():
    assert api_entries(SAMPLE_API) == {
        ('GET', '/api/health'), ('GET', '/api/undo'), ('POST', '/api/undo'),
        ('DELETE', '/api/categories/{category}'), ('PUT', '/api/config'), ('POST', '/api/scan'),
        ('POST', '/api/preview'), ('POST', '/api/duplicates')}
    # The DELETE row calls the part in braces {category}, and still lists the route. The other two
    # are only named in a sentence, or outside the API section.
    served = {('DELETE', '/api/categories/{name}'), ('POST', '/api/organize'),
              ('POST', '/api/export-log')}
    assert unlisted(SAMPLE_API, served) == ['POST /api/export-log', 'POST /api/organize']


def test_a_path_is_served_when_it_fits_a_route():
    served = {('GET', '/api/health'), ('DELETE', '/api/categories/{name}')}
    fine = 'Send `DELETE /api/categories/Photos`, or run curl http://127.0.0.1:19542/api/health.'
    assert unserved(fine, served) == ([], [])
    wrong = '`PUT /api/categories/Photos`, `/api/categories/a/b` and `GET /api/healthz`'
    assert unserved(wrong, served) == (['/api/categories/a/b', '/api/healthz'],
                                       ['GET /api/healthz', 'PUT /api/categories/Photos'])
