"""E3: recognise a file by its first bytes.

Every head here is made up in the test, some of them by the standard library's own writers.
Files exist only under tmp_path.
"""
import bz2
import gzip
import inspect
import io
import lzma
import os
import random
import sqlite3
import stat
import struct
import tarfile
import time
import wave
import zipfile
import zlib
from types import SimpleNamespace

import pytest

from core import organizer, safety, sniff
from core.config import get_default_config
from core.organizer import ContentTypes
from core.rules import compile_rules
from core.scanner import file_ext
from core.sniff import sniff_file, sniff_head, type_by_content

WINDOWS = os.name == 'nt'
windows_only = pytest.mark.skipif(not WINDOWS, reason="Windows file attributes")


# --- Heads, built the way each format lays out its first bytes ---

def pdf(version=b'1.7'):
    return b'%PDF-' + version + b'\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<< /Type /Catalog >>\nendobj\n'


def png():
    ihdr = b'IHDR' + struct.pack('>IIBBBBB', 640, 480, 8, 6, 0, 0, 0)
    return (b'\x89PNG\r\n\x1a\n' + struct.pack('>I', 13) + ihdr + struct.pack('>I', zlib.crc32(ihdr))
            + b'\x00\x00\x00\x00IEND\xaeB`\x82')


def jpeg(marker=0xE0, payload=b'JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00'):
    segment = b'\xff' + bytes([marker]) + struct.pack('>H', len(payload) + 2) + payload
    return b'\xff\xd8' + segment + b'\xff\xdb\x00\x43\x00' + bytes(64)


def gif_image(code_size=2, local_table=False):
    descriptor = b',' + struct.pack('<HHHHB', 0, 0, 2, 2, 0x80 if local_table else 0)
    return descriptor + (bytes(6) if local_table else b'') + bytes([code_size]) + b'\x02\x4c\x01\x00'


def gif(version=b'89a', table=True, image_first=False):
    screen = struct.pack('<HHBBB', 2, 2, 0xF7 if table else 0x00, 0, 0)  # 256 colours
    colours = bytes(3 * 256) if table else b''
    control = b'' if image_first else b'!\xf9\x04\x00\x00\x00\x00\x00'
    return b'GIF' + version + screen + colours + control + gif_image(local_table=image_first) + b';'


def bmp(info=40, bits=24):
    if info == 12:  # the old OS/2 header
        dib = struct.pack('<IHHHH', 12, 4, 4, 1, bits)
    else:
        dib = struct.pack('<IiiHHIIiiII', info, 4, 4, 1, bits, 0, 48, 2835, 2835, 0, 0)
        dib += bytes(info - 40)
    offset = 14 + len(dib)
    return b'BM' + struct.pack('<IHHI', offset + 48, 0, 0, offset) + dib + bytes(48)


def tiff(order=b'II'):
    if order == b'II':
        return b'II*\x00' + struct.pack('<IH', 8, 1) + struct.pack('<HHII', 256, 4, 1, 64) + bytes(8)
    return b'MM\x00*' + struct.pack('>IH', 8, 1) + struct.pack('>HHII', 256, 4, 1, 64) + bytes(8)


def psd(version=1, channels=3, depth=8, mode=3):
    return (b'8BPS' + struct.pack('>H', version) + bytes(6)
            + struct.pack('>HIIHH', channels, 600, 800, depth, mode) + bytes(32))


def ftyp(major, *compatible):
    box = b'ftyp' + major + b'\x00\x00\x02\x00' + b''.join(compatible)
    after = b'\x00\x00\x00\x08free' + b'\x00\x00\x00\x10mdat' + bytes(8)
    return struct.pack('>I', len(box) + 4) + box + after


def ebml_element(element_id, payload):
    return element_id + bytes([0x80 | len(payload)]) + payload


def ebml_header(doc_type=b'webm'):
    """The elements inside the EBML header, without its own ID and size."""
    return b''.join([
        ebml_element(b'\x42\x86', b'\x01'),  # EBMLVersion
        ebml_element(b'\x42\xf7', b'\x01'),  # EBMLReadVersion
        ebml_element(b'\x42\xf2', b'\x04'),  # EBMLMaxIDLength
        ebml_element(b'\x42\xf3', b'\x08'),  # EBMLMaxSizeLength
        ebml_element(b'\x42\x82', doc_type),
        ebml_element(b'\x42\x87', b'\x04'),  # DocTypeVersion
        ebml_element(b'\x42\x85', b'\x02'),  # DocTypeReadVersion
    ])


SEGMENT = b'\x18\x53\x80\x67\x01\xff\xff\xff\xff\xff\xff\xff'  # a Segment of unknown size
EBML_ID = b'\x1a\x45\xdf\xa3'
WEBM_HEADER = ebml_header()


def ebml(doc_type=b'webm'):
    return ebml_element(EBML_ID, ebml_header(doc_type)) + SEGMENT + bytes(32)


VORBIS = b'\x01vorbis' + struct.pack('<IBIiiiB', 0, 2, 44100, 0, 128000, 0, 0xB8) + b'\x01'
OPUS = b'OpusHead' + struct.pack('<BBHIhB', 1, 2, 312, 48000, 0, 0)
THEORA = b'\x80theora' + bytes(35)


def ogg(packet, flags=0x02, page=0, version=0):
    return (b'OggS' + bytes([version, flags]) + bytes(8) + struct.pack('<II', 0x1234, page)
            + bytes(4) + bytes([1, len(packet)]) + packet)


def flac():
    return b'fLaC' + b'\x80\x00\x00\x22' + bytes(34) + b'\xff\xf8\x69\x08' + bytes(16)


def chunk(name, body):
    return name + struct.pack('<I', len(body)) + body + b'\x00' * (len(body) % 2)


def riff(form, *chunks, magic=b'RIFF', size=None):
    body = form + b''.join(chunks)
    return magic + struct.pack('<I', len(body) if size is None else size) + body


def wav(*before, magic=b'RIFF', extra=0):
    """extra: bytes a codec adds to the 16 of PCM, such as 14 for MP3 or 34 for MS ADPCM."""
    fmt = chunk(b'fmt ', struct.pack('<HHIIHH', 1, 2, 44100, 176400, 4, 16) + bytes(extra))
    return riff(b'WAVE', *before, fmt, chunk(b'data', bytes(64)), magic=magic,
                size=0xFFFFFFFF if magic == b'RF64' else None)


def wave_module():
    """A WAV file as the standard library writes it."""
    out = io.BytesIO()
    with wave.open(out, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(8000)
        w.writeframes(bytes(1600))
    return out.getvalue()


def mp3_frames(header=b'\xff\xfb\x90\x64', length=417, count=3):
    """Frames of MPEG Layer III audio. The default is MPEG-1, 128 kbit/s, 44.1 kHz."""
    return (header + bytes(length - 4)) * count


def adts(length=64):
    """One AAC frame header: MPEG-4 AAC LC, 44.1 kHz, stereo."""
    head = bytes([0xFF, 0xF1, 0x50, 0x80 | length >> 11 & 3, length >> 3 & 0xFF,
                  (length & 7) << 5 | 0x1F, 0xFC])
    return head + bytes(max(length - 7, 0))  # a length under 7 is a damaged header


def id3(size=64, version=3, flags=0):
    syncsafe = bytes([size >> 21 & 0x7F, size >> 14 & 0x7F, size >> 7 & 0x7F, size & 0x7F])
    frame = b'TIT2' + struct.pack('>I', 5) + b'\x00\x00' + b'\x00Song'
    return b'ID3' + bytes([version, 0, flags]) + syncsafe + frame + bytes(size - len(frame))


class Unseekable:
    """A stream zipfile cannot seek in. Then it writes the sizes after each entry, as
    streaming writers such as Java's ZipOutputStream and PHP's ZipStream do."""

    def __init__(self, out):
        self.out = out

    def write(self, data):
        return self.out.write(data)

    def flush(self):
        pass


def make_zip(*entries, stream=False):
    """entries: (name, data) for deflated entries, (name, data, method) for others."""
    out = io.BytesIO()
    with zipfile.ZipFile(Unseekable(out) if stream else out, 'w') as z:
        for name, data, *method in entries:
            info = zipfile.ZipInfo(name, date_time=(2026, 12, 23, 10, 0, 0))
            z.writestr(info, data, compress_type=method[0] if method else zipfile.ZIP_DEFLATED)
    return out.getvalue()


def package(mimetype, method=zipfile.ZIP_STORED):
    return make_zip(('mimetype', mimetype, method), ('META-INF/container.xml', b'<container/>' * 20))


def local_header(name, data, flags=0, method=0):
    """One ZIP entry written by hand, with its sizes in the header whatever the flags say."""
    return (b'PK\x03\x04' + struct.pack('<HHHHHIIIHH', 20, flags, method, 0, 0, zlib.crc32(data),
                                        len(data), len(data), len(name), 0) + name + data)


CONTENT_TYPES = (
    b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    b'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    b'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    b'<Default Extension="xml" ContentType="application/xml"/>'
    b'<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-'
    b'officedocument.wordprocessingml.document.main+xml"/></Types>')
RELS = (b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        b'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/'
        b'relationships/officeDocument" Target="word/document.xml"/></Relationships>')
PART = b'<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>'


def office(part='word/document.xml', order='microsoft', stream=False):
    """A Word, Excel or PowerPoint file, with its entries in the order a known writer uses."""
    if order == 'microsoft':
        entries = [('[Content_Types].xml', CONTENT_TYPES), ('_rels/.rels', RELS), (part, PART)]
    elif order == 'libreoffice':
        entries = [('_rels/.rels', RELS), ('docProps/core.xml', PART), (part, PART),
                   ('[Content_Types].xml', CONTENT_TYPES)]
    else:  # properties first and the content types last
        entries = [('docProps/app.xml', PART), ('docProps/core.xml', PART), (part, PART),
                   ('[Content_Types].xml', CONTENT_TYPES)]
    return make_zip(*entries, stream=stream)


def plain_zip(stream=False):
    return make_zip(('photos/beach.txt', b'sand ' * 100), ('readme.txt', b'hello ' * 50), stream=stream)


def seven_zip(major=0):
    start = struct.pack('<QQI', 1234, 56, 0xDEADBEEF)  # next header offset, size and CRC
    return b"7z\xbc\xaf\x27\x1c" + bytes([major, 4]) + struct.pack('<I', zlib.crc32(start)) + start + bytes(64)


RAR4 = b'Rar!\x1a\x07\x00' + b'\xcf\x90\x73\x00\x00\x0d\x00' + bytes(6)
RAR5 = b'Rar!\x1a\x07\x01\x00' + b'\x33\x92\xb5\xe5\x0a\x01\x05\x06\x00\x05\x01\x01\x80\x80\x00'
ZSTD = b'\x28\xb5\x2f\xfd\x20\x05\x29\x00\x00hello'  # one raw block holding 'hello'


def tar(fmt=tarfile.USTAR_FORMAT, name='notes.txt', **options):
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode='w', format=fmt, **options) as t:
        info = tarfile.TarInfo(name)
        info.size, info.mtime = 6, 0
        t.addfile(info, io.BytesIO(b'hello\n'))
    return out.getvalue()


