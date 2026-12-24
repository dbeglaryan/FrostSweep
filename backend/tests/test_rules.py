"""E2 and X11-08: the categories compiled once into one table that says where each file goes.

The table works on names alone, so nearly every test here needs no file. The two tests that
make folders make them under tmp_path. Nothing here may touch the home folder.
"""
import dataclasses
import ntpath
import os
import random
import unicodedata

import pytest

from core.config import default_destination, get_categories, get_default_config
from core.rules import CATCH_ALL, MAX_FOLDER_NAME, UNKNOWN, compile_rules, safe_folder_name
from core.scanner import file_ext, split_unknown

ROOT = os.path.join(os.path.abspath(os.sep), 'sorted')  # only ever a string: nothing is made here


def folder(name, sub=''):
    return os.path.join(ROOT, name, sub) if sub else os.path.join(ROOT, name)


def settings(**categories):
    """Settings in the app's format from name=[extensions]. Every category gets a folder."""
    config = {}
    for name, extensions in categories.items():
        config[name] = extensions
        config[f'{name}_location'] = folder(name)
    return config


def table(**categories):
    return compile_rules(settings(**categories))


# --- Building the table ---

def test_extensions_are_cleaned_once_when_the_table_is_built():
    t = table(docs=[' .PDF ', 'txt', '..md', 'TXT', '.pdf', '', '   ', '.', None, 7, ['.x']],
              other_files=['PSD'])
    assert list(t.rules) == ['.pdf', '.txt', '.md', '.psd']
    assert t.suffixes == {'.pdf', '.txt', '.md', '.psd'}
    assert t.overlaps == {}  # a repeat inside one category is not an overlap


def test_an_extension_saved_without_its_dot_or_in_capitals_still_matches():
    t = table(docs=['PDF', ' Txt '])
    assert t.match('report.pdf').category == 'docs'
    assert t.match('NOTES.TXT').category == 'docs'


def test_saved_types_lose_the_marks_nobody_sees_and_the_star_people_type():
    # Pasted text brings zero-width spaces and byte order marks, and many people write '*.pdf'.
    # Kept, each would be a type that never matches, and its files would go elsewhere.
    t = table(docs=['*.PDF', 'txt\u200b', '\ufeffmd', 'rtf.', '\tcsv\n', '\u00a0odt\u3000',
                    '.*', '*', '**.Epub', 'p\u00addf', 'doc\u2028'],
              other_files=[])
    assert list(t.rules) == ['.pdf', '.txt', '.md', '.rtf', '.csv', '.odt', '.epub', '.doc']
    assert t.match('Tax 2025.pdf').category == t.match('notes.md').category == 'docs'


@pytest.mark.parametrize('name', ['invoice.p\u00addf', 'invoice.pdf\u200b', 'invoice.\ufeffpdf'])
def test_a_name_whose_type_hides_a_mark_is_not_that_type(name):
    # Windows does not open these as PDFs either, so they must not join the real ones.
    m = table(docs=['.pdf'], other_files=[]).match(name)
    assert (m.category, m.how, m.folder_renamed) == (CATCH_ALL, 'unlisted', True)


# '.été' with each accented letter as one character, and as macOS may store it: a plain 'e'
# followed by a separate accent. The two look the same everywhere and must be one type.
COMPOSED = unicodedata.normalize('NFC', '.\u00e9t\u00e9')
DECOMPOSED = unicodedata.normalize('NFD', COMPOSED)


@pytest.mark.parametrize('listed', [COMPOSED, DECOMPOSED, DECOMPOSED.upper()])
def test_both_spellings_of_an_accented_type_find_one_rule(listed):
    t = table(holiday=[listed], other_files=[])
    assert list(t.rules) == [COMPOSED]
    names = ('a' + COMPOSED, 'b' + DECOMPOSED, 'C' + DECOMPOSED.upper(), 'd' + COMPOSED.upper())
    for name in names:
        m = t.match(name)
        assert (m.category, m.suffix, m.how) == ('holiday', COMPOSED, 'extension'), ascii(name)


def test_both_spellings_of_an_unlisted_type_share_one_folder():
    t = table(docs=['.pdf'], other_files=[])
    a, b = t.match('a' + COMPOSED), t.match('b' + DECOMPOSED)
    assert a.destination == b.destination == folder(CATCH_ALL, '\u00c9T\u00c9')
    assert a.suffix == b.suffix == COMPOSED
    assert not a.folder_renamed and not b.folder_renamed  # nothing the user could see changed


def test_a_type_whose_capitals_need_composing_is_not_called_renamed():
    # Greek 'ΐ' in capitals is three characters, composed to two: still the same name.
    m = table(docs=['.pdf'], other_files=[]).match('notes.\u0390')
    assert (m.subfolder, m.folder_renamed) == ('\u03aa\u0301', False)


def test_only_lists_are_categories_and_the_catch_all_always_comes_last():
    config = {'other_files': ['.psd'], 'other_files_location': folder('other'),
              'docs': ['.pdf'], 'docs_location': folder('docs'),
              'theme': 'dark', 'recursive': True, 'count': 3, 'extra': {'.x': 1},
              'pics': ['.jpg'], 'pics_location': folder('pics')}
    t = compile_rules(config)
    assert list(t.destinations) == ['docs', 'pics', CATCH_ALL]
    assert t.destinations[CATCH_ALL] == t.catch_all_location == folder('other')


def test_a_folder_is_used_as_saved():
    # Repairing folders is the settings' job (config.repair_destinations), as it was before.
    t = compile_rules({'docs': ['.pdf'], 'docs_location': '~/Docs'})
    assert t.match('a.pdf').destination == '~/Docs'


def test_a_missing_catch_all_is_added_with_its_default_folder():
    t = compile_rules({'docs': ['.pdf'], 'docs_location': folder('docs')})
    assert list(t.destinations) == ['docs', CATCH_ALL]
    assert t.catch_all_location == t.destinations[CATCH_ALL] == default_destination(CATCH_ALL)
    assert t.match('data.xyz').destination == os.path.join(default_destination(CATCH_ALL), 'XYZ')


