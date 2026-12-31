#!/usr/bin/env python3
"""The shader maker's local server.

What it does, in plain words:

- it shows the shader maker page in your browser
- it lets that page read the animations of your engine folder and save new
  ones into it. That means one .glsl file in assets/shaders/animations and
  the animations part of config.yaml. Nothing else is ever written
- before it replaces a file it keeps a copy of the old one in the backups
  folder next to this file, so nothing you had is lost

Start it from the engine folder:

    python3 tools/shader-maker/server.py --open

Stop it with Ctrl C in the terminal where it runs.

It is made to be safe to leave running:

- only this computer can reach it, other computers on the network can't
- it only listens to its own page. A request from any other web page is
  refused
- a page that was left open from before a restart with another folder is told
  so, it can't save into the wrong one
- config.yaml holds passwords, so that file is never sent. The page only gets
  the parts named animations, audio_capture, display and transitions
- a file name that tries to leave its folder is refused
- a file you marked as read only is left alone

Other programs that run on this computer can reach it as well. They can do
what the page can do and no more, so the passwords stay where they are.

Mind that the copies of config.yaml in the backups folder hold your passwords
too. That folder is not in git. Keep it that way.

It needs Python 3.9 or newer and nothing else. When PyYAML is installed (the
engine needs it anyway) it also checks that config.yaml can still be read
after a change, before anything is written.
"""

import argparse
import errno
import hashlib
import json
import os
import re
import socket
import socketserver
import stat
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote

try:
    import yaml
    yaml.SafeLoader, yaml.MappingNode, yaml.ScalarNode      # the three things of PyYAML that are used here
except Exception:       # PyYAML is not installed. That is fine, one check is skipped.
    yaml = None


VERSION = 1
DEFAULT_PORT = 8770
ADDRESS = '127.0.0.1'                   # this computer only, never the network
NAMES = ('localhost', ADDRESS)          # the two names a browser may use for it

MAX_BODY = 2 * 1024 * 1024              # the biggest request body, in bytes
MAX_TEXT = 2 * 1024 * 1024              # the biggest file that is sent as text
MAX_OLD = 64 * 1024 * 1024              # the biggest file that can be replaced
MAX_CONFIG = 8 * 1024 * 1024            # the biggest config.yaml that is read
DRAIN_BYTES = 8 * 1024 * 1024           # how much of a refused body is read and thrown away
DRAIN_SECONDS = 2.0                     # and for how long
SILENCE_SECONDS = 30                    # a connection that says nothing for this long is dropped

# a file name: starts with a letter or a digit, then letters, digits, _ . -
SAFE_NAME = re.compile(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,80}')
SHA256 = re.compile(r'[0-9a-f]{64}')
DIGITS = re.compile(r'[0-9]{1,18}')
# names that mean a device on Windows, whatever their extension
WINDOWS_DEVICE = re.compile(r'(?i)(con|prn|aux|nul|com[0-9]|lpt[0-9])')

# the parts of config.yaml the page may see. Everything else stays here.
SENT_BLOCKS = ('animations', 'audio_capture', 'display', 'transitions')
CONFIG = 'config.yaml'
CONFIG_EXTENSIONS = ('yaml', 'yml')

# what the page may list and read: where it is in the engine folder, and the
# extensions that count
FOLDERS = {
    'shaders': (('assets', 'shaders', 'animations'), ('glsl',)),
    'images': (('assets', 'images'), ('png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp')),
    'video': (('assets', 'video'), ('mp4', 'webm')),
}

# The renderer of the engine folder, and the words in it that tell which of the
# newer features it has. The page warns when a shader needs one that is not there.
RENDERER = ('engine', 'renderer', 'renderer.py')
RENDERER_WORDS = ('"image"', '@events', 'Phase', 'external_color', 'iBoop', 'iFace', 'max_freq_hz', 'mirror_mode',
                  'prevFrame', 'rainbow', 'uses_audio_texture')

UTF8 = '; charset=utf-8'
JSON_TYPE = 'application/json' + UTF8
TYPES = {
    'html': 'text/html' + UTF8,
    'css': 'text/css' + UTF8,
    'js': 'text/javascript' + UTF8,
    'json': JSON_TYPE,
    'svg': 'image/svg+xml' + UTF8,
    'glsl': 'text/plain' + UTF8,
    'yaml': 'text/plain' + UTF8,
    'md': 'text/markdown' + UTF8,
    'txt': 'text/plain' + UTF8,
    'png': 'image/png',
    'jpg': 'image/jpeg',
    'jpeg': 'image/jpeg',
    'gif': 'image/gif',
    'webp': 'image/webp',
    'bmp': 'image/bmp',
    'ico': 'image/x-icon',
    'mp4': 'video/mp4',
    'webm': 'video/webm',
}
# the kinds of files of the tool's own folder that are shown as pages
STATIC_EXTENSIONS = ('html', 'css', 'js', 'json', 'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'glsl', 'yaml',
                     'md', 'txt', 'ico', 'mp4', 'webm')
# never shown, wherever they are in the tool's folder
STATIC_HIDDEN_FOLDERS = ('backups', 'tests')
STATIC_HIDDEN_FILES = ('server.py',)
STATIC_DEPTH = 8

REASONS = {
    200: 'OK', 400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed',
    408: 'Request Timeout', 409: 'Conflict', 411: 'Length Required', 413: 'Content Too Large',
    414: 'URI Too Long', 422: 'Unprocessable Content', 431: 'Request Header Fields Too Large',
    500: 'Internal Server Error', 505: 'HTTP Version Not Supported',
}

OPEN_FLAGS = (os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
              | getattr(os, 'O_BINARY', 0) | getattr(os, 'O_CLOEXEC', 0))
NEW_FLAGS = (os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0)
             | getattr(os, 'O_BINARY', 0) | getattr(os, 'O_CLOEXEC', 0))

NOT_FOUND = 'There is nothing at this address.'
NO_FILE = 'There is no file with this name.'
NOT_UNDERSTOOD = 'The request could not be understood.'
OTHER_PAGE = 'This request came from another web page, so it was refused.'
NOTHING_SAVED = ' Nothing was saved.'


class Refused(Exception):
    """A request the server says no to. It becomes the answer {error, code}."""

    def __init__(self, status, code, message, allow=None):
        Exception.__init__(self, message)
        self.status = status
        self.code = code
        self.message = message
        self.allow = allow


# ---- names, files and folders

def sha256(data):
    return hashlib.sha256(data).hexdigest()