def pe(subsystem=3, characteristics=0x0022, magic=0x20B, at=0x80, optional_size=0xF0):
    """A Windows program: the MZ header, a DOS stub, then the PE headers at 'at'."""
    dos = bytearray(at)
    dos[0:2] = b'MZ'
    dos[0x3C:0x40] = struct.pack('<I', at)
    stub = b'This program cannot be run in DOS mode.\r\r\n$'
    dos[0x4E:0x4E + len(stub)] = stub
    coff = struct.pack('<HHIIIHH', 0x8664, 3, 0, 0, 0, optional_size, characteristics)
    # The subsystem goes where it would be even when the optional header is too short to hold
    # it, so only the size field can tell such a header apart.
    optional = bytearray(max(optional_size, 70))
    optional[0:2] = struct.pack('<H', magic)
    optional[68:70] = struct.pack('<H', subsystem)
    return bytes(dos) + b'PE\x00\x00' + coff + bytes(optional) + bytes(200)


MSI_CLASS = bytes.fromhex('84100c0000000000c000000000000046')  # {000C1084-0000-0000-C000-000000000046}
WORD_CLASS = bytes.fromhex('0609020000000000c000000000000046')  # {00020906-0000-0000-C000-000000000046}


def compound(class_id=MSI_CLASS, directory=1, version=3, kind=5):
    """A compound file with its root entry in sector 'directory'. kind 5 is the root storage."""
    shift = 9 if version == 3 else 12
    header = bytearray(512)
    header[0:8] = b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1'
    header[24:34] = struct.pack('<HH', 0x3E, version) + b'\xfe\xff' + struct.pack('<HH', shift, 6)
    header[44:52] = struct.pack('<II', 1, directory)  # one FAT sector, then the directory
    header[56:64] = struct.pack('<II', 4096, 0xFFFFFFFE)
    header[68:72] = struct.pack('<I', 0xFFFFFFFE)
    header[76:512] = struct.pack('<I', 0) + b'\xff' * 432
    root = bytearray(128)
    name = 'Root Entry'.encode('utf-16-le') + b'\x00\x00'
    root[0:len(name)] = name
    root[64:68] = struct.pack('<HBB', len(name), kind, 1)
    root[68:80] = b'\xff' * 12
    root[80:96] = class_id
    sectors = bytearray((directory + 1) << shift)
    sectors[directory << shift:(directory << shift) + 128] = root
    return bytes(header) + bytes((1 << shift) - 512) + bytes(sectors)


def sfnt(tag, tables, search, selector, shift, first=b'CFF '):
    return tag + struct.pack('>HHHH', tables, search, selector, shift) + first + bytes(12 * 16)


def sqlite_header(page=4096, read=1, fractions=b'\x40\x20\x20'):
    return b'SQLite format 3\x00' + struct.pack('>HBBB', page, 1, read, 0) + fractions + bytes(76)


