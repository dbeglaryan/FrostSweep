"""Recognise a file by its first bytes (E3).

Browsers save what a server sends under names such as 'download.php', 'invoice' or
'Invoice No. 45'. Such a name says nothing about the file, but the first bytes of most
binary formats do. Text formats carry no such mark, so they are never guessed.

Every check is strict: a head that is too short to be sure, or only nearly right, gives None.
Only organizer.ContentTypes asks this module for a file, and only for one whose name gives no
type a category lists.
"""

from __future__ import annotations

import os
import stat
import sys
import zlib
from collections.abc import Callable, Collection

from . import safety

HEAD_SIZE = 4096  # every check below looks only this far

# What the plan says about a file sorted by its content: 'looks like a PDF'.
KINDS = {
    '.pdf': 'a PDF',
    '.docx': 'a Word document',
    '.xlsx': 'an Excel workbook',
    '.pptx': 'a PowerPoint presentation',
    '.odt': 'an OpenDocument text document',
    '.ods': 'an OpenDocument spreadsheet',
    '.odp': 'an OpenDocument presentation',
    '.odg': 'an OpenDocument drawing',
    '.epub': 'an EPUB e-book',
    '.png': 'a PNG image',
    '.jpg': 'a JPEG image',
    '.gif': 'a GIF image',
    '.webp': 'a WebP image',
    '.bmp': 'a BMP image',
    '.tif': 'a TIFF image',
    '.heic': 'a HEIC photo',
    '.avif': 'an AVIF image',
    '.psd': 'a Photoshop file',
    '.mp3': 'an MP3 audio file',
    '.aac': 'an AAC audio file',
    '.m4a': 'an M4A audio file',
    '.flac': 'a FLAC audio file',
    '.ogg': 'an Ogg audio file',
    '.opus': 'an Opus audio file',
    '.wav': 'a WAV audio file',
    '.mp4': 'an MP4 video',
    '.mov': 'a QuickTime video',
    '.3gp': 'a 3GP video',
    '.mkv': 'an MKV video',
    '.webm': 'a WebM video',
    '.ogv': 'an Ogg video',
    '.avi': 'an AVI video',
    '.zip': 'a ZIP archive',
    '.7z': 'a 7z archive',
    '.rar': 'a RAR archive',
    '.tar': 'a tar archive',
    '.gz': 'a gzip compressed file',
    '.bz2': 'a bzip2 compressed file',
    '.xz': 'an xz compressed file',
    '.zst': 'a Zstandard compressed file',
    '.exe': 'a Windows program',
    '.msi': 'a Windows installer',
    '.otf': 'an OpenType font',
    '.ttf': 'a TrueType font',
    '.sqlite': 'an SQLite database',
}

TYPES = frozenset(KINDS)  # every extension sniff_head can return

# Other names of the same formats, so a category that lists '.tiff' or '.jpeg' still matches.
ALIASES: dict[str, tuple[str, ...]] = {
    '.jpg': ('.jpeg', '.jpe', '.jfif'),
    '.tif': ('.tiff',),
    '.heic': ('.heif',),
    '.mp4': ('.m4v',),
    '.mov': ('.qt',),
    '.ogg': ('.oga',),
    '.3gp': ('.3gpp',),
    '.sqlite': ('.sqlite3', '.db3'),
    '.zst': ('.zstd',),
}

# Formats that other formats are built on. 'app.apk' is a ZIP file, 'drawing.svgz' is gzip,
# 'deck.anki2' is SQLite, and 'song.m4a' from a video site or 'song.mka' is sound in a video
# container. A suffix of their own says more than the container does, so these types count
# only when the name has none, a server's, or another name of the same type.
CONTAINERS = frozenset({
    '.zip', '.7z', '.rar', '.tar', '.gz', '.bz2', '.xz', '.zst',
    '.mp4', '.mov', '.3gp', '.mkv', '.webm', '.sqlite',
})

# Suffixes a web server gives to whatever a script sends, so they say nothing either.
SERVER_SUFFIXES = frozenset({
    '.php', '.php3', '.php4', '.php5', '.phtml', '.asp', '.aspx', '.ashx', '.axd',
    '.jsp', '.jspx', '.do', '.action', '.cgi', '.pl', '.cfm',
})