def check_name(name, extensions, windows=None):
    """Gives the name back when it is a plain file name with a right extension.

    This runs before a name from a request gets anywhere near the disk. A
    name is never a path: no slash, no backslash, no "..", nothing hidden.
    """
    endings = ' or '.join('.' + extension for extension in extensions)
    no = Refused(400, 'badName', "This file name can't be used. A name starts with a letter or a digit, then "
                 'has only letters, digits, dots, dashes and underscores, is at most 81 characters long and '
                 'ends with ' + endings + '.')
    if not isinstance(name, str):
        raise no
    if '\x00' in name or '/' in name or '\\' in name or '..' in name:
        raise no
    if SAFE_NAME.fullmatch(name) is None:
        raise no
    stem, dot, extension = name.rpartition('.')
    if not dot or extension.lower() not in extensions:
        raise no
    if windows is None:
        windows = os.name == 'nt'
    if windows and WINDOWS_DEVICE.fullmatch(name.split('.')[0]):
        raise no
    return name


def as_text(data):
    """The bytes of a file as text. Only UTF-8 text can travel to the page whole."""
    try:
        return data.decode('utf-8')
    except UnicodeDecodeError:
        raise Refused(422, 'encoding', "This file is not saved as UTF-8 text, so it can't be opened here.") from None


def as_bytes(text):
    """A text from the page as the bytes that go into a file."""
    no = Refused(422, 'badText', "The text holds a character that can't be saved in a text file." + NOTHING_SAVED)
    try:
        data = text.encode('utf-8')
    except UnicodeEncodeError:
        raise no from None
    if b'\x00' in data:
        raise no
    return data


def locate(folder, name, extensions, names=None):
    """Finds a file by its name, straight inside its folder and nowhere else.

    Returns (path, link). path is where the bytes really are, or None when
    nothing has exactly this name. link is None for a normal file. For a link
    it is the name of the file the link leads to, which has to be a normal
    file of the same kind in the same folder. A link that leads anywhere else
    is refused, so a link can never be used to reach out of the folder.

    `folder` must be a real path already. `names` is what is in the folder,
    when the caller has that list at hand. A Mac or a Windows computer finds
    ONE.glsl when asked for one.glsl. The suit does not, so here a name only
    counts when it is spelled exactly as on disk.
    """
    check_name(name, extensions)
    path = os.path.join(folder, name)
    try:
        info = os.lstat(path)
    except FileNotFoundError:
        return None, None
    if names is None:
        names = os.listdir(folder)
    if name not in names:
        return None, None                   # there, but spelled with other capitals
    outside = Refused(403, 'outside', 'This name is a link that leads out of its folder, so it was refused.')
    real = os.path.realpath(path)
    if os.path.dirname(real) != folder:
        raise outside
    if stat.S_ISLNK(info.st_mode):
        target = os.path.basename(real)
        try:
            check_name(target, extensions)
        except Refused:
            raise outside from None
        try:
            info = os.lstat(real)
        except FileNotFoundError:
            info = None
        if info is None or not stat.S_ISREG(info.st_mode) or target not in names:
            raise Refused(409, 'link', 'This name is a link to a file that does not exist. Remove the link by '
                          'hand first.')
        return real, target
    if not stat.S_ISREG(info.st_mode):
        raise Refused(404, 'notFound', NO_FILE)
    return path, None


def open_regular(path):
    """Opens a file for reading, only when it is a normal file. Returns (file, facts about it)."""
    fd = os.open(path, OPEN_FLAGS)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise Refused(404, 'notFound', NO_FILE)
        return os.fdopen(fd, 'rb'), info
    except BaseException:
        os.close(fd)
        raise


def read_file(path, limit):
    """Reads a whole file. Returns (bytes, facts about the file as it was read)."""
    too_big = Refused(422, 'tooBig', 'This file is too big to open here.')
    opened, info = open_regular(path)
    with opened:
        if info.st_size > limit:
            raise too_big
        data = opened.read(limit + 1)
    if len(data) > limit:
        raise too_big
    return data, info


def write_atomic(path, data, seen=None):
    """Puts new bytes in a file in one move, so the file is never half written.

    The bytes first go into a new file next to it. Only when that file is
    complete does it take the place of the old one. `seen` is what the old
    file looked like when it was read, or None when the file is new. The new
    file gets the old one's permissions. When the old file changed since it
    was read, nothing is replaced. A new file never takes the place of one
    that turned up in the meantime.
    """
    folder, name = os.path.split(path)
    temp = os.path.join(folder, '.%s.%s.tmp' % (name, os.urandom(6).hex()))
    there = Refused(409, 'exists', 'A file with this name already exists.' + NOTHING_SAVED)
    # an old file may hold secrets, so its stand-in starts closed to others
    fd = os.open(temp, NEW_FLAGS, 0o666 if seen is None else 0o600)
    try:
        with os.fdopen(fd, 'wb') as out:
            if seen is not None and hasattr(os, 'fchmod'):
                os.fchmod(out.fileno(), stat.S_IMODE(seen.st_mode) & 0o777)
            out.write(data)
            out.flush()
            os.fsync(out.fileno())
        if seen is None:
            try:
                os.link(temp, path)         # unlike a move, this never replaces a file that is there
            except FileExistsError:
                raise there from None
            except (OSError, AttributeError, NotImplementedError):
                if os.path.lexists(path):   # this disk can't do that, so look first and move then
                    raise there from None
                os.replace(temp, path)
                temp = None
        else:
            try:
                now = os.lstat(path)
            except FileNotFoundError:
                now = None
            if now is None or (now.st_ino, now.st_size, now.st_mtime_ns) != (seen.st_ino, seen.st_size,
                                                                            seen.st_mtime_ns):
                raise Refused(409, 'conflict', 'This file changed on disk a moment ago.' + NOTHING_SAVED)
            os.replace(temp, path)
            temp = None
    finally:
        if temp is not None:
            try:
                os.unlink(temp)
            except OSError:
                pass
    try:
        fd = os.open(folder, os.O_RDONLY)   # so that the new name is on disk as well, where that can be asked
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    except OSError:
        pass


# ---- the parts of config.yaml, found by looking at the text only

# every way YAML knows to end a line
LINE_BREAK = re.compile(r'\r\n|[\n\r\x85\u2028\u2029]')
KEY_COLON = re.compile(r':(?=[ \t]|$)')
PLAIN_KEY = re.compile(r'[A-Za-z0-9_][A-Za-z0-9_.-]*')
DOCUMENT_MARKS = ('---', '...')
# characters a YAML file can't hold, plus the line breaks this tool does not write
NOT_FOR_YAML = re.compile(r'[^\t\n\r\x20-\x7e\xa0-\u2027\u202a-\ud7ff\ue000-\ufffd\U00010000-\U0010ffff]|\r(?!\n)')


def split_lines(text, start=0, end=None):
    """Every line as (where it starts, where its words end, where the next line starts)."""
    if end is None:
        end = len(text)
    spans = []
    for found in LINE_BREAK.finditer(text, start, end):
        spans.append((start, found.start(), found.end()))
        start = found.end()
    if start < end:
        spans.append((start, end, end))
    return spans