@pytest.mark.parametrize('saved', [None, '', '   ', 7])
def test_a_catch_all_without_a_usable_folder_uses_its_default(saved):
    t = compile_rules({'other_files': [], 'other_files_location': saved})
    assert t.catch_all_location == t.destinations[CATCH_ALL] == default_destination(CATCH_ALL)


@pytest.mark.parametrize('saved', [None, '', '   ', 7])
def test_a_category_without_a_usable_folder_matches_with_no_destination(saved):
    t = compile_rules({'docs': ['.pdf'], 'docs_location': saved, 'pics': ['.jpg'],
                       'other_files': [], 'other_files_location': folder('other')})
    assert (t.match('a.pdf').category, t.match('a.pdf').destination) == ('docs', None)
    assert t.match('a.jpg').destination is None  # no '_location' at all


def test_the_table_does_not_follow_later_changes_to_the_settings():
    config = settings(docs=['.pdf'], pics=['.jpg'], other_files=[])
    t = compile_rules(config)
    config['docs'].append('.txt')
    config['docs_location'] = folder('elsewhere')
    del config['pics']
    assert t.match('a.txt').category == CATCH_ALL
    assert t.match('a.pdf').destination == folder('docs')
    assert t.match('a.jpg').category == 'pics'


def test_the_table_cannot_be_changed():
    t = table(docs=['.pdf'])
    with pytest.raises(TypeError):
        t.rules['.txt'] = t.rules['.pdf']
    with pytest.raises(TypeError):
        t.overlaps['.pdf'] = ('docs',)
    with pytest.raises(dataclasses.FrozenInstanceError):
        t.catch_all_location = ROOT
    with pytest.raises(dataclasses.FrozenInstanceError):
        t.match('a.pdf').category = 'other'


# --- X11-08: one extension in two categories ---

def test_an_extension_in_two_categories_goes_to_the_first_and_is_reported():
    t = table(tax=['.PDF', '.qif'], documents=['pdf', '.txt'], design=['.psd'],
              other_files=['.psd'], letters=['.pdf'])
    assert t.match('tax2025.pdf').category == 'tax'
    assert t.match('a.qif').category == 'tax'
    assert t.match('a.txt').category == 'documents'
    assert dict(t.overlaps) == {'.pdf': ('tax', 'documents', 'letters'),
                                '.psd': ('design', CATCH_ALL)}


def test_the_catch_all_never_takes_a_type_that_a_category_lists():
    t = table(other_files=['.psd', '.ai'], design=['.psd'])
    assert t.match('logo.psd').category == 'design'
    assert t.match('logo.ai').destination == folder(CATCH_ALL, 'AI')
    assert dict(t.overlaps) == {'.psd': ('design', CATCH_ALL)}


def test_the_same_settings_always_give_the_same_table():
    config = settings(b=['.x', '.y'], a=['.y', '.x'], other_files=['.x'])
    assert compile_rules(config) == compile_rules(dict(config))
    assert dict(compile_rules(config).overlaps) == {'.x': ('b', 'a', CATCH_ALL), '.y': ('b', 'a')}


# --- Matching a name ---

ARCHIVES = dict(archives=['.tar.gz', '.tar'], compressed=['.gz', '.zip', '.7z'],
                documents=['.pdf'], setup=['.exe'], logs=['.log'], other_files=['.psd'])


@pytest.mark.parametrize('name, category, suffix, how, sub', [
    ('Report.PDF', 'documents', '.pdf', 'extension', ''),
    ('backup.tar.gz', 'archives', '.tar.gz', 'compound', ''),
    ('BACKUP.TAR.GZ', 'archives', '.tar.gz', 'compound', ''),
    ('logs.gz', 'compressed', '.gz', 'extension', ''),
    ('notes.txt.gz', 'compressed', '.gz', 'extension', ''),
    ('source.tar', 'archives', '.tar', 'extension', ''),
    ('site.tar.zst', 'archives', '.tar', 'tar', ''),
    ('site.TAR.lz4', 'archives', '.tar', 'tar', ''),
    ('x.tar.exe', 'setup', '.exe', 'extension', ''),  # a listed last part beats .tar
    ('invoice.pdf.exe', 'setup', '.exe', 'extension', ''),  # an inner part never overrides
    ('app.log.1', 'logs', '.log', 'numbered', ''),
    ('app.log.12', 'logs', '.log', 'numbered', ''),
    ('movie.7z.001', 'compressed', '.7z', 'numbered', ''),
    ('backup.tar.gz.1', 'archives', '.tar.gz', 'numbered', ''),
    ('site.tar.zst.2', 'archives', '.tar', 'numbered', ''),
    ('logo.psd', CATCH_ALL, '.psd', 'extension', 'PSD'),
    ('logo.psd.3', CATCH_ALL, '.psd', 'numbered', 'PSD'),
    ('invoice.pdf.xyz', CATCH_ALL, '.xyz', 'unlisted', 'XYZ'),  # an unlisted last part is not passed over
    ('data.xyz.1', CATCH_ALL, '', 'no_type', UNKNOWN),  # a number after an unlisted type
    ('app.log.1.2', CATCH_ALL, '', 'no_type', UNKNOWN),  # only one number is looked past
    ('backup.tar. old', CATCH_ALL, '', 'no_type', UNKNOWN),  # a space after the dot is no type
    ('archive.tar.', CATCH_ALL, '', 'no_type', UNKNOWN),
    ('Invoice No. 45', CATCH_ALL, '', 'no_type', UNKNOWN),
    ('Dr. Who', CATCH_ALL, '', 'no_type', UNKNOWN),
    ('v1.0', CATCH_ALL, '', 'no_type', UNKNOWN),
    ('README', CATCH_ALL, '', 'no_type', UNKNOWN),
    ('...', CATCH_ALL, '', 'no_type', UNKNOWN),
    ('.tar.gz', 'compressed', '.gz', 'extension', ''),  # a leading dot starts the name, not a type
])
def test_match(name, category, suffix, how, sub):
    m = table(**ARCHIVES).match(name)
    assert (m.category, m.suffix, m.how, m.subfolder) == (category, suffix, how, sub)
    assert m.destination == folder(category, sub)


