"""Where a download came from, as a host name, read from what the browser recorded.

Windows keeps the address in the file's Zone.Identifier stream, macOS in the
kMDItemWhereFroms attribute and Linux browsers in user.xdg.origin.url. These carry the system's
"this came from the internet" warning, so this module only reads them: it never writes, changes
or removes one.

A full address can carry private tokens (session ids, signed download links), so only the host
name ever leaves this module. Callers must not store even that in the journal, the export or a
log: it is part of the user's browsing history.
"""

from __future__ import annotations

import os
import plistlib
import re
import stat
import sys
from collections.abc import Callable, Iterable
from urllib.parse import urlsplit

from . import safety

ZONE_IDENTIFIER = ':Zone.Identifier'
WHERE_FROMS = 'com.apple.metadata:kMDItemWhereFroms'
XDG_ORIGIN_URL = 'user.xdg.origin.url'
XDG_REFERRER_URL = 'user.xdg.referrer.url'

MAX_STREAM_BYTES = 8 * 1024  # a real Zone.Identifier holds a few hundred bytes
MAX_ATTR_BYTES = 64 * 1024   # the most Linux allows; a real one is far smaller

_SCHEMES = frozenset({'http', 'https', 'ftp'})  # sites; not file:, about:, data: or mailto:
_WRAPPERS = ('blob:', 'filesystem:')              # the address inside names the site
_HOST = re.compile(r'[a-z0-9._:-]+')              # a name, an IPv4 or a bare IPv6 address
_MAX_HOST, _MAX_LABEL = 253, 63                    # the limits of DNS
# Python's codec follows IDNA 2003, which turns these into other letters ('straße' into
# 'strasse'). Browsers keep them, so the result would name a different site.
_IDNA_DEVIATIONS = frozenset('\u00df\u03c2\u200c\u200d')


def download_origin(path: str) -> str | None:
    """The host the file was downloaded from, or None when the system recorded none."""
    hosts = download_hosts(path)
    return hosts[0] if hosts else None


def download_hosts(path: str) -> list[str]:
    """Every host recorded for a download: the file's own first, then the page that linked it.

    Never raises: a file without a record, or with a broken one, simply has no hosts. path is
    the file itself, never read through a link. The folders on its way are the caller's to
    check, as a plan checks them.
    """
    # Before any look at the disk. A blank path would name the working folder's stream on
    # Windows, and to Windows 'invoice.' is 'invoice', whose record is another file's.
    if not path or safety.reserved_part(path):
        return []
    try:
        # Decided from the attributes before anything is opened. lstat also refuses a name
        # with a NUL in it, which ctypes on macOS would silently cut short at the NUL.
        st = os.lstat(path)
        if not _readable(st):
            return []
        return _recorded_hosts(path, st)
    except (OSError, ValueError):
        return []


def _readable(st: os.stat_result) -> bool:
    """A download is a regular file whose content is here. A cloud-only file must not be
    fetched for this, and a link or folder is not a download: Windows would follow a link and
    read another file's record."""
    return stat.S_ISREG(st.st_mode) and not safety.is_link(st) and not safety.is_cloud_only(st)


# --- Pure parsing: text and bytes in, hosts out ---

def host_of(address: str) -> str | None:
    """The site in a web address: lower case, without 'www.', port, user or password."""
    address = address.strip().replace('\\', '/')  # browsers read '\' as '/' in web addresses
    for wrapper in _WRAPPERS:
        if address[:len(wrapper)].lower() == wrapper:
            address = address[len(wrapper):]
            break
    try:
        parts = urlsplit(address)
        host = parts.hostname  # already without user, password and port, and in lower case
        # Reading the port raises ValueError when it is not a number. Then the text before it
        # is no host either: in 'https://user@secret:example.com/' it is 'secret', and browsers
        # refuse such an address.
        parts.port
    except ValueError:
        return None  # e.g. a broken IPv6 address, or a port that is not a number
    if parts.scheme not in _SCHEMES or not host:
        return None
    # Dots are trimmed again after the conversion, which turns a trailing '。' into '.'.
    host = _ascii(host.strip('.')).strip('.')
    if not _plausible(host):
        return None
    if host.startswith('www.') and '.' in host[4:]:
        host = host[4:]
    return host


