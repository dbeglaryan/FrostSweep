"""The rule table through the API: the plan, the scan, the leave-alone split, the type filters
and the settings all match a file to a rule the same way, and say how.

Everything happens under tmp_path, through FastAPI's TestClient.
"""
import os
import unicodedata
from collections import Counter

import pytest
from fastapi.testclient import TestClient

import main as app_module

RULES = {
    'documents': ['.pdf'], 'archives': ['.tar.gz', '.tar', '.zip'], 'logs': ['.log'],
    'other_files': [],
}


@pytest.fixture()
def box(tmp_path, monkeypatch):
    """An app with RULES, every folder in tmp_path/out, a source folder and a client."""
    out = tmp_path / 'out'
    config = {}
    for name, types in RULES.items():
        config[name] = list(types)
        config[f'{name}_location'] = str(out / name)
    for name, value in {
        '_config_path': str(tmp_path / 'config.json'),
        '_recent_path': str(tmp_path / 'recent.json'),
        '_app_config': config,
        '_recent_folders': [],
        '_plan': None,
    }.items():
        monkeypatch.setattr(app_module, name, value)
    cwd = tmp_path / 'cwd'  # anything written beside the working folder stays in tmp_path
    cwd.mkdir()
    monkeypatch.chdir(cwd)
    src = tmp_path / 'src'
    src.mkdir()
    return src, out, TestClient(app_module.app)


def put(root, names):
    for name in names:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(name.encode('utf-8'))


def preview(client, src, **extra):
    r = client.post('/api/preview', json={'folder': str(src), **extra})
    assert r.status_code == 200, r.text
    return r.json()


def by_name(items):
    return {os.path.basename(i['source']): i for i in items}


# --- What the plan says about each file ---

def test_every_planned_file_says_how_its_rule_was_found(box):
    src, out, client = box
    put(src, ['report.pdf', 'backup.tar.gz', 'site.tar.lz4', 'app.log.1', 'design.psd',
              'thesis.aux', 'README'])
    plan = preview(client, src)
    got = {n: (i['category'], i['how'], i['suffix'], i['subfolder'], i['folder_renamed'],
               i['compound']) for n, i in by_name(plan['items']).items()}
    assert got == {
        'report.pdf': ('documents', 'extension', '.pdf', '', False, None),
        'backup.tar.gz': ('archives', 'compound', '.tar.gz', '', False, '.tar.gz'),
        'site.tar.lz4': ('archives', 'tar', '.tar', '', False, '.tar.lz4'),
        'app.log.1': ('logs', 'numbered', '.log', '', False, None),
        'design.psd': ('other_files', 'unlisted', '.psd', 'PSD', False, None),
        'thesis.aux': ('other_files', 'unlisted', '.aux', 'AUX_', True, None),
        'README': ('other_files', 'no_type', '', 'UNKNOWN', False, None),
    }
    # The run moves each file where the plan said, AUX_ included.
    r = client.post('/api/organize', json={'plan_id': plan['plan_id']})
    assert r.status_code == 200 and r.json()['total_moved'] == 7, r.text
    for item in plan['items']:
        assert os.path.isfile(item['target']), item['target']
    assert os.path.isfile(out / 'other_files' / 'AUX_' / 'thesis.aux')


def test_a_rule_the_user_made_wins_over_other_files_for_a_type_both_list(box):
    """X11-08: other_files comes last whatever the order of the settings."""
    src, out, client = box
    config = app_module._app_config
    config['other_files'] = ['.psd']  # other_files comes before design in the settings
    config.update({'design': ['.psd'], 'design_location': str(out / 'design')})
    put(src, ['logo.psd'])
    [item] = preview(client, src)['items']
    assert (item['category'], item['target'], item['how']) == (
        'design', str(out / 'design' / 'logo.psd'), 'extension')


# --- What the settings say about the rules ---

def test_the_settings_say_which_types_two_rules_list_and_which_never_match(box):
    src, out, client = box
    config = app_module._app_config
    config['other_files'] = ['.psd']
    for name, types in {'design': ['.psd'], 'tax': ['.pdf'], 'letters': ['PDF'],
                        'maps': ['.js.map.gz']}.items():
        config.update({name: types, f'{name}_location': str(out / name)})
    assert client.get('/api/config').json()['warnings'] == [
        {'code': 'overlap', 'extension': '.pdf', 'categories': ['documents', 'tax', 'letters'],
         'detail': ".pdf is in 'Documents', 'Tax' and 'Letters'. Keep it in one. "
                   "Files go to 'Documents' for now."},
        {'code': 'overlap', 'extension': '.psd', 'categories': ['design', 'other_files'],
         'detail': ".psd is in both 'Design' and 'Other Files'. Keep it in one. "
                   "Files go to 'Design' for now."},
        {'code': 'never_matches', 'extension': '.js.map.gz', 'categories': ['maps'],
         'detail': ".js.map.gz in 'Maps' has more than two parts. Only the last two parts of "
                   "a name are read, so no file matches it."},
    ]
    # The plan does what the warnings say.
    put(src, ['tax.pdf', 'logo.psd', 'app.js.map.gz'])
    got = {n: i['category'] for n, i in by_name(preview(client, src)['items']).items()}
    assert got == {'tax.pdf': 'documents', 'logo.psd': 'design', 'app.js.map.gz': 'other_files'}