_ALIAS_OF = {alias: ext for ext, aliases in ALIASES.items() for alias in aliases}

if sys.platform == 'win32':
    _READ_FLAGS = os.O_RDONLY | os.O_BINARY  # text mode would stop at the first 0x1A byte
else:
    # Refuse a link that took the file's place after lstat, never wait for a writer on a
    # pipe, and never become the owner of a terminal.
    _READ_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_NOCTTY

Check = Callable[[bytes], str | None]


# --- The public calls ---

def sniff_head(head: bytes) -> str | None:
    """The usual extension of the file these first bytes come from, such as '.pdf', or None.

    Bytes past HEAD_SIZE do not count, so the answer is the one sniff_file gives for the file.
    """
    # bytes() so a bytearray or memoryview works too: the tables below are keyed by bytes.
    head = bytes(head[:HEAD_SIZE])
    if not head:
        return None
    found = _tar(head)  # a tar file starts with a file name, which could look like anything
    if found:
        return found
    for check in _CHECKS.get(head[0], ()):
        found = check(head)
        if found:
            return found
    return None


def sniff_file(path: str, limit: int = HEAD_SIZE) -> str | None:
    """sniff_head of the first limit bytes of a regular file, and never more than HEAD_SIZE.
    Opens it read-only, writes nothing.

    Gives None without opening anything for a link, a folder, a device, an empty file, a name
    Windows would open as another file, and any file the scan leaves alone: reading a cloud-only
    file would download it. Any error gives None.
    """
    try:
        # Before any look at the disk. To Windows 'invoice.' and 'invoice ' are 'invoice', the
        # file beside it, 'a:b' is a hidden stream of 'a', and 'aux.pdf' or 'com3' a device, so
        # even an lstat would open a serial port. Linux, WSL and network drives make such
        # names; Explorer cannot. The scan and the plan leave them alone for the same reason.
        if limit <= 0 or safety.reserved_part(path):
            return None
        before = os.lstat(path)
        if not _may_read(path, before):
            return None
        fd = os.open(path, _READ_FLAGS)
        try:
            # Check the open file again before reading: another file may have taken the name
            # since the lstat, or this one may have gone cloud-only ('Free up space').
            after = os.fstat(fd)
            if not os.path.samestat(before, after) or not _may_read(path, after):
                return None
            # No more than the file holds, so a file shorter than the head takes one read, not
            # a second one that only finds its end: a plan may read thousands of such files.
            return sniff_head(_read(fd, min(limit, HEAD_SIZE, after.st_size)))
        finally:
            os.close(fd)
    except (OSError, ValueError):  # ValueError: a name no system takes, such as one with a NUL
        return None


def type_by_content(path: str, ext: str, known: Collection[str]) -> str | None:
    """The extension to sort a file by when its name does not decide, or None to keep its name.

    ext is the file's own extension as the rule table sees it, scanner.file_ext(path, known),
    which is the suffix of the table's match for a name no category takes. known holds every
    extension a category lists, in lower case (RuleTable.suffixes). The answer is always in
    known. A known ext is never second-guessed, and then the file is not even opened. A
    container type counts only when ext is empty, a server suffix, or another name of that
    same type.
    """
    ext = ext.lower()  # '.PDF' is the listed '.pdf', whoever forgot to lower it
    if ext in known or _is_piece(path):
        return None
    found = sniff_file(path)
    if found is None or _suffix_says_more(found, ext):
        return None
    return next((e for e in (found, *ALIASES.get(found, ())) if e in known), None)


def describe(ext: str) -> str:
    """Plain words for a type: describe('.pdf') is 'a PDF', so the plan says 'looks like a PDF'."""
    ext = ext.lower()
    name = ext.lstrip('.')
    return KINDS.get(_ALIAS_OF.get(ext, ext)) or (f"a .{name} file" if name else 'a file')


# --- Reading a file ---