def test_only_the_last_part_of_a_path_counts():
    t = table(**ARCHIVES)
    assert t.match(os.path.join(ROOT, 'in', 'Report.PDF')).category == 'documents'
    assert t.match(os.path.join('downloads', 'site.tar', 'notes.zst')).how == 'unlisted'
    assert t.match(os.path.join('downloads.pdf', 'README')).how == 'no_type'
    assert t.match(os.path.join('app.log', '1')).how == 'no_type'


def test_a_tar_goes_with_tgz_files_when_no_category_lists_tar():
    m = table(archives=['.tgz'], other_files=[]).match('site.tar.zst')
    assert (m.category, m.suffix, m.how) == ('archives', '.tgz', 'tar')


def test_a_category_that_lists_tar_is_preferred_to_one_that_lists_tgz():
    assert table(old=['.tgz'], tars=['.tar'], other_files=[]).match('site.tar.zst').category == 'tars'


def test_a_packed_tar_goes_to_the_catch_all_when_nothing_lists_tar():
    m = table(docs=['.pdf'], other_files=[]).match('site.tar.zst')
    assert (m.category, m.suffix, m.how, m.subfolder) == (CATCH_ALL, '.zst', 'unlisted', 'ZST')


def test_a_category_that_lists_tgz_beats_a_catch_all_that_lists_tar():
    # X11-08: the catch-all comes last for the tar rule too.
    m = table(other_files=['.tar'], archives=['.tgz']).match('site.tar.zst')
    assert (m.category, m.suffix, m.how) == ('archives', '.tgz', 'tar')
    m = table(other_files=['.tar'], docs=['.pdf']).match('site.tar.zst')
    assert (m.category, m.how, m.subfolder) == (CATCH_ALL, 'tar', 'TAR')


PACKERS = ['.gz', '.bz2', '.bz', '.xz', '.zst', '.zstd', '.lz4', '.lz', '.lzma', '.lzo', '.Z',
           '.br', '.sz', '.lrz', '.gpg', '.pgp', '.age']


@pytest.mark.parametrize('packer', PACKERS)
def test_a_tar_packed_with_any_packer_goes_with_tars(packer):
    m = table(archives=['.tar'], other_files=[]).match('backup.tar' + packer)
    assert (m.category, m.suffix, m.how) == ('archives', '.tar', 'tar')


@pytest.mark.parametrize('name', [
    'invoice.tar.scr', 'photos.tar.lnk', 'setup.tar.bat', 'run.tar.cmd', 'docs.tar.js',
    'x.tar.vbs', 'x.tar.ps1', 'x.tar.hta', 'x.tar.com', 'x.tar.pif', 'x.tar.jar', 'x.tar.msc',
    'page.tar.html', 'link.tar.url', 'linux-6.1.tar.sign', 'linux-6.1.tar.asc', 'x.tar.sig',
    'site.tar.sha256', 'data.tar.json', 'notes.tar.txt',
])
def test_only_a_packer_after_tar_makes_a_packed_archive(name):
    # With the default categories none of these last parts is listed. A program, a shortcut
    # or a signature must not be filed, and described in the plan, as a packed archive.
    m = compile_rules(today_defaults()).match(name)
    last = name.rsplit('.', 1)[1]
    if '.' + last in TODAY['documents']:
        assert (m.category, m.how) == ('documents', 'extension')
    else:
        assert (m.category, m.how, m.subfolder) == (CATCH_ALL, 'unlisted', last.upper())


def test_the_longest_listed_extension_wins_even_in_the_catch_all():
    t = table(compressed=['.gz'], other_files=['.tar.gz'])
    m = t.match('backup.tar.gz')
    assert (m.category, m.how, m.subfolder) == (CATCH_ALL, 'compound', 'TAR.GZ')
    assert t.match('logs.gz').category == 'compressed'


def test_an_extension_of_three_parts_can_never_match():
    # Only the last two parts of a name are looked at. GET /api/config warns about these.
    m = table(maps=['.js.map.gz'], other_files=[]).match('app.js.map.gz')
    assert (m.category, m.suffix) == (CATCH_ALL, '.gz')


def test_a_listed_number_is_an_extension_like_any_other():
    t = table(parts=['.001'], compressed=['.7z'], other_files=[])
    m = t.match('movie.7z.001')
    assert (m.category, m.suffix, m.how) == ('parts', '.001', 'extension')
    assert t.match('movie.7z.002').category == 'compressed'


def test_a_two_part_extension_ending_in_a_number_is_matched_whole():
    m = table(first=['.7z.001'], compressed=['.7z', '.001'], other_files=[]).match('a.7z.001')
    assert (m.category, m.suffix, m.how) == ('first', '.7z.001', 'compound')


def test_a_listed_suffix_with_a_space_matches_as_file_ext_counts_it():
    # scanner.file_ext counts any listed suffix as a type, so the table must too.
    t = table(odd=['. 45'], other_files=[])
    assert file_ext('Invoice No. 45', t.suffixes) == '. 45'
    m = t.match('Invoice No. 45')
    assert (m.category, m.suffix, m.how) == ('odd', '. 45', 'extension')


@pytest.mark.parametrize('number', ['1', '12', '\u00b2', '\u0663', '\uff11'])
def test_a_number_is_what_scanner_file_ext_calls_a_number(number):
    # file_ext takes any suffix that isdigit() accepts for no type, so the table looks past it.
    name = f'report.pdf.{number}'
    assert file_ext(name) == ''
    m = table(docs=['.pdf'], other_files=[]).match(name)
    assert (m.category, m.suffix, m.how) == ('docs', '.pdf', 'numbered')


def test_listed_tells_a_type_a_category_has_from_one_that_fell_through():
    t = table(docs=['.pdf'], other_files=['.psd'], archives=['.tar.gz', '.tar'])
    names = ('a.pdf', 'a.psd', 'a.tar.gz', 'a.tar.zst', 'a.pdf.1', 'a.xyz', 'README', 'a.xyz.1')
    assert [t.match(n).listed for n in names] == [True, True, True, True, True, False, False, False]
    assert [t.match(n).how for n in names] == [
        'extension', 'extension', 'compound', 'tar', 'numbered', 'unlisted', 'no_type', 'no_type']