def zone_identifier_hosts(text: str) -> list[str]:
    """Hosts in a Zone.Identifier stream: HostUrl (the file), then ReferrerUrl (the page)."""
    values: dict[str, str] = {}
    section = ''
    for line in text.splitlines():
        line = line.strip()
        if line.startswith('[') and line.endswith(']'):
            section = line[1:-1].strip().lower()
        elif '=' in line and section in ('', 'zonetransfer'):
            key, _, value = line.partition('=')
            values.setdefault(key.strip().lower(), value)
    return _hosts(values.get(name, '') for name in ('hosturl', 'referrerurl'))


def where_froms_hosts(data: bytes) -> list[str]:
    """Hosts in macOS's kMDItemWhereFroms: a binary property list of addresses, file first.

    Mail and Messages store a sender and a subject here too. Those are not web addresses, so
    they are dropped like everything else that is not one.
    """
    try:
        # Apple writes this attribute in the binary format only, so the XML parser is never used.
        value = plistlib.loads(data, fmt=plistlib.FMT_BINARY)
    except Exception:  # any program can write this attribute: a broken one is no origin
        return []
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list):
        return []
    return _hosts(v for v in value if isinstance(v, str))


def _hosts(addresses: Iterable[str]) -> list[str]:
    hosts: list[str] = []
    for address in addresses:
        host = host_of(address)
        if host and host not in hosts:
            hosts.append(host)
    return hosts


def _plausible(host: str) -> bool:
    """Shown in the plan as is, so it must look like a host: no spaces, no empty or long labels."""
    if not host or len(host) > _MAX_HOST or not _HOST.fullmatch(host):
        return False
    return ':' in host or all(0 < len(label) <= _MAX_LABEL for label in host.split('.'))


def _ascii(host: str) -> str:
    """Punycode for a name in another script, so a look-alike cannot pass for a known site."""
    if host.isascii():
        return host
    if not _IDNA_DEVIATIONS.isdisjoint(host):
        return ''
    try:
        return host.encode('idna').decode('ascii')
    except UnicodeError:
        return ''


def _stream_text(data: bytes) -> str:
    """Zone.Identifier is ANSI or UTF-8 text, and a few tools write UTF-16.

    data may hold one byte more than MAX_STREAM_BYTES, which only says the stream goes on. Then
    the line the limit cut is dropped: half an address can name another site ('cdn.real' from
    'cdn.realsite.example').
    """
    cut = len(data) > MAX_STREAM_BYTES
    data = data[:MAX_STREAM_BYTES]
    if data.startswith((b'\xff\xfe', b'\xfe\xff')):
        text = data.decode('utf-16', errors='replace')
    else:
        text = data.decode('utf-8-sig', errors='replace')
    if cut:
        text = text[:max(text.rfind('\n'), text.rfind('\r')) + 1]
    return text


def _xdg_hosts(path: str, getxattr: Callable[..., bytes]) -> list[str]:
    """Hosts in the attributes Linux browsers set. getxattr is os.getxattr or a test's stand-in."""
    addresses: list[str] = []
    for name in (XDG_ORIGIN_URL, XDG_REFERRER_URL):
        try:
            # The attributes of the entry itself, never of where a link there leads.
            raw = getxattr(path, name, follow_symlinks=False)
        except (OSError, ValueError):
            continue  # not set, or the file system has no user attributes
        if isinstance(raw, bytes):
            addresses.append(raw[:MAX_ATTR_BYTES].decode('utf-8', errors='replace'))
    return _hosts(addresses)


# --- Reading what the system recorded. Read-only on every platform. ---
# st is the file's own lstat, taken just before.