def _may_read(path: str, st: os.stat_result) -> bool:
    return (stat.S_ISREG(st.st_mode) and st.st_size > 0
            and safety.file_skip_reason(os.path.basename(path), st, frozenset()) is None)


def _read(fd: int, limit: int) -> bytes:
    """Up to limit bytes. One read is usually enough, but the system may return fewer."""
    chunks: list[bytes] = []
    size = 0
    while size < limit:
        chunk = os.read(fd, limit - size)
        if not chunk:
            break
        chunks.append(chunk)
        size += len(chunk)
    return b''.join(chunks)


def _suffix_says_more(found: str, ext: str) -> bool:
    """A container type gives way to a suffix of the file's own, which says what is inside it:
    'app.apk' is a ZIP file. A server suffix says nothing, and 'movie.m4v' (HandBrake) is an
    MP4 file under another name of that same type."""
    return (found in CONTAINERS and ext not in ('', found, *ALIASES.get(found, ()))
            and ext not in SERVER_SUFFIXES)


def _is_piece(path: str) -> bool:
    """'movie.mkv.001' (7-Zip, HJSplit) or 'movie.mkv.01' ('split -d') is one piece of a file
    cut into parts. Only the first piece has a header, so sorting the pieces by content would
    send them to different folders. Three digits mark a piece, and so do two or more after a
    suffix of the file's own. 'report.pdf.1' (wget's second copy), 'Invoice No.45' and
    'scan.2024' are whole files.
    """
    stem, suffix = os.path.splitext(path)
    digits = suffix[1:]
    if not (digits.isdigit() and len(digits) >= 2):
        return False
    return len(digits) == 3 or os.path.splitext(stem)[1] not in ('', '.')


# --- Numbers in a head. Callers check the length first: a short slice gives a wrong number. ---

def _le(b: bytes, i: int, n: int) -> int:
    return int.from_bytes(b[i:i + n], 'little')


def _be(b: bytes, i: int, n: int) -> int:
    return int.from_bytes(b[i:i + n], 'big')


def _fourcc(b: bytes) -> bool:
    """Four printable characters, as the names of chunks, boxes and font tables are."""
    return len(b) == 4 and all(0x20 <= c <= 0x7E for c in b)


# --- Documents ---

def _pdf(head: bytes) -> str | None:
    # '%PDF-1.7' or '%PDF-2.0'. Readers allow junk before it, but junk is also how text starts.
    if head[:5] == b'%PDF-' and head[5:6].isdigit() and head[6:7] == b'.' and head[7:8].isdigit():
        return '.pdf'
    return None


def _sqlite(head: bytes) -> str | None:
    # The header text, a page size that is a power of two (1 means 65536), the format versions,
    # and payload fractions that are always 64, 32 and 32.
    if len(head) < 24 or head[:16] != b'SQLite format 3\x00':
        return None
    page = _be(head, 16, 2)
    if page != 1 and not (512 <= page <= 32768 and page & (page - 1) == 0):
        return None
    if head[18] in (1, 2) and head[19] in (1, 2) and head[21:24] == b'\x40\x20\x20':
        return '.sqlite'
    return None


# --- Images ---

def _png(head: bytes) -> str | None:
    # The signature, then the IHDR chunk, which must come first.
    return '.png' if head[:16] == b'\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR' else None


def _jpeg(head: bytes) -> str | None:
    # Start of image, then a marker that can open a file (a table, a frame header or an
    # APPn segment such as JFIF or Exif) and a segment length of at least 2.
    if len(head) < 6 or head[:3] != b'\xff\xd8\xff':
        return None
    marker = head[3]
    if not (0xC0 <= marker <= 0xCF or 0xDB <= marker <= 0xFE) or _be(head, 4, 2) < 2:
        return None
    return '.jpg'


def _gif_table(packed: int) -> int:
    """Size of the colour table that the packed byte of a GIF descriptor announces."""
    return 3 << ((packed & 7) + 1) if packed & 0x80 else 0