def test_folder_renamed_marks_a_type_folder_that_needed_a_safer_name():
    t = table(docs=['.pdf'], other_files=['.aux'])
    names = ('a.pdf', 'a.xyz', 'README', 'thesis.aux', 'notes.con', 'x.a|b')
    assert [t.match(n).folder_renamed for n in names] == [False, False, False, True, True, True]
    assert t.match('thesis.aux').listed  # listed by the catch-all, and still a safe folder


@pytest.mark.parametrize('types, name, kept', [
    (['.log'], 'app.log.1', True), (['.exe'], 'x.exe.1', True), (['.tar.gz'], 'b.tar.gz', True),
    (['.tar'], 'site.tar.zst', True), (['*.PDF'], 'a.pdf', True), (['.001'], 'm.7z.001', True),
    ([COMPOSED], 'x' + DECOMPOSED, True), (['.pdf'], 'x.pdf.exe', False),
    (['.tar'], 'x.tar.scr', False), (['.log'], 'Invoice No. 45', False),
])
def test_a_table_of_one_category_is_a_type_filter(types, name, kept):
    # How the type filters agree with the plan (filters.apply_filters): a file passes when a
    # category with just those types would take it.
    assert (compile_rules({'keep': types}).match(name).category == 'keep') is kept


@pytest.mark.parametrize('step', [1, -1])
def test_remembered_answers_never_mix_up_names(step):
    t = table(archives=['.tar'], logs=['.log'], other_files=[])
    expected = {'site.tar.zst': ('archives', 'tar'), 'notes.zst': (CATCH_ALL, 'unlisted'),
                'app.log.1': ('logs', 'numbered'), 'build.1': (CATCH_ALL, 'no_type'),
                'x.tar.1': ('archives', 'numbered'), 'z.log': ('logs', 'extension'),
                'Z.LOG': ('logs', 'extension'), 'b.ZST': (CATCH_ALL, 'unlisted')}
    for _ in range(2):
        for name in list(expected)[::step]:
            m = t.match(name)
            assert (m.category, m.how) == expected[name], name


def test_the_table_never_touches_the_disk(monkeypatch):
    def refuse(*args, **kwargs):
        raise AssertionError('the rule table touched the disk')

    with monkeypatch.context() as m:
        for name in ('stat', 'lstat', 'scandir', 'listdir', 'open', 'mkdir', 'makedirs'):
            m.setattr(os, name, refuse)
        m.setattr('builtins.open', refuse)
        t = compile_rules(get_default_config())
        matches = [t.match(n) for n in ORDINARY + sorted(DIFFERENT)]
        folders = [safe_folder_name(n) for n in DEVICES]
    assert len(matches) == len(ORDINARY) + len(DIFFERENT) and len(folders) == len(DEVICES)


# --- Safe folder names ---

DEVICES = (['CON', 'PRN', 'AUX', 'NUL', 'CONIN$', 'CONOUT$']
           + [port + digit for port in ('COM', 'LPT') for digit in '0123456789\u00b9\u00b2\u00b3'])


def test_a_device_name_gets_an_underscore_in_any_case_with_or_without_an_extension():
    wrong = []
    for device in DEVICES:
        for spelled in (device, device.lower(), device.title()):
            for tail in ('', '.txt', '.tar.gz', ' ', ' .txt', '.', '  ', '. '):
                ext = tail.strip(' .')
                expected = f"{spelled}_" + (f".{ext}" if ext else '')
                if safe_folder_name(spelled + tail) != expected:
                    wrong.append((spelled + tail, safe_folder_name(spelled + tail), expected))
    assert wrong == []


@pytest.mark.parametrize('name', [
    'CONSOLE', 'COM10', 'LPT', 'COM', 'NULL', 'AUX_', 'XAUX', 'AUX X', 'AUXX.txt', 'COM\u2074',
    'LPT\u00bd', 'CON_.txt', 'PRN-1', 'NUL2',
])
def test_names_that_only_look_like_devices_are_kept(name):
    assert safe_folder_name(name) == name


@pytest.mark.parametrize('name, safe', [
    ('A<B>C', 'A_B_C'), ('a:b', 'a_b'), ('a"b', 'a_b'), ('a/b\\c', 'a_b_c'), ('a|b', 'a_b'),
    ('a?b*', 'a_b_'), ('tab\there', 'tab_here'), ('nul\x00byte', 'nul_byte'), ('esc\x1b', 'esc_'),
    ('del\x7f', 'del_'), ('next\x85line', 'next_line'), ('rlo\u202egpj', 'rlo_gpj'),
    ('zero\u200bwidth', 'zero_width'), ('bom\ufeff', 'bom_'), ('lone\udc80half', 'lone_half'),
    ('AUX.a:b', 'AUX_.a_b'), ('line\u2028break', 'line_break'), ('para\u2029graph', 'para_graph'),
])
def test_characters_windows_refuses_and_invisible_ones_become_underscores(name, safe):
    assert safe_folder_name(name) == safe


@pytest.mark.parametrize('name, safe', [
    ('PDF.', 'PDF'), ('PDF. . ', 'PDF'), ('  PDF', 'PDF'), ('.hidden', 'hidden'),
    ('...', UNKNOWN), ('', UNKNOWN), ('   ', UNKNOWN), (' . ', UNKNOWN), ('AUX.', 'AUX_'),
    (' NUL', 'NUL_'), ('CON..', 'CON_'), ('\u00a0PDF\u3000', 'PDF'), ('PDF\u2007.', 'PDF'),
    ('A\u00a0B', 'A\u00a0B'), ('NUL\u00a0', 'NUL_'),
])
def test_dots_and_spaces_at_the_ends_go_and_nothing_left_is_unknown(name, safe):
    assert safe_folder_name(name) == safe


# Every kind of space Unicode has (category Zs). All of them are below U+10000.
SPACES = ''.join(chr(c) for c in range(0x10000) if unicodedata.category(chr(c)) == 'Zs')