def top_key(line):
    """Says whether a line starts a top level block of config.yaml.

    None: it does not. A name: it does, in the usual `name:` way. An empty
    text: it does, with a key written in a way that is unusual (in quotes
    for instance). '---' or '...': the line starts or ends a YAML document.
    Every answer but None ends the block above, so a part of the file this
    tool does not know can never end up inside one that it sends.
    """
    if not line or line[0] in ' \t#':
        return None                         # indented, empty or a comment
    if line == '-' or line[:2] in ('- ', '-\t'):
        return None                         # an item of a list that belongs to the block above
    if line[:3] in DOCUMENT_MARKS and (len(line) == 3 or line[3] in ' \t'):
        return line[:3]
    if line[0] == '?' and (len(line) == 1 or line[1] in ' \t'):
        return ''                           # a key written the long way
    colon = KEY_COLON.search(line)
    if colon is None:
        return None
    key = line[:colon.start()]
    return key if PLAIN_KEY.fullmatch(key) else ''


def scan_blocks(text):
    """Cuts the text of config.yaml into its top level blocks.

    A block starts on a line that has a key and a colon in the first column.
    It runs to the line before the next such line. Comments and empty lines
    stay with the block above them. Returns a list of (name, start, end),
    positions in the text. Lines before the first block belong to no block.
    """
    blocks = []
    name = start = None
    for begin, stop, _ in split_lines(text, 1 if text.startswith('\ufeff') else 0):
        key = top_key(text[begin:stop])
        if key is None:
            continue
        if start is not None:
            blocks.append((name, start, begin))
        name, start = key, begin
    if start is not None:
        blocks.append((name, start, len(text)))
    return blocks


def find_block(blocks, name):
    """Where the block with this name is, as (start, end), or None. Twice is once too many."""
    found = [(start, end) for key, start, end in blocks if key == name]
    if len(found) > 1:
        raise Refused(422, 'configShape', 'config.yaml has its "' + name + '" part more than once, so the tool '
                      "can't tell which one counts. Fix that by hand first.")
    return found[0] if found else None


def content_end(text, start, end):
    """Where the last line of a block that says something ends.

    The comments and empty lines after it are left out of what is sent. As a
    rule they are about the next part of the file, which may be a private one.
    """
    stop = start
    for begin, words, after in split_lines(text, start, end):
        line = text[begin:words].strip(' \t')
        if line and line[0] != '#':
            stop = after
    return stop


def check_block(block):
    """Makes sure a text from the page is the animations block and nothing else.

    Its first line is the `animations:` line. Every other line is indented,
    empty or a comment. So the text can't start, end or change any other part
    of config.yaml, whatever it holds.
    """
    shape = Refused(422, 'badBlock', 'The new text must be the animations part of config.yaml and nothing '
                    'else. Its first line starts with animations: and every other line is indented, empty or '
                    'a comment.' + NOTHING_SAVED)
    if NOT_FOR_YAML.search(block):
        raise Refused(422, 'badBlock', 'The new text holds a character or a kind of line break that '
                      "config.yaml can't have." + NOTHING_SAVED)
    lines = block.split('\n')
    if top_key(lines[0].rstrip('\r')) != 'animations':
        raise shape
    for line in lines[1:]:
        if line[:1] not in ('', ' ', '#') and line.strip(' \t\r'):
            raise shape
    return block


def place_block(text, blocks, block):
    """Works out where the animations block goes in the text of config.yaml.

    Returns (start, end, glue, block). The new text is the old text up to
    start, then glue, then the block, then the old text from end on. So
    everything around the block stays as it was. The block gets a line break
    at its end when something follows it. When the file has no animations
    block yet, the new one goes at the very end, and glue is the line break
    that the last line of the file was missing (or nothing).
    """
    line_end = '\r\n' if '\r\n' in text else '\n'
    old = find_block(blocks, 'animations')
    glue = ''
    if old is not None:
        start, end = old
    else:
        names = [name for name, _, _ in blocks]
        usual = any(name and name not in DOCUMENT_MARKS for name in names) and '...' not in names
        bare = all(not line.strip() or line.lstrip()[:1] in ('#', '\ufeff') for line in text.splitlines())
        if not usual and not bare:
            raise Refused(422, 'configShape', "config.yaml is written in a way this tool can't follow, so it "
                          "can't add the animations part to it." + NOTHING_SAVED)
        start = end = len(text)
        if text.strip('\ufeff') and LINE_BREAK.fullmatch(text[-1]) is None:
            glue = line_end
    if end < len(text) and LINE_BREAK.fullmatch(block[-1]) is None:
        block += line_end                   # or the next block would be glued to this one
    return start, end, glue, block


def check_layout(blocks, new_text, start, end, glue, block):
    """Looks at the whole new text once more: only the animations block may have moved or changed.

    Returns the blocks of the new text.
    """
    at = start + len(glue)
    shift = at + len(block) - end
    expected = [(name, a, at if b == start else b) for name, a, b in blocks if b <= start]
    expected.append(('animations', at, at + len(block)))
    expected.extend((name, a + shift, b + shift) for name, a, b in blocks if a >= end)
    found = scan_blocks(new_text)
    if found != expected:
        raise Refused(422, 'badBlock', 'This change would not leave the other parts of config.yaml as they '
                      'are.' + NOTHING_SAVED)
    return found


# ---- the same file, as PyYAML reads it (only when PyYAML is installed)

def read_yaml(text):
    """What PyYAML makes of a text.

    Returns (value, keys, None), or (None, None, line) when it can't be
    read. keys lists the top level keys as (where the key starts in the
    text, the key as it is written). The line counts from 0 and is -1 when
    PyYAML does not say. The words of PyYAML's own message are never used:
    they quote the file, and the file holds passwords.
    """
    loader = None
    try:
        loader = yaml.SafeLoader(text)
        node = loader.get_single_node()
        keys = []
        if isinstance(node, yaml.MappingNode):
            keys = [(key.start_mark.index, key.value if isinstance(key, yaml.ScalarNode) else None)
                    for key, _ in node.value]
        value = None if node is None else loader.construct_document(node)
        return value, keys, None
    except Exception as problem:            # PyYAML has many ways to say no
        mark = getattr(problem, 'problem_mark', None) or getattr(problem, 'context_mark', None)
        line = getattr(mark, 'line', -1)
        return None, None, line if isinstance(line, int) else -1
    finally:
        if loader is not None:
            try:
                loader.dispose()
            except Exception:
                pass


def check_keys(blocks, keys):
    """True when PyYAML found the top level keys right where the look at the text found the blocks."""
    found = [(start, name) for name, start, _ in blocks if name not in DOCUMENT_MARKS]
    if len(found) != len(keys):
        return False
    return all(start == index and (not name or name == words)
               for (start, name), (index, words) in zip(found, keys))