def _gif(head: bytes) -> str | None:
    """Header, screen descriptor and colour table, then the first block: an extension with a
    known label, or an image whose data starts with an LZW code size of 2 to 8. Text that
    merely starts with 'GIF89a' has neither, as those bytes are control characters."""
    if len(head) < 15 or head[:6] not in (b'GIF87a', b'GIF89a'):
        return None
    block = 13 + _gif_table(head[10])
    kind = head[block:block + 2]
    if kind[:1] == b'!':
        return '.gif' if kind[1:] in (b'\x01', b'\xf9', b'\xfe', b'\xff') else None
    if kind[:1] != b',' or len(head) <= block + 10:
        return None
    code = block + 10 + _gif_table(head[block + 9])
    return '.gif' if code < len(head) and 2 <= head[code] <= 8 else None


def _bmp(head: bytes) -> str | None:
    """'BM' starts plenty of text, so the bitmap header must make sense as well."""
    if len(head) < 30 or head[:2] != b'BM':
        return None
    info = _le(head, 14, 4)
    if info not in (12, 40, 52, 56, 64, 108, 124) or _le(head, 10, 4) < 14 + info:
        return None  # an unknown header, or pixels that start inside the headers
    at = 22 if info == 12 else 26  # the old OS/2 header has 16-bit sizes
    planes, bits = _le(head, at, 2), _le(head, at + 2, 2)
    return '.bmp' if planes == 1 and bits in (1, 2, 4, 8, 16, 24, 32) else None


def _tiff(head: bytes) -> str | None:
    # Byte order and 42, then the offset of the first directory, which follows the header.
    if len(head) < 8:
        return None
    if head[:4] == b'II*\x00':
        offset = _le(head, 4, 4)
    elif head[:4] == b'MM\x00*':
        offset = _be(head, 4, 4)
    else:
        return None
    return '.tif' if offset >= 8 else None


def _psd(head: bytes) -> str | None:
    # Version 1 (PSD) or 2 (PSB, the large format), six zero bytes, then sane channels,
    # depth and colour mode.
    if len(head) < 26 or head[:4] != b'8BPS' or _be(head, 4, 2) not in (1, 2) or any(head[6:12]):
        return None
    channels, depth, mode = _be(head, 12, 2), _be(head, 22, 2), _be(head, 24, 2)
    if 1 <= channels <= 56 and depth in (1, 8, 16, 32) and mode in (0, 1, 2, 3, 4, 7, 8, 9):
        return '.psd'
    return None


# --- Audio and video ---

# Major brands of the ISO base media file format. mif1 and msf1 mean any HEIF image; the
# compatible brands may say it is AVIF.
_BRANDS = {
    b'heic': '.heic', b'heix': '.heic', b'heim': '.heic', b'heis': '.heic',
    b'hevc': '.heic', b'hevx': '.heic', b'mif1': '.heic', b'msf1': '.heic',
    b'avif': '.avif', b'avis': '.avif',
    b'isom': '.mp4', b'iso2': '.mp4', b'mp41': '.mp4', b'mp42': '.mp4', b'avc1': '.mp4',
    b'dash': '.mp4', b'qt  ': '.mov', b'M4A ': '.m4a',
    # Apple's brands: iTunes and HandBrake videos, audiobooks, and songs bought from iTunes.
    b'M4V ': '.mp4', b'M4VH': '.mp4', b'M4VP': '.mp4', b'M4B ': '.m4a', b'M4P ': '.m4a',
}


def _iso_media(head: bytes) -> str | None:
    """The 'ftyp' box that opens MP4, MOV, M4A, 3GP, HEIC and AVIF files."""
    if len(head) < 16 or head[4:8] != b'ftyp':
        return None
    size = _be(head, 0, 4)
    if size < 16 or size % 4 or size > len(head):
        return None  # the whole box must be here: size, type, brand, version, brands
    major = head[8:12]
    if major in (b'mif1', b'msf1'):
        compatible = {head[i:i + 4] for i in range(16, size, 4)}
        if compatible & {b'avif', b'avis'}:
            return '.avif'
    return '.3gp' if major[:3] == b'3gp' else _BRANDS.get(major)