SAMPLES = [
    ('pdf 1.7', '.pdf', pdf()),
    ('pdf 2.0', '.pdf', pdf(b'2.0')),
    ('png', '.png', png()),
    ('jpeg jfif', '.jpg', jpeg()),
    ('jpeg exif', '.jpg', jpeg(0xE1, b'Exif\x00\x00MM\x00*' + bytes(20))),
    ('jpeg tables first', '.jpg', jpeg(0xDB, bytes(65))),
    ('gif 89a', '.gif', gif()),
    ('gif 87a without a colour table', '.gif', gif(b'87a', table=False)),
    ('gif with an image first', '.gif', gif(image_first=True)),
    ('bmp', '.bmp', bmp()),
    ('bmp os/2', '.bmp', bmp(12, 8)),
    ('bmp v5', '.bmp', bmp(124, 32)),
    ('tiff intel', '.tif', tiff()),
    ('tiff motorola', '.tif', tiff(b'MM')),
    ('psd', '.psd', psd()),
    ('psb', '.psd', psd(version=2, depth=16)),
    ('heic', '.heic', ftyp(b'heic', b'mif1', b'heic')),
    ('heif image', '.heic', ftyp(b'mif1', b'mif1', b'heic')),
    ('avif', '.avif', ftyp(b'avif', b'avif', b'mif1', b'miaf')),
    ('avif as mif1', '.avif', ftyp(b'mif1', b'mif1', b'avif', b'miaf')),
    ('mp4', '.mp4', ftyp(b'isom', b'isom', b'iso2', b'avc1', b'mp41')),
    ('mp4 v2', '.mp4', ftyp(b'mp42', b'mp42', b'isom')),
    ('dash', '.mp4', ftyp(b'dash', b'iso6', b'avc1')),
    ('mov', '.mov', ftyp(b'qt  ', b'qt  ')),
    ('m4a', '.m4a', ftyp(b'M4A ', b'M4A ', b'mp42', b'isom')),
    ('itunes video', '.mp4', ftyp(b'M4V ', b'M4V ', b'mp42', b'isom')),
    ('audiobook', '.m4a', ftyp(b'M4B ', b'M4B ', b'mp42', b'isom')),
    ('3gp', '.3gp', ftyp(b'3gp4', b'isom', b'3gp4')),
    ('mkv', '.mkv', ebml(b'matroska')),
    ('webm', '.webm', ebml(b'webm')),
    ('webm with a padded doctype', '.webm', ebml(b'webm\x00\x00')),  # strings may end in zeros
    ('ogg vorbis', '.ogg', ogg(VORBIS)),
    ('opus', '.opus', ogg(OPUS)),
    ('ogg theora', '.ogv', ogg(THEORA)),
    ('ogg single page', '.ogg', ogg(VORBIS, flags=0x06)),
    ('flac', '.flac', flac()),
    ('mp3 mpeg-1', '.mp3', mp3_frames()),
    ('mp3 padded frame', '.mp3', mp3_frames(b'\xff\xfb\x92\x64', 418)),
    ('mp3 mpeg-2', '.mp3', mp3_frames(b'\xff\xf3\x80\xc4', 208)),
    ('mp3 mpeg-2.5', '.mp3', mp3_frames(b'\xff\xe3\x80\xc4', 417)),
    ('id3 then mp3', '.mp3', id3() + mp3_frames()),
    ('id3 with art past the head', '.mp3', id3(size=200_000)[:4096]),
    ('id3 v4 footer then flac', '.flac', id3(version=4, flags=0x10) + bytes(10) + flac()),
    ('id3 then flac', '.flac', id3() + flac()),
    ('id3 then aac', '.aac', id3(version=4) + adts() + adts()),
    ('id3 then a damaged aac frame', '.mp3', id3(version=4) + adts(3) + bytes(64)),
    ('wav', '.wav', wav()),
    ('wav from the wave module', '.wav', wave_module()),
    ('wav of mp3 audio', '.wav', wav(extra=14)),
    ('wav of ms adpcm', '.wav', wav(extra=34)),
    ('broadcast wav', '.wav', wav(chunk(b'bext', bytes(602)), chunk(b'JUNK', bytes(28)))),
    ('wav with an odd-sized chunk first', '.wav', wav(chunk(b'LIST', bytes(27)))),  # one pad byte
    ('rf64', '.wav', wav(chunk(b'ds64', bytes(28)), magic=b'RF64')),
    ('webp lossy', '.webp', riff(b'WEBP', chunk(b'VP8 ', bytes(32)))),
    ('webp lossless', '.webp', riff(b'WEBP', chunk(b'VP8L', bytes(32)))),
    ('webp extended', '.webp', riff(b'WEBP', chunk(b'VP8X', bytes(10)))),
    ('avi', '.avi', riff(b'AVI ', chunk(b'LIST', b'hdrl' + chunk(b'avih', bytes(56))))),
    ('zip', '.zip', plain_zip()),
    ('zip streamed', '.zip', plain_zip(stream=True)),
    ('zip holding a stored docx', '.zip', make_zip(('report.docx', office(), zipfile.ZIP_STORED))),
    ('epub', '.epub', package(b'application/epub+zip')),
    ('odt', '.odt', package(b'application/vnd.oasis.opendocument.text')),
    ('ods', '.ods', package(b'application/vnd.oasis.opendocument.spreadsheet')),
    ('odp', '.odp', package(b'application/vnd.oasis.opendocument.presentation')),
    ('odg', '.odg', package(b'application/vnd.oasis.opendocument.graphics')),
    ('docx', '.docx', office()),
    ('docx libreoffice', '.docx', office(order='libreoffice')),
    ('docx streamed', '.docx', office(stream=True)),
    ('xlsx', '.xlsx', office('xl/workbook.xml')),
    ('xlsx properties first', '.xlsx', office('xl/workbook.xml', order='properties')),
    ('xlsx streamed', '.xlsx', office('xl/workbook.xml', stream=True)),
    ('pptx', '.pptx', office('ppt/presentation.xml')),
    ('7z', '.7z', seven_zip()),
    ('rar 4', '.rar', RAR4),
    ('rar 5', '.rar', RAR5),
    ('gzip', '.gz', gzip.compress(b'hello ' * 50, mtime=0)),
    ('gzip of a tar', '.gz', gzip.compress(tar(), mtime=0)),
    ('bzip2', '.bz2', bz2.compress(b'hello ' * 50)),
    ('bzip2 empty', '.bz2', bz2.compress(b'')),
    ('xz', '.xz', lzma.compress(b'hello ' * 50)),
    ('xz no check', '.xz', lzma.compress(b'hello', check=lzma.CHECK_NONE)),
    ('xz crc32', '.xz', lzma.compress(b'hello', check=lzma.CHECK_CRC32)),
    ('xz sha256', '.xz', lzma.compress(b'hello', check=lzma.CHECK_SHA256)),
    ('zstd', '.zst', ZSTD),
    ('tar ustar', '.tar', tar()),
    ('tar gnu', '.tar', tar(tarfile.GNU_FORMAT)),
    ('tar pax', '.tar', tar(tarfile.PAX_FORMAT, pax_headers={'comment': 'made up'})),
    ('exe console', '.exe', pe()),
    ('exe window', '.exe', pe(subsystem=2)),
    ('exe 32-bit', '.exe', pe(magic=0x10B, optional_size=0xE0)),
    ('msi', '.msi', compound()),
    ('msi, directory at the end of the head', '.msi', compound(directory=6)),
    ('otf', '.otf', sfnt(b'OTTO', 10, 128, 3, 32)),
    ('ttf', '.ttf', sfnt(b'\x00\x01\x00\x00', 15, 128, 3, 112, b'GDEF')),
    ('ttf mac', '.ttf', sfnt(b'true', 1, 16, 0, 0, b'glyf')),
    ('sqlite', '.sqlite', sqlite_header()),
    ('sqlite 64k pages', '.sqlite', sqlite_header(page=1, read=2)),
]

# The shortest head each type may be recognised from: its signature plus the structure
# that has to follow. A check that answered from less would be guessing.
LEAST = {
    '.pdf': 8, '.png': 16, '.jpg': 6, '.gif': 15, '.bmp': 30, '.tif': 8, '.psd': 26,
    '.heic': 16, '.avif': 16, '.mp4': 16, '.mov': 16, '.m4a': 16, '.3gp': 16,
    '.mkv': 12, '.webm': 12, '.ogg': 35, '.opus': 36, '.ogv': 35, '.flac': 8,
    '.mp3': 10, '.aac': 17, '.wav': 20, '.webp': 16, '.avi': 24,
    '.zip': 31, '.epub': 58, '.odt': 58, '.ods': 58, '.odp': 58, '.odg': 58,
    '.docx': 60, '.xlsx': 60, '.pptx': 60,
    '.7z': 32, '.rar': 7, '.gz': 10, '.bz2': 10, '.xz': 12, '.zst': 6, '.tar': 512,
    '.exe': 158, '.msi': 640, '.otf': 16, '.ttf': 16, '.sqlite': 24,
}