def test_every_kind_of_space_goes_from_the_ends():
    # A space nobody can see would make 'PDF ' and 'PDF' look like one folder.
    assert ' ' in SPACES and '\u00a0' in SPACES
    assert [hex(ord(s)) for s in SPACES if safe_folder_name(f'{s}PDF{s}') != 'PDF'] == []


def test_a_folder_name_is_composed_so_it_is_spelled_one_way_everywhere():
    assert safe_folder_name('E\u0301T\u00c9') == '\u00c9T\u00c9'
    assert safe_folder_name(unicodedata.normalize('NFD', '\u00dcBER')) == '\u00dcBER'


@pytest.mark.parametrize('name, safe', [
    ('ABCDEF~1', 'ABCDEF_1'), ('TAR~1.GZ', 'TAR_1.GZ'), ('~', '_'), ('A~B', 'A_B'),
    ('X' * 11 + '~', 'X' * 11 + '_'), ('CON~1', 'CON_1'),
    ('X' * 12 + '~1', 'X' * 12 + '~1'), ('LONG-TYPE-NAME~2', 'LONG-TYPE-NAME~2'),
    ('AB~1' + ' ' * 40 + 'X', 'AB_1'),  # only the cut makes it short
])
def test_a_short_name_never_looks_like_another_folders_8_3_name(name, safe):
    assert safe_folder_name(name) == safe


def test_why_a_tilde_cannot_stay_in_a_short_name(tmp_path):
    # Windows gives long names a short one such as ABCDEF~1. A folder made later under that
    # name is the long-named folder: the files for a type '.abcdef~1' would land in it.
    (tmp_path / 'ABCDEFGHIJKL').mkdir()
    if not (tmp_path / 'ABCDEF~1').is_dir():
        pytest.skip('this disk keeps no 8.3 short names')
    assert not (tmp_path / safe_folder_name('ABCDEF~1')).exists()


@pytest.mark.parametrize('name', ['PDF', 'TAR.GZ', 'Über', '中文', '7Z', 'C++', 'a b', 'x-y_z', 'Ω', '😀'])
def test_ordinary_names_are_kept(name):
    assert safe_folder_name(name) == name


def test_a_long_name_is_cut_to_a_length_every_system_accepts():
    assert safe_folder_name('X' * 300) == 'X' * MAX_FOLDER_NAME
    assert safe_folder_name('A' * (MAX_FOLDER_NAME - 1) + '. B') == 'A' * (MAX_FOLDER_NAME - 1)
    assert safe_folder_name('NUL.' + 'X' * 300) == 'NUL_.' + 'X' * (MAX_FOLDER_NAME - 5)
    assert safe_folder_name('CON' + ' ' * MAX_FOLDER_NAME + 'X') == 'CON_'  # the cut leaves CON


def random_names(count):
    """Names from a pool of the characters that matter, the same on every run."""
    rng = random.Random(2026)
    pool = ('abcXYZ019 ._-~' '<>:"/\\|?*' '\x00\x01\x1f\x7f\x85' 'éß中😀'
            '\u202e\u200b\ufeff\udc80' '\u00b9\u00b2\u00b3'
            'e\u0301\u0328\u0308U\u00a0\u3000\u2028')  # loose accents, other spaces, a line break
    names = [''.join(rng.choice(pool) for _ in range(rng.randint(0, 14))) for _ in range(count)]
    tails = ('', '.', ' ', '.x', ' .x', '. ', '..', '.' + 'y' * 40, '~1', '\u00a0')
    return names + [d + t for d in DEVICES for t in tails] + ['Q' * 40, 'NUL.' + 'Z' * 40]


def test_every_safe_name_is_valid_everywhere_and_stays_the_same_when_made_safe_again():
    devices = {d.upper() for d in DEVICES}
    ends = '.' + SPACES
    wrong = []
    for name in random_names(4000):
        safe = safe_folder_name(name)
        problems = [
            not safe,
            safe[:1] in ends or safe[-1:] in ends,
            any(c in '<>:"/\\|?*' or unicodedata.category(c) in ('Cc', 'Cf', 'Cs', 'Zl', 'Zp')
                for c in safe),
            safe.partition('.')[0].rstrip(' ').upper() in devices,
            len(safe) > MAX_FOLDER_NAME,
            len(safe) <= 12 and '~' in safe,
            not unicodedata.is_normalized('NFC', safe),
            safe_folder_name(safe) != safe,
            # Python 3.13 and later know the Windows rules too: a second opinion.
            hasattr(ntpath, 'isreserved') and ntpath.isreserved(safe),
        ]
        if any(problems):
            wrong.append((name, safe, problems))
    assert wrong == []


def test_every_safe_name_can_be_made_and_found_again(tmp_path):
    safe_names = sorted({safe_folder_name(n) for n in random_names(250)})
    for n, safe in enumerate(safe_names):
        parent = tmp_path / str(n)
        parent.mkdir()
        os.mkdir(parent / safe)
        found = [unicodedata.normalize('NFC', f) for f in os.listdir(parent)]
        assert found == [unicodedata.normalize('NFC', safe)], repr(safe)
        assert (parent / safe).is_dir()


# --- The table against the organizer it replaced, with the default categories ---

def legacy_known(config):
    return {e.lower() for v in config.values() if isinstance(v, list) for e in v if isinstance(e, str)}


def legacy_ext(name, known):
    """scanner.file_ext as it was before the rule table: lower case only, never composed."""
    ext = os.path.splitext(name)[1].lower()
    if ext not in known:
        body = ext[1:]
        ext = '' if not body or body.isdigit() or ' ' in body else ext
    return ext


def legacy_match(name, config):
    """Where the organizer sent a file before the rule table: (category, destination).

    A frozen copy of organizer.match_category_and_destination fed by scanner.file_ext and
    known_extensions as they were, so this oracle keeps its meaning now that they are gone.
    """
    ext = legacy_ext(name, legacy_known(config))
    other = config.get('other_files_location', os.path.expanduser('~/Downloads/Other'))
    for category in get_categories(config):
        extensions = config.get(category, [])
        if isinstance(extensions, list) and ext in [e.lower() for e in extensions]:
            if category == 'other_files':
                return category, os.path.join(other, ext.lstrip('.').upper() or 'UNKNOWN')
            return category, config.get(f'{category}_location')
    return 'other_files', os.path.join(other, ext.lstrip('.').upper() if ext else 'UNKNOWN')


