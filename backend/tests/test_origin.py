"""Where a download came from: the host the browser recorded, and nothing more.

Most tests are pure: text or bytes in, a host out. The rest read invented files in tmp_path.
Those that need a recorded source write it on their own file first. What the API gives, and
for which files, is in test_sync_and_origin_api.py.
"""
import os
import plistlib
import stat
import sys
from types import SimpleNamespace

import pytest

from core import origin
from core.origin import (
    download_hosts, download_origin, host_of, where_froms_hosts, zone_identifier_hosts,
)

ZONE = ("[ZoneTransfer]\r\nZoneId=3\r\n"
        "ReferrerUrl=https://www.example.org/downloads?session=secret\r\n"
        "HostUrl=https://user:pw@cdn.example.net:8443/files/report.pdf?token=secret\r\n")


def binary_plist(value):
    return plistlib.dumps(value, fmt=plistlib.FMT_BINARY)


# --- One address to one host ---

@pytest.mark.parametrize('address,host', [
    ('https://example.com/file.pdf', 'example.com'),
    ('https://www.example.com/', 'example.com'),
    ('HTTPS://WWW.Example.COM:8443/x', 'example.com'),
    ('https://user:secret@files.example.com:8443/a?token=abc#frag', 'files.example.com'),
    ('http://example.com./', 'example.com'),
    ('ftp://ftp.example.org/pub/a.iso', 'ftp.example.org'),
    ('https://www.com/', 'www.com'),              # 'www.' goes only when a name is left
    ('https://www2.example.com/', 'www2.example.com'),
    ('https://192.168.1.10:8080/a.zip', '192.168.1.10'),
    ('https://[2001:db8::1]:443/a.zip', '2001:db8::1'),
    ('https://b\u00fccher.example/a.pdf', 'xn--bcher-kva.example'),
    ('https://\u0430pple.com/', 'xn--pple-43d.com'),  # a Cyrillic 'a' is shown as what it is
    ('https://example\u3002com/', 'example.com'),
    ('blob:https://web.example.com/0f1e2d3c', 'web.example.com'),
    ('BLOB:HTTPS://X.EXAMPLE/1', 'x.example'),
    ('filesystem:https://app.example.com/temporary/a.txt', 'app.example.com'),
    ('https://example.com@evil.example/', 'evil.example'),
    ('https://evil.example\\@good.example/', 'evil.example'),  # browsers read '\' as '/'
    ('  https://example.com/  ', 'example.com'),
    ('https://example.com:/a', 'example.com'),    # an empty port is allowed
    ('https://example\u3002com\u3002/', 'example.com'),  # a trailing ideographic full stop
    ('https://.b\u00fccher.example/', 'xn--bcher-kva.example'),
])
def test_host_of_keeps_only_the_host(address, host):
    assert host_of(address) == host


@pytest.mark.parametrize('address', [
    '', '   ', 'about:internet', 'about:blank', 'file:///C:/Users/someone/archive.zip',
    'C:\\Users\\someone\\Downloads\\archive.zip', '/home/someone/Downloads/a.zip',
    'data:application/pdf;base64,JVBERi0=', 'blob:null/0f1e2d3c', 'mailto:someone@example.com',
    'message:%3Cid@example.com%3E', 'chrome-extension://abcdefghijklmnop/page.html',
    'javascript:alert(1)', '//example.com/a', 'example.com/a.pdf', 'https:///a', 'https://./',
    'https://exa mple.com/', 'https://[::1', 'https://%65xample.com/', 'https://a..example/',
    'https://[fe80::1%25eth0]/', 'https://\ufffdxample.com/',
    # No site a browser got it from.
    'file://fileserver/share/archive.zip', 'wss://example.com/socket',
    'blob:filesystem:https://x.example/a',  # a blob of a filesystem address has no site of its own
    'https://' + 'a' * 64 + '.example/', 'https://' + 'a.' * 130 + 'example/',  # past DNS limits
])
def test_host_of_refuses_what_is_not_a_web_address(address):
    assert host_of(address) is None


@pytest.mark.parametrize('address', [
    'https://user@s3cr3t:example.com/',  # the text before a port that is not a number
    'https://example.com:99999/', 'https://example.com:-1/', 'https://example.com:80a/',
])
def test_an_address_whose_port_is_not_a_number_has_no_host(address):
    # Browsers refuse these, and the "host" in the first one is really a password.
    assert host_of(address) is None