NEAR_MISSES = [
    ('pdf without its version', b'%PDF-\n1 0 obj\n'),
    ('pdf with junk first', b' %PDF-1.4\n1 0 obj\n'),
    ('fdf', b'%FDF-1.2\n1 0 obj\n'),
    ('png signature alone', b'\x89PNG\r\n\x1a\n'),
    ('png without ihdr first', b'\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDX' + bytes(20)),
    ('jpeg start only', b'\xff\xd8\xff'),
    ('jpeg end marker', b'\xff\xd8\xff\xd9\x00\x10' + bytes(20)),
    ('jpeg fill byte', b'\xff\xd8\xff\xff\xe0\x00\x10JFIF\x00'),
    ('jpeg segment of length 1', b'\xff\xd8\xff\xe0\x00\x01' + bytes(20)),
    ('gif 88a', b'GIF88a' + gif()[6:]),
    ('gif with a bad block', b'GIF89a' + struct.pack('<HHBBB', 2, 2, 0, 0, 0) + b'x' + bytes(20)),
    ('gif with its colour table cut', gif()[:400]),
    ('gif with an unknown extension', gif(table=False)[:13] + b'!\x02\x04' + bytes(8)),
    ('gif with a code size of 12', gif(table=False)[:13] + gif_image(code_size=12)),
    ('gif with a code size of 1', gif(table=False)[:13] + gif_image(code_size=1)),
    ('gif with only a trailer', gif(table=False)[:13] + b';' + bytes(8)),
    ('gif with its image cut', (gif(table=False)[:13] + gif_image(local_table=True))[:28]),
    ('bmp with an unknown header', b'BM' + struct.pack('<IHHII', 100, 0, 0, 55, 41) + bytes(40)),
    ('bmp with two planes', bmp()[:26] + struct.pack('<HH', 2, 24) + bmp()[30:]),
    ('bmp with 3 bits', bmp(bits=3)),
    ('bmp with pixels inside its headers', b'BM' + struct.pack('<IHHI', 100, 0, 0, 20) + bmp()[14:]),
    ('tiff with no directory', b'II*\x00' + bytes(12)),
    ('tiff with the directory in its header', b'MM\x00*\x00\x00\x00\x04' + bytes(12)),
    ('big tiff', b'II+\x00\x08\x00\x00\x00' + bytes(16)),
    ('psd version 3', psd(version=3)),
    ('psd without channels', psd(channels=0)),
    ('psd depth 7', psd(depth=7)),
    ('psd mode 5', psd(mode=5)),
    ('psd with reserved bytes set', psd()[:6] + b'\x00\x01' + psd()[8:]),
    ('ftyp of a canon raw', ftyp(b'crx ', b'crx ', b'isom')),
    ('ftyp of a jpeg 2000 image', ftyp(b'jp2 ', b'jp2 ')),
    ('ftyp of 3gpp2', ftyp(b'3g2a', b'3g2a')),
    ('ftyp too short', b'\x00\x00\x00\x0cftypisom' + bytes(20)),
    ('ftyp of odd size', b'\x00\x00\x00\x13ftypisom\x00\x00\x02\x00iso' + bytes(20)),
    ('ftyp longer than the head', b'\x00\x00\x10\x00ftypisom\x00\x00\x02\x00' + bytes(100)),
    ('jpeg 2000', b'\x00\x00\x00\x0cjP  \r\n\x87\n\x00\x00\x00\x14ftypjp2 '),
    ('ebml of another kind', ebml(b'mka-ish')),
    ('ebml without a doctype',
     ebml_element(b'\x1a\x45\xdf\xa3', ebml_element(b'\x42\x86', b'\x01')) + bytes(8)),
    ('ebml of unknown size', b'\x1a\x45\xdf\xa3\x01\xff\xff\xff\xff\xff\xff\xff' + ebml()[5:]),
    ('ebml of unknown size in one byte', EBML_ID + b'\xff' + WEBM_HEADER + SEGMENT + bytes(100)),
    ('ebml size that starts with a zero byte',
     EBML_ID + bytes(8) + bytes([len(WEBM_HEADER)]) + WEBM_HEADER + SEGMENT + bytes(16)),
    ('ebml element id of five bytes',
     ebml_element(EBML_ID, ebml_element(b'\x08\x00\x00\x00\x01', b'\x01') + WEBM_HEADER) + bytes(16)),
    ('ebml cut short', ebml()[:20]),
    ('ogg version 1', ogg(VORBIS, version=1)),
    ('ogg page that does not begin a stream', ogg(VORBIS, flags=0x00)),
    ('ogg continued packet', ogg(VORBIS, flags=0x03)),
    ('ogg second page', ogg(VORBIS, page=1)),
    ('ogg speex', ogg(b'Speex   1.2' + bytes(60))),
    ('ogg skeleton', ogg(b'fishead\x00' + bytes(56))),
    ('ogg flac', ogg(b'\x7fFLAC\x01\x00' + bytes(40))),
    ('flac starting with padding', b'fLaC\x81\x00\x00\x22' + bytes(34)),
    ('flac streaminfo of 33 bytes', b'fLaC\x80\x00\x00\x21' + bytes(34)),
    ('id3 version 5', b'ID3\x05\x00\x00\x00\x00\x00\x10' + bytes(40)),
    ('id3 version 1 header', b'ID3\x01\x00\x00\x00\x00\x00\x10' + bytes(40)),
    ('id3 revision ff', b'ID3\x03\xff\x00\x00\x00\x00\x10' + bytes(40)),
    ('id3 undefined flag', b'ID3\x03\x00\x10\x00\x00\x00\x10' + bytes(40)),
    ('id3 size not 7-bit', b'ID3\x03\x00\x00\x00\x00\x80\x10' + bytes(40)),
    ('id3 header cut', b'ID3\x03\x00\x00\x00\x00\x00'),
    ('one mp3 frame', mp3_frames(count=1)),
    ('mp3 frames that disagree', mp3_frames(count=1) + mp3_frames(b'\xff\xfb\x94\x64', 383, 1)),
    ('mp3 layer 1', mp3_frames(b'\xff\xff\x90\x64')),
    ('mp3 layer 2', mp3_frames(b'\xff\xfd\x90\x64')),
    ('mp3 free bitrate', mp3_frames(b'\xff\xfb\x00\x64')),
    ('mp3 bad bitrate', mp3_frames(b'\xff\xfb\xf0\x64')),
    ('mp3 reserved rate', mp3_frames(b'\xff\xfb\x9c\x64')),
    ('mp3 reserved emphasis', mp3_frames(b'\xff\xfb\x90\x66')),
    ('mp3 reserved version', mp3_frames(b'\xff\xeb\x90\x64')),
    ('rifx', b'RIFX' + wav()[4:]),
    ('riff wavx', riff(b'WAVX', chunk(b'fmt ', bytes(16)))),
    ('wav without fmt', riff(b'WAVE', chunk(b'data', bytes(64)))),
    ('wav fmt of 14 bytes', riff(b'WAVE', chunk(b'fmt ', bytes(14)))),
    ('wav with a broken chunk', riff(b'WAVE', b'\x00\x01\x02\x03\x08\x00\x00\x00' + bytes(8),
                                     chunk(b'fmt ', bytes(16)))),
    ('wav with fmt past the head', wav(chunk(b'LIST', bytes(8000)))[:4096]),
    ('webp vp9', riff(b'WEBP', chunk(b'VP9 ', bytes(32)))),
    ('avi without list', riff(b'AVI ', chunk(b'JUNK', bytes(16)))),
    ('avi list that is not hdrl', riff(b'AVI ', chunk(b'LIST', b'movi' + bytes(16)))),
    ('rf64 avi', riff(b'AVI ', chunk(b'LIST', b'hdrl' + bytes(16)), magic=b'RF64')),
    ('riff midi', riff(b'RMID', chunk(b'data', bytes(16)))),
    ('empty zip', b'PK\x05\x06' + bytes(18)),
    ('spanned zip', b'PK\x07\x08' + plain_zip()),
    ('zip entry without a name', b'PK\x03\x04' + bytes(26) + bytes(40)),
    ('zip name past the head', plain_zip()[:35]),
    ('mimetype deflated', package(b'application/epub+zip', zipfile.ZIP_DEFLATED)),
    ('mimetype of another program', package(b'application/x-krita')),
    ('mimetype streamed', make_zip(('mimetype', b'application/epub+zip', zipfile.ZIP_STORED), stream=True)),
    ('mimetype that also says its sizes follow it',
     local_header(b'mimetype', b'application/epub+zip', flags=0x08)
     + local_header(b'META-INF/a', b'<a/>')),
    ('mimetype marked as deflated',
     local_header(b'mimetype', b'application/epub+zip', method=8)
     + local_header(b'META-INF/a', b'<a/>')),
    ('jar', make_zip(('META-INF/MANIFEST.MF', b'Manifest-Version: 1.0\r\n'), ('App.class', bytes(40)))),
    ('apk', make_zip(('AndroidManifest.xml', bytes(80)), ('classes.dex', bytes(80)))),
    ('package without an office folder', make_zip(('[Content_Types].xml', CONTENT_TYPES),
                                                  ('_rels/.rels', RELS), ('app.nuspec', PART))),
    ('office folder without a package', make_zip(('word/notes.txt', b'mine'), ('word/more.txt', b'x'))),
    ('two office folders', make_zip(('[Content_Types].xml', CONTENT_TYPES), ('word/a.xml', PART),
                                    ('xl/b.xml', PART))),
    ('7z with a bad crc', seven_zip()[:8] + b'\x00\x00\x00\x00' + seven_zip()[12:]),
    ('7z version 1', seven_zip(major=1)),
    ('7z cut short', seven_zip()[:31]),
    ('rar of an unknown version', b'Rar!\x1a\x07\x02\x00' + bytes(16)),
    ('rar cut short', b'Rar!\x1a\x07'),
    ('gzip of method 7', b'\x1f\x8b\x07\x00' + bytes(16)),
    ('gzip with reserved flags', b'\x1f\x8b\x08\x20' + bytes(16)),
    ('gzip cut short', gzip.compress(b'x', mtime=0)[:9]),
    ('bzip2 block size 0', b'BZh01AY&SY' + bytes(20)),
    ('bzip2 without a block', b'BZh9' + bytes(20)),
    ('xz with a bad crc', lzma.compress(b'x')[:8] + b'\x00\x00\x00\x00' + bytes(20)),
    ('xz check type 2', b'\xfd7zXZ\x00\x00\x02' + struct.pack('<I', zlib.crc32(b'\x00\x02')) + bytes(20)),
    ('zstd reserved bit', b'\x28\xb5\x2f\xfd\x28\x05\x29\x00\x00hello'),
    ('zstd skippable frame', b'\x50\x2a\x4d\x18\x04\x00\x00\x00abcd'),
    ('tar with a bad checksum', tar()[:148] + b'0000000\x00' + tar()[156:]),
    ('tar with a checksum that is not octal', tar()[:148] + b'0000009\x00' + tar()[156:]),
    ('tar header cut short', tar()[:511]),
    ('old tar without ustar', tar()[:257] + bytes(8) + tar()[265:]),
    ('mz without pe', b'MZ' + bytes(62) + bytes(200)),
    ('pe past the head', pe(at=0x2000)[:4096]),
    ('pe header too close', b'MZ' + bytes(58) + struct.pack('<I', 32) + bytes(300)),
    ('pe without its signature', pe()[:0x80] + b'NE\x00\x00' + pe()[0x84:]),
    ('dll', pe(characteristics=0x2022)),
    ('not marked executable', pe(characteristics=0x0020)),
    ('driver', pe(subsystem=1)),
    ('efi program', pe(subsystem=10)),
    ('rom image', pe(magic=0x107)),
    ('pe without room for a subsystem', pe(optional_size=60)),
    ('word document', compound(WORD_CLASS)),
    ('compound file whose first entry is not the root', compound(kind=1)),
    ('msi with its directory past the head', compound(directory=7)[:4096]),
    ('compound file of version 4', compound(version=4)[:4096]),
    ('compound file of the wrong byte order', compound()[:28] + b'\xff\xfe' + compound()[30:]),
    ('compound file cut short', compound()[:511]),
    ('font without tables', sfnt(b'OTTO', 0, 0, 0, 0)),
    ('font with too many tables', sfnt(b'OTTO', 200, 2048, 7, 1152)),
    ('font with a wrong search range', sfnt(b'OTTO', 10, 160, 3, 0)),
    ('font with an unprintable table', sfnt(b'OTTO', 10, 128, 3, 32, b'\x00\x01\x02\x03')),
    ('postscript font in sfnt', sfnt(b'typ1', 10, 128, 3, 32)),
    ('sqlite 2', b'SQLite format 2\x00' + sqlite_header()[16:]),
    ('sqlite page of 1000 bytes', sqlite_header(page=1000)),
    ('sqlite read version 3', sqlite_header(read=3)),
    ('sqlite payload fractions', sqlite_header(fractions=b'\x40\x20\x21')),
]