def where(config, category, sub=''):
    location = config[f'{category}_location']
    return os.path.join(location, sub) if sub else location


# The default categories as the rule table found them, which installs that used them keep.
# DIFFERENT is written against these, so the new defaults (E8) cannot change what it means.
# The general comparisons run on both.
TODAY = {
    'documents': ['.pdf', '.docx', '.doc', '.txt', '.xlsx', '.pptx', '.csv'],
    'image': ['.jpeg', '.jpg', '.webp', '.svg', '.png', '.gif', '.bmp', '.tiff'],
    'music': ['.mp3', '.wav', '.flac', '.aac', '.ogg'],
    'video': ['.mp4', '.mov', '.avi', '.mkv', '.wmv'],
    'setup_files': ['.exe', '.msi', '.dmg', '.deb', '.rpm'],
    'compressed_files': ['.zip', '.rar', '.7z', '.tar', '.gz'],
    'other_files': ['.psd', '.ai', '.eps'],
}


TODAY_FOLDERS = {'documents': 'PDF', 'image': 'Image', 'music': 'Music', 'video': 'Video',
                 'setup_files': 'EXE', 'compressed_files': 'ZIP', 'other_files': 'Other'}


def today_defaults():
    """The default settings as the rule table found them, folders and all."""
    config = {name: list(extensions) for name, extensions in TODAY.items()}
    config.update({f'{name}_location': os.path.expanduser(f'~/Downloads/{folder}')
                   for name, folder in TODAY_FOLDERS.items()})
    return config


def test_the_old_defaults_are_the_ones_the_rule_table_found():
    assert get_default_config(old=True) == today_defaults()


BOTH_DEFAULTS = pytest.mark.parametrize('defaults', [today_defaults, get_default_config],
                                        ids=['frozen-defaults', 'current-defaults'])


HAND_PICKED = [
    # documents
    'report.pdf', 'Invoice-2024-03.PDF', 'résumé – Jane Doe.docx', 'letter.doc', 'notes.txt',
    'Q3 results.xlsx', 'deck final.pptx', 'export (1).csv', 'contract.v2.final.pdf', 'READ ME.TXT',
    'Tax Return 2023.pdf', 'boarding-pass.pdf', 'minutes_2024.10.03.docx', 'budget.XLSX',
    'slides (copy).pptx',
    # images
    'IMG_0042.JPG', 'photo (2).jpeg', 'Screenshot 2024-05-01 at 10.15.32.png', 'banner.webp',
    'logo.svg', 'scan.tiff', 'animation.gif', 'icon.bmp', 'wallpaper 4k.jpg', 'DSC00012.JPEG',
    'PXL_20240611_093012345.jpg', 'meme.GIF', 'diagram.final.png',
    # music and video
    'song - artist.mp3', 'voice memo.wav', 'album.flac', 'podcast episode 12.aac', 'track01.ogg',
    'movie.2019.1080p.mkv', 'Zoom_Recording.mp4', 'clip.MOV', 'old home video.avi', 'talk.wmv',
    'VID_20240101_000001.mp4',
    # programs and archives
    'setup-x64.exe', 'node-v18.17.0-x64.msi', 'python-3.12.1-amd64.exe', 'App.dmg',
    'tool_1.0_amd64.deb', 'pkg-2.3-1.x86_64.rpm', 'archive (1).zip', 'photos.rar', 'backup.7z',
    'source.tar', 'backup.tar.gz', 'logs.gz', 'release.tar.zip', 'firmware.v1.2.zip',
    # types the catch-all lists
    'design.psd', 'logo.ai', 'vector.eps', 'Mockup FINAL.PSD',
    # types no category lists
    'index.html', 'style.css', 'script.js', 'config.json', 'data.xml', 'book.epub', 'IMG_0001.HEIC',
    'clip.webm', 'mod.jar', 'font.ttf', 'disk.iso', 'model.onnx', 'data.parquet', 'notes.md',
    'paper.tex', 'thesis.bib', 'main.py', 'Main.java', 'sheet.ods', 'calendar.ics', 'contact.vcf',
    'archive.tgz', 'image.heif', 'track.m4a', 'doc.rtf', 'shortcut.lnk', 'page.url',
    'ubuntu.torrent', 'subs.srt', 'subs.vtt', 'raw.CR2', 'raw.NEF', 'sketch.blend', 'game.sav',
    'patch.diff', 'app.log', 'server.log.gz', 'dump.sql', 'key.pem', 'cert.crt', 'mail.eml',
    # with the defaults no category lists .log, so a rotated log still has no type
    'app.log.1', 'syslog.log.10',
    # no type at all
    'README', 'LICENSE', 'Makefile', 'Invoice No. 45', 'Dr. Who', 'v1.0', 'version 2.5',
    'build.2024', 'Untitled', 'meeting at 10. agenda', 'node-v18.17.0',
    'Mr. Smith goes to Washington',
    # dots, capitals and other scripts
    'file.name.with.many.dots.txt', 'MiXeD.JpEg', 'emoji 😀.png', '中文文件.docx', 'файл.xlsx',
    'trailing space .pdf', 'two..dots.zip', 'a.b', 'x.y.z', '.hidden.pdf', '...pdf', 'x.TAR',
    # an inner type never takes over
    'invoice.pdf.exe', 'invoice.pdf.xyz', 'photo.jpg.html', 'song.mp3.lnk', 'notes.txt.gz',
    # nor does '.tar' when what follows is no packer: a program, a shortcut, a signature
    'invoice.tar.scr', 'photos.tar.lnk', 'setup.tar.bat', 'linux-6.1.tar.sign', 'x.tar.sha256',
]
STEMS = ['report', 'IMG_2041', 'holiday photo', 'Invoice 2024-03', 'setup (1)', 'my.file',
         'Ünïcödé', 'CAPS', 'a', '2024-05-01 10.15.32']