def _vint(head: bytes, i: int) -> tuple[int, int, int] | None:
    """EBML variable-length number at i: (raw, value without its length marker, end), or None."""
    if i >= len(head) or not head[i]:
        return None
    width = 9 - head[i].bit_length()
    end = i + width
    if end > len(head):
        return None
    raw = _be(head, i, width)
    return raw, raw & ((1 << 7 * width) - 1), end


_DOC_TYPE = 0x4282
_MATROSKA = {b'matroska': '.mkv', b'webm': '.webm'}


def _ebml(head: bytes) -> str | None:
    """Matroska and WebM: the DocType element of the EBML header names the format."""
    if head[:4] != b'\x1a\x45\xdf\xa3':
        return None
    header = _vint(head, 4)
    if header is None or header[1] == (1 << 7 * (header[2] - 4)) - 1:
        return None  # an unknown size is not allowed for this header
    pos, end = header[2], header[2] + header[1]
    if end > len(head):
        return None
    while pos < end:
        element = _vint(head, pos)
        if element is None or element[2] - pos > 4:
            return None  # IDs here are at most four bytes long
        size = _vint(head, element[2])
        if size is None or size[2] + size[1] > end:
            return None
        if element[0] == _DOC_TYPE:
            return _MATROSKA.get(head[size[2]:size[2] + size[1]].rstrip(b'\x00'))
        pos = size[2] + size[1]
    return None


def _ogg(head: bytes) -> str | None:
    """The first Ogg page: version 0, page 0 of a new stream, then the codec's first packet."""
    if len(head) < 28 or head[:4] != b'OggS' or head[4] != 0 or head[5] & 0xFB != 0x02:
        return None
    if head[18:22] != b'\x00\x00\x00\x00' or not head[26]:
        return None
    packet = head[27 + head[26]:35 + head[26]]
    if packet[:7] == b'\x01vorbis':
        return '.ogg'
    if packet == b'OpusHead':
        return '.opus'
    if packet[:7] == b'\x80theora':
        return '.ogv'
    return None  # Skeleton, Speex, FLAC in Ogg and others: not worth a guess


def _flac(head: bytes) -> str | None:
    # 'fLaC', then the STREAMINFO block, which is always first and 34 bytes long.
    if len(head) < 8 or head[:4] != b'fLaC':
        return None
    return '.flac' if not head[4] & 0x7F and head[5:8] == b'\x00\x00\x22' else None


def _riff(head: bytes) -> str | None:
    """WebP, WAV (also RF64, its form for files over 4 GB) and AVI. Other RIFF forms give None."""
    if len(head) < 16 or head[:4] not in (b'RIFF', b'RF64'):
        return None
    form, chunk = head[8:12], head[12:16]
    if form == b'WAVE':
        return '.wav' if _wave_format(head) else None
    if head[:4] != b'RIFF':
        return None
    if form == b'WEBP':
        return '.webp' if chunk in (b'VP8 ', b'VP8L', b'VP8X') else None
    if form == b'AVI ':
        return '.avi' if chunk == b'LIST' and head[20:24] == b'hdrl' else None
    return None


def _wave_format(head: bytes) -> bool:
    """Finds the 'fmt ' chunk by walking the chunks before it, such as bext, JUNK or ds64."""
    pos = 12
    while pos + 8 <= len(head):
        chunk, size = head[pos:pos + 4], _le(head, pos + 4, 4)
        if chunk == b'fmt ':
            return size >= 16  # PCM needs 16 bytes; other codecs add to them
        if not _fourcc(chunk):
            return False
        pos += 8 + size + (size & 1)  # chunks are padded to an even length
    return False


_MP3_KBPS = {
    3: (0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320),  # MPEG-1
    2: (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160),  # MPEG-2 and 2.5
}
_MP3_HZ = {3: (44100, 48000, 32000), 2: (22050, 24000, 16000), 0: (11025, 12000, 8000)}