TEXTS = [
    b'<!DOCTYPE html>\n<html><head><title>Invoice</title></head><body>Hello</body></html>\n',
    b'<?xml version="1.0" encoding="UTF-8"?>\n<invoice number="45"><total>12.00</total></invoice>\n',
    b'{"name": "invoice", "total": 12.0, "paid": true}\n',
    b'date,amount,payee\n2026-12-01,12.00,Shop\n2026-12-02,4.50,Cafe\n',
    b'# Notes\n\n- buy milk\n- call the bank\n',
    b'Dear Sir,\n\nPlease find the invoice attached.\n\nKind regards\n',
    b'{\\rtf1\\ansi\\deff0 {\\fonttbl {\\f0 Times;}} Hello}\n',
    b'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect/></svg>\n',
    b'%!PS-Adobe-3.0\n%%Title: invoice\n%%EndComments\n',
    b'#!/bin/sh\necho "hello"\n',
    b'import os\n\nprint(os.getcwd())\n',
    b'[settings]\ncolour = blue\n',
    '\ufeffHello in UTF-8 with a byte order mark\n'.encode('utf-8'),
    '\ufeffHello in UTF-16\n'.encode('utf-16-le'),
    '\ufeffHello in UTF-16\n'.encode('utf-16-be'),
    b'PK is how the ZIP format starts, and this is only text about it.\n',
    b'MZ were the initials of Mark Zbikowski, who designed the EXE header.\n',
    b'ID3 tags hold the title and artist of a song.\n',
    b'OggS is the capture pattern of an Ogg page.\n',
    b'BZh9 starts a bzip2 file with the largest block size.\n',
    b'Rar! said the dog, and the cat ran off.\n',
    b'fLaC files start with these four letters.\n',
    b'true\n',
    b'OTTO the cat sleeps on the keyboard.\n',
    b'SQLite format 3 is the file format of SQLite.\n',
    b'RIFF is WAVE text that only looks like a header for a moment.\n' * 3,
    b'GIF89a is a picture format from 1989, and this is a sentence about it.\n',
    b'GIF89a format, which is how most animated pictures on the web are kept.\n',
    b'GIF89a header! This line is text all the same.\n',
    b'BMW and BMX start with BM, and so does this line of plain text here.\n',
    b'8BPS is the start of a Photoshop file, as this note says.\n',
    b'%PDF is mentioned here, but this is plain text.\n',
    (b'x' * 257) + b'ustar' + b' is only a word in a long line of text.\n' * 8,
]


def write(path, data):
    path.write_bytes(data)
    return path


# --- sniff_head ---

@pytest.mark.parametrize('name, expected, head', SAMPLES, ids=[s[0] for s in SAMPLES])
def test_every_signature_is_recognised(name, expected, head):
    assert sniff_head(head) == expected
    assert sniff_head(head + bytes(4096)) == expected  # what follows does not matter
    assert sniff_head(bytearray(head)) == sniff_head(memoryview(head)) == expected  # any bytes-like


def test_only_the_first_head_size_bytes_count(tmp_path):
    """sniff_head answers for the bytes sniff_file reads, so the two never disagree."""
    flac_behind_a_long_tag = id3(size=5000) + flac()
    msi_with_its_root_entry_at_4096 = compound(directory=7)
    for name, data in (('song', flac_behind_a_long_tag), ('setup', msi_with_its_root_entry_at_4096)):
        assert len(data) > sniff.HEAD_SIZE
        expected = sniff_head(data[:sniff.HEAD_SIZE])
        assert sniff_head(data) == expected
        assert sniff_file(str(write(tmp_path / name, data))) == expected
    assert sniff_head(flac_behind_a_long_tag) == '.mp3'
    assert sniff_head(msi_with_its_root_entry_at_4096) is None


def test_the_head_is_four_kilobytes():
    assert sniff.HEAD_SIZE == 4096
    assert inspect.signature(sniff_file).parameters['limit'].default == sniff.HEAD_SIZE


def test_the_samples_cover_every_type():
    assert {expected for _, expected, _ in SAMPLES} == sniff.TYPES


@pytest.mark.parametrize('name, expected, head', SAMPLES, ids=[s[0] for s in SAMPLES])
def test_a_short_head_gives_none_never_another_type(name, expected, head):
    answers = [sniff_head(head[:n]) for n in range(min(len(head), sniff.HEAD_SIZE) + 1)]
    seen = answers.index(expected)
    assert seen >= LEAST[expected]
    assert set(answers[seen:]) == {expected}
    first = next(n for n, answer in enumerate(answers) if answer is not None)
    # Only an ID3 tag answers before its audio is in sight: MP3, as most tagged audio is.
    assert first == seen or (name.startswith('id3') and set(answers[first:seen]) == {'.mp3'})


@pytest.mark.parametrize('name, head', NEAR_MISSES, ids=[m[0] for m in NEAR_MISSES])
def test_near_misses_give_none(name, head):
    assert sniff_head(head) is None


@pytest.mark.parametrize('head', TEXTS, ids=range(len(TEXTS)))
def test_text_is_never_guessed(head):
    assert sniff_head(head) is None


def test_random_bytes_give_none():
    rng = random.Random(20261223)
    heads = [rng.randbytes(rng.randrange(0, 1025)) for _ in range(4000)]
    heads += [rng.randbytes(4096) for _ in range(100)]
    # Random bytes after each first byte that selects a check, so every check is tried.
    heads += [bytes([first]) + rng.randbytes(rng.randrange(0, 600))
              for first in sniff._CHECKS for _ in range(150)]
    assert [h for h in heads if sniff_head(h) is not None] == []


def test_damaged_heads_never_raise():
    rng = random.Random(45)
    answers = sniff.TYPES | {None}
    for _, _, head in SAMPLES:
        positions = list(range(min(len(head), 96))) + [rng.randrange(len(head)) for _ in range(24)]
        for i in positions:
            for value in (0x00, 0xFF, rng.randrange(256)):
                damaged = head[:i] + bytes([value]) + head[i + 1:]
                assert sniff_head(damaged) in answers
                assert sniff_head(damaged[:i + 1]) in answers


def test_tar_is_checked_before_the_first_byte_decides():
    # A tar file starts with the name of its first member, which may read like another format.
    head = tar(name='%PDF-1.7 notes.txt')
    assert sniff._pdf(head) == '.pdf'
    assert sniff_head(head) == '.tar'


def test_a_zip_walk_stops_where_it_cannot_be_sure():
    # Stored entries with their sizes after the data: nothing shows where they end.
    head = make_zip(('[Content_Types].xml', CONTENT_TYPES, zipfile.ZIP_STORED),
                    ('word/document.xml', PART, zipfile.ZIP_STORED), stream=True)
    assert [e[0] for e in sniff._zip_entries(head)] == [b'[Content_Types].xml']
    assert sniff_head(head) is None
    # A deflated entry shows its end, so the walk goes on.
    assert len(sniff._zip_entries(office(stream=True))) == 3


def test_a_deflated_entry_is_never_inflated_past_the_limit():
    bomb = make_zip(('[Content_Types].xml', b'\x00' * (sniff._INFLATE_LIMIT * 4)), ('word/a.xml', PART),
                    stream=True)
    assert len(bomb) < sniff.HEAD_SIZE
    assert sniff_head(bomb) is None


def test_ten_thousand_heads_take_well_under_a_second():
    rng = random.Random(7)
    heads = [head for _, _, head in SAMPLES] + [m for _, m in NEAR_MISSES] + TEXTS
    heads += [rng.randbytes(rng.randrange(1, 4097)) for _ in range(50)]
    batch = [heads[i % len(heads)] for i in range(10_000)]
    start = time.perf_counter()
    for head in batch:
        sniff_head(head)
    assert time.perf_counter() - start < 1.0


# --- sniff_file ---

@pytest.fixture()
def opened(monkeypatch):
    """Every path os.open is asked for, and every descriptor closed again."""
    record = {'open': [], 'close': []}
    real_open, real_close = os.open, os.close

    def spy_open(path, flags, *args, **kwargs):
        fd = real_open(path, flags, *args, **kwargs)
        record['open'].append((os.fspath(path), flags, fd))
        return fd

    def spy_close(fd):
        record['close'].append(fd)
        real_close(fd)

    monkeypatch.setattr(os, 'open', spy_open)
    monkeypatch.setattr(os, 'close', spy_close)
    return record


def test_sniff_file_reads_a_regular_file(tmp_path, opened):
    assert sniff_file(str(write(tmp_path / 'invoice', pdf()))) == '.pdf'
    assert [fd for *_, fd in opened['open']] == opened['close']