TYPES = ([e for extensions in TODAY.values() for e in extensions]
         + ['.PDF', '.JPG', '.Mp3', '.ZIP', '.Exe', '.json', '.html', '.xyz', '.heic', '.md',
            '.epub', '.log', '.bak', '.old', '.webm', '.srt', '.ics'])
ORDINARY = list(dict.fromkeys(HAND_PICKED + [stem + ext for stem in STEMS for ext in TYPES]))

# With the default categories these go somewhere new, on purpose:
# name: (category now, its subfolder, how, category before, its subfolder)
DIFFERENT = {
    # '.tar' packed with something no default lists: an archive now, Other/<EXT> before
    'site.tar.zst': ('compressed_files', '', 'tar', CATCH_ALL, 'ZST'),
    'src.tar.xz': ('compressed_files', '', 'tar', CATCH_ALL, 'XZ'),
    'data.tar.bz2': ('compressed_files', '', 'tar', CATCH_ALL, 'BZ2'),
    'dump.tar.lz4': ('compressed_files', '', 'tar', CATCH_ALL, 'LZ4'),
    'web.tar.br': ('compressed_files', '', 'tar', CATCH_ALL, 'BR'),
    # a number after a listed type: with its type now, Other/UNKNOWN before
    'movie.7z.001': ('compressed_files', '', 'numbered', CATCH_ALL, UNKNOWN),
    'photos.zip.002': ('compressed_files', '', 'numbered', CATCH_ALL, UNKNOWN),
    'report.pdf.1': ('documents', '', 'numbered', CATCH_ALL, UNKNOWN),
    'holiday.JPG.2': ('image', '', 'numbered', CATCH_ALL, UNKNOWN),
    'song.mp3.3': ('music', '', 'numbered', CATCH_ALL, UNKNOWN),
    'backup.tar.gz.1': ('compressed_files', '', 'numbered', CATCH_ALL, UNKNOWN),
    'site.tar.zst.1': ('compressed_files', '', 'numbered', CATCH_ALL, UNKNOWN),
    'design.psd.1': (CATCH_ALL, 'PSD', 'numbered', CATCH_ALL, UNKNOWN),
    # a type named like a Windows device: the same category, its folder gets '_'
    'thesis.aux': (CATCH_ALL, 'AUX_', 'unlisted', CATCH_ALL, 'AUX'),
    'notes.con': (CATCH_ALL, 'CON_', 'unlisted', CATCH_ALL, 'CON'),
    'printer.prn': (CATCH_ALL, 'PRN_', 'unlisted', CATCH_ALL, 'PRN'),
    'x.nul': (CATCH_ALL, 'NUL_', 'unlisted', CATCH_ALL, 'NUL'),
    'a.com1': (CATCH_ALL, 'COM1_', 'unlisted', CATCH_ALL, 'COM1'),
    'b.LPT1': (CATCH_ALL, 'LPT1_', 'unlisted', CATCH_ALL, 'LPT1'),
    'c.com0': (CATCH_ALL, 'COM0_', 'unlisted', CATCH_ALL, 'COM0'),
    'd.lpt9': (CATCH_ALL, 'LPT9_', 'unlisted', CATCH_ALL, 'LPT9'),
    'e.com\u00b2': (CATCH_ALL, 'COM\u00b2_', 'unlisted', CATCH_ALL, 'COM\u00b2'),
    'f.lpt\u00b3': (CATCH_ALL, 'LPT\u00b3_', 'unlisted', CATCH_ALL, 'LPT\u00b3'),
    'g.conin$': (CATCH_ALL, 'CONIN$_', 'unlisted', CATCH_ALL, 'CONIN$'),
    # characters Windows refuses, in names that macOS and Linux allow: those become '_'
    'what.is?': (CATCH_ALL, 'IS_', 'unlisted', CATCH_ALL, 'IS?'),
    'pipe.a|b': (CATCH_ALL, 'A_B', 'unlisted', CATCH_ALL, 'A|B'),
    'star.x*': (CATCH_ALL, 'X_', 'unlisted', CATCH_ALL, 'X*'),
    'quote.a"b': (CATCH_ALL, 'A_B', 'unlisted', CATCH_ALL, 'A"B'),
    'angle.<b>': (CATCH_ALL, '_B_', 'unlisted', CATCH_ALL, '<B>'),
    'colon.a:b': (CATCH_ALL, 'A_B', 'unlisted', CATCH_ALL, 'A:B'),
    'tab.a\tb': (CATCH_ALL, 'A_B', 'unlisted', CATCH_ALL, 'A\tB'),
    'rlo.a\u202eb': (CATCH_ALL, 'A_B', 'unlisted', CATCH_ALL, 'A\u202eB'),
    'line.a\u2028b': (CATCH_ALL, 'A_B', 'unlisted', CATCH_ALL, 'A\u2028B'),
    # a space nobody sees at the end of the type: gone, so the folder is not a lookalike
    'odd.pdf\u00a0': (CATCH_ALL, 'PDF', 'unlisted', CATCH_ALL, 'PDF\u00a0'),
    # a type that Windows could take for the 8.3 short name of another folder
    'x.abcdef~1': (CATCH_ALL, 'ABCDEF_1', 'unlisted', CATCH_ALL, 'ABCDEF~1'),
    # a type spelled with separate accents, as macOS may store it: one composed folder now
    'trip' + DECOMPOSED: (CATCH_ALL, '\u00c9T\u00c9', 'unlisted',
                          CATCH_ALL, unicodedata.normalize('NFD', '\u00c9T\u00c9')),
    # a "type" too long to be one
    'v2.final-draft-for-the-review-meeting': (
        CATCH_ALL, 'FINAL-DRAFT-FOR-THE-REVIEW-MEETING'[:MAX_FOLDER_NAME], 'unlisted',
        CATCH_ALL, 'FINAL-DRAFT-FOR-THE-REVIEW-MEETING'),
}