def same_value(a, b, seen=None):
    """True when two things read from YAML are the same, key by key and in the same order."""
    if seen is None:
        seen = set()
    if type(a) is not type(b):
        return False
    if isinstance(a, (dict, list, tuple)):
        pair = (id(a), id(b))
        if pair in seen:
            return True                     # the same two were compared before
        seen.add(pair)
        if len(a) != len(b):
            return False
        if isinstance(a, dict):
            return all(same_value(ka, kb, seen) and same_value(a[ka], b[kb], seen) for ka, kb in zip(a, b))
        return all(same_value(x, y, seen) for x, y in zip(a, b))
    if isinstance(a, float):
        return a == b or (a != a and b != b)    # "not a number" equals itself here
    return a == b


# ---- the engine folder and what may be done in it

class Checkout:
    """The engine folder (root) and the tool's own folder (tool)."""

    def __init__(self, root, tool):
        self.root = os.path.realpath(root)
        self.tool = os.path.realpath(tool)
        self.lock = threading.Lock()        # one save at a time
        self._read_before = None            # (hash of config.yaml, what PyYAML read in it)

    def folder(self, kind):
        """The real place of the shaders, the images or the videos. None when it is not there."""
        path = os.path.realpath(os.path.join(self.root, *FOLDERS[kind][0]))
        return path if os.path.isdir(path) else None

    def info(self):
        try:
            has_config = locate(self.root, CONFIG, CONFIG_EXTENSIONS)[0] is not None
        except (Refused, OSError):
            has_config = False
        return {'root': self.root, 'layout': 'animations' if self.folder('shaders') else 'none',
                'hasConfig': has_config, 'version': VERSION, 'renderer': self.renderer_words()}

    def renderer_words(self):
        """The RENDERER_WORDS that stand in the renderer of this folder. None when there is no renderer."""
        folder = os.path.join(self.root, *RENDERER[:-1])
        text = ''
        for name in (RENDERER[-1], 'shader_compiler.py'):
            try:
                text += as_text(read_file(os.path.join(folder, name), MAX_TEXT)[0])
            except (Refused, OSError):
                if name == RENDERER[-1]:
                    return None
        return [word for word in RENDERER_WORDS if word in text]

    # ---- reading

    def list(self, kind):
        """The names in a folder that the page can ask for, sorted."""
        folder = self.folder(kind)
        found = []
        if folder is None:
            return found
        names = os.listdir(folder)
        for name in names:
            try:
                if locate(folder, name, FOLDERS[kind][1], names)[0] is not None:
                    found.append(name)
            except (Refused, OSError):
                pass                        # not a file the page could open, so it is not offered
        return sorted(found)

    def find(self, kind, name):
        """Where a file of the page's choosing really is, as (path, link). Refused when it can't be had."""
        extensions = FOLDERS[kind][1]
        check_name(name, extensions)
        folder = self.folder(kind)
        path, link = (None, None) if folder is None else locate(folder, name, extensions)
        if path is None:
            raise Refused(404, 'notFound', NO_FILE)
        return path, link

    def read_shader(self, name):
        path, link = self.find('shaders', name)
        data, _ = read_file(path, MAX_TEXT)
        return {'file': name, 'text': as_text(data), 'hash': sha256(data), 'link': link}

    def open_asset(self, kind, name):
        """An image or a video, opened. Returns (file, size, content type)."""
        path, _ = self.find(kind, name)
        opened, info = open_regular(path)
        return opened, info.st_size, TYPES[name.rpartition('.')[2].lower()]

    def _config(self):
        """config.yaml as (path, link, bytes, facts, text). path is None when there is none."""
        path, link = locate(self.root, CONFIG, CONFIG_EXTENSIONS)
        if path is None:
            return None, None, b'', None, ''
        data, seen = read_file(path, MAX_CONFIG)
        return path, link, data, seen, as_text(data)

    def _understand(self, data, text, blocks, ending=''):
        """Has PyYAML read config.yaml too, and checks that it sees the same blocks as the look at the text.

        Returns what PyYAML read, in a list, or None when PyYAML is not
        installed. Then only the look at the text counts. When the two do
        not agree nothing is sent and nothing is saved: the file is written
        in a way that could make this tool take one part for another.
        """
        if yaml is None:
            return None
        digest = sha256(data)
        known = self._read_before
        if known is not None and known[0] == digest:
            return [known[1]]
        value, keys, line = read_yaml(text)
        if line is not None:
            where = ' near line %d' % (line + 1) if line >= 0 else ''
            raise Refused(422, 'notYaml', 'config.yaml has a problem' + where + " that the suit can't read "
                          'either. Fix that by hand first.' + ending)
        if not check_keys(blocks, keys):
            raise Refused(422, 'configShape', "config.yaml is laid out in a way this tool can't follow, so it "
                          'keeps its hands off. Each part must start at the very left of its line, like '
                          'animations: does, and everything inside a part must be indented.' + ending)
        self._read_before = (digest, value)
        return [value]

    def read_config(self):
        """The text of the blocks the page may see. The rest of config.yaml never leaves."""
        path, link, data, _, text = self._config()
        if path is None:
            raise Refused(404, 'noConfig', 'There is no config.yaml in the engine folder.')
        blocks = scan_blocks(text)
        where = dict((name, find_block(blocks, name)) for name in SENT_BLOCKS)
        self._understand(data, text, blocks)
        sent = {}
        for name in SENT_BLOCKS:
            if where[name] is None:
                continue
            start, end = where[name]
            if name == 'animations':
                # whole, because this is the piece that a save puts back
                sent[name] = {'text': text[start:end], 'hash': sha256(text[start:end].encode('utf-8'))}
            else:
                sent[name] = {'text': text[start:content_end(text, start, end)]}
        return {'blocks': sent, 'link': link}

    def static_file(self, address):
        """The file of the tool's own folder that a page address stands for.

        Returns (file, size, content type). Only what the page needs is
        shown: no folder lists, nothing hidden, not this program, not the
        backups (they hold passwords) and not the tests.
        """
        missing = Refused(404, 'notFound', 'There is no such page.')
        if address == '/':
            address = '/index.html'
        if address[:1] != '/':
            raise missing
        parts = address[1:].split('/')
        if len(parts) > STATIC_DEPTH:
            raise missing
        for part in parts:
            if SAFE_NAME.fullmatch(part) is None or '..' in part:
                raise missing
        self._shown(parts)
        inside = self.tool.rstrip(os.sep) + os.sep
        real = os.path.realpath(os.path.join(self.tool, *parts))
        if not real.startswith(inside):
            raise missing                   # a link that leads out of the tool's folder
        # a link inside the folder must not lead to something that is hidden either
        self._shown(real[len(inside):].split(os.sep))
        try:
            if not stat.S_ISREG(os.lstat(real).st_mode):
                raise missing               # a folder. Folders are never listed.
            opened, info = open_regular(real)
        except OSError:
            raise missing from None
        return opened, info.st_size, TYPES[real.rpartition('.')[2].lower()]

    @staticmethod
    def _shown(parts):
        """Refuses the files of the tool's folder that are never shown."""
        hidden = Refused(403, 'forbidden', 'This file is not shown, on purpose.')
        last = parts[-1].lower()
        for part in parts:
            if part[:1] == '.' or part.lower() in STATIC_HIDDEN_FOLDERS:
                raise hidden
        if last in STATIC_HIDDEN_FILES or '.' not in last or last.rpartition('.')[2] not in STATIC_EXTENSIONS:
            raise hidden

    # ---- writing

    def write_shader(self, name, text, base_hash, allow_link):
        """Saves one .glsl file. Returns {ok, hash, backup}."""
        check_name(name, FOLDERS['shaders'][1])
        data = as_bytes(text)
        with self.lock:
            folder = self.folder('shaders')
            if folder is None:
                raise Refused(404, 'noFolder', 'This engine folder has no assets/shaders/animations folder, so '
                              'there is nowhere to save the animation.')
            try:
                path, link = locate(folder, name, FOLDERS['shaders'][1])
            except Refused as no:
                if no.code != 'notFound':
                    raise
                raise Refused(422, 'taken', 'This name is taken by something that is not a file, so pick '
                              'another name.' + NOTHING_SAVED) from None
            if path is None:
                if base_hash is not None:
                    raise Refused(409, 'conflict', 'This file is no longer on disk.' + NOTHING_SAVED)
                path = os.path.join(folder, name)
                if os.path.lexists(path):
                    raise Refused(422, 'taken', 'A file with this name in other capitals is already there, '
                                  'and on this computer that makes it the same file. Use the exact name of '
                                  'that file, or pick another name.' + NOTHING_SAVED)
                self._replace(path, data, None)
                return {'ok': True, 'hash': sha256(data), 'backup': None}
            if link is not None and not allow_link:
                raise Refused(409, 'link', 'This file is a link to ' + link + '. Saving it would change that '
                              'file too, so nothing was saved yet.')
            old, seen = read_file(path, MAX_OLD)
            if base_hash is None:
                raise Refused(409, 'exists', 'A file with this name already exists.' + NOTHING_SAVED)
            if sha256(old) != base_hash:
                raise Refused(409, 'conflict', 'This file changed on disk since it was opened here.'
                              + NOTHING_SAVED)
            if old == data:
                return {'ok': True, 'hash': base_hash, 'backup': None}      # nothing to change
            backup = self._replace(path, data, seen, old)
            return {'ok': True, 'hash': sha256(data), 'backup': backup}

    def write_config(self, block, base_hash, allow_link):
        """Replaces the animations block of config.yaml. Returns {ok, hash, backup}."""
        check_block(block)
        with self.lock:
            path, link, data, seen, text = self._config()
            if path is None:
                raise Refused(404, 'noConfig', 'There is no config.yaml in the engine folder.' + NOTHING_SAVED)
            if link is not None and not allow_link:
                raise Refused(403, 'link', 'config.yaml is a link to ' + link + ' here. The tool does not save '
                              'through a link unless it is told to, so nothing was saved.')
            blocks = scan_blocks(text)
            old = find_block(blocks, 'animations')
            before = self._understand(data, text, blocks, NOTHING_SAVED)
            old_hash = sha256(text[old[0]:old[1]].encode('utf-8')) if old else None
            if old_hash != base_hash:
                raise Refused(409, 'conflict', 'The animations part of config.yaml changed on disk since the '
                              'page read it.' + NOTHING_SAVED)
            start, end, glue, block = place_block(text, blocks, block)
            new_text = text[:start] + glue + block + text[end:]
            new_blocks = check_layout(blocks, new_text, start, end, glue, block)
            # the bytes around the block are the old bytes themselves
            new_data = (data[:len(text[:start].encode('utf-8'))] + (glue + block).encode('utf-8')
                        + data[len(data) - len(text[end:].encode('utf-8')):])
            result = {'ok': True, 'hash': sha256(block.encode('utf-8')), 'backup': None}
            if new_data == data:
                return result                                               # nothing to change
            after = None
            if before is not None:
                after = self._check_new(before[0], new_text, new_blocks, start + len(glue), block)
            result['backup'] = self._replace(path, new_data, seen, data)
            if after is not None:
                self._read_before = (sha256(new_data), after[0])
            return result

    @staticmethod
    def _check_new(before, text, blocks, at, block):
        """Has PyYAML read the new config.yaml before it is written.

        The file must still read, its parts must still be where the look at
        the text found them, and every part but the animations must mean
        what it meant before. Returns what PyYAML read, in a list.
        """
        value, keys, line = read_yaml(text)
        if line is not None:
            first = len(LINE_BREAK.findall(text, 0, at))
            if 0 <= line - first < len(split_lines(block)):
                where = ' The problem is near line %d of the animations text.' % (line - first + 1)
            else:
                where = (' The problem is in the new animations text, most likely a quote or a bracket that is '
                         'never closed.')
            raise Refused(422, 'notYaml', 'With this change the suit could not read config.yaml any more.' + where
                          + NOTHING_SAVED)
        changed = Refused(422, 'badBlock', 'This change would also alter other parts of config.yaml, most '
                          'likely because of a quote or a bracket that is never closed.' + NOTHING_SAVED)
        if not check_keys(blocks, keys) or not isinstance(value, dict):
            raise changed
        if not isinstance(value.get('animations', 0), (dict, type(None))):
            raise Refused(422, 'badBlock', 'The animations part must be a list of named animations.'
                          + NOTHING_SAVED)
        was = [(k, v) for k, v in before.items() if k != 'animations'] if isinstance(before, dict) else []
        now = [(k, v) for k, v in value.items() if k != 'animations']
        try:
            same = same_value(was, now)
        except RecursionError:
            same = False
        if not same:
            raise changed
        return [value]

    def _replace(self, path, data, seen, old=None):
        """Keeps a copy of the old bytes, then puts the new ones in place. Returns where the copy is."""
        backup = None
        if not os.access(os.path.dirname(path), os.W_OK | os.X_OK):
            raise Refused(403, 'noAccess', 'This computer does not let the server write in this folder.'
                          + NOTHING_SAVED)
        if old is not None:
            if not os.access(path, os.W_OK):
                raise Refused(403, 'noAccess', 'This file is marked as read only on this computer, so it was '
                              'left alone.' + NOTHING_SAVED)
            backup = self._keep(os.path.basename(path), old)
        try:
            write_atomic(path, data, seen)
        except PermissionError:
            raise Refused(403, 'noAccess', 'This computer does not let the server write this file.'
                          + NOTHING_SAVED) from None
        except OSError:
            raise Refused(500, 'server', 'The file could not be written.' + NOTHING_SAVED) from None
        return backup

    def _keep(self, name, data):
        """Writes the old bytes of a file into the backups folder. Returns 'backups/<day>_<time>_<name>'."""
        folder = os.path.join(self.tool, 'backups')
        failed = Refused(500, 'backup', 'A copy of the old file could not be kept in the backups folder.'
                         + NOTHING_SAVED)
        try:
            try:
                os.mkdir(folder, 0o700)
            except FileExistsError:
                pass
            if not stat.S_ISDIR(os.lstat(folder).st_mode):
                raise failed                # a link or a file sits where the folder should be
            stamp = time.strftime('%Y-%m-%d_%H%M%S')
            for count in range(1, 10000):
                # a second save within the same second gets -2, the next one -3
                copy = os.path.join(folder, stamp + ('' if count == 1 else '-%d' % count) + '_' + name)
                try:
                    fd = os.open(copy, NEW_FLAGS, 0o600)
                except FileExistsError:
                    continue
                try:
                    with os.fdopen(fd, 'wb') as out:
                        out.write(data)
                        out.flush()
                        os.fsync(out.fileno())
                except BaseException:
                    os.unlink(copy)
                    raise
                return 'backups/' + os.path.basename(copy)
        except OSError:
            pass
        raise failed