def test_sniff_file_reads_no_more_than_its_limit(tmp_path, monkeypatch, opened):
    path = str(write(tmp_path / 'backup', tar() + bytes(20000)))
    got = []
    real = os.read

    def spy(fd, n):
        data = real(fd, n)
        if fd in {f for *_, f in opened['open']}:  # not the reads pytest makes
            got.append(data)
        return data
    monkeypatch.setattr(os, 'read', spy)
    assert sniff_file(path, limit=511) is None
    assert sum(map(len, got)) == 511
    got.clear()
    assert sniff_file(path, limit=512) == '.tar'
    assert sum(map(len, got)) == 512
    got.clear()
    assert sniff_file(path) == '.tar'
    assert sum(map(len, got)) == sniff.HEAD_SIZE


def test_a_file_shorter_than_the_head_takes_one_read(tmp_path, monkeypatch, opened):
    """A plan may read thousands of small files, so none spends a read on finding its end."""
    data = pdf()
    path = str(write(tmp_path / 'invoice', data))
    real, asked = os.read, []

    def read(fd, n):
        if fd in {f for *_, f in opened['open']}:
            asked.append(n)
        return real(fd, n)
    monkeypatch.setattr(os, 'read', read)
    assert sniff_file(path) == '.pdf'
    assert asked == [len(data)]


def test_sniff_file_keeps_reading_when_the_system_returns_less(tmp_path, monkeypatch, opened):
    path = str(write(tmp_path / 'backup', tar()))
    real = os.read
    sizes = []

    def short(fd, n):
        if fd not in {f for *_, f in opened['open']}:
            return real(fd, n)
        sizes.append(min(n, 100))
        return real(fd, sizes[-1])
    monkeypatch.setattr(os, 'read', short)
    assert sniff_file(path) == '.tar'
    assert len(sizes) == 41 and sum(sizes) == sniff.HEAD_SIZE


def test_sniff_file_opens_read_only_and_changes_nothing(tmp_path, opened):
    path = write(tmp_path / 'download.php', pdf())
    before = (path.read_bytes(), os.stat(path).st_mtime_ns)
    assert sniff_file(str(path)) == '.pdf'
    writes = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND
    assert len(opened['open']) == 1 and not opened['open'][0][1] & writes
    assert (path.read_bytes(), os.stat(path).st_mtime_ns) == before
    assert sorted(os.listdir(tmp_path)) == ['download.php']


def test_what_must_not_be_read_is_never_opened(tmp_path, opened):
    folder = tmp_path / 'folder'
    folder.mkdir()
    paths = [write(tmp_path / 'empty', b''), folder, tmp_path / 'missing']
    # Names the scan leaves alone (FS-T3): hidden, and unfinished downloads.
    paths += [write(tmp_path / n, pdf()) for n in ('.invoice', 'report.part', '~$letter', 'a.crdownload')]
    for path in paths:
        assert sniff_file(str(path)) is None, path
    assert opened['open'] == []


def test_a_link_is_never_followed(tmp_path, opened):
    target = write(tmp_path / 'real', pdf())
    link = tmp_path / 'link'
    try:
        os.symlink(target, link)
    except OSError:
        pytest.skip('this account may not create symlinks')
    assert sniff_file(str(link)) is None
    assert opened['open'] == []


def test_a_link_put_in_its_place_after_the_check_is_not_followed(tmp_path, monkeypatch, opened):
    """The check saw a regular file, then a link took its name. POSIX refuses to open the link,
    and on Windows the file that was opened is not the one that was checked."""
    checked = os.lstat(str(write(tmp_path / 'invoice', pdf())))
    link = tmp_path / 'link'
    try:
        os.symlink(write(tmp_path / 'elsewhere', pdf()), link)
    except OSError:
        pytest.skip('this account may not create symlinks')
    lstat = os.lstat
    monkeypatch.setattr(os, 'lstat', lambda p, *a, **k: checked if os.fspath(p) == str(link) else lstat(p, *a, **k))
    assert sniff_file(str(link)) is None
    assert [fd for *_, fd in opened['open']] == opened['close']


@pytest.mark.parametrize('field, value', [
    ('st_file_attributes', 0x1000), ('st_file_attributes', 0x40000),
    ('st_file_attributes', 0x400000), ('st_flags', 0x40000000),
])
def test_a_cloud_only_file_is_never_opened(tmp_path, monkeypatch, opened, field, value):
    """Reading it would download it. The cloud flags are faked for this one path only."""
    path = str(write(tmp_path / 'invoice', pdf()))
    real = os.lstat(path)
    fake = SimpleNamespace(st_mode=real.st_mode, st_size=real.st_size, st_ino=real.st_ino,
                           st_dev=real.st_dev, **{field: value})
    lstat = os.lstat
    monkeypatch.setattr(os, 'lstat', lambda p, *a, **k: fake if os.fspath(p) == path else lstat(p, *a, **k))
    assert sniff_file(path) is None
    assert opened['open'] == []


@windows_only
def test_a_file_marked_offline_or_hidden_is_never_opened(tmp_path, opened):
    import ctypes
    for name, attributes in (('offline', 0x1020), ('hidden', 0x22)):
        path = write(tmp_path / name, pdf())
        assert ctypes.windll.kernel32.SetFileAttributesW(str(path), attributes)
        assert sniff_file(str(path)) is None
    assert opened['open'] == []


def test_a_file_replaced_after_the_check_is_not_read(tmp_path, monkeypatch, opened):
    path = str(write(tmp_path / 'invoice', pdf()))
    other = os.lstat(str(write(tmp_path / 'other', pdf())))
    lstat = os.lstat
    monkeypatch.setattr(os, 'lstat', lambda p, *a, **k: other if os.fspath(p) == path else lstat(p, *a, **k))
    assert sniff_file(path) is None
    assert [fd for *_, fd in opened['open']] == opened['close']


@pytest.mark.parametrize('broken', ['lstat', 'open', 'fstat', 'read'])
def test_an_error_gives_none_and_closes_the_file(tmp_path, monkeypatch, opened, broken):
    path = str(write(tmp_path / 'invoice', pdf()))
    real = getattr(os, broken)

    def fail(target, *args, **kwargs):
        # Only for this file: pytest itself calls these functions too.
        open_now = {fd for *_, fd in opened['open']} - set(opened['close'])
        if target == path or target in open_now:
            raise PermissionError(13, 'access denied')
        return real(target, *args, **kwargs)
    monkeypatch.setattr(os, broken, fail)
    assert sniff_file(path) is None
    assert [fd for *_, fd in opened['open']] == opened['close']


@pytest.mark.parametrize('change', [
    {'st_file_attributes': 0x1000}, {'st_file_attributes': 0x40000},
    {'st_file_attributes': 0x400000}, {'st_flags': 0x40000000}, {'st_mode': stat.S_IFCHR | 0o600},
], ids=['offline', 'recall on open', 'recall on data access', 'dataless', 'device'])
def test_a_file_that_changed_after_the_check_is_not_read(tmp_path, monkeypatch, opened, change):
    """'Free up space' can make the file cloud-only between the check and the open: the file
    that was opened is checked again before a byte of it is read."""
    path = str(write(tmp_path / 'invoice', pdf()))
    fstat, real_read, reads = os.fstat, os.read, []

    def changed(fd):
        real = fstat(fd)
        if fd not in {f for *_, f in opened['open']}:
            return real
        fields = {'st_mode': real.st_mode, 'st_size': real.st_size, 'st_ino': real.st_ino,
                  'st_dev': real.st_dev}
        return SimpleNamespace(**{**fields, **change})

    def read(fd, n):
        reads.append(fd)
        return real_read(fd, n)
    monkeypatch.setattr(os, 'fstat', changed)
    monkeypatch.setattr(os, 'read', read)
    assert sniff_file(path) is None
    assert not set(reads) & {fd for *_, fd in opened['open']}
    assert [fd for *_, fd in opened['open']] == opened['close']


def test_a_limit_past_the_head_reads_one_head(tmp_path, monkeypatch, opened):
    """os.read sets aside as much memory as it is asked for, up to 2 GB on Windows and more
    elsewhere, so a caller's huge limit must not reach it."""
    path = str(write(tmp_path / 'backup', tar() + bytes(20000)))
    real_read, asked = os.read, []

    def read(fd, n):
        if fd not in {f for *_, f in opened['open']}:
            return real_read(fd, n)
        asked.append(n)
        return real_read(fd, min(n, 8192))  # this spy must not set aside 2 GB either
    monkeypatch.setattr(os, 'read', read)
    assert sniff_file(path, limit=2 ** 40) == '.tar'
    assert asked and max(asked) <= sniff.HEAD_SIZE


def test_a_name_no_system_takes_gives_none(tmp_path, opened):
    path = str(tmp_path / 'in\x00voice')
    assert sniff_file(path) is None
    assert type_by_content(path, '', KNOWN) is None
    assert opened['open'] == []