if sys.platform == 'win32':
    import ctypes
    import msvcrt
    from ctypes import wintypes

    _GENERIC_READ = 0x80000000
    # FILE_SHARE_READ, FILE_SHARE_WRITE and FILE_SHARE_DELETE: while the stream is open, others
    # may still do anything with the file. Python's own open leaves out the last one, and then
    # a run that moves or removes the file at that moment fails, "in use by another program".
    # The plan dialog asks for these records until the user presses Move, so that happens.
    _SHARE_ALL = 0x7
    _OPEN_EXISTING = 3
    _kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
    _CreateFileW = _kernel32.CreateFileW
    _CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p,
                             wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
    _CreateFileW.restype = wintypes.HANDLE
    _CloseHandle = _kernel32.CloseHandle
    _CloseHandle.argtypes = [wintypes.HANDLE]
    _CloseHandle.restype = wintypes.BOOL
    _INVALID_HANDLE = wintypes.HANDLE(-1).value

    def _open_shared(name: str, flags: int) -> int:
        """open()'s opener: name for reading only, shared with others for every use. flags,
        open()'s own, are not needed: the descriptor is a binary one for reading."""
        if '\0' in name:
            raise ValueError('embedded null character')  # C would read only up to it
        handle = _CreateFileW(name, _GENERIC_READ, _SHARE_ALL, None, _OPEN_EXISTING, 0, None)
        if handle is None or handle == _INVALID_HANDLE:
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            return msvcrt.open_osfhandle(handle, os.O_RDONLY)
        except BaseException:
            _CloseHandle(handle)  # the descriptor would have closed it
            raise

    def _recorded_hosts(path: str, st: os.stat_result) -> list[str]:
        return zone_identifier_hosts(_stream_text(_read_zone_identifier(path, st)))

    def _read_zone_identifier(path: str, st: os.stat_result) -> bytes:
        """The start of the stream, or b'' when there is none (most files, FAT drives, shares)."""
        # Made absolute first: a one-letter name such as 'c' would otherwise give
        # 'c:Zone.Identifier', a file of that name in drive C's working folder.
        try:
            with open(os.path.abspath(path) + ZONE_IDENTIFIER, 'rb', opener=_open_shared) as f:
                # A stream has the number of its file. Another number means that a link took
                # the file's place since the lstat, and the open followed it to another file.
                if not os.path.samestat(st, os.fstat(f.fileno())):
                    return b''
                return f.read(MAX_STREAM_BYTES + 1)
        except (OSError, ValueError):
            return b''

elif sys.platform == 'darwin':
    import ctypes
    import ctypes.util
    import functools

    _XATTR_NOFOLLOW = 0x0001  # sys/xattr.h: read the entry itself, never a link's target

    def _recorded_hosts(path: str, st: os.stat_result) -> list[str]:
        data = _read_xattr(path, WHERE_FROMS)
        return where_froms_hosts(data) if data else []

    @functools.lru_cache(maxsize=None)
    def _libc_getxattr() -> Callable[..., int] | None:
        try:
            libc = ctypes.CDLL(ctypes.util.find_library('c') or 'libc.dylib', use_errno=True)
            getxattr = libc.getxattr
        except (OSError, AttributeError):
            return None
        # ssize_t getxattr(const char *path, const char *name, void *value, size_t size,
        #                  u_int32_t position, int options)
        getxattr.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_void_p,
                             ctypes.c_size_t, ctypes.c_uint32, ctypes.c_int]
        getxattr.restype = ctypes.c_ssize_t
        return getxattr

    def _read_xattr(path: str, name: str) -> bytes | None:
        """One extended attribute, or None when it is missing, unreadable or implausibly big."""
        getxattr = _libc_getxattr()
        if getxattr is None:
            return None
        try:
            c_path, c_name = os.fsencode(path), name.encode()
            if b'\0' in c_path:
                return None  # C would read only up to the NUL: another file's attribute
            size = getxattr(c_path, c_name, None, 0, 0, _XATTR_NOFOLLOW)  # only asks the size
            if size <= 0 or size > MAX_ATTR_BYTES:
                return None
            buf = ctypes.create_string_buffer(size)
            got = getxattr(c_path, c_name, buf, size, 0, _XATTR_NOFOLLOW)
        except ctypes.ArgumentError:
            return None
        return buf.raw[:got] if 0 < got <= size else None  # it may have changed in between

else:
    def _recorded_hosts(path: str, st: os.stat_result) -> list[str]:
        getxattr = getattr(os, 'getxattr', None)  # Linux has it; other systems may not
        return _xdg_hosts(path, getxattr) if getxattr else []