# ---- one request

def _no_twice(pairs):
    """A JSON object from its pairs. A key that comes twice is refused."""
    made = {}
    for key, value in pairs:
        if key in made:
            raise ValueError('twice')
        made[key] = value
    return made


def _no_constant(name):
    raise ValueError('not JSON')


def _small_int(digits):
    """A whole number of a request. One with a great many digits would keep the computer busy for nothing."""
    if len(digits) > 20:
        raise ValueError('too long')
    return int(digits)


def _clean(text, limit=200):
    """A piece of a request made safe to print: plain visible characters only, and not too long."""
    text = re.sub(r'[^\x21-\x7e]', '?', str(text))
    return text if len(text) <= limit else text[:limit] + '...'


_LATE = (socket.timeout, TimeoutError)
_GONE = (ConnectionError,) + _LATE

API = {
    '/api/info': {'GET': '_get_info'},
    '/api/config': {'GET': '_get_config', 'PUT': '_put_config'},
    '/api/shader': {'GET': '_get_shader', 'PUT': '_put_shader'},
    '/api/list': {'GET': '_get_list'},
    '/api/asset': {'GET': '_get_asset'},
}


class Handler(BaseHTTPRequestHandler):
    """Answers one request. A request is hostile until it has passed every check in _route."""

    server_version = 'ShaderMaker/%d' % VERSION
    sys_version = ''
    protocol_version = 'HTTP/1.1'
    timeout = SILENCE_SECONDS

    def __getattr__(self, name):
        # The standard library looks for do_GET, do_PUT, do_DELETE and so on.
        # Every method lands in the same place, where the checks are.
        if name.startswith('do_'):
            return self._serve
        raise AttributeError(name)

    # ---- the checks

    def _serve(self):
        self._answered = None               # the first words of the log line, once an answer went out
        self._body_left = 0
        try:
            try:
                self._route()
            except Refused as no:
                self._refuse(no)
            except _GONE:
                raise
            except FileNotFoundError:
                self._refuse(Refused(404, 'notFound', NO_FILE))
            except PermissionError:
                self._refuse(Refused(403, 'noAccess', 'This computer does not let the server read this file.'))
            except Exception as problem:
                self._refuse(Refused(500, 'server', 'Something went wrong inside the server.'),
                             'server, ' + _clean(type(problem).__name__, 60))
            if self._body_left is None or self._body_left > 0:
                self._drain()
        except _GONE:
            self.close_connection = True
            self._answered = (self._answered or 'no answer') + ', the client went away'
        finally:
            self._note(self._answered or 'no answer')

    def _route(self):
        if getattr(self, 'request_version', '') == 'HTTP/0.9':
            # a request line without a version, as in the first days of the web. Nothing uses that now.
            self._body_left = None
            raise Refused(400, 'badRequest', NOT_UNDERSTOOD)
        target = self._target()
        path, _, query = target.partition('?')
        api = path == '/api' or path.startswith('/api/')
        self._count_body()
        host = self._check_host()
        self._check_origin(host)
        method = self.command
        if method not in ('GET', 'PUT', 'POST'):
            raise Refused(405, 'method', 'This kind of request is not used here.', allow='GET, PUT, POST')
        if api:
            self._check_page()
            if path != '/api/info':
                self._check_folder()
        if target[:1] != '/':
            raise Refused(400, 'badRequest', NOT_UNDERSTOOD)
        if method != 'GET':
            self._check_length()
        elif self._length not in (None, 0):
            raise Refused(400, 'badRequest', NOT_UNDERSTOOD)       # a GET has no body
        if not api:
            if method != 'GET':
                raise Refused(405, 'method', 'Pages can only be read.', allow='GET')
            return self._stream(*self.server.checkout.static_file(path))
        route = API.get(path)
        if route is None:
            raise Refused(404, 'notFound', NOT_FOUND)
        if method not in route:
            raise Refused(405, 'method', 'This kind of request is not used at this address.',
                          allow=', '.join(sorted(route)))
        return getattr(self, route[method])(query)

    def _target(self):
        """The address as the client wrote it."""
        words = (getattr(self, 'requestline', None) or '').split()
        return words[1] if len(words) > 1 else ''

    def _all(self, name):
        """Every value the request gives for a header, as a list of texts."""
        get_all = getattr(getattr(self, 'headers', None), 'get_all', None)
        if get_all is None:
            return []
        return [str(value).strip(' \t') for value in get_all(name) or []]

    def _check_host(self):
        # The browser must be talking to this computer under its own name.
        # Without this check a web page could give its own name our address
        # and then read us as if we were part of it.
        values = self._all('Host')
        if len(values) == 1 and values[0].lower() in self.server.origins:
            return values[0].lower()
        raise Refused(403, 'host', "This address is not the shader maker's own. Open it as localhost or "
                      '127.0.0.1 with the right port.')

    def _check_origin(self, host):
        # A browser says which page a request comes from. Only our own page will do.
        for value in self._all('Origin'):
            if value.lower() not in self.server.origins[host]:
                raise Refused(403, 'origin', OTHER_PAGE)

    def _check_page(self):
        # Only a script of our own page can add this header. A form, a picture
        # or a link on another page can't.
        if self._all('X-Shader-Maker') != ['1']:
            raise Refused(403, 'header', 'This request did not come from the shader maker page, so it was '
                          'refused.')
        for value in self._all('Sec-Fetch-Site'):
            if value.lower() not in ('same-origin', 'none'):
                raise Refused(403, 'origin', OTHER_PAGE)

    def _check_folder(self):
        # A page can be left open while the server is started again with another
        # folder. So the page says which folder it was reading, and that has to
        # be this one, or a save would land in the wrong place.
        for value in self._all('X-Shader-Maker-Folder'):
            if unquote(value) != self.server.checkout.root:
                raise Refused(409, 'otherFolder', 'The shader maker was started again and works in another '
                              'folder now. Reload the page to go on there.' + NOTHING_SAVED)

    def _count_body(self):
        """Notes what the request says about its body, without reading any of it."""
        said = self._all('Content-Length')
        self._length = None                 # None: not said. -1: said in a way that is refused.
        if self._all('Transfer-Encoding') or len(said) > 1:
            self._length = -1
        elif said:
            self._length = int(said[0]) if DIGITS.fullmatch(said[0]) else -1
        self._body_left = None if self._length == -1 else (self._length or 0)

    def _check_length(self):
        if self._length is None:
            raise Refused(411, 'length', 'The request does not say how long its body is.')
        if self._length < 0:
            raise Refused(400, 'length', 'The request gives the length of its body in a way that is not '
                          'understood.')
        if self._length > MAX_BODY:
            raise Refused(413, 'tooBig', 'This is too big to save. The limit is %d MB.' % (MAX_BODY // 1048576))

    # ---- reading what was sent

    def handle_expect_100(self):
        # A client may ask "may I send the body?". The answer waits until the checks are done.
        self._may_continue = True
        return True

    def _body(self):
        """The body of the request as a JSON object."""
        if getattr(self, '_may_continue', False):
            self._may_continue = False
            self.wfile.write(b'HTTP/1.1 100 Continue\r\n\r\n')
        try:
            raw = self.rfile.read(self._length)
        except _LATE:
            self._body_left = 0
            raise Refused(408, 'timeout', 'The request took too long to arrive.') from None
        self._body_left = 0
        if len(raw) != self._length:
            raise Refused(400, 'badRequest', 'The request ended before all of it had arrived.')
        try:
            data = json.loads(raw.decode('utf-8'), object_pairs_hook=_no_twice, parse_constant=_no_constant,
                              parse_int=_small_int)
        except (ValueError, RecursionError):
            raise Refused(400, 'badRequest', 'The request body is not valid JSON.') from None
        if not isinstance(data, dict):
            raise Refused(400, 'badRequest', 'The request body must be a JSON object.')
        return data

    @staticmethod
    def _field(data, name, kind):
        """One named value of the body, of the kind that is expected."""
        wrong = Refused(400, 'badRequest', 'The request is missing "' + name + '", or it is of the wrong kind.')
        value = data.get(name)
        if kind == 'text':
            if not isinstance(value, str):
                raise wrong
        elif kind == 'hash':
            if name not in data or not (value is None or (isinstance(value, str) and SHA256.fullmatch(value))):
                raise wrong
        elif kind == 'yes':
            if value is not None and not isinstance(value, bool):
                raise wrong
            value = bool(value)
        return value

    def _query(self, query, *names):
        """The named values of the part of the address after the question mark."""
        try:
            given = parse_qs(query, keep_blank_values=True, encoding='utf-8', errors='strict', max_num_fields=16)
        except ValueError:
            raise Refused(400, 'badRequest', NOT_UNDERSTOOD) from None
        values = []
        for name in names:
            if len(given.get(name, ())) != 1:
                raise Refused(400, 'badRequest', 'The address must say "' + name + '" once.')
            values.append(given[name][0])
        return values

    # ---- the API

    def _get_info(self, query):
        self._json(self.server.checkout.info())

    def _get_config(self, query):
        self._json(self.server.checkout.read_config())

    def _get_shader(self, query):
        name, = self._query(query, 'file')
        self._json(self.server.checkout.read_shader(name))

    def _get_list(self, query):
        kind, = self._query(query, 'kind')
        if kind not in FOLDERS:
            raise Refused(400, 'badRequest', 'The kind must be shaders, images or video.')
        self._json({'files': self.server.checkout.list(kind)})

    def _get_asset(self, query):
        kind, name = self._query(query, 'kind', 'file')
        if kind not in ('images', 'video'):
            raise Refused(400, 'badRequest', 'The kind must be images or video.')
        self._stream(*self.server.checkout.open_asset(kind, name))

    def _put_shader(self, query):
        data = self._body()
        name = self._field(data, 'file', 'text')
        text = self._field(data, 'text', 'text')
        base = self._field(data, 'baseHash', 'hash')
        self._json(self.server.checkout.write_shader(name, text, base, self._field(data, 'allowLink', 'yes')))

    def _put_config(self, query):
        data = self._body()
        text = self._field(data, 'animationsText', 'text')
        base = self._field(data, 'baseHash', 'hash')
        self._json(self.server.checkout.write_config(text, base, self._field(data, 'allowLink', 'yes')))

    # ---- answering

    def _send(self, status, kind, body=b'', length=None, extra=(), note=''):
        """Sends the first lines of an answer, and its body when it is given whole."""
        lines = ['HTTP/1.1 %d %s' % (status, REASONS.get(status, 'Error'))]
        headers = [
            ('Server', self.server_version),
            ('Date', self.date_time_string()),
            ('Content-Type', kind),
            ('Content-Length', str(len(body) if length is None else length)),
            ('Cache-Control', 'no-store'),
            ('X-Content-Type-Options', 'nosniff'),
            ('X-Frame-Options', 'SAMEORIGIN'),
            ('Connection', 'close'),
        ]
        lines.extend('%s: %s' % pair for pair in headers + list(extra))
        head = ('\r\n'.join(lines) + '\r\n\r\n').encode('latin-1')
        if getattr(self, 'command', None) == 'HEAD':
            body = b''
        self.close_connection = True
        self._answered = '%d%s' % (status, ' ' + note if note else '')
        self.wfile.write(head + body)

    def _json(self, value, status=200, extra=(), note=''):
        body = json.dumps(value, ensure_ascii=True, allow_nan=False).encode('ascii')
        self._send(status, JSON_TYPE, body, extra=extra, note=note)

    def _refuse(self, no, note=None):
        if getattr(self, '_answered', None):
            self._answered += ', then it broke off'     # the answer was on its way, too late to say no
            self.close_connection = True
            return
        extra = [('Allow', no.allow)] if no.allow else []
        self._json({'error': no.message, 'code': no.code}, no.status, extra, note or no.code)

    def _stream(self, opened, size, kind):
        """Sends a file as it is."""
        with opened:
            self._send(200, kind, length=size)
            while size > 0:
                piece = opened.read(min(size, 65536))
                if not piece:
                    break
                self.wfile.write(piece)
                size -= len(piece)

    def _drain(self):
        """Reads and throws away a body that was refused, so the client gets to see the answer."""
        if getattr(self, '_may_continue', False):
            return                          # the client asked first and was not told to go on
        left = DRAIN_BYTES if self._body_left is None else min(self._body_left, DRAIN_BYTES)
        end = time.monotonic() + DRAIN_SECONDS
        try:
            self.connection.shutdown(socket.SHUT_WR)
            while left > 0 and end > time.monotonic():
                self.connection.settimeout(max(0.01, end - time.monotonic()))
                piece = self.rfile.read1(min(left, 65536))
                if not piece:
                    break
                left -= len(piece)
        except (OSError, ValueError):
            pass

    # ---- the log: one line for each request, never a body

    def _note(self, words):
        method = _clean(getattr(self, 'command', None) or '?', 16)
        self.server.log('%s  %s %s  %s' % (time.strftime('%H:%M:%S'), method, _clean(self._target() or '?'), words))

    def send_error(self, code, message=None, explain=None):
        # The standard library calls this for a request it could not even read.
        status = int(code) if int(code) in REASONS and int(code) >= 400 else 400
        self._answered = None
        try:
            self._refuse(Refused(status, 'badRequest', NOT_UNDERSTOOD))
        except _GONE:
            self.close_connection = True
        self._note(self._answered or 'no answer, the client went away')
        self._body_left = None              # how much more the client sent is not known
        self._drain()

    def log_message(self, format, *args):
        # The standard library's own remarks, a timeout for instance.
        self.server.log('%s  %s' % (time.strftime('%H:%M:%S'), re.sub(r'[^\x20-\x7e]', '?', format % args)[:200]))


# ---- the server and its start

def _to_stderr(line):
    try:
        sys.stderr.write(line + '\n')
        sys.stderr.flush()
    except Exception:
        pass                                # a terminal that went away must not stop the server


class ShaderMakerServer(ThreadingHTTPServer):
    """The server. It listens on this computer only and answers each request in its own thread.

    root is the engine folder. tool is the folder with index.html in it (this
    file's own folder when left out). log is called with one line of text for
    each request. Port 0 means any free port, .port says which one it got.
    """

    daemon_threads = True
    request_queue_size = 128                # the page asks for many files at once, none of them may be turned away
    allow_reuse_address = os.name != 'nt'   # so that a restart right after a stop works
    allow_reuse_port = False                # and no other program can listen on the same port with us

    def __init__(self, root, port=DEFAULT_PORT, tool=None, log=None):
        if tool is None:
            tool = os.path.dirname(os.path.abspath(__file__))
        self.checkout = Checkout(root, tool)
        self.log = log if log is not None else _to_stderr
        ThreadingHTTPServer.__init__(self, (ADDRESS, port), Handler)
        self.port = self.server_address[1]
        self.url = 'http://%s:%d/' % (NAMES[0], self.port)
        # for each name the browser may use in its Host line: the origins that go with it
        self.origins = {}
        for name in NAMES:
            host = '%s:%d' % (name, self.port)
            self.origins[host] = {'http://' + host}
            if self.port == 80:             # a browser leaves the standard port out
                self.origins[host].add('http://' + name)
                self.origins[name] = self.origins[host]

    def server_bind(self):
        # The standard library asks the network for this computer's name here.
        # That can take seconds and nothing uses the answer.
        socketserver.TCPServer.server_bind(self)
        self.server_name = ADDRESS
        self.server_port = self.server_address[1]

    def handle_error(self, request, client_address):
        problem = sys.exc_info()[1]
        self.log('%s  a connection broke (%s)' % (time.strftime('%H:%M:%S'), _clean(type(problem).__name__, 60)))


def _port(text):
    try:
        port = int(text)
    except ValueError:
        port = -1
    if not 0 <= port <= 65535:
        raise argparse.ArgumentTypeError('the port is a number from 0 to 65535')
    return port


def _open_browser(url):
    try:
        import webbrowser
        opened = webbrowser.open(url)
    except Exception:
        opened = False
    if not opened:
        _to_stderr('The browser could not be opened. Open %s yourself.' % url)


def main(argv=None):
    here = os.path.dirname(os.path.abspath(__file__))
    parser = argparse.ArgumentParser(
        description='Starts the shader maker on this computer. It shows the page in your browser and lets it '
                    'read and save the animations of your engine folder. Only this computer can reach it. '
                    'Stop it with Ctrl C.')
    parser.add_argument('--root', metavar='FOLDER',
                        help='your engine folder, the one with config.yaml in it. When you leave this out it '
                             'is the folder two levels above this file, which is right when the tool sits in '
                             'tools/shader-maker of the engine.')
    parser.add_argument('--port', metavar='NUMBER', type=_port, default=DEFAULT_PORT,
                        help='the number at the end of the address, %d when you leave this out. Pick another '
                             'one when that one is taken.' % DEFAULT_PORT)
    parser.add_argument('--open', action='store_true', help='also open the page in your browser')
    args = parser.parse_args(argv)

    root = args.root if args.root else os.path.join(here, os.pardir, os.pardir)
    if not os.path.isdir(root):
        _to_stderr('%s is not a folder, so the shader maker has nothing to work on.' % root)
        return 1
    try:
        server = ShaderMakerServer(root, args.port)
    except OSError as problem:
        if problem.errno == errno.EADDRINUSE:
            _to_stderr('Port %d is already in use, so close the other program or pick another port with --port.'
                       % args.port)
        else:
            _to_stderr('The shader maker could not start on port %d (%s).'
                       % (args.port, problem.strerror or 'no reason given'))
        return 1

    found = server.checkout.info()
    if not found['hasConfig'] or found['layout'] == 'none':
        _to_stderr('%s does not look like an engine folder (no config.yaml or no assets/shaders/animations in '
                   'it). The page opens, but it has nothing to read or save there. Use --root to point at '
                   'your engine folder.' % server.checkout.root)
    if yaml is None:
        _to_stderr('A note: PyYAML is not installed for this Python. Everything works without it, but the '
                   "tool can't double check that the suit will still read config.yaml after a save.")
    try:
        print('Shader maker is ready at %s (Ctrl C stops it)' % server.url, flush=True)
    except Exception:
        pass
    if args.open:
        threading.Thread(target=_open_browser, args=(server.url,), daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        # a save that is half way gets to finish before the program ends
        if server.checkout.lock.acquire(timeout=5):
            server.checkout.lock.release()
    _to_stderr('\nShader maker stopped.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