@windows_only
@pytest.mark.parametrize('name', ['invoice.', 'invoice ', 'invoice. .'])
def test_a_name_windows_opens_as_another_file_is_not_read(tmp_path, opened, name):
    """Linux, WSL and network drives can make 'invoice.', but Windows opens that name as
    'invoice', so the bytes read would belong to the file beside it."""
    write(tmp_path / 'invoice', png())
    literal = '\\\\?\\' + str(tmp_path / name)  # only this prefix makes Windows take a name as it is
    with open(literal, 'wb') as f:
        f.write(pdf())
    try:
        assert sniff_file(str(tmp_path) + '\\' + name) is None
        assert opened['open'] == []
        assert sniff_file(str(tmp_path / 'invoice')) == '.png'
    finally:
        os.remove(literal)


@windows_only
@pytest.mark.parametrize('path', [
    'C:\\Downloads\\invoice.', 'C:\\Downloads\\invoice ', 'C:\\Downloads\\a:b', 'C:\\Downloads\\aux.pdf',
    'C:\\Downloads\\COM3', 'C:\\Downloads\\lpt\xb9.txt', 'C:\\Downloads\\nul .txt',
    'C:\\Downloads\\conin$', 'C:\\Downloads\\stuff.\\invoice', 'C:\\Downloads\\a|b',
])
def test_names_windows_changes_are_refused_without_a_look(path, monkeypatch, opened):
    """sniff_file asks safety.reserved_part, the check the scan, the plan and the mover use,
    before any lstat: on Windows 10 even an lstat of 'com3' opens the serial port."""
    looked = []
    monkeypatch.setattr(os, 'lstat', lambda p, *a, **k: looked.append(p))
    assert safety.reserved_part(path)
    assert sniff_file(path) is None
    assert type_by_content(path, '', KNOWN) is None
    assert looked == [] and opened['open'] == []


@pytest.mark.parametrize('path', [
    'C:\\Downloads\\invoice', 'C:\\Downloads\\.invoice', 'C:\\Downloads\\console.log',
    'C:\\Downloads\\com10', 'C:\\Downloads\\auxiliary.pdf', 'C:\\Downloads\\..\\invoice',
    '\\\\server\\share\\x\\invoice', 'C:invoice', '/home/someone/invoice',
    # Win32 reads a device name only in the last part, so these are files in folders. The scan
    # leaves such a folder alone anyway, by its name.
    'C:/Downloads/con/invoice', '\\\\server\\share\\prn\\invoice',
])
def test_names_windows_keeps_are_read(path):
    assert safety.reserved_part(path) is None


@pytest.mark.skipif(WINDOWS, reason='Windows opens such a name as another file')
def test_elsewhere_a_name_ending_in_a_dot_is_read(tmp_path):
    assert sniff_file(str(write(tmp_path / 'invoice.', pdf()))) == '.pdf'
    assert sniff_file(str(write(tmp_path / 'aux', pdf()))) == '.pdf'


@pytest.mark.skipif(not hasattr(os, 'mkfifo'), reason="POSIX pipes")
def test_a_pipe_is_refused_without_waiting_for_a_writer(tmp_path):
    pipe = tmp_path / 'pipe'
    os.mkfifo(pipe)
    assert sniff_file(str(pipe)) is None


@pytest.mark.parametrize('limit', [0, -1])
def test_no_limit_reads_nothing(tmp_path, opened, limit):
    assert sniff_file(str(write(tmp_path / 'invoice', pdf())), limit=limit) is None
    assert opened['open'] == []


def test_a_real_sqlite_database(tmp_path):
    path = tmp_path / 'data'
    con = sqlite3.connect(str(path))
    con.execute('create table t (x)')
    con.commit()
    con.close()
    assert sniff_file(str(path)) == '.sqlite'


def test_bytes_that_text_mode_would_change_are_read_as_they_are(tmp_path):
    """A PNG starts with CR LF, 0x1A (where Windows text mode stops) and LF."""
    assert sniff_file(str(write(tmp_path / 'image', png()))) == '.png'
    assert sniff_file(str(write(tmp_path / 'scan', tiff()))) == '.tif'


# --- type_by_content: when the content may decide ---

KNOWN = {'.pdf', '.jpg', '.jpeg', '.png', '.tiff', '.zip', '.docx', '.mkv', '.mp3', '.exe'}


def by_content(path, known=KNOWN):
    return type_by_content(str(path), file_ext(str(path), known), known)


@pytest.mark.parametrize('name', ['invoice', 'download.php', 'Invoice No. 45', 'scan.2024',
                                  'getfile.aspx', 'report.pdf.cgi'])
def test_a_name_that_says_nothing_is_sorted_by_content(tmp_path, name):
    assert by_content(write(tmp_path / name, pdf())) == '.pdf'


def test_a_known_extension_is_never_second_guessed(tmp_path, opened):
    assert by_content(write(tmp_path / 'photo.jpg', png())) is None
    assert by_content(write(tmp_path / 'report.pdf', b'<html>Not found</html>')) is None
    assert opened['open'] == []


def test_a_type_no_category_lists_changes_nothing(tmp_path):
    assert by_content(write(tmp_path / 'clip', ebml(b'webm'))) is None
    assert by_content(write(tmp_path / 'photo', ftyp(b'heic', b'mif1', b'heic'))) is None


def test_the_answer_is_the_name_a_category_lists(tmp_path):
    scan = write(tmp_path / 'scan', tiff())
    photo = write(tmp_path / 'photo', jpeg())
    assert by_content(scan) == '.tiff'
    assert by_content(photo, {'.jfif'}) == '.jfif'
    assert by_content(photo, {'.jpeg', '.jpg'}) == '.jpg'
    assert by_content(photo, {'.png'}) is None


def test_an_archive_counts_only_when_the_name_says_nothing(tmp_path):
    archive = plain_zip()
    assert by_content(write(tmp_path / 'archive', archive)) == '.zip'
    assert by_content(write(tmp_path / 'fetch.php', archive)) == '.zip'
    assert by_content(write(tmp_path / 'backup.2024', archive)) == '.zip'
    assert by_content(write(tmp_path / 'app.apk', archive)) is None
    assert by_content(write(tmp_path / 'drawing.svgz', gzip.compress(b'<svg/>')), KNOWN | {'.gz'}) is None
    # A format that is not a container still counts behind a suffix no category lists.
    assert by_content(write(tmp_path / 'letter.dotx', office())) == '.docx'
    assert by_content(write(tmp_path / 'photo.nef', tiff())) == '.tiff'


def test_sound_in_a_video_container_keeps_its_own_suffix(tmp_path):
    """yt-dlp saves YouTube sound as 'song.m4a' in a 'dash' MP4, and no default category lists
    .m4a. Sorting it by content would send a song to the video folder."""
    known = KNOWN | {'.mp4', '.webm', '.sqlite'}
    assert by_content(write(tmp_path / 'song.m4a', ftyp(b'dash', b'iso6', b'mp41')), known) is None
    assert by_content(write(tmp_path / 'song.mka', ebml(b'matroska')), known) is None
    assert by_content(write(tmp_path / 'song.weba', ebml(b'webm')), known) is None
    assert by_content(write(tmp_path / 'deck.anki2', sqlite_header()), known) is None
    assert by_content(write(tmp_path / 'clip', ftyp(b'isom', b'isom')), known) == '.mp4'
    assert by_content(write(tmp_path / 'watch.php', ebml(b'webm')), known) == '.webm'
    assert by_content(write(tmp_path / 'data', sqlite_header()), known) == '.sqlite'


def test_another_name_of_the_same_container_is_not_a_suffix_that_says_more(tmp_path):
    """HandBrake names its MP4 videos 'movie.m4v', and no default category lists .m4v."""
    known = KNOWN | {'.mp4'}
    assert by_content(write(tmp_path / 'movie.m4v', ftyp(b'mp42', b'isom', b'mp42')), known) == '.mp4'
    assert by_content(write(tmp_path / 'trailer.m4v', ftyp(b'M4V ', b'M4V ', b'mp42')), known) == '.mp4'
    assert by_content(write(tmp_path / 'clip.mp4', ftyp(b'isom', b'isom')), {'.m4v'}) == '.m4v'
    assert by_content(write(tmp_path / 'song.m4a', ftyp(b'dash', b'iso6')), known) is None


def test_a_suffix_in_capitals_is_the_same_suffix(tmp_path, opened):
    """scanner.file_ext lowers the suffix. A caller that forgets must get the same answer."""
    photo = str(write(tmp_path / 'PHOTO.JPG', png()))
    assert type_by_content(photo, '.JPG', KNOWN) is None  # a listed suffix: not even opened
    assert opened['open'] == []
    assert type_by_content(str(write(tmp_path / 'FETCH.PHP', plain_zip())), '.PHP', KNOWN) == '.zip'
    assert type_by_content(str(write(tmp_path / 'APP.APK', plain_zip())), '.APK', KNOWN) is None