@pytest.mark.parametrize('address', [
    'https://stra\u00dfe.de/', 'https://fa\u00df.de/a.pdf', 'https://\u03c2.example/',
    'https://a\u200db.example/', 'https://a\u200cb.example/',
])
def test_names_that_python_and_browsers_convert_differently_have_no_host(address):
    # IDNA 2003 would give strasse.de, fass.de, xn--4xa.example and ab.example: other sites.
    assert host_of(address) is None


# --- Windows: the Zone.Identifier stream ---

def test_zone_identifier_gives_the_file_host_then_the_page_host():
    assert zone_identifier_hosts(ZONE) == ['cdn.example.net', 'example.org']


def test_zone_identifier_falls_back_to_the_page_when_the_file_address_is_no_site():
    for host_url in ('about:internet', '', 'file:///C:/Users/someone/a.zip'):
        text = (f"[ZoneTransfer]\nZoneId=3\nHostUrl={host_url}\n"
                "ReferrerUrl=https://example.org/list\n")
        assert zone_identifier_hosts(text) == ['example.org']


@pytest.mark.parametrize('text', [
    "",
    "[ZoneTransfer]\nZoneId=3\n",
    "[ZoneTransfer]\nZoneId=3\nHostUrl=\nReferrerUrl=   \n",
    "[ZoneTransfer]\nZoneId=3\nReferrerUrl=C:\\Users\\someone\\Downloads\\archive.zip\n",  # 7-Zip
    "[ZoneTransfer]\nZoneId=3\nHostUrl=about:internet\n",
    "[Other]\nHostUrl=https://example.com/\n",
    "\ufffd\ufffd not a stream at all",
])
def test_zone_identifier_without_a_site(text):
    assert zone_identifier_hosts(text) == []


def test_zone_identifier_keys_ignore_case_and_spaces():
    text = "[zonetransfer]\n  hosturl = https://Example.com/a \n"
    assert zone_identifier_hosts(text) == ['example.com']
    assert zone_identifier_hosts("HostUrl=https://example.com/\n") == ['example.com']  # no header


def test_zone_identifier_uses_the_first_value_of_a_key():
    text = "[ZoneTransfer]\nHostUrl=https://first.example/\nHostUrl=https://second.example/\n"
    assert zone_identifier_hosts(text) == ['first.example']


def test_one_host_recorded_twice_is_listed_once():
    text = "[ZoneTransfer]\nHostUrl=https://example.com/a\nReferrerUrl=https://www.example.com/\n"
    assert zone_identifier_hosts(text) == ['example.com']


@pytest.mark.parametrize('encoding', ['ascii', 'utf-8-sig', 'utf-16', 'utf-16-be'])
def test_the_stream_is_read_in_the_encodings_tools_write(encoding):
    data = ZONE.encode(encoding)
    if encoding == 'utf-16-be':
        data = b'\xfe\xff' + data
    assert zone_identifier_hosts(origin._stream_text(data)) == ['cdn.example.net', 'example.org']


def test_bad_bytes_in_the_stream_are_replaced_not_fatal():
    data = (b"[ZoneTransfer]\nReferrerUrl=https://example.org/\xff\xfe\n"
            b"HostUrl=https://\xe9xample.com/\n")
    assert zone_identifier_hosts(origin._stream_text(data)) == ['example.org']


