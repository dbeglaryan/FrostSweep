"""The README must stay true: where to get FrostSweep, which Node it needs, which calls it answers.

These tests read the documents, the package files and the CI file as they are. They look for
what a sentence says, such as the version after "Node.js", not for its exact wording, so a
reworded sentence passes and a wrong address, version or route fails.
"""
import json
import re
from pathlib import Path

import yaml

import main as app_module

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
# A version right after the name, as in "Node.js 22.18+", "**Node.js** 22.18", "Node version
# 22.18.0", "Node.js >= 22.18" or "| Node.js | v22.18 |". Never across a line break, so the
# number of the next list item is not taken for a version.
NODE_STATED = re.compile(
    r'\bNode(?:\.js)?[ \t*_`|:(]*(?:version[ \t]+)?(?:>=|\u2265)?[ \t]*v?(\d+(?:\.\d+){0,2})\b',
    re.IGNORECASE)
# A method and a path together, as in the API table, "`PUT /api/config`" or "**GET** /api/undo".
NAMED_ROUTE = re.compile(r'\b(GET|POST|PUT|PATCH|DELETE)\b[ \t|`*_:()]*(/api/[\w\-/{}]*[\w}])')
API_PATH = re.compile(r'/api/[\w\-/{}]*[\w}]')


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
            value = str((step.get('with') or {}).get('node-version', ''))
            key = re.fullmatch(r'\$\{\{\s*matrix\.([\w-]+)\s*\}\}', value)
            if key:
                name = key.group(1)
                found += [str(v) for v in matrix.get(name, [])]
                found += [str(entry[name]) for entry in matrix.get('include', []) if name in entry]
            else:
                found.append(value)
    return found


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
    versions = ci_node_versions()
    plain = [v for v in versions if re.fullmatch(r'\d+(\.\d+){0,2}', v)]
    # CI must install exactly the minimum, or nobody knows whether it still works.
    assert any(full(v) == full(minimum) for v in plain), f'CI never sets up Node {minimum}: {versions}'
    # A major alone, such as '26', means its newest release, so only the parts given count.
    too_old = [v for v in plain if numbers(v) < full(minimum)[:len(numbers(v))]]
    assert too_old == [], f'CI sets up a Node older than {minimum}'


def test_the_readme_names_every_route_and_only_those():
    readme = read('README.md')
    served = served_routes()
    named = set(NAMED_ROUTE.findall(readme))
    assert sorted(served - named) == [], 'served, but the README does not name them'
    assert sorted(named - served) == [], 'named in the README, but not served'
    paths = {path for _, path in served}
    assert sorted(set(API_PATH.findall(readme)) - paths) == [], 'named in the README, but not served'