@pytest.mark.parametrize('name', ['movie.mkv.001', 'movie.mkv.002', 'archive.7z.000', 'backup.001',
                                  'movie.mkv.00', 'movie.mkv.01', 'disk.img.0000', 'disk.img.1234'])
def test_pieces_of_a_split_file_are_not_read(tmp_path, opened, name):
    assert by_content(write(tmp_path / name, ebml(b'matroska'))) is None
    assert opened['open'] == []


@pytest.mark.parametrize('name', ['report.pdf.1', 'Invoice No.45', 'scan.2024', 'scan.0001'])
def test_a_numbered_name_that_is_a_whole_file_is_read(tmp_path, name):
    assert by_content(write(tmp_path / name, pdf())) == '.pdf'


def test_text_and_empty_files_keep_their_name(tmp_path):
    assert by_content(write(tmp_path / 'notes', b'Remember the milk.\n')) is None
    assert by_content(write(tmp_path / 'app.log.1', b'12:00 started\n')) is None
    assert by_content(write(tmp_path / 'empty', b'')) is None


PLANNER_FILES = {
    'invoice': pdf(), 'download.php': pdf(), 'Invoice No. 45': pdf(), 'setup': pe(subsystem=2),
    'archive': plain_zip(), 'song': id3() + mp3_frames(), 'scan': tiff(), 'design': psd(),
    'app.apk': plain_zip(), 'movie.mkv.001': ebml(b'matroska'), 'notes': b'Hello\n',
    'photo.jpg': png(), 'clip': ebml(b'webm'), 'movie.m4v': ftyp(b'mp42', b'isom', b'mp42'),
    'movie.mkv.01': ebml(b'matroska'),
}


def planner_rules(tmp_path, config):
    """What a plan does with each file of PLANNER_FILES: the rule ContentTypes gives it."""
    content = ContentTypes(compile_rules(config))
    plan = {}
    for name, data in PLANNER_FILES.items():
        m = content.match(str(write(tmp_path / name, data)))
        words = f"looks like {sniff.describe(m.suffix)}" if m.how == 'content' else None
        plan[name] = (m.category, os.path.basename(m.destination), words)
    return plan


def test_the_planner_rule_with_the_categories_installs_had_before(tmp_path):
    """INTEGRATION.md's table, with the rules installs that sorted before kept. A number after
    a listed type is matched by name now (rules), so those pieces are never read."""
    assert planner_rules(tmp_path, get_default_config(old=True)) == {
        'invoice': ('documents', 'PDF', 'looks like a PDF'),
        'download.php': ('documents', 'PDF', 'looks like a PDF'),
        'Invoice No. 45': ('documents', 'PDF', 'looks like a PDF'),
        'setup': ('setup_files', 'EXE', 'looks like a Windows program'),
        'archive': ('compressed_files', 'ZIP', 'looks like a ZIP archive'),
        'song': ('music', 'Music', 'looks like an MP3 audio file'),
        'scan': ('image', 'Image', 'looks like a TIFF image'),
        'design': ('other_files', 'PSD', 'looks like a Photoshop file'),
        'app.apk': ('other_files', 'APK', None),
        'movie.mkv.001': ('video', 'Video', None),
        'notes': ('other_files', 'UNKNOWN', None),
        'photo.jpg': ('image', 'Image', None),
        'clip': ('other_files', 'UNKNOWN', None),  # these rules list no .webm
        'movie.m4v': ('video', 'Video', 'looks like an MP4 video'),
        'movie.mkv.01': ('video', 'Video', None),
    }


def test_the_planner_rule_with_the_default_categories(tmp_path, default_config):
    """The same files with the rules a new install starts with, which list more types."""
    assert planner_rules(tmp_path, default_config) == {
        'invoice': ('documents', 'Documents', 'looks like a PDF'),
        'download.php': ('documents', 'Documents', 'looks like a PDF'),
        'Invoice No. 45': ('documents', 'Documents', 'looks like a PDF'),
        'setup': ('installers', 'Installers', 'looks like a Windows program'),
        'archive': ('archives', 'Archives', 'looks like a ZIP archive'),
        'song': ('music', 'Music', 'looks like an MP3 audio file'),
        'scan': ('images', 'Images', 'looks like a TIFF image'),
        'design': ('other_files', 'UNKNOWN', None),  # no category lists .psd
        'app.apk': ('installers', 'Installers', None),
        'movie.mkv.001': ('video', 'Video', None),
        'notes': ('other_files', 'UNKNOWN', None),
        'photo.jpg': ('images', 'Images', None),
        'clip': ('video', 'Video', 'looks like a WebM video'),
        'movie.m4v': ('video', 'Video', None),
        'movie.mkv.01': ('video', 'Video', None),
    }


# --- ContentTypes: the request's look at contents ---

@pytest.fixture()
def reads(monkeypatch):
    """Every path ContentTypes asks sniff to read."""
    asked = []
    real = sniff.sniff_file

    def spy(path, *args, **kwargs):
        asked.append(os.path.basename(path))
        return real(path, *args, **kwargs)
    monkeypatch.setattr(sniff, 'sniff_file', spy)
    return asked


def test_a_name_that_decides_is_never_read_and_others_are_read_once(tmp_path, reads, opened):
    content = ContentTypes(compile_rules(get_default_config()))
    names = {'report.pdf': png(), 'invoice': pdf(), 'notes': b'Hello\n', 'app.log.1': b'x\n',
             'movie.mkv.001': ebml(b'matroska'), 'backup.001': plain_zip()}
    paths = [str(write(tmp_path / n, data)) for n, data in names.items()]
    first = [content.match(p) for p in paths]
    again = [content.match(p) for p in paths]
    assert first == again
    assert [(m.category, m.how) for m in first] == [
        ('documents', 'extension'), ('documents', 'content'), ('other_files', 'no_type'),
        ('other_files', 'no_type'), ('video', 'numbered'), ('other_files', 'no_type')]
    # The listed ones and the piece of a split file are not even asked for.
    assert reads == ['invoice', 'notes', 'app.log.1']
    assert len(opened['open']) == 3


def test_a_type_the_content_shows_takes_the_name_a_category_lists(tmp_path):
    content = ContentTypes(compile_rules({'photos': ['.JPEG'], 'photos_location': str(tmp_path),
                                          'other_files': [], 'other_files_location': str(tmp_path)}))
    m = content.match(str(write(tmp_path / 'IMG', jpeg())))
    assert (m.category, m.suffix, m.how, m.subfolder, m.listed) == (
        'photos', '.jpeg', 'content', '', True)
    assert sniff.describe(m.suffix) == 'a JPEG image'


def test_nothing_is_read_through_a_folder_replaced_since_the_scan(tmp_path, reads):
    """A link may take the place of the folder being sorted after the scan listed it. Then a
    read would see another place's file under this one's name, so none is made."""
    folder = tmp_path / 'src'
    folder.mkdir()
    path = str(write(folder / 'invoice', pdf()))
    table = compile_rules(get_default_config())
    then = safety.entry_id(os.lstat(folder))
    assert ContentTypes(table, str(folder), then).match(path).how == 'content'
    elsewhere = safety.entry_id(os.lstat(tmp_path))  # what another folder would be
    m = ContentTypes(table, str(folder), elsewhere).match(path)
    assert (m.category, m.how) == ('other_files', 'no_type')
    assert reads == ['invoice']


@windows_only
def test_a_reserved_name_is_not_read_or_resolved(tmp_path, monkeypatch, reads):
    """abspath would turn 'invoice.' into 'invoice', the file beside it."""
    content = ContentTypes(compile_rules(get_default_config()))
    path = str(tmp_path) + '\\invoice.'
    resolved = []
    real = os.path.abspath
    monkeypatch.setattr(organizer.os.path, 'abspath', lambda p: resolved.append(p) or real(p))
    m = content.match(path)
    assert m.how == 'no_type' and reads == [] and resolved == []


# --- Words for the plan ---

def test_every_type_has_plain_words():
    for ext in sniff.TYPES:
        assert sniff.describe(ext).startswith(('a ', 'an ')), ext
    assert f"looks like {sniff.describe('.pdf')}" == 'looks like a PDF'
    assert sniff.describe('.tiff') == sniff.describe('.tif') == 'a TIFF image'
    assert sniff.describe('.jpeg') == 'a JPEG image'


def test_words_for_any_suffix():
    assert sniff.describe('.EXE') == sniff.describe('.exe') == 'a Windows program'
    assert sniff.describe('.TIF') == 'a TIFF image'
    assert sniff.describe('.xyz') == 'a .xyz file'  # never 'a XYZ file'
    assert sniff.describe('') == 'a file'


def test_the_tables_agree():
    assert set(sniff.ALIASES) <= sniff.TYPES
    assert not {a for aliases in sniff.ALIASES.values() for a in aliases} & sniff.TYPES
    assert sniff.CONTAINERS <= sniff.TYPES
    assert all(s.startswith('.') and s == s.lower() for s in sniff.SERVER_SUFFIXES)