def long_stream(host_url, encoding='ascii', cut_after='cdn.real'):
    """A stream whose long ReferrerUrl puts the size limit just after cut_after in HostUrl."""
    head = '[ZoneTransfer]\r\nZoneId=3\r\nReferrerUrl=https://page.example/?q='
    tail = f'\r\nHostUrl={host_url}\r\n'
    bom = len(''.encode(encoding))  # utf-16 starts with a byte order mark
    width = len('x'.encode(encoding)) - bom
    kept = tail[:tail.index(cut_after) + len(cut_after)]
    pad = 'x' * ((origin.MAX_STREAM_BYTES - bom) // width - len(head) - len(kept))
    data = (head + pad + tail).encode(encoding)
    assert data[:origin.MAX_STREAM_BYTES].decode(encoding, 'replace').endswith(cut_after)
    return data


@pytest.mark.parametrize('encoding', ['ascii', 'utf-16'])
def test_a_line_cut_by_the_size_limit_is_dropped(encoding):
    # Half of 'cdn.realsite.example' is 'cdn.real': another site. Only whole lines count.
    data = long_stream('https://cdn.realsite.example/file.zip', encoding)
    text = origin._stream_text(data[:origin.MAX_STREAM_BYTES + 1])
    assert 'cdn.real' not in text
    assert zone_identifier_hosts(text) == ['page.example']


def test_a_stream_that_ends_at_the_size_limit_keeps_its_last_line():
    text = '[ZoneTransfer]\r\nHostUrl=https://whole.example/'
    text += 'x' * (origin.MAX_STREAM_BYTES - len(text))
    assert len(text) == origin.MAX_STREAM_BYTES  # no line break at the end, and nothing cut
    assert zone_identifier_hosts(origin._stream_text(text.encode('ascii'))) == ['whole.example']


# --- macOS: kMDItemWhereFroms ---

def test_where_froms_gives_the_file_host_then_the_page_host():
    data = binary_plist(['https://dl.example.net/a.dmg?sig=secret',
                         'https://www.example.org/download'])
    assert where_froms_hosts(data) == ['dl.example.net', 'example.org']


def test_where_froms_with_one_address_or_odd_items():
    assert where_froms_hosts(binary_plist('https://example.com/a')) == ['example.com']
    data = binary_plist(['https://a.example/', 5, b'https://bytes.example/', 'https://b.example/'])
    assert where_froms_hosts(data) == ['a.example', 'b.example']


def test_where_froms_drops_what_mail_and_messages_store():
    data = binary_plist(['Someone <someone@example.com>', 'Re: the invoice',
                         'message:%3Cid@example.com%3E'])
    assert where_froms_hosts(data) == []


@pytest.mark.parametrize('data', [
    b'', b'bplist00', b'not a property list',
    plistlib.dumps(['https://example.com/'], fmt=plistlib.FMT_XML),  # Apple writes only binary
    binary_plist({'url': 'https://example.com/'}), binary_plist(42),
    binary_plist([['https://example.com/']]),
])
def test_where_froms_that_cannot_be_used(data):
    assert where_froms_hosts(data) == []


# --- Linux: user.xdg.origin.url and user.xdg.referrer.url ---

class FakeXattrs:
    """Stands in for os.getxattr. It can only read, as the real one."""

    def __init__(self, values):
        self.values = values
        self.calls = []

    def __call__(self, path, name, *, follow_symlinks=True):
        self.calls.append((path, name, follow_symlinks))
        if name not in self.values:
            raise OSError(61, 'No data available')
        return self.values[name]


def test_xdg_attributes_give_the_file_host_then_the_page_host():
    read = FakeXattrs({origin.XDG_ORIGIN_URL: b'https://dl.example.net/a.deb?token=secret',
                       origin.XDG_REFERRER_URL: b'https://www.example.org/'})
    assert origin._xdg_hosts('/home/someone/Downloads/a.deb', read) == [
        'dl.example.net', 'example.org']
    assert [follow for _, _, follow in read.calls] == [False, False]


def test_xdg_attributes_missing_or_broken():
    assert origin._xdg_hosts('/x', FakeXattrs({})) == []
    read = FakeXattrs({origin.XDG_REFERRER_URL: b'https://example.org/\xff\xfe'})
    assert origin._xdg_hosts('/x', read) == ['example.org']

    def unsupported(path, name, *, follow_symlinks=True):
        raise OSError(95, 'Operation not supported')
    assert origin._xdg_hosts('/x', unsupported) == []


# --- What may be read at all: decided from the attributes, before anything is opened ---

def entry(mode, attributes=0, flags=0, tag=0):
    return SimpleNamespace(st_mode=mode, st_file_attributes=attributes, st_flags=flags,
                           st_reparse_tag=tag)


REGULAR = stat.S_IFREG | 0o644


@pytest.mark.parametrize('st,readable', [
    (entry(REGULAR), True),
    (entry(REGULAR, attributes=0x20 | 0x80000 | 0x400), True),  # archive, pinned, a reparse point
    # A OneDrive file whose content is here: its cloud reparse tag stands for no other place.
    (entry(REGULAR, attributes=0x400, tag=0x9000601A), True),
    (entry(REGULAR, attributes=0x1000), False),    # offline
    (entry(REGULAR, attributes=0x40000), False),   # recall on open
    (entry(REGULAR, attributes=0x400000), False),  # recall on data access: OneDrive online-only
    (entry(REGULAR, flags=0x40000000), False),     # macOS: dataless, the content is in iCloud
    (entry(stat.S_IFDIR | 0o755), False),
    (entry(stat.S_IFLNK | 0o777), False),
    (entry(stat.S_IFCHR | 0o666), False),
    # A Windows link that reads as a regular file: its tag stands for another place.
    (entry(REGULAR, attributes=0x400, tag=0xA000000C), False),
])
def test_only_regular_files_whose_content_is_here_are_read(st, readable):
    assert origin._readable(st) is readable


def test_the_record_is_read_only_for_a_regular_file(tmp_path, monkeypatch):
    f = tmp_path / 'plain.pdf'
    f.write_bytes(b'%PDF-1.7')
    asked = []
    monkeypatch.setattr(origin, '_recorded_hosts',
                        lambda path, st: asked.append(path) or ['x.example'])
    monkeypatch.chdir(tmp_path)
    # A NUL would cut the name short in C (macOS reads through ctypes): the name of another file.
    for path in (str(tmp_path / 'gone.pdf'), str(tmp_path), str(f) + '\0tail', ''):
        assert download_hosts(path) == []
    assert asked == []
    assert download_hosts(str(f)) == ['x.example'] and asked == [str(f)]
    # A blank path is refused by name, even where looking it up would find the working folder.
    monkeypatch.setattr(os, 'lstat', lambda path: os.stat(f))
    assert download_hosts('') == [] and asked == [str(f)]


# --- Real files, on whatever system runs the tests ---

def test_a_file_without_a_recorded_source_has_none(tmp_path):
    f = tmp_path / 'plain.pdf'
    f.write_bytes(b'%PDF-1.7')
    assert download_origin(str(f)) is None and download_hosts(str(f)) == []


def test_a_missing_file_a_folder_or_a_strange_path_has_none(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)  # so a blank path could only ever reach tmp_path
    for path in (str(tmp_path / 'gone.pdf'), str(tmp_path), str(tmp_path / 'bad\0name.pdf'), ''):
        assert download_origin(path) is None


windows_only = pytest.mark.skipif(sys.platform != 'win32', reason="NTFS alternate data streams")


def write_zone(path, data):
    try:
        with open(f"{path}{origin.ZONE_IDENTIFIER}", 'wb') as stream:
            stream.write(data)
    except OSError:
        pytest.skip("this file system cannot hold a Zone.Identifier stream")


@windows_only
def test_windows_reads_the_stream_and_leaves_file_and_stream_as_they_were(tmp_path):
    f = tmp_path / 'report.pdf'
    f.write_bytes(b'%PDF-1.7')
    write_zone(f, ZONE.encode('ascii'))
    os.utime(f, (1_000_000_000, 1_000_000_000))
    assert download_origin(str(f)) == 'cdn.example.net'
    assert download_hosts(str(f)) == ['cdn.example.net', 'example.org']
    with open(f"{f}{origin.ZONE_IDENTIFIER}", 'rb') as stream:
        assert stream.read() == ZONE.encode('ascii')
    assert f.read_bytes() == b'%PDF-1.7' and f.stat().st_mtime == 1_000_000_000


@windows_only
def test_windows_opens_the_stream_for_reading_only(tmp_path, monkeypatch):
    f = tmp_path / 'setup.zip'
    f.write_bytes(b'PK')
    write_zone(f, ZONE.encode('ascii'))
    modes = []

    def spy(file, mode='r', *args, **kwargs):
        modes.append(mode)
        return open(file, mode, *args, **kwargs)
    monkeypatch.setattr(origin, 'open', spy, raising=False)
    other = tmp_path / 'other.zip'
    other.write_bytes(b'PK')  # no stream: opening it fails, still for reading only
    assert download_origin(str(f)) == 'cdn.example.net'
    assert download_origin(str(other)) is None
    assert download_origin(str(tmp_path / 'gone.zip')) is None  # not opened at all
    assert modes == ['rb', 'rb']


@windows_only
def test_windows_reads_at_most_8_kb_of_the_stream(tmp_path):
    early, late = tmp_path / 'early.pdf', tmp_path / 'late.pdf'
    padding = 'Note=' + 'x' * origin.MAX_STREAM_BYTES + '\r\n'
    for f, text in ((early, "[ZoneTransfer]\r\nHostUrl=https://early.example/\r\n" + padding),
                    (late, "[ZoneTransfer]\r\n" + padding + "HostUrl=https://late.example/\r\n")):
        f.write_bytes(b'x')
        write_zone(f, text.encode('ascii'))
    assert download_origin(str(early)) == 'early.example'
    assert download_origin(str(late)) is None


@windows_only
def test_windows_a_stream_cut_by_the_limit_never_gives_half_a_host(tmp_path):
    f = tmp_path / 'big.zip'
    f.write_bytes(b'PK')
    write_zone(f, long_stream('https://cdn.realsite.example/file.zip'))
    assert download_hosts(str(f)) == ['page.example']  # never 'cdn.real'


@windows_only
def test_windows_a_blank_path_never_reads_the_working_folder(tmp_path, monkeypatch):
    work = tmp_path / 'work'
    work.mkdir()
    write_zone(work, ZONE.encode('ascii'))  # NTFS folders can carry streams too
    with open(f"{work}{origin.ZONE_IDENTIFIER}", 'rb') as stream:
        assert stream.read() == ZONE.encode('ascii')  # so there is something to find
    monkeypatch.chdir(work)
    assert download_origin('') is None
    assert download_origin(str(work)) is None  # a folder is not a download


@windows_only
def test_windows_a_one_letter_name_is_never_read_on_a_drive_of_that_letter(tmp_path, monkeypatch):
    drive = os.path.splitdrive(str(tmp_path))[0]
    if len(drive) != 2:
        pytest.skip("the temporary folder is not on a drive letter")
    letter = drive[0].lower()
    # 'c' + ':Zone.Identifier' is the file Zone.Identifier in drive C's working folder.
    monkeypatch.chdir(tmp_path)
    (tmp_path / 'Zone.Identifier').write_bytes(
        b"[ZoneTransfer]\r\nHostUrl=https://wrong.example/\r\n")
    assert download_origin(letter) is None  # there is no file of that name
    (tmp_path / letter).write_bytes(b'x')
    write_zone(tmp_path / letter, ZONE.encode('ascii'))
    assert download_origin(letter) == 'cdn.example.net'


def set_attributes(path, attributes):
    import ctypes
    kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel32.GetFileAttributesW.argtypes = [ctypes.c_wchar_p]
    kernel32.GetFileAttributesW.restype = ctypes.c_uint32
    kernel32.SetFileAttributesW.argtypes = [ctypes.c_wchar_p, ctypes.c_uint32]
    kernel32.SetFileAttributesW.restype = ctypes.c_int
    current = kernel32.GetFileAttributesW(str(path))
    return bool(kernel32.SetFileAttributesW(str(path), current | attributes))


@windows_only
def test_windows_never_opens_a_file_whose_content_is_not_here(tmp_path, monkeypatch):
    f = tmp_path / 'report.pdf'
    f.write_bytes(b'%PDF-1.7')
    write_zone(f, ZONE.encode('ascii'))
    offline = 0x1000  # the one cloud attribute a program may set; it means the same thing here
    if not set_attributes(f, offline) or not os.stat(f).st_file_attributes & offline:
        pytest.skip("this file system cannot mark a file offline")
    modes = []

    def spy(file, mode='r', *args, **kwargs):
        modes.append(mode)
        return open(file, mode, *args, **kwargs)
    monkeypatch.setattr(origin, 'open', spy, raising=False)
    assert download_origin(str(f)) is None
    assert modes == []


@windows_only
def test_windows_a_stream_written_as_utf16(tmp_path):
    f = tmp_path / 'a.msi'
    f.write_bytes(b'x')
    write_zone(f, ZONE.encode('utf-16'))
    assert download_origin(str(f)) == 'cdn.example.net'


@windows_only
@pytest.mark.parametrize('odd', ['invoice.', 'invoice ', 'invoice:Zone.Identifier', 'com3'])
def test_windows_a_name_it_reads_as_another_is_never_looked_at(tmp_path, monkeypatch, odd):
    """To Windows 'invoice.' is 'invoice', and its record would be that file's."""
    f = tmp_path / 'invoice'
    f.write_bytes(b'%PDF-1.7')
    write_zone(f, ZONE.encode('ascii'))
    looked = []
    real_lstat = os.lstat
    monkeypatch.setattr(os, 'lstat', lambda path, *a, **k: looked.append(path) or real_lstat(
        path, *a, **k))
    assert download_hosts(os.path.join(str(tmp_path), odd)) == []
    assert looked == []
    assert download_origin(str(f)) == 'cdn.example.net' and len(looked) == 1


@windows_only
def test_windows_a_file_swapped_after_the_look_is_not_read(tmp_path, monkeypatch):
    """The stream opened must be the file's own. One with another number means a link took
    the file's place after the lstat, and the open followed it to another file."""
    f, other = tmp_path / 'report.pdf', tmp_path / 'other.pdf'
    for path in (f, other):
        path.write_bytes(b'%PDF-1.7')
        write_zone(path, ZONE.encode('ascii'))
    monkeypatch.setattr(os, 'fstat', lambda fd: os.stat(other))
    assert download_hosts(str(f)) == []


@windows_only
@pytest.mark.parametrize('then', ['moved', 'moved to another drive'])
def test_windows_an_open_stream_never_keeps_a_run_from_moving_the_file(
        tmp_path, monkeypatch, then):
    """The plan dialog asks where its files came from until the user presses Move, so a run
    may move a file while its record is open. A move within a drive renames the file, and one
    to another drive copies it and then removes it here. Either must work at that moment, or
    the run leaves the file where it is, "in use by another program"."""
    f = tmp_path / 'setup.zip'
    f.write_bytes(b'PK')
    write_zone(f, ZONE.encode('ascii'))
    moved = tmp_path / 'Archives' / 'setup.zip'
    moved.parent.mkdir()
    real = os.fstat
    done = []

    def while_open(fd):
        # The read calls this with the stream open. The run moves the file now.
        if sys._getframe(1).f_code.co_name == '_read_zone_identifier':
            if then == 'moved':
                os.rename(f, moved)
            else:
                moved.write_bytes(f.read_bytes())
                os.remove(f)
            done.append(then)
        return real(fd)
    monkeypatch.setattr(os, 'fstat', while_open)
    assert download_hosts(str(f)) == ['cdn.example.net', 'example.org']  # still read
    assert done == [then]
    assert not f.exists() and moved.read_bytes() == b'PK'


def test_a_file_that_is_a_link_is_never_read_through(tmp_path, monkeypatch):
    real = tmp_path / 'real.pdf'
    real.write_bytes(b'%PDF-1.7')
    if sys.platform == 'win32':
        write_zone(real, ZONE.encode('ascii'))
    link = tmp_path / 'link.pdf'
    try:
        os.symlink(real, link)
    except OSError:
        pytest.skip('this account may not create symlinks')
    asked = []
    monkeypatch.setattr(origin, '_recorded_hosts', lambda path, st: asked.append(path) or ['x'])
    assert download_hosts(str(link)) == [] and asked == []


@pytest.mark.skipif(not hasattr(os, 'setxattr'), reason="Linux extended attributes")
def test_linux_reads_the_xdg_attributes_and_leaves_them(tmp_path):
    f = tmp_path / 'a.deb'
    f.write_bytes(b'!<arch>')
    try:
        os.setxattr(f, origin.XDG_ORIGIN_URL, b'https://dl.example.net/a.deb?token=secret')
        os.setxattr(f, origin.XDG_REFERRER_URL, b'https://www.example.org/')
    except OSError:
        pytest.skip("this file system has no user extended attributes")
    assert download_origin(str(f)) == 'dl.example.net'
    assert download_hosts(str(f)) == ['dl.example.net', 'example.org']
    assert os.getxattr(f, origin.XDG_ORIGIN_URL) == b'https://dl.example.net/a.deb?token=secret'


@pytest.mark.skipif(sys.platform != 'darwin', reason="macOS extended attributes")
def test_macos_reads_where_froms_and_leaves_it(tmp_path):
    import ctypes
    import ctypes.util
    libc = ctypes.CDLL(ctypes.util.find_library('c') or 'libc.dylib', use_errno=True)
    libc.setxattr.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_char_p,
                              ctypes.c_size_t, ctypes.c_uint32, ctypes.c_int]
    libc.setxattr.restype = ctypes.c_int
    f = tmp_path / 'a.dmg'
    f.write_bytes(b'x')
    data = binary_plist(['https://dl.example.net/a.dmg?sig=secret', 'https://www.example.org/'])
    if libc.setxattr(os.fsencode(f), origin.WHERE_FROMS.encode(), data, len(data), 0, 0) != 0:
        pytest.skip("this file system has no extended attributes")
    assert download_origin(str(f)) == 'dl.example.net'
    assert download_hosts(str(f)) == ['dl.example.net', 'example.org']
    assert origin._read_xattr(str(f), origin.WHERE_FROMS) == data
    # C stops at a NUL, so this name would reach a.dmg's attribute without the check.
    assert origin._read_xattr(str(f) + '\0.other', origin.WHERE_FROMS) is None