def _mp3_frame(head: bytes, i: int) -> tuple[int, int, int] | None:
    """(version, rate index, length) of the MPEG Layer III frame header at i, or None."""
    if len(head) < i + 4 or head[i] != 0xFF or head[i + 1] & 0xE0 != 0xE0:
        return None
    version, layer = head[i + 1] >> 3 & 3, head[i + 1] >> 1 & 3
    bitrate, rate = head[i + 2] >> 4, head[i + 2] >> 2 & 3
    if version == 1 or layer != 1 or bitrate in (0, 15) or rate == 3 or head[i + 3] & 3 == 2:
        return None  # a reserved value, another layer, or a free bitrate
    bits = _MP3_KBPS[version or 2][bitrate] * 1000
    per_frame = 144 if version == 3 else 72  # MPEG-2 and 2.5 frames hold half the samples
    length = per_frame * bits // _MP3_HZ[version][rate] + (head[i + 2] >> 1 & 1)
    return version, rate, length


def _mp3(head: bytes) -> str | None:
    # One frame header is 11 bits of sync and a few fields, which random data matches too
    # often. Two in a row with the same version and rate do not.
    first = _mp3_frame(head, 0)
    if first is None:
        return None
    second = _mp3_frame(head, first[2])
    return '.mp3' if second is not None and second[:2] == first[:2] else None


def _adts(head: bytes, i: int) -> bool:
    # AAC frame header: 12 bits of sync, layer 0, a defined sample rate, 7 or more bytes.
    return (len(head) >= i + 7 and head[i] == 0xFF and head[i + 1] & 0xF6 == 0xF0
            and (head[i + 2] >> 2 & 0xF) < 13
            and ((head[i + 3] & 3) << 11 | head[i + 4] << 3 | head[i + 5] >> 5) >= 7)


def _id3(head: bytes) -> str | None:
    """An ID3v2 tag: MP3, unless FLAC or AAC audio follows it.

    A tag with cover art is often longer than the head. Then the audio cannot be seen, and
    MP3 is by far the most common audio behind such a tag.
    """
    if len(head) < 10 or head[:3] != b'ID3' or head[3] not in (2, 3, 4) or head[4] == 0xFF:
        return None
    flags = head[5]
    if flags & (0x3F, 0x1F, 0x0F)[head[3] - 2] or any(b & 0x80 for b in head[6:10]):
        return None  # an undefined flag, or a size that is not four 7-bit bytes
    end = 10 + (head[6] << 21 | head[7] << 14 | head[8] << 7 | head[9])
    if flags & 0x10:
        end += 10  # a version 4 tag with a footer
    if head[end:end + 4] == b'fLaC':
        return '.flac'
    return '.aac' if _adts(head, end) else '.mp3'


# --- Archives ---

_PACKAGES = {
    b'application/epub+zip': '.epub',
    b'application/vnd.oasis.opendocument.text': '.odt',
    b'application/vnd.oasis.opendocument.spreadsheet': '.ods',
    b'application/vnd.oasis.opendocument.presentation': '.odp',
    b'application/vnd.oasis.opendocument.graphics': '.odg',
}
_OFFICE = {b'word': '.docx', b'xl': '.xlsx', b'ppt': '.pptx'}
_OPC_PARTS = frozenset({b'[Content_Types].xml', b'_rels/.rels'})
_APP_PARTS = frozenset({b'AndroidManifest.xml'})
_INFLATE_LIMIT = 1 << 18  # the first entries of a document are small; more is not worth the time


def _zip(head: bytes) -> str | None:
    """ZIP, and the document formats built on it, told apart by their first entries."""
    entries = _zip_entries(head)
    if not entries:
        return None
    name, flags, method, size, start = entries[0]
    if name == b'mimetype':
        # EPUB and OpenDocument put their type first, uncompressed. Any other type is a
        # format of some program, not an archive.
        if method or flags & 0x08 or start + size > len(head):
            return None
        return _PACKAGES.get(head[start:start + size])
    names = {e[0] for e in entries}
    folders = {n.split(b'/', 1)[0] for n in names if b'/' in n}
    opc = bool(names & _OPC_PARTS) or b'docProps' in folders
    kinds = {_OFFICE[f] for f in folders if f in _OFFICE}
    if opc and len(kinds) == 1:
        return kinds.pop()
    if opc or kinds or b'META-INF' in folders or names & _APP_PARTS:
        return None  # an Office, Java or Android package the head does not name for certain
    return '.zip'