def generated_names():
    """Thousands of names built from pieces that reach every rule, the same on every run."""
    rng = random.Random(1223)
    stems = ['report', 'a', '', ' ', 'my.file', 'IMG 1', 'x.tar', 'tar', 'Invoice No', 'v1', 'CON',
             '中文']
    pieces = ['.pdf', '.PDF', '.tar', '.gz', '.zst', '.xz', '.1', '.001', '.2024', '.\u00b2', '. 45',
              '. x', '.', '..', '.aux', '.con', '.com1', '.lpt\u00b2', '.a|b', '.q?', '.log', '.psd',
              '.exe', '.json', '.heic', '.7z', '.zip', '.tgz', '.tar.gz', '.é', '.ß', '.' + 'x' * 40,
              '.scr', '.lnk', '.sig', '.e\u0301', '.\u00c9t\u00e9', '.ab~1', '.pdf\u00a0']
    return [rng.choice(stems) + ''.join(rng.choice(pieces) for _ in range(rng.randint(0, 3)))
            for _ in range(5000)]


@BOTH_DEFAULTS
def test_ordinary_names_go_exactly_where_they_went_before(defaults):
    config = defaults()
    t = compile_rules(config)
    assert len(ORDINARY) >= 200
    moved = [(n, legacy_match(n, config), t.match(n)) for n in ORDINARY]
    assert [(n, old) for n, old, m in moved if (m.category, m.destination) != old] == []


@BOTH_DEFAULTS
def test_ordinary_names_count_as_unknown_exactly_as_before(defaults):
    config = defaults()
    known = legacy_known(config)
    _, unknown = split_unknown(ORDINARY, config)
    assert [n for n in ORDINARY if legacy_ext(n, known) not in known] == unknown


@pytest.mark.parametrize('name', sorted(DIFFERENT))
def test_names_that_now_go_somewhere_more_fitting_or_safer(name):
    config = today_defaults()
    category, sub, how, old_category, old_sub = DIFFERENT[name]
    m = compile_rules(config).match(name)
    assert (m.category, m.destination, m.how) == (category, where(config, category, sub), how)
    assert legacy_match(name, config) == (old_category, where(config, old_category, old_sub))


def composed_only(m, old):
    """True when the one change is that the folder's name is now composed (NFC)."""
    category, destination = old
    return (m.category == category and destination is not None
            and m.destination != destination
            and m.destination == unicodedata.normalize('NFC', destination))


@BOTH_DEFAULTS
def test_nothing_else_changed(defaults):
    """With the defaults a file goes somewhere new only through the new rules (a .tar packed
    with a packer no category lists, a number after a listed type), through a safer folder
    name, or because the folder's name is now composed."""
    config = defaults()
    t = compile_rules(config)
    wrong = []
    for name in ORDINARY + sorted(DIFFERENT) + generated_names():
        m = t.match(name)
        old = legacy_match(name, config)
        changed = (m.category, m.destination) != old
        if changed != (m.how in ('tar', 'numbered') or m.folder_renamed or composed_only(m, old)):
            wrong.append((ascii(name), m))
    assert wrong == []


def test_the_catch_all_folder_follows_scanner_file_ext():
    t = compile_rules(today_defaults())
    for name in ORDINARY + sorted(DIFFERENT) + generated_names():
        m = t.match(name)
        own = unicodedata.normalize('NFC', file_ext(name, t.suffixes))
        if m.how in ('extension', 'unlisted'):
            assert m.suffix == own != '', ascii(name)
        elif m.how == 'no_type':
            assert own == '', ascii(name)
        elif m.how == 'tar':
            assert os.path.splitext(name)[1].lower() in [p.lower() for p in PACKERS], ascii(name)


# --- Changes that need settings other than the defaults ---

def with_category(name, extensions):
    return {**today_defaults(), name: extensions, f'{name}_location': folder(name)}


def test_a_two_part_extension_now_beats_its_last_part():
    config = with_category('archives', ['.tar.gz'])
    assert legacy_match('backup.tar.gz', config)[0] == 'compressed_files'
    t = compile_rules(config)
    m = t.match('backup.tar.gz')
    assert (m.category, m.how) == ('archives', 'compound')
    assert t.match('logs.gz').category == 'compressed_files'


def test_rotated_logs_go_with_their_log_once_a_category_lists_log():
    config = with_category('logs', ['.log'])
    t = compile_rules(config)
    for name in ('app.log.1', 'syslog.log.10', 'APP.LOG.2'):
        assert legacy_match(name, config)[0] == CATCH_ALL
        assert (t.match(name).category, t.match(name).how) == ('logs', 'numbered')
    assert t.match('app.log').category == legacy_match('app.log', config)[0] == 'logs'
    assert t.match('app.log.1.gz').category == 'compressed_files'  # logrotate's packed copies


def test_a_category_now_wins_over_the_catch_all_for_a_type_both_list():
    config = with_category('design', ['.psd'])
    assert legacy_match('logo.psd', config)[0] == CATCH_ALL
    t = compile_rules(config)
    assert t.match('logo.psd').category == 'design'
    assert dict(t.overlaps) == {'.psd': ('design', CATCH_ALL)}


def test_extensions_saved_without_a_dot_or_with_spaces_now_match():
    config = settings(documents=['PDF', ' .Txt '], other_files=[])
    assert legacy_match('a.pdf', config)[0] == legacy_match('a.txt', config)[0] == CATCH_ALL
    t = compile_rules(config)
    assert t.match('a.pdf').category == t.match('a.txt').category == 'documents'


def test_a_catch_all_folder_saved_as_null_now_uses_its_default():
    # config.destination_problems lets null through because "organizer falls back to the
    # default". The organizer joined None instead, so every catch-all file failed to plan.
    config = {**today_defaults(), 'other_files_location': None}
    with pytest.raises(TypeError):
        legacy_match('data.xyz', config)
    m = compile_rules(config).match('data.xyz')
    assert m.destination == os.path.join(default_destination(CATCH_ALL), 'XYZ')


def test_a_saved_item_that_is_not_text_no_longer_breaks_matching():
    config = settings(documents=['.pdf'], compressed=[None, '.zip'], other_files=[])
    with pytest.raises(AttributeError):
        legacy_match('a.zip', config)
    assert compile_rules(config).match('a.zip').category == 'compressed'