def test_every_settings_reply_carries_the_warnings(box):
    src, out, client = box
    assert client.get('/api/config').json()['warnings'] == []
    added = client.post('/api/categories', json={
        'name': 'Papers', 'extensions': ['.pdf'], 'destination': str(out / 'papers')})
    assert added.status_code == 200, added.text  # an overlap is pointed out, never refused
    warnings = added.json()['warnings']
    assert [(w['code'], w['extension'], w['categories']) for w in warnings] == [
        ('overlap', '.pdf', ['documents', 'papers'])]
    shown = added.json()
    sent = [{'name': n, 'extensions': shown['config'][n],
             'destination': shown['config'][f'{n}_location']} for n in shown['categories']]
    saved = client.put('/api/config', json={'categories': sent})
    assert saved.status_code == 200 and saved.json()['warnings'] == warnings
    deleted = client.delete('/api/categories/papers')
    assert deleted.status_code == 200 and deleted.json()['warnings'] == []


def test_types_are_saved_as_the_rules_read_them(box):
    src, out, client = box
    typed = ['*.TIF', 'tiff', ' .Tif ', '.t\u200bif']  # a star, no dot, spaces, a hidden mark
    added = client.post('/api/categories', json={
        'name': 'Scans', 'extensions': typed, 'destination': str(out / 'scans')})
    assert added.status_code == 200, added.text
    assert added.json()['config']['scans'] == ['.tif', '.tiff']
    shown = added.json()
    sent = [{'name': n, 'extensions': typed if n == 'scans' else shown['config'][n],
             'destination': shown['config'][f'{n}_location']} for n in shown['categories']]
    saved = client.put('/api/config', json={'categories': sent})
    assert saved.status_code == 200 and saved.json()['config']['scans'] == ['.tif', '.tiff']
    put(src, ['page.TIF', 'page2.tiff'])
    assert {i['category'] for i in preview(client, src)['items']} == {'scans'}


# --- The type filters, the scan and the leave-alone split agree with the plan ---

FILTERED = ['report.pdf', 'backup.tar.gz', 'logs.gz', 'app.log', 'app.log.1', 'x.exe', 'x.exe.1']


@pytest.mark.parametrize('filters, kept', [
    ({'ext_whitelist': ['.log']}, ['app.log', 'app.log.1']),
    ({'ext_whitelist': ['*.PDF']}, ['report.pdf']),
    ({'ext_whitelist': ['.tar.gz']}, ['backup.tar.gz']),
    ({'ext_blacklist': ['.exe']}, ['app.log', 'app.log.1', 'backup.tar.gz', 'logs.gz',
                                   'report.pdf']),
])
def test_a_type_filter_keeps_the_files_a_rule_with_those_types_would_take(box, filters, kept):
    src, out, client = box
    put(src, FILTERED)
    plan = preview(client, src, filters=filters)
    assert sorted(by_name(plan['items'])) == kept
    assert plan['filtered_out'] == len(FILTERED) - len(kept)


@pytest.mark.parametrize('filters, kept', [
    ({'ext_whitelist': ['.001']}, ['movie.7z.001']),
    ({'ext_whitelist': []}, []),
])
def test_a_typed_number_and_an_empty_list_filter_as_before(box, filters, kept):
    """Guard: holds before and after the rule table. A typed type counts even if it is only
    digits, and an empty list of types to keep keeps nothing."""
    src, out, client = box
    put(src, ['movie.7z.001', 'report.pdf'])
    plan = preview(client, src, filters=filters)
    assert sorted(os.path.basename(i['source']) for i in plan['items']) == kept


def test_the_scan_counts_each_file_where_the_plan_puts_it(box):
    src, out, client = box
    put(src, ['report.pdf', 'backup.tar.gz', 'site.tar.lz4', 'app.log.1', 'design.psd', 'README'])
    r = client.post('/api/scan', json={'folder': str(src)})
    assert r.status_code == 200, r.text
    counted = {name: group['count'] for name, group in r.json()['stats']['breakdown'].items()}
    planned = Counter(i['category'] for i in preview(client, src)['items'])
    assert counted == dict(planned) == {'documents': 1, 'archives': 2, 'logs': 1,
                                        'other_files': 2}


def test_the_scan_lists_a_type_in_one_spelling(box):
    """macOS may store 'é' as 'e' and a separate accent. The list of types shows the composed
    spelling, the one the rules and the folders use."""
    src, out, client = box
    composed = unicodedata.normalize('NFC', '.\u00e9t\u00e9')
    put(src, ['trip' + unicodedata.normalize('NFD', composed)])
    r = client.post('/api/scan', json={'folder': str(src)})
    assert r.status_code == 200 and r.json()['extensions'] == [composed], r.text


def test_a_recursive_run_moves_numbered_copies_and_packed_tars_of_listed_types(box):
    """With unknown types left alone, a file the plan would give to a rule still moves."""
    src, out, client = box
    put(src, [os.path.join('sub', n) for n in ('app.log.1', 'site.tar.lz4', 'design.psd',
                                               'movie.7z.001')])
    plan = preview(client, src, recursive=True)
    assert sorted(by_name(plan['items'])) == ['app.log.1', 'site.tar.lz4']
    assert plan['left_alone']['counts'] == {'unknown type': 2}
    assert sorted((os.path.basename(i['path']), i['code']) for i in plan['left_alone']['items']) == [
        ('design.psd', 'no_rule'), ('movie.7z.001', 'no_rule')]