ZipEntry = tuple[bytes, int, int, int, int]


def _zip_entries(head: bytes) -> list[ZipEntry]:
    """(name, flags, method, compressed size, data start) of the first entries in the head.

    Walks from each header to the next and never searches, so a ZIP stored inside the first
    entry is not mistaken for the archive itself.
    """
    entries: list[ZipEntry] = []
    pos: int | None = 0
    while pos is not None and len(head) >= pos + 30 and head[pos:pos + 4] == b'PK\x03\x04':
        flags, method, size = _le(head, pos + 6, 2), _le(head, pos + 8, 2), _le(head, pos + 18, 4)
        name_end = pos + 30 + _le(head, pos + 26, 2)
        start = name_end + _le(head, pos + 28, 2)
        if name_end == pos + 30 or start > len(head):
            break
        entries.append((head[pos + 30:name_end], flags, method, size, start))
        pos = _next_entry(head, flags, method, size, start)
    return entries


def _next_entry(head: bytes, flags: int, method: int, size: int, start: int) -> int | None:
    """Where the next local header starts, or None when the head cannot say for certain."""
    if not flags & 0x08:
        return None if size == 0xFFFFFFFF else start + size  # ZIP64 keeps the size elsewhere
    if method != 8:
        return None
    # The sizes come after the data, so only inflating the data shows where it ends.
    stream = zlib.decompressobj(-15)
    try:
        stream.decompress(head[start:], _INFLATE_LIMIT)
    except zlib.error:
        return None
    if not stream.eof:
        return None
    end = len(head) - len(stream.unused_data)
    # The data descriptor: an optional signature, the CRC, then two sizes of 4 or 8 bytes.
    for skip in (16, 24) if head[end:end + 4] == b'PK\x07\x08' else (12, 20):
        if head[end + skip:end + skip + 4] == b'PK\x03\x04':
            return end + skip
    return None


def _7z(head: bytes) -> str | None:
    # Signature, version 0.x, then a start header guarded by its own CRC.
    if len(head) < 32 or head[:6] != b"7z\xbc\xaf\x27\x1c" or head[6] != 0:
        return None
    return '.7z' if zlib.crc32(head[12:32]) == _le(head, 8, 4) else None


def _rar(head: bytes) -> str | None:
    # RAR 1.5 to 4, and RAR 5. Every volume of a set starts like this.
    if head[:7] == b'Rar!\x1a\x07\x00' or head[:8] == b'Rar!\x1a\x07\x01\x00':
        return '.rar'
    return None


def _gzip(head: bytes) -> str | None:
    # Deflate is the only method, and the top three flag bits are reserved.
    if len(head) >= 10 and head[:3] == b'\x1f\x8b\x08' and not head[3] & 0xE0:
        return '.gz'
    return None


def _bzip2(head: bytes) -> str | None:
    # 'BZh', the block size 1 to 9, then the magic of a block or of the end of the stream.
    if len(head) >= 10 and head[:3] == b'BZh' and 0x31 <= head[3] <= 0x39:
        return '.bz2' if head[4:10] in (b'1AY&SY', b'\x17rE8P\x90') else None
    return None


def _xz(head: bytes) -> str | None:
    # Stream flags (a zero byte and the check type), guarded by their CRC.
    if len(head) < 12 or head[:6] != b'\xfd7zXZ\x00':
        return None
    if head[6] != 0 or head[7] not in (0, 1, 4, 10):
        return None  # reserved bits, or a check type that has no meaning
    return '.xz' if zlib.crc32(head[6:8]) == _le(head, 8, 4) else None


def _zstd(head: bytes) -> str | None:
    # Frame magic, then a frame header whose reserved bit is clear.
    if len(head) >= 6 and head[:4] == b'\x28\xb5\x2f\xfd' and not head[4] & 0x08:
        return '.zst'
    return None


def _tar(head: bytes) -> str | None:
    """'ustar' at 257 and a header whose checksum adds up. Old tar files without it give None."""
    if len(head) < 512 or head[257:262] != b'ustar':
        return None
    field = head[148:156].replace(b'\x00', b' ').strip()
    if not field or not all(0x30 <= c <= 0x37 for c in field):
        return None  # the checksum is octal digits
    # The checksum counts its own eight bytes as spaces.
    return '.tar' if int(field, 8) == sum(head[:148]) + 8 * 0x20 + sum(head[156:512]) else None


# --- Programs, installers and fonts ---

def _exe(head: bytes) -> str | None:
    """A Windows program: a PE image that is not a DLL and runs in a window or a console.

    DLLs, drivers and EFI files start with 'MZ' too, and they are not something to install.
    """
    if len(head) < 64 or head[:2] != b'MZ':
        return None
    pe = _le(head, 0x3C, 4)
    optional = pe + 24
    if pe < 64 or len(head) < optional + 70 or head[pe:pe + 4] != b'PE\x00\x00':
        return None
    if _le(head, pe + 20, 2) < 70 or _le(head, optional, 2) not in (0x10B, 0x20B):
        return None  # no room for the subsystem, or not a PE32 or PE32+ header
    if _le(head, pe + 22, 2) & 0x2002 != 0x0002:
        return None  # not marked as executable, or a DLL
    return '.exe' if _le(head, optional + 68, 2) in (2, 3) else None


_COMPOUND_FILE = b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1'
_MSI_CLASS = bytes.fromhex('84100c0000000000c000000000000046')  # {000C1084-...-000000000046}


def _msi(head: bytes) -> str | None:
    """MSI shares its container with .doc, .xls and .ppt. Only the class of the root entry says
    MSI, and it can be read only when the first directory sector lies inside the head."""
    if len(head) < 512 or head[:8] != _COMPOUND_FILE or head[28:30] != b'\xfe\xff':
        return None
    shift = _le(head, 30, 2)
    if (_le(head, 26, 2), shift) not in ((3, 9), (4, 12)):
        return None  # version 3 has 512-byte sectors, version 4 has 4096-byte ones
    root = (_le(head, 48, 4) + 1) << shift  # the header takes up the first sector
    entry = head[root:root + 128]
    if len(entry) < 128 or entry[66] != 5:
        return None  # not in the head, or not the root storage
    return '.msi' if entry[80:96] == _MSI_CLASS else None


_FONTS = {b'OTTO': '.otf', b'\x00\x01\x00\x00': '.ttf', b'true': '.ttf'}


def _font(head: bytes) -> str | None:
    """OpenType and TrueType. The three search fields follow from the table count, which rules
    out a chance match of the first four bytes."""
    ext = _FONTS.get(head[:4])
    if ext is None or len(head) < 16:
        return None
    tables = _be(head, 4, 2)
    if not 1 <= tables <= 100 or not _fourcc(head[12:16]):
        return None
    power = 1 << (tables.bit_length() - 1)
    expected = (16 * power, power.bit_length() - 1, 16 * (tables - power))
    return ext if (_be(head, 6, 2), _be(head, 8, 2), _be(head, 10, 2)) == expected else None


# Checks by first byte, so a call tries one or two of them instead of all.
_CHECKS: dict[int, tuple[Check, ...]] = {
    0x00: (_iso_media, _font),
    0x1A: (_ebml,),
    0x1F: (_gzip,),
    0x25: (_pdf,),  # %
    0x28: (_zstd,),
    0x37: (_7z,),  # 7
    0x38: (_psd,),  # 8
    0x42: (_bzip2, _bmp),  # B
    0x47: (_gif,),  # G
    0x49: (_id3, _tiff),  # I
    0x4D: (_exe, _tiff),  # M
    0x4F: (_ogg, _font),  # O
    0x50: (_zip,),  # P
    0x52: (_riff, _rar),  # R
    0x53: (_sqlite,),  # S
    0x66: (_flac,),  # f
    0x74: (_font,),  # t
    0x89: (_png,),
    0xD0: (_msi,),
    0xFD: (_xz,),
    0xFF: (_jpeg, _mp3),
}
