#!/usr/bin/env python3
"""Tests for server.py, the shader maker's local server.

Run them with:

    python3 tools/shader-maker/tests/test_server.py

Every test builds a throwaway engine folder with a fake password and a fake
token in its config.yaml, starts the server on a free port and talks to it
the way a browser would, and the way an attacker would. Each answer of each
test is also checked for the two secrets and for the headers that must
always be there, so the whole run is one long walk over the server.
"""

import errno
import hashlib
import http.client
import importlib.util
import json
import os
import re
import shutil
import signal
import socket
import stat
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zlib
from unittest import mock
from urllib.parse import quote

sys.dont_write_bytecode = True      # loading server.py must not leave a __pycache__ in the tool's folder

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.dirname(HERE)
SERVER_PY = os.path.join(TOOL, 'server.py')


def load_server():
    spec = importlib.util.spec_from_file_location('shader_maker_server', SERVER_PY)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


server = load_server()

PASSWORD = 'FAKE-PASSWORD-do-not-leak-7731'
TOKEN = 'FAKE-TOKEN-do-not-leak-9042'
SECRETS = (PASSWORD, TOKEN, 'do-not-leak')
BODY_MARK = 'BODY-MARK-never-in-the-log'

CONFIG = '''# A pretend engine config for the tests
default_animation: one

display:
  width: 720
  height: 720
  mirror_mode: auto

# network settings
networking:
  ssid: "suit-net"
  password: "FAKE-PASSWORD-do-not-leak-7731"

animations:
  # the first one
  one:
    type: base
    name: "One"
    emoji: "\U0001F506"
    left_shader: "one.glsl"
    right_shader: "one.glsl"
    uniforms:
      speed: {type: "float", value: 0.5, min: 0.0, max: 1.0, step: 0.01}

  two:
    type: base
    name: "Two"
    left_shader: "two.glsl"
    right_shader: "two.glsl"

# sound
audio_capture:
  max_freq_hz: 6000

transitions:
  duration: 0.75

# casting
cast:
  token: "FAKE-TOKEN-do-not-leak-9042"
  enabled: true
'''

ANIMATIONS = CONFIG[CONFIG.index('animations:'):CONFIG.index('audio_capture:')]
DISPLAY = 'display:\n  width: 720\n  height: 720\n  mirror_mode: auto\n'
AUDIO = 'audio_capture:\n  max_freq_hz: 6000\n'
TRANSITIONS = 'transitions:\n  duration: 0.75\n'
ONE = ('#version 300 es\nprecision highp float;\n// One \u2764\nout vec4 fragColor;\n'
       'void main() { fragColor = vec4(1.0); }\n')
TWO = '#version 300 es\nprecision highp float;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(0.5); }\n'
INDEX = '<!DOCTYPE html>\n<title>pretend page</title>\n'
REQUEST_LINE = re.compile(r'^\d\d:\d\d:\d\d  \S+ \S+  \S')


def sha(data):
    if isinstance(data, str):
        data = data.encode('utf-8')
    return hashlib.sha256(data).hexdigest()


def write(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as out:
        out.write(data.encode('utf-8') if isinstance(data, str) else data)


def read(path):
    with open(path, 'rb') as f:
        return f.read()


def tiny_png():
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 1, 1, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(b'\x00\xff\x80\x00')) + chunk(b'IEND', b''))


def try_out(what):
    """Finds out what this computer does, in a folder of its own."""
    folder = tempfile.mkdtemp(prefix='sm-try-')
    try:
        return what(folder)
    except (OSError, NotImplementedError, AttributeError):
        return False
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def makes_links(folder):
    os.symlink('a', os.path.join(folder, 'b'))
    return True


def ignores_capitals(folder):
    write(os.path.join(folder, 'a.txt'), 'a')
    return os.path.exists(os.path.join(folder, 'A.TXT'))


CAN_LINK = try_out(makes_links)
IGNORES_CAPITALS = try_out(ignores_capitals)
POSIX = os.name == 'posix'
NOT_ROOT = POSIX and hasattr(os, 'getuid') and os.getuid() != 0
PNG = tiny_png()


def build(root, tool):
    """A pretend engine folder, with the tool's own folder inside it like in the real one."""
    write(os.path.join(root, 'config.yaml'), CONFIG)
    shaders = os.path.join(root, 'assets', 'shaders', 'animations')
    write(os.path.join(shaders, 'one.glsl'), ONE)
    write(os.path.join(shaders, 'two.glsl'), TWO)
    write(os.path.join(shaders, 'notes.txt'), 'not a shader')
    write(os.path.join(shaders, 'one.glsl.v2'), 'an older one')
    write(os.path.join(shaders, '.hidden.glsl'), 'hidden')
    write(os.path.join(shaders, 'bad name.glsl'), 'a space in the name')
    write(os.path.join(shaders, '_retired', 'old.glsl'), 'retired')
    os.makedirs(os.path.join(shaders, 'folder.glsl'))
    images = os.path.join(root, 'assets', 'images')
    write(os.path.join(images, 'dot.png'), PNG)
    write(os.path.join(images, 'Photo.JPG'), b'\xff\xd8\xff\xe0 pretend jpeg')
    write(os.path.join(images, 'notes.txt'), 'not a picture')
    if CAN_LINK:
        os.symlink('one.glsl', os.path.join(shaders, 'link.glsl'))
        os.symlink('link.glsl', os.path.join(shaders, 'chain.glsl'))
        os.symlink(os.path.join(shaders, 'two.glsl'), os.path.join(shaders, 'absolute.glsl'))
        os.symlink(os.path.join('..', '..', '..', 'config.yaml'), os.path.join(shaders, 'escape.glsl'))
        os.symlink(os.path.join('_retired', 'old.glsl'), os.path.join(shaders, 'deep.glsl'))
        os.symlink('notes.txt', os.path.join(shaders, 'alias.glsl'))
        os.symlink('missing.glsl', os.path.join(shaders, 'broken.glsl'))
        os.symlink('loop.glsl', os.path.join(shaders, 'loop.glsl'))
        os.symlink(os.path.join('..', '..', 'config.yaml'), os.path.join(images, 'leak.png'))

    write(os.path.join(tool, 'index.html'), INDEX)
    write(os.path.join(tool, 'server.py'), '# SERVER-SOURCE-MARK\n')
    write(os.path.join(tool, 'css', 'style.css'), 'body { color: red }\n')
    write(os.path.join(tool, 'js', 'core.js'), "'use strict'\n")
    write(os.path.join(tool, 'js', 'data.json'), '{"a": 1}\n')
    write(os.path.join(tool, 'js', '.secret.js'), 'hidden\n')
    write(os.path.join(tool, 'js', 'tests', 'deep.js'), 'a test\n')
    write(os.path.join(tool, 'img', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>\n')
    write(os.path.join(tool, 'img', 'dot.png'), PNG)
    for name in ('pic.jpg', 'pic.jpeg', 'pic.gif', 'pic.webp', 'clip.mp4', 'clip.webm'):
        write(os.path.join(tool, 'img', name), b'pretend ' + name.encode())
    write(os.path.join(tool, 'favicon.ico'), b'\x00\x00\x01\x00')
    write(os.path.join(tool, 'extras', 'readme.md'), '# hello\n')
    write(os.path.join(tool, 'extras', 'notes.txt'), 'notes \u00e9\n')
    write(os.path.join(tool, 'extras', 'sample.glsl'), 'void main() {}\n')
    write(os.path.join(tool, 'extras', 'sample.yaml'), 'a: 1\n')
    write(os.path.join(tool, 'extras', 'tool.py'), 'print(1)\n')
    write(os.path.join(tool, 'extras', 'run.sh'), 'echo 1\n')
    write(os.path.join(tool, 'extras', 'noext'), 'no extension\n')
    write(os.path.join(tool, 'extras', 'folder.css', 'inside.txt'), 'in a folder with a dot\n')
    write(os.path.join(tool, 'backups', '2026-01-01_000000_config.yaml'), CONFIG)
    write(os.path.join(tool, 'tests', 'test_x.js'), 'a test\n')
    write(os.path.join(tool, 'tests', 'fixtures', 'a.glsl'), 'a fixture\n')
    write(os.path.join(tool, '.gitignore'), 'backups/\n')
    write(os.path.join(tool, '.hidden', 'secret.txt'), 'hidden\n')
    if CAN_LINK:
        os.symlink(os.path.join('..', '..', 'config.yaml'), os.path.join(tool, 'leak.yaml'))
        os.symlink('server.py', os.path.join(tool, 'inner.txt'))
        os.symlink('backups', os.path.join(tool, 'bk'))
        os.symlink(os.path.join('extras', 'notes.txt'), os.path.join(tool, 'fine.txt'))


def snapshot(folder):
    """Everything under a folder: every name, what it is, its permissions and its bytes."""
    found = {}
    for here, folders, files in os.walk(folder):
        for name in folders + files:
            path = os.path.join(here, name)
            info = os.lstat(path)
            if stat.S_ISLNK(info.st_mode):
                found[path] = ('link', os.readlink(path))
            elif stat.S_ISDIR(info.st_mode):
                found[path] = ('folder',)
            elif stat.S_ISREG(info.st_mode):
                found[path] = ('file', stat.S_IMODE(info.st_mode), sha(read(path)))
            else:
                found[path] = ('other',)
    return found


class ServerCase(unittest.TestCase):
    """A fresh pretend engine folder and a running server for every test."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='sm-test-')
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.root = os.path.join(os.path.realpath(self.tmp), 'engine')
        self.tool = os.path.join(self.root, 'tools', 'shader-maker')
        build(self.root, self.tool)
        self.shaders = os.path.join(self.root, 'assets', 'shaders', 'animations')
        self.images = os.path.join(self.root, 'assets', 'images')
        self.config_path = os.path.join(self.root, 'config.yaml')
        self.backups = os.path.join(self.tool, 'backups')
        self.log = []
        self.counting = threading.Lock()
        self.sent = 0           # requests made
        self.checked = 0        # answers looked at
        self.start()

    def start(self, root=None):
        self.srv = server.ShaderMakerServer(root or self.root, port=0, tool=self.tool, log=self.log.append)
        self.port = self.srv.port
        self.host = '127.0.0.1:%d' % self.port
        thread = threading.Thread(target=self.srv.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True)
        thread.start()
        self.addCleanup(self.stop, self.srv, thread)

    def request_lines(self):
        return [line for line in list(self.log) if REQUEST_LINE.match(line)]

    def stop(self, srv, thread):
        srv.shutdown()
        srv.server_close()
        thread.join(10)
        # one line in the log for each request, and never a body or a secret in it
        end = time.time() + 5
        while len(self.request_lines()) < self.sent and time.time() < end:
            time.sleep(0.01)
        self.assertEqual(len(self.request_lines()), self.sent, self.log[-5:])
        for line in self.log:
            self.assertNotIn('\n', line)
            self.assertNotIn(BODY_MARK, line)
            self.assertNotIn(PASSWORD, line)
            self.assertIsNone(re.search(r'[^\x20-\x7e]', line), repr(line))

    def count(self, sent=0, checked=0):
        with self.counting:
            self.sent += sent
            self.checked += checked

    # ---- talking to the server

    def look(self, path, status, headers, body):
        """What must hold for every answer the server ever gives."""
        self.count(checked=1)
        names = [name.lower() for name, _ in headers]
        values = dict((name.lower(), value) for name, value in headers)
        blob = body + repr(headers).encode('utf-8')
        for secret in SECRETS:
            self.assertNotIn(secret.encode('utf-8'), blob, 'a secret left the server at ' + path)
        self.assertEqual(values.get('cache-control'), 'no-store', path)
        self.assertEqual(values.get('x-content-type-options'), 'nosniff', path)
        self.assertEqual(values.get('connection'), 'close', path)
        self.assertEqual([name for name in names if name.startswith('access-control')], [], path)
        self.assertEqual(len(names), len(set(names)), 'a header twice')
        api = path.split('?')[0] == '/api' or path.startswith('/api/')
        if status != 200 or (api and not path.startswith('/api/asset')):
            self.assertEqual(values.get('content-type'), 'application/json; charset=utf-8', path)
        if status != 200 and body:
            said = json.loads(body.decode('ascii'))
            self.assertEqual(sorted(said), ['code', 'error'], path)
            self.assertTrue(isinstance(said['error'], str) and said['error'].strip(), path)
            self.assertRegex(said['code'], r'^[A-Za-z]+$')
            for mark in (';', '\u2014', '\u2013'):
                self.assertNotIn(mark, said['error'])

    def ask(self, method, path, body=None, headers=None, page=True):
        """One request, sent the way a browser sends it. Returns (status, headers, body)."""
        send = {}
        if page:
            send['X-Shader-Maker'] = '1'
        if body is not None and not isinstance(body, bytes):
            body = json.dumps(body).encode('utf-8')
            send['Content-Type'] = 'application/json'
        send.update(headers or {})
        self.count(sent=1)
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=30)
        try:
            conn.request(method, path, body=body, headers=send)
            answer = conn.getresponse()
            data = answer.read()
            self.look(path, answer.status, answer.getheaders(), data)
            return answer.status, dict((k.lower(), v) for k, v in answer.getheaders()), data
        finally:
            conn.close()

    def raw(self, data, path='/raw', half_close=True):
        """Bytes sent as they are. Returns (status, headers, body)."""
        self.count(sent=1)
        with socket.create_connection(('127.0.0.1', self.port), timeout=30) as sock:
            sock.sendall(data)
            if half_close:
                sock.shutdown(socket.SHUT_WR)
            blob = b''
            while True:
                piece = sock.recv(65536)
                if not piece:
                    break
                blob += piece
        return self.parse(blob, path)

    def parse(self, blob, path='/raw'):
        self.assertTrue(blob.startswith(b'HTTP/1.1 '), blob[:60])
        head, _, body = blob.partition(b'\r\n\r\n')
        lines = head.decode('latin-1').split('\r\n')
        status = int(lines[0].split(' ')[1])
        headers = [(line.partition(':')[0].strip(), line.partition(':')[2].strip()) for line in lines[1:]]
        self.look(path, status, headers, body)
        return status, dict((k.lower(), v) for k, v in headers), body

    def request_bytes(self, method, path, body=b'', headers=(), host=True, page=True):
        lines = ['%s %s HTTP/1.1' % (method, path)]
        if host:
            lines.append('Host: ' + self.host)
        if page:
            lines.append('X-Shader-Maker: 1')
        lines.extend(headers)
        return ('\r\n'.join(lines) + '\r\n\r\n').encode('latin-1') + body

    @staticmethod
    def code_of(status, data):
        """(status, code) of an answer, so that a wrong one shows up whole in the test report."""
        try:
            return status, json.loads(data.decode('ascii'))['code']
        except (ValueError, KeyError, TypeError):
            return status, data[:80]

    def json(self, method, path, body=None, status=200, **more):
        got, _, data = self.ask(method, path, body, **more)
        self.assertEqual(got, status, (method, path, data[:300]))
        return json.loads(data.decode('ascii'))

    def refused(self, method, path, status, code, body=None, **more):
        got, headers, data = self.ask(method, path, body, **more)
        self.assertEqual(self.code_of(got, data), (status, code), (method, path, data[:300]))
        return json.loads(data.decode('ascii'))['error']

    def raw_refused(self, data, status, code, **more):
        got, headers, body = self.raw(data, **more)
        self.assertEqual(self.code_of(got, body), (status, code), (data[:80], body[:300]))
        return headers

    def save_shader(self, name, text, base, status=200, headers=None, **more):
        body = {'file': name, 'text': text, 'baseHash': base}
        body.update(more)
        return self.json('PUT', '/api/shader', body, status, headers=headers)

    def save_config(self, text, base, status=200, headers=None, **more):
        body = {'animationsText': text, 'baseHash': base}
        body.update(more)
        return self.json('PUT', '/api/config', body, status, headers=headers)

    def block(self):
        """The animations block as the server gives it: (text, hash)."""
        got = self.json('GET', '/api/config')['blocks']['animations']
        return got['text'], got['hash']

    def copies(self):
        return sorted(name for name in os.listdir(self.backups) if not name.startswith('2026-01-01_000000'))

    def leftovers(self):
        return [path for path in snapshot(self.tmp) if path.endswith('.tmp')]


# ---- the text rules, without a server

class TestBlocks(unittest.TestCase):

    def blocks(self, text):
        return [(name, text[a:b]) for name, a, b in server.scan_blocks(text)]

    def test_a_block_runs_to_the_line_before_the_next_key(self):
        text = ('# top\n\nfirst: 1\n\n# about second\nsecond:\n  a: 1\n  # inside\n\n  b: 2\n# about third\n\n'
                'third: {a: 1}\n')
        self.assertEqual(self.blocks(text), [
            ('first', 'first: 1\n\n# about second\n'),
            ('second', 'second:\n  a: 1\n  # inside\n\n  b: 2\n# about third\n\n'),
            ('third', 'third: {a: 1}\n'),
        ])

    def test_the_real_shape(self):
        found = self.blocks(CONFIG)
        self.assertEqual([name for name, _ in found], ['default_animation', 'display', 'networking', 'animations',
                                                       'audio_capture', 'transitions', 'cast'])
        self.assertEqual(''.join(text for _, text in found), CONFIG[CONFIG.index('default_animation'):])
        self.assertEqual(dict(found)['animations'], ANIMATIONS)
        self.assertTrue(dict(found)['display'].endswith('\n# network settings\n'))

    def test_line_endings(self):
        self.assertEqual(self.blocks('a: 1\r\nb:\r\n  c: 2\r\nd: 3'),
                         [('a', 'a: 1\r\n'), ('b', 'b:\r\n  c: 2\r\n'), ('d', 'd: 3')])
        # YAML also ends a line on these, so a key behind one of them starts a block
        for odd in ('\r', '\x85', '\u2028', '\u2029'):
            self.assertEqual(self.blocks('a: 1' + odd + 'secret: 2\n'),
                             [('a', 'a: 1' + odd), ('secret', 'secret: 2\n')])
        self.assertEqual(server.split_lines('a\nbc\r\nd'), [(0, 1, 2), (2, 4, 6), (6, 7, 7)])
        self.assertEqual(server.split_lines('a\nbc\r\nd', 2, 6), [(2, 4, 6)])
        self.assertEqual(server.split_lines('a\nbc\r\nd', 2, 3), [(2, 3, 3)])
        self.assertEqual(server.split_lines(''), [])

    def test_what_starts_a_block(self):
        for line, name in (('animations:', 'animations'), ('animations: {}', 'animations'), ('a.b-c_d: 1', 'a.b-c_d'),
                           ('x:\t1', 'x'), ('9: 1', '9')):
            self.assertEqual(server.top_key(line), name, line)
        # unusual ways to write a key still end the block above them, without a name
        for line in ('"networking": 1', "'networking': 1", 'net working: 1', 'networking : 1', '? networking', '?',
                     ': value', '{a: 1}: 2', '[a]: 1', '&x key: 1', '!!str key: 1', '<<: 1', '-key: 1',
                     '\xa0key: 1', 'k\u00e9y: 1', '%TAG ! tag:x,2000:'):
            self.assertEqual(server.top_key(line), '', line)
        for line, mark in (('---', '---'), ('--- ', '---'), ('---\t# x', '---'), ('...', '...'), ('... ', '...')):
            self.assertEqual(server.top_key(line), mark, line)
        for line in ('', '  a: 1', '\ta: 1', '# a: 1', '#', '- a: 1', '-', '-\ta: 1', 'no colon here', 'http://x/y',
                     'a:b', '----', '....', '}', '%YAML 1.1'):
            self.assertIsNone(server.top_key(line), line)

    def test_a_part_that_is_not_known_never_ends_up_in_a_block_that_is_sent(self):
        for key in ('"networking":', "'networking':", 'net working:', 'networking :', '? networking\n:',
                    '---\nnetworking:', '...\nnetworking:'):
            text = 'display:\n  w: 1\n' + key + '\n  password: ' + PASSWORD + '\n'
            found = dict(self.blocks(text))
            self.assertEqual(found['display'], 'display:\n  w: 1\n', key)

    def test_list_items_stay_with_their_block(self):
        self.assertEqual(self.blocks('a:\n- 1\n- b: 2\nc: 3\n'), [('a', 'a:\n- 1\n- b: 2\n'), ('c', 'c: 3\n')])

    def test_a_mark_at_the_start_of_the_file(self):
        self.assertEqual(self.blocks('\ufeffanimations:\n  a: 1\n'), [('animations', 'animations:\n  a: 1\n')])
        self.assertEqual(server.scan_blocks('\ufeffanimations:\n')[0][1], 1)

    def test_nothing_before_the_first_block(self):
        self.assertEqual(self.blocks('# only a comment\n\n'), [])
        self.assertEqual(self.blocks(''), [])
        self.assertEqual(self.blocks('  indented: 1\n'), [])

    def test_a_block_that_is_there_twice(self):
        blocks = server.scan_blocks('animations:\n  a: 1\nb: 2\nanimations:\n  c: 3\n')
        with self.assertRaises(server.Refused) as no:
            server.find_block(blocks, 'animations')
        self.assertEqual((no.exception.status, no.exception.code), (422, 'configShape'))
        self.assertEqual(server.find_block(blocks, 'b'), (19, 24))
        self.assertIsNone(server.find_block(blocks, 'display'))

    def test_where_the_words_of_a_block_end(self):
        def cut(text):
            return text[:server.content_end(text, 0, len(text))]
        self.assertEqual(cut('display:\n  w: 1\n\n# about the next part\n\n'), 'display:\n  w: 1\n')
        self.assertEqual(cut('display:\n  w: 1\n  # inside\n  h: 2\n  # at the end\n \t\n'),
                         'display:\n  w: 1\n  # inside\n  h: 2\n')
        self.assertEqual(cut('display:\r\n  w: 1\r\n# c\r\n'), 'display:\r\n  w: 1\r\n')
        self.assertEqual(cut('display:\n  w: 1'), 'display:\n  w: 1')
        self.assertEqual(cut('display: {w: 1}\n'), 'display: {w: 1}\n')
        self.assertEqual(cut('display:\n# only comments\n'), 'display:\n')
        text = 'a: 1\ndisplay:\n  w: 1\n# c\nb: 2\n'
        self.assertEqual(text[5:server.content_end(text, 5, 24)], 'display:\n  w: 1\n')

    def test_the_new_text_must_be_the_block_only(self):
        for fine in ('animations:\n', 'animations:', 'animations: {}\n', 'animations: # a comment\n',
                     'animations:\r\n  a: 1\r\n\r\n# c\r\n', 'animations:\n  a: 1\n \n\t\n#x\n\n',
                     'animations:\n  a: "\u00e9 \U0001F506 \ufeff"\n'):
            self.assertEqual(server.check_block(fine), fine)
        for bad in ('', 'x:\n', ' animations:\n', '\nanimations:\n', 'animations :\n', 'animations:x\n',
                    '"animations":\n', 'Animations:\n', 'animations\n', '\ufeffanimations:\n',
                    'animations:\nnetworking:\n  a: 1\n', 'animations:\n  a: 1\nb: 2\n', 'animations:\n  a: 1\n---\n',
                    'animations:\n- a\n', 'animations:\n\ta: 1\n', 'animations:\n  a: 1\n...\n', 'animations:\n}\n',
                    'animations:\n  a: 1\u2028networking:\n', 'animations:\n  a: 1\u2029b: 1\n',
                    'animations:\n  a: 1\x85b: 1\n', 'animations:\r  a: 1\n', 'animations:\n  a: 1\rb: 1\n',
                    'animations:\n  a: \x00\n', 'animations:\n  a: \x07\n', 'animations:\n  a: \x7f\n',
                    'animations:\n  a: \ufffe\n'):
            with self.assertRaises(server.Refused, msg=repr(bad)) as no:
                server.check_block(bad)
            self.assertEqual((no.exception.status, no.exception.code), (422, 'badBlock'), repr(bad))

    def put(self, text, block):
        blocks = server.scan_blocks(text)
        start, end, glue, block = server.place_block(text, blocks, block)
        new = text[:start] + glue + block + text[end:]
        self.assertEqual(server.check_layout(blocks, new, start, end, glue, block), server.scan_blocks(new))
        return new

    def test_putting_the_block_in(self):
        new = 'animations:\n  n: 1\n'
        self.assertEqual(self.put('a: 1\nanimations:\n  o: 0\nb: 2\n', new), 'a: 1\nanimations:\n  n: 1\nb: 2\n')
        # no line break at the end of the new text, and something follows: it gets one
        self.assertEqual(self.put('animations:\n  o: 0\nb: 2', 'animations:\n  n: 1'), 'animations:\n  n: 1\nb: 2')
        self.assertEqual(self.put('animations:\r\n  o: 0\r\nb: 2\r\n', 'animations:\r\n  n: 1'),
                         'animations:\r\n  n: 1\r\nb: 2\r\n')
        # the block is the last thing in the file: it is written as it is given
        self.assertEqual(self.put('a: 1\nanimations:\n  o: 0', 'animations:\n  n: 1'), 'a: 1\nanimations:\n  n: 1')
        self.assertEqual(self.put('a: 1\nanimations:\n  o: 0', new), 'a: 1\nanimations:\n  n: 1\n')
        # no block yet: it goes at the end
        self.assertEqual(self.put('a: 1\n', new), 'a: 1\n' + new)
        self.assertEqual(self.put('a: 1', new), 'a: 1\n' + new)
        self.assertEqual(self.put('a: 1\r\nb: 2', new), 'a: 1\r\nb: 2\r\n' + new)
        self.assertEqual(self.put('', new), new)
        self.assertEqual(self.put('# just a comment', new), '# just a comment\n' + new)
        self.assertEqual(self.put('\ufeff', new), '\ufeff' + new)
        self.assertEqual(self.put('---\na: 1\n', new), '---\na: 1\n' + new)

    def test_a_file_that_is_not_laid_out_in_blocks_gets_no_new_block(self):
        for text in ('{"a": 1}\n', '- a\n- b\n', 'just words\n', '"quoted": 1\n', 'a: 1\n...\n', '---\n',
                     '---\n"quoted": 1\n', '---\n- a\n- b\n', '---\n{"a": 1}\n'):
            with self.assertRaises(server.Refused, msg=text) as no:
                self.put(text, 'animations:\n')
            self.assertEqual(no.exception.code, 'configShape')

    def test_same_value(self):
        same = server.same_value
        nan = float('nan')
        self.assertTrue(same({'a': [1, 2.5, 'x', None, True, nan]}, {'a': [1, 2.5, 'x', None, True, nan]}))
        self.assertFalse(same({'a': 1}, {'a': True}))
        self.assertFalse(same({'a': 1}, {'a': 1.0}))
        self.assertFalse(same({'a': 1, 'b': 2}, {'b': 2, 'a': 1}))
        self.assertFalse(same([1, 2], [1, 2, 3]))
        self.assertFalse(same({'a': {'b': [1]}}, {'a': {'b': [2]}}))
        self.assertFalse(same([], {}))
        # values that are shared a great many times must not take for ever
        a = b = ['x'] * 9
        for _ in range(40):
            a, b = [a] * 9, [b] * 9
        started = time.time()
        self.assertTrue(same(a, b))
        self.assertLess(time.time() - started, 5)
        # and one that holds itself must not go round for ever
        loop_a, loop_b = [1], [1]
        loop_a.append(loop_a)
        loop_b.append(loop_b)
        self.assertTrue(same(loop_a, loop_b))

    @unittest.skipUnless(server.yaml, 'PyYAML is not installed here')
    def test_pyyaml_and_the_look_at_the_text_agree_or_not(self):
        def agree(text):
            value, keys, line = server.read_yaml(text)
            self.assertIsNone(line, text)
            return server.check_keys(server.scan_blocks(text), keys)
        for text in (CONFIG, CONFIG.replace('\n', '\r\n'), '\ufeff' + CONFIG, '', '# nothing\n', '---\na: 1\nb: 2\n',
                     'a: 1\n...\n', '%YAML 1.1\n---\na: 1\n', 'a: 1\nb: 2\na: 3\n', '"a": 1\n\'b\': 2\n',
                     'base: &b {x: 1}\n<<: *b\nc: 3\n', '9: 1\ntrue: 2\nnull: 3\n', 'a : 1\nb: 2\n',
                     'a:\n- 1\n- 2\nb: 3\n', 'a: 1\x85b: 2\n', '&k a: 1\n!!str b: 2\n', '- a\n- b\n', 'just words\n'):
            self.assertTrue(agree(text), repr(text)[:60])
        # a line that only looks like the start of a block, a start that the look at the text can't see
        for text in ('cast:\n  note: "see\ndisplay: none\n"\n  token: T\n', 'a: {x: 1,\ny: 2}\nb: 3\n',
                     '  a: 1\n  b: 2\n', '{a: 1, b: 2}\n', '? a\n: 1\n', 'a: "one\ntwo: three"\nb: 3\n'):
            self.assertFalse(agree(text), repr(text)[:60])
        for text, line in (('a: 1\nb: [1, 2\nc: 3\n', 2), ('a: 1\n\tb: 2\n', 1), ('a: \x07\n', -1),
                           ('a: 2001-99-99\n', -1), ('a: 1\n---\nb: 2\n', 1), ('a: *nothing\n', 0)):
            self.assertEqual(server.read_yaml(text), (None, None, line), repr(text))
        value, keys, line = server.read_yaml('a: 1\nb:\n  c: [1, 2]\n')
        self.assertEqual((value, keys, line), ({'a': 1, 'b': {'c': [1, 2]}}, [(0, 'a'), (5, 'b')], None))

    def test_names(self):
        for name in ('a.glsl', 'A9_b-c.d.glsl', '0.glsl', 'x.GLSL', 'a' * 76 + '.glsl'):
            self.assertEqual(server.check_name(name, ('glsl',)), name)
        self.assertEqual(server.check_name('Photo.JPG', ('png', 'jpg')), 'Photo.JPG')
        for name in ('', '.', '..', '.glsl', '.a.glsl', '-a.glsl', '_a.glsl', 'a', 'glsl', 'a.txt', 'a.glsl.txt',
                     'a..glsl', '../a.glsl', 'a/b.glsl', 'a\\b.glsl', '/a.glsl', 'a.glsl/', 'a.glsl\n', 'a.glsl\x00',
                     'a\x00.glsl', 'a b.glsl', ' a.glsl', 'a.glsl ', 'a.glsl.', '\u00e9.glsl', 'a\u2024glsl',
                     'a' * 77 + '.glsl', 'a:b.glsl', 'a*.glsl', 'a?.glsl', 'a%2e.glsl', '~a.glsl', None, 7, b'a.glsl',
                     ['a.glsl']):
            with self.assertRaises(server.Refused, msg=repr(name)) as no:
                server.check_name(name, ('glsl',))
            self.assertEqual((no.exception.status, no.exception.code), (400, 'badName'))
        # on Windows these names are devices, whatever comes after the dot
        for name in ('con.glsl', 'NUL.glsl', 'aux.x.glsl', 'com1.glsl', 'LPT9.glsl'):
            self.assertEqual(server.check_name(name, ('glsl',), windows=False), name)
            with self.assertRaises(server.Refused):
                server.check_name(name, ('glsl',), windows=True)
        self.assertEqual(server.check_name('console.glsl', ('glsl',), windows=True), 'console.glsl')


# ---- reading

class TestReading(ServerCase):

    def test_info(self):
        self.assertEqual(self.json('GET', '/api/info'),
                         {'root': self.root, 'layout': 'animations', 'hasConfig': True, 'version': 1, 'renderer': None})

    def test_info_says_what_the_renderer_knows(self):
        folder = os.path.join(self.root, 'engine', 'renderer')
        os.makedirs(folder)
        with open(os.path.join(folder, 'renderer.py'), 'w', encoding='utf-8') as f:
            f.write('program["iBoop"].value = 1\n# prevFrame\n')
        self.assertEqual(self.json('GET', '/api/info')['renderer'], ['iBoop', 'prevFrame'])
        with open(os.path.join(folder, 'shader_compiler.py'), 'w', encoding='utf-8') as f:
            f.write('"uses_audio_texture": True\n')
        self.assertEqual(self.json('GET', '/api/info')['renderer'], ['iBoop', 'prevFrame', 'uses_audio_texture'])

    def test_info_of_a_folder_that_is_no_engine(self):
        empty = os.path.join(self.tmp, 'empty')
        os.makedirs(empty)
        self.start(empty)
        self.assertEqual(self.json('GET', '/api/info'),
                         {'root': os.path.realpath(empty), 'layout': 'none', 'hasConfig': False, 'version': 1, 'renderer': None})
        self.refused('GET', '/api/config', 404, 'noConfig')
        self.refused('GET', '/api/shader?file=one.glsl', 404, 'notFound')
        self.refused('GET', '/api/asset?kind=images&file=dot.png', 404, 'notFound')
        for kind in ('shaders', 'images', 'video'):
            self.assertEqual(self.json('GET', '/api/list?kind=' + kind), {'files': []})
        self.refused('PUT', '/api/shader', 404, 'noFolder', {'file': 'new.glsl', 'text': 'x', 'baseHash': None})
        self.refused('PUT', '/api/config', 404, 'noConfig', {'animationsText': 'animations:\n', 'baseHash': None})
        self.assertEqual(snapshot(empty), {})

    def test_config_gives_the_four_blocks_and_nothing_else(self):
        got = self.json('GET', '/api/config')
        self.assertEqual(sorted(got), ['blocks', 'link'])
        self.assertIsNone(got['link'])
        blocks = got['blocks']
        self.assertEqual(sorted(blocks), ['animations', 'audio_capture', 'display', 'transitions'])
        # the animations come whole, with the comment and the empty line under them
        self.assertEqual(blocks['animations'], {'text': ANIMATIONS, 'hash': sha(ANIMATIONS)})
        self.assertTrue(ANIMATIONS.endswith('right_shader: "two.glsl"\n\n# sound\n'))
        # the three others stop at their last line that says something
        self.assertEqual(blocks['display'], {'text': DISPLAY})
        self.assertEqual(blocks['audio_capture'], {'text': AUDIO})
        self.assertEqual(blocks['transitions'], {'text': TRANSITIONS})
        # each block is a piece of the file, to the byte
        for block in blocks.values():
            self.assertIn(block['text'].encode('utf-8'), read(self.config_path))

    def test_config_with_blocks_missing(self):
        write(self.config_path, 'display:\n  width: 1\nnetworking:\n  password: ' + PASSWORD + '\n')
        self.assertEqual(self.json('GET', '/api/config'),
                         {'blocks': {'display': {'text': 'display:\n  width: 1\n'}}, 'link': None})
        for text in ('', '# nothing yet\n', '\ufeff'):
            write(self.config_path, text)
            self.assertEqual(self.json('GET', '/api/config'), {'blocks': {}, 'link': None})

    def test_config_in_other_shapes(self):
        # a first line with three dashes, a part that is there twice, keys in quotes: all fine to read
        text = ('---\n"networking":\n  password: ' + PASSWORD + '\nmqtt:\n  a: 1\n' + DISPLAY + 'mqtt:\n  a: 2\n'
                + "'cast':\n  token: " + TOKEN + '\n' + AUDIO)
        write(self.config_path, text)
        self.assertEqual(self.json('GET', '/api/config'),
                         {'blocks': {'display': {'text': DISPLAY}, 'audio_capture': {'text': AUDIO}}, 'link': None})

    def test_config_that_can_not_be_sent(self):
        write(self.config_path, CONFIG.encode('utf-8') + b'\xff\xfe')
        self.refused('GET', '/api/config', 422, 'encoding')
        write(self.config_path, CONFIG + 'display:\n  width: 2\n')
        self.refused('GET', '/api/config', 422, 'configShape')
        os.unlink(self.config_path)
        os.makedirs(self.config_path)
        self.refused('GET', '/api/config', 404, 'notFound')
        self.assertFalse(self.json('GET', '/api/info')['hasConfig'])

    @unittest.skipUnless(server.yaml, 'PyYAML is not installed here')
    def test_config_that_the_suit_could_not_read_is_not_sent(self):
        broken = CONFIG.replace('  enabled: true', '\tenabled: true')
        write(self.config_path, broken)
        said = self.refused('GET', '/api/config', 422, 'notYaml')
        self.assertIn('near line %d' % (broken[:broken.index('\tenabled')].count('\n') + 1), said)
        # the answer says where, never what
        self.assertNotIn('enabled', said)
        write(self.config_path, CONFIG.replace('width: 720', 'width: 2001-99-99'))
        said = self.refused('GET', '/api/config', 422, 'notYaml')
        self.assertNotIn('line', said)
        write(self.config_path, CONFIG + '---\nmore: 1\n')
        self.refused('GET', '/api/config', 422, 'notYaml')

    @unittest.skipUnless(server.yaml, 'PyYAML is not installed here')
    def test_config_that_is_laid_out_in_a_way_that_could_fool_the_tool_is_not_sent(self):
        # A text in quotes that runs over several lines. One of its lines looks
        # like the start of the display part, and the token comes after it.
        fooling = ('cast:\n  note: "see\ndisplay: none\n"\n  token: "' + TOKEN + '"\n'
                   + 'animations:\n  one:\n    name: "One"\n')
        write(self.config_path, fooling)
        self.refused('GET', '/api/config', 422, 'configShape')
        before = snapshot(self.tmp)
        self.refused('PUT', '/api/config', 422, 'configShape',
                     {'animationsText': 'animations:\n', 'baseHash': sha('animations:\n  one:\n    name: "One"\n')})
        self.assertEqual(snapshot(self.tmp), before)
        # the whole file moved to the right, a file written with brackets
        for text in (CONFIG.replace('\n', '\n  ')[:-2], '{display: {width: 1}, cast: {token: "' + TOKEN + '"}}\n'):
            write(self.config_path, '  ' + text if text.startswith('#') else text)
            self.refused('GET', '/api/config', 422, 'configShape')

    def test_a_comment_above_a_private_part_is_not_sent(self):
        # People write notes above a part. Such a note may hold what the part holds.
        text = CONFIG.replace('# network settings\n', '# network settings, the old password was ' + PASSWORD + '\n')
        text = text.replace('# casting\n', '# casting with ' + TOKEN + '\n')
        write(self.config_path, text)
        blocks = self.json('GET', '/api/config')['blocks']
        self.assertEqual(blocks['display'], {'text': DISPLAY})
        self.assertEqual(blocks['transitions'], {'text': TRANSITIONS})

    def test_shader(self):
        self.assertEqual(self.json('GET', '/api/shader?file=one.glsl'),
                         {'file': 'one.glsl', 'text': ONE, 'hash': sha(ONE), 'link': None})
        self.refused('GET', '/api/shader?file=nothing.glsl', 404, 'notFound')
        self.refused('GET', '/api/shader?file=folder.glsl', 404, 'notFound')

    def test_shader_that_is_no_text(self):
        write(os.path.join(self.shaders, 'latin.glsl'), b'// caf\xe9\n')
        self.refused('GET', '/api/shader?file=latin.glsl', 422, 'encoding')
        write(os.path.join(self.shaders, 'huge.glsl'), b'/' * (2 * 1024 * 1024 + 1))
        self.refused('GET', '/api/shader?file=huge.glsl', 422, 'tooBig')
        write(os.path.join(self.shaders, 'full.glsl'), b'/' * (2 * 1024 * 1024))
        self.assertEqual(len(self.json('GET', '/api/shader?file=full.glsl')['text']), 2 * 1024 * 1024)

    @unittest.skipUnless(POSIX and hasattr(os, 'mkfifo'), 'needs a named pipe')
    def test_a_pipe_does_not_hang_the_server(self):
        os.mkfifo(os.path.join(self.shaders, 'pipe.glsl'))
        started = time.time()
        self.refused('GET', '/api/shader?file=pipe.glsl', 404, 'notFound')
        self.assertNotIn('pipe.glsl', self.json('GET', '/api/list?kind=shaders')['files'])
        self.refused('PUT', '/api/shader', 422, 'taken', {'file': 'pipe.glsl', 'text': 'x', 'baseHash': None})
        self.assertLess(time.time() - started, 5)

    def test_lists(self):
        shaders = ['one.glsl', 'two.glsl']
        if CAN_LINK:
            shaders = ['absolute.glsl', 'chain.glsl', 'link.glsl'] + shaders
        self.assertEqual(self.json('GET', '/api/list?kind=shaders'), {'files': shaders})
        self.assertEqual(self.json('GET', '/api/list?kind=images'), {'files': ['Photo.JPG', 'dot.png']})
        self.assertEqual(self.json('GET', '/api/list?kind=video'), {'files': []})
        write(os.path.join(self.root, 'assets', 'video', 'b.webm'), b'webm')
        write(os.path.join(self.root, 'assets', 'video', 'a.mp4'), b'mp4')
        write(os.path.join(self.root, 'assets', 'video', 'c.mov'), b'mov')
        self.assertEqual(self.json('GET', '/api/list?kind=video'), {'files': ['a.mp4', 'b.webm']})
        for name in ('x.bmp', 'x.webp', 'x.gif', 'x.jpeg', 'x.svg', 'x.tiff', 'x.png.txt'):
            write(os.path.join(self.images, name), b'pretend')
        self.assertEqual(self.json('GET', '/api/list?kind=images'),
                         {'files': ['Photo.JPG', 'dot.png', 'x.bmp', 'x.gif', 'x.jpeg', 'x.webp']})
        # every name in a list can be asked for
        for name in self.json('GET', '/api/list?kind=shaders')['files']:
            self.assertEqual(self.json('GET', '/api/shader?file=' + name)['file'], name)
        for name in self.json('GET', '/api/list?kind=images')['files']:
            self.assertEqual(self.ask('GET', '/api/asset?kind=images&file=' + name)[0], 200)
        for kind in ('config', 'shader', '', '..', 'shaders/..', 'IMAGES'):
            self.refused('GET', '/api/list?kind=' + kind, 400, 'badRequest')
        self.refused('GET', '/api/list', 400, 'badRequest')

    def test_asset(self):
        status, headers, body = self.ask('GET', '/api/asset?kind=images&file=dot.png')
        self.assertEqual((status, headers['content-type'], body), (200, 'image/png', PNG))
        self.assertEqual(headers['content-length'], str(len(PNG)))
        status, headers, body = self.ask('GET', '/api/asset?kind=images&file=Photo.JPG')
        self.assertEqual((status, headers['content-type']), (200, 'image/jpeg'))
        big = os.urandom(300000)
        write(os.path.join(self.root, 'assets', 'video', 'clip.mp4'), big)
        status, headers, body = self.ask('GET', '/api/asset?kind=video&file=clip.mp4')
        self.assertEqual((status, headers['content-type'], body), (200, 'video/mp4', big))
        write(os.path.join(self.root, 'assets', 'video', 'clip.webm'), b'')
        status, headers, body = self.ask('GET', '/api/asset?kind=video&file=clip.webm')
        self.assertEqual((status, headers['content-type'], body), (200, 'video/webm', b''))
        self.refused('GET', '/api/asset?kind=images&file=nothing.png', 404, 'notFound')
        self.refused('GET', '/api/asset?kind=video&file=dot.png', 400, 'badName')
        self.refused('GET', '/api/asset?kind=images&file=notes.txt', 400, 'badName')
        self.refused('GET', '/api/asset?kind=images&file=clip.mp4', 400, 'badName')
        for kind in ('shaders', 'config', '', 'image'):
            self.refused('GET', '/api/asset?kind=' + kind + '&file=dot.png', 400, 'badRequest')
        self.refused('GET', '/api/asset?kind=images', 400, 'badRequest')
        self.refused('GET', '/api/asset?file=dot.png', 400, 'badRequest')

    @unittest.skipUnless(IGNORES_CAPITALS, 'this computer tells capitals from small letters')
    def test_a_name_in_other_capitals_is_another_name(self):
        # The suit tells ONE.glsl from one.glsl. A Mac does not. The server sides with the suit.
        self.refused('GET', '/api/shader?file=ONE.glsl', 404, 'notFound')
        self.refused('GET', '/api/shader?file=one.GLSL', 404, 'notFound')
        self.refused('GET', '/api/asset?kind=images&file=DOT.png', 404, 'notFound')
        self.refused('GET', '/api/asset?kind=images&file=photo.jpg', 404, 'notFound')
        before = snapshot(self.tmp)
        # writing over it can never work, so the answer is not the one for "this file exists"
        said = self.save_shader('ONE.glsl', 'taken over\n', None, 422)
        self.assertEqual(said['code'], 'taken')
        self.assertIn('capitals', said['error'])
        self.assertEqual(self.save_shader('ONE.glsl', 'taken over\n', sha(ONE), 409)['code'], 'conflict')
        self.assertEqual(snapshot(self.tmp), before)
        self.assertIn('one.glsl', os.listdir(self.shaders))
        self.assertNotIn('ONE.glsl', os.listdir(self.shaders))
        if CAN_LINK:
            os.symlink('ONE.glsl', os.path.join(self.shaders, 'capitals.glsl'))
            self.refused('GET', '/api/shader?file=capitals.glsl', 409, 'link')
            self.assertNotIn('capitals.glsl', self.json('GET', '/api/list?kind=shaders')['files'])
        os.rename(self.config_path, os.path.join(self.root, 'Config.yaml'))
        self.assertFalse(self.json('GET', '/api/info')['hasConfig'])
        self.refused('GET', '/api/config', 404, 'noConfig')
        self.assertEqual(self.save_config(ANIMATIONS, sha(ANIMATIONS), 404)['code'], 'noConfig')


# ---- names

BAD_NAMES = ['', '.', '..', '.glsl', '.hidden.glsl', '-dash.glsl', '_under.glsl', 'one', 'glsl', 'one.txt',
             'one.glsl.v2', 'one.glsl.txt', 'x..glsl', '../one.glsl', '../../../config.yaml', '..\\one.glsl',
             'sub/one.glsl', '_retired/old.glsl', 'sub\\one.glsl', '/etc/passwd', '/one.glsl', 'C:\\one.glsl',
             'one.glsl/', 'one.glsl\n', '\none.glsl', 'one.glsl\x00', 'one\x00.glsl', 'one.glsl\x00.png',
             'bad name.glsl', ' one.glsl', 'one.glsl ', 'one.glsl.', '\u00e9.glsl', 'one\u2024glsl',
             'a' * 77 + '.glsl', 'one:two.glsl', 'one*.glsl', '%2e%2e%2fone.glsl', 'one%00.glsl', '~one.glsl',
             'config.yaml', 'one.glsl;x.glsl']


class TestNames(ServerCase):

    def quote(self, name):
        return ''.join('%%%02X' % byte for byte in name.encode('utf-8'))

    def test_names_that_are_refused_when_reading(self):
        for name in BAD_NAMES:
            self.refused('GET', '/api/shader?file=' + self.quote(name), 400, 'badName')
        for name in ['', '..', '../dot.png', 'dot.png/', 'dot.png\x00', '.dot.png', 'dot', 'dot.png.exe', 'dot.svg',
                     '../../config.yaml', 'sub/dot.png', 'dot.png\n']:
            self.refused('GET', '/api/asset?kind=images&file=' + self.quote(name), 400, 'badName')

    def test_names_that_are_refused_when_saving(self):
        before = snapshot(self.tmp)
        for name in BAD_NAMES + [None, 7, True, ['one.glsl'], {'a': 1}]:
            for base in (None, sha(ONE)):
                got = self.json('PUT', '/api/shader', {'file': name, 'text': 'x', 'baseHash': base, 'allowLink': True},
                                400)
                self.assertEqual(got['code'], 'badName' if isinstance(name, str) else 'badRequest', repr(name))
        self.assertEqual(snapshot(self.tmp), before)

    def test_the_address_is_read_once_and_then_checked(self):
        # the percent signs are undone once, and what comes out is what gets checked
        self.assertEqual(self.json('GET', '/api/shader?file=one%2Eglsl')['file'], 'one.glsl')
        self.refused('GET', '/api/shader?file=%252e%252e%252fone.glsl', 400, 'badName')
        self.refused('GET', '/api/shader?file=one.glsl&file=two.glsl', 400, 'badRequest')
        self.refused('GET', '/api/shader?file=one.glsl&file=one.glsl', 400, 'badRequest')
        self.refused('GET', '/api/shader', 400, 'badRequest')
        self.refused('GET', '/api/shader?', 400, 'badRequest')
        self.refused('GET', '/api/shader?name=one.glsl', 400, 'badRequest')
        self.refused('GET', '/api/shader?file=%ff%fe.glsl', 400, 'badRequest')
        self.refused('GET', '/api/shader?' + '&'.join('a%d=1' % n for n in range(40)) + '&file=one.glsl', 400,
                     'badRequest')
        # something extra in the address does no harm
        self.assertEqual(self.json('GET', '/api/shader?file=one.glsl&v=3')['file'], 'one.glsl')
        self.assertEqual(self.json('GET', '/api/info?anything=1')['version'], 1)

    def test_addresses_that_are_not_there(self):
        for path in ('/api', '/api/', '/api/nothing', '/api/info/', '/api/info/x', '/api/config.yaml', '/api/shader/',
                     '/api/shader/one.glsl', '/api/INFO', '/api/../config.yaml', '/api/%69nfo'):
            self.refused('GET', path, 404, 'notFound')
            self.refused('PUT', path, 404, 'notFound', {'file': 'one.glsl'})
        self.raw_refused(self.request_bytes('GET', '//api/info'), 404, 'notFound')
        self.raw_refused(self.request_bytes('GET', '/api//info'), 404, 'notFound')
        self.raw_refused(self.request_bytes('GET', 'http://' + self.host + '/api/info'), 400, 'badRequest')
        self.raw_refused(self.request_bytes('GET', 'api/info'), 400, 'badRequest')
        self.raw_refused(self.request_bytes('GET', '*'), 400, 'badRequest')


# ---- links

@unittest.skipUnless(CAN_LINK, 'this computer does not make links')
class TestLinks(ServerCase):

    def test_reading_through_a_link(self):
        self.assertEqual(self.json('GET', '/api/shader?file=link.glsl'),
                         {'file': 'link.glsl', 'text': ONE, 'hash': sha(ONE), 'link': 'one.glsl'})
        self.assertEqual(self.json('GET', '/api/shader?file=chain.glsl')['link'], 'one.glsl')
        self.assertEqual(self.json('GET', '/api/shader?file=absolute.glsl'),
                         {'file': 'absolute.glsl', 'text': TWO, 'hash': sha(TWO), 'link': 'two.glsl'})

    def test_a_link_can_not_lead_out_of_its_folder(self):
        before = snapshot(self.tmp)
        self.refused('GET', '/api/shader?file=escape.glsl', 403, 'outside')
        self.refused('GET', '/api/shader?file=deep.glsl', 403, 'outside')
        self.refused('GET', '/api/shader?file=alias.glsl', 403, 'outside')
        self.refused('GET', '/api/asset?kind=images&file=leak.png', 403, 'outside')
        for name in ('escape.glsl', 'deep.glsl', 'alias.glsl'):
            for base in (None, sha(CONFIG), sha('retired'), sha('not a shader')):
                for allow in (True, False):
                    got = self.save_shader(name, 'stolen', base, 403, allowLink=allow)
                    self.assertEqual(got['code'], 'outside')
        self.assertEqual(snapshot(self.tmp), before)
        self.assertNotIn('escape.glsl', self.json('GET', '/api/list?kind=shaders')['files'])
        self.assertEqual(self.json('GET', '/api/list?kind=images')['files'], ['Photo.JPG', 'dot.png'])

    def test_a_link_to_nothing(self):
        before = snapshot(self.tmp)
        for name in ('broken.glsl', 'loop.glsl'):
            self.refused('GET', '/api/shader?file=' + name, 409, 'link')
            for base in (None, sha(ONE)):
                for allow in (True, False):
                    self.assertEqual(self.save_shader(name, 'x', base, 409, allowLink=allow)['code'], 'link')
        self.assertEqual(snapshot(self.tmp), before)

    def test_a_folder_that_is_a_link_is_followed(self):
        # the owner may keep the animations somewhere else. The names in it are still checked.
        elsewhere = os.path.join(os.path.realpath(self.tmp), 'elsewhere')
        shutil.move(self.shaders, elsewhere)
        os.symlink(elsewhere, self.shaders)
        self.assertEqual(self.json('GET', '/api/shader?file=one.glsl')['text'], ONE)
        self.assertEqual(self.json('GET', '/api/shader?file=link.glsl')['link'], 'one.glsl')
        self.refused('GET', '/api/shader?file=escape.glsl', 403, 'outside')
        self.save_shader('one.glsl', 'moved', sha(ONE))
        self.assertEqual(read(os.path.join(elsewhere, 'one.glsl')), b'moved')

    def test_saving_a_link_needs_a_yes(self):
        before = snapshot(self.tmp)
        for more in ({}, {'allowLink': False}, {'allowLink': None}):
            got = self.save_shader('link.glsl', 'new', sha(ONE), 409, **more)
            self.assertEqual(got['code'], 'link')
            self.assertIn('one.glsl', got['error'])
        # the link question comes before the one about a stale text
        self.assertEqual(self.save_shader('link.glsl', 'new', sha('stale'), 409)['code'], 'link')
        self.assertEqual(self.save_shader('link.glsl', 'new', None, 409)['code'], 'link')
        for wrong in ('yes', 1, 0, 'true', [], {}):
            self.assertEqual(self.save_shader('link.glsl', 'new', sha(ONE), 400, allowLink=wrong)['code'], 'badRequest')
        self.assertEqual(snapshot(self.tmp), before)

    def test_saving_a_link_with_a_yes_changes_the_file_it_leads_to(self):
        got = self.save_shader('link.glsl', 'through the link\n', sha(ONE), allowLink=True)
        self.assertEqual(got['hash'], sha('through the link\n'))
        self.assertTrue(os.path.islink(os.path.join(self.shaders, 'link.glsl')))
        self.assertEqual(os.readlink(os.path.join(self.shaders, 'link.glsl')), 'one.glsl')
        self.assertFalse(os.path.islink(os.path.join(self.shaders, 'one.glsl')))
        self.assertEqual(read(os.path.join(self.shaders, 'one.glsl')), b'through the link\n')
        # the copy carries the name of the file that really changed
        self.assertRegex(got['backup'], r'^backups/\d{4}-\d\d-\d\d_\d{6}_one\.glsl$')
        self.assertEqual(read(os.path.join(self.tool, got['backup'])), ONE.encode('utf-8'))
        for name in ('link.glsl', 'chain.glsl', 'one.glsl'):
            self.assertEqual(self.json('GET', '/api/shader?file=' + name)['text'], 'through the link\n')
        # the yes does not lift the other rules
        self.assertEqual(self.save_shader('link.glsl', 'again', sha(ONE), 409, allowLink=True)['code'], 'conflict')
        self.assertEqual(self.save_shader('link.glsl', 'again', None, 409, allowLink=True)['code'], 'exists')
        # and it does nothing for a file that is no link
        self.save_shader('two.glsl', 'plain\n', sha(TWO), allowLink=True)
        self.assertEqual(read(os.path.join(self.shaders, 'two.glsl')), b'plain\n')
        # a link to a link works the same way
        self.save_shader('chain.glsl', 'through two links\n', sha('through the link\n'), allowLink=True)
        self.assertEqual(read(os.path.join(self.shaders, 'one.glsl')), b'through two links\n')
        self.assertEqual(os.readlink(os.path.join(self.shaders, 'chain.glsl')), 'link.glsl')

    def test_config_that_is_a_link(self):
        real = os.path.join(self.root, 'config.mine.yaml')
        os.rename(self.config_path, real)
        os.symlink('config.mine.yaml', self.config_path)
        self.assertTrue(self.json('GET', '/api/info')['hasConfig'])
        # the page is told, so that it can ask before it saves
        self.assertEqual(self.json('GET', '/api/config')['link'], 'config.mine.yaml')
        text, base = self.block()
        self.assertEqual(text, ANIMATIONS)
        before = snapshot(self.tmp)
        new = text.replace('"One"', '"Uno"')
        got = self.save_config(new, base, 403)
        self.assertEqual(got['code'], 'link')
        self.assertIn('config.mine.yaml', got['error'])
        self.assertEqual(self.save_config(new, base, 403, allowLink=False)['code'], 'link')
        self.assertEqual(snapshot(self.tmp), before)
        got = self.save_config(new, base, allowLink=True)
        self.assertTrue(os.path.islink(self.config_path))
        self.assertEqual(read(real), CONFIG.replace('"One"', '"Uno"').encode('utf-8'))
        self.assertRegex(got['backup'], r'_config\.mine\.yaml$')
        self.assertEqual(read(os.path.join(self.tool, got['backup'])), CONFIG.encode('utf-8'))

    def test_config_that_is_a_link_to_somewhere_else(self):
        outside = os.path.join(self.tmp, 'outside.yaml')
        os.rename(self.config_path, outside)
        os.symlink(outside, self.config_path)
        before = snapshot(self.tmp)
        self.assertFalse(self.json('GET', '/api/info')['hasConfig'])
        self.refused('GET', '/api/config', 403, 'outside')
        for allow in (True, False):
            self.assertEqual(self.save_config(ANIMATIONS, sha(ANIMATIONS), 403, allowLink=allow)['code'], 'outside')
        self.assertEqual(snapshot(self.tmp), before)

    def test_pages_and_links(self):
        self.refused('GET', '/leak.yaml', 404, 'notFound', page=False)
        self.refused('GET', '/inner.txt', 403, 'forbidden', page=False)
        self.refused('GET', '/bk/2026-01-01_000000_config.yaml', 403, 'forbidden', page=False)
        status, headers, body = self.ask('GET', '/fine.txt', page=False)
        self.assertEqual((status, body), (200, 'notes \u00e9\n'.encode('utf-8')))


# ---- who may ask

class TestDoor(ServerCase):

    def test_host(self):
        port = self.port
        fine = ['127.0.0.1:%d' % port, 'localhost:%d' % port, 'LOCALHOST:%d' % port, 'LocalHost:%d' % port]
        for host in fine:
            self.assertEqual(self.json('GET', '/api/info', headers={'Host': host})['version'], 1)
            self.assertEqual(self.ask('GET', '/', headers={'Host': host}, page=False)[0], 200)
        other = port + 1 if port < 65535 else port - 1
        wrong = ['evil.example', 'evil.example:%d' % port, '127.0.0.1', 'localhost', '127.0.0.1:%d' % other,
                 'localhost:%d' % other, 'LOCALHOST:%d' % other, '127.0.0.1:80', 'localhost:8770' if port != 8770 else
                 'localhost:8771', 'localhost.evil.example:%d' % port, '127.0.0.1.evil.example:%d' % port,
                 'evil.example.localhost:%d' % port, 'sub.localhost:%d' % port, 'localhost.:%d' % port,
                 '[::1]:%d' % port, '0.0.0.0:%d' % port, '127.0.0.2:%d' % port, '127.1:%d' % port,
                 '2130706433:%d' % port, '0x7f.0.0.1:%d' % port, 'user@127.0.0.1:%d' % port,
                 '127.0.0.1:%d@evil.example' % port, '127.0.0.1:0%d' % port, '127.0.0.1:%d ' % port + 'x',
                 '127.0.0.1:+%d' % port, '127.0.0.1:%d:%d' % (port, port), 'http://127.0.0.1:%d' % port,
                 '127.0.0.1:%d/' % port, '127.0.0.1:%d,evil.example' % port, ':%d' % port, '']
        before = snapshot(self.tmp)
        for host in wrong:
            for method, path, body in (('GET', '/api/info', None), ('GET', '/api/config', None), ('GET', '/', None),
                                       ('GET', '/js/core.js', None), ('DELETE', '/api/info', None),
                                       ('PUT', '/api/shader', {'file': 'one.glsl', 'text': 'x', 'baseHash': sha(ONE)})):
                self.refused(method, path, 403, 'host', body, headers={'Host': host})
        self.assertEqual(snapshot(self.tmp), before)

    def test_host_missing_or_twice(self):
        self.raw_refused(b'GET /api/info HTTP/1.1\r\nX-Shader-Maker: 1\r\n\r\n', 403, 'host')
        self.raw_refused(b'GET /api/info HTTP/1.0\r\nX-Shader-Maker: 1\r\n\r\n', 403, 'host')
        self.raw_refused(b'GET / HTTP/1.0\r\n\r\n', 403, 'host')
        two = 'GET /api/info HTTP/1.1\r\nHost: %s\r\nHost: %s\r\nX-Shader-Maker: 1\r\n\r\n'
        self.raw_refused((two % (self.host, 'evil.example')).encode(), 403, 'host')
        self.raw_refused((two % ('evil.example', self.host)).encode(), 403, 'host')
        self.raw_refused((two % (self.host, self.host)).encode(), 403, 'host')
        folded = 'GET /api/info HTTP/1.1\r\nHost: %s\r\n evil.example\r\nX-Shader-Maker: 1\r\n\r\n' % self.host
        self.raw_refused(folded.encode(), 403, 'host')
        # with the old version of the language of the web a right Host still works
        old = 'GET /api/info HTTP/1.0\r\nHost: %s\r\nX-Shader-Maker: 1\r\n\r\n' % self.host
        self.assertEqual(self.raw(old.encode(), '/api/info')[0], 200)

    def test_the_page_header(self):
        paths = ('/api/info', '/api/config', '/api/shader?file=one.glsl', '/api/list?kind=shaders',
                 '/api/asset?kind=images&file=dot.png', '/api/nothing', '/api')
        for path in paths:
            self.refused('GET', path, 403, 'header', page=False)
            for value in ('0', '2', 'true', 'yes', '', '11', '1, 1', '1;', ' 1 1'):
                self.refused('GET', path, 403, 'header', page=False, headers={'X-Shader-Maker': value})
        before = snapshot(self.tmp)
        self.refused('PUT', '/api/shader', 403, 'header', {'file': 'one.glsl', 'text': 'x', 'baseHash': sha(ONE)},
                     page=False)
        self.refused('PUT', '/api/config', 403, 'header', {'animationsText': ANIMATIONS, 'baseHash': sha(ANIMATIONS)},
                     page=False)
        self.refused('POST', '/api/shader', 403, 'header', {'file': 'one.glsl', 'text': 'x', 'baseHash': sha(ONE)},
                     page=False)
        self.assertEqual(snapshot(self.tmp), before)
        twice = self.request_bytes('GET', '/api/info', headers=['X-Shader-Maker: 1'])
        self.raw_refused(twice, 403, 'header')
        # the name of a header can be written in any case, and spaces around the value do not count
        self.assertEqual(self.json('GET', '/api/info', page=False, headers={'x-shader-maker': ' 1 '})['version'], 1)
        # a page of the tool itself needs no header
        self.assertEqual(self.ask('GET', '/', page=False)[0], 200)

    def test_a_page_from_before_a_restart(self):
        # the page says which folder it was reading, the way a browser writes it in a header
        here = {'X-Shader-Maker-Folder': quote(self.root, safe='')}
        other = {'X-Shader-Maker-Folder': quote(self.root + '-other', safe='')}
        paths = ('/api/config', '/api/shader?file=one.glsl', '/api/list?kind=shaders', '/api/asset?kind=images&file=dot.png')
        for path in paths:
            self.assertEqual(self.ask('GET', path, headers=here)[0], 200, path)
            self.refused('GET', path, 409, 'otherFolder', headers=other)
            self.refused('GET', path, 409, 'otherFolder', headers={'X-Shader-Maker-Folder': ''})
        # asking which folder it is always works, that is how a page finds out
        self.assertEqual(self.json('GET', '/api/info', headers=other)['root'], self.root)
        before = snapshot(self.tmp)
        self.refused('PUT', '/api/shader', 409, 'otherFolder', {'file': 'new.glsl', 'text': 'x', 'baseHash': None}, headers=other)
        self.refused('PUT', '/api/shader', 409, 'otherFolder', {'file': 'one.glsl', 'text': 'x', 'baseHash': sha(ONE)}, headers=other)
        text, base = self.block()
        self.refused('PUT', '/api/config', 409, 'otherFolder', {'animationsText': text + '  # x\n', 'baseHash': base}, headers=other)
        self.assertEqual(snapshot(self.tmp), before)
        self.save_shader('new.glsl', 'x\n', None, headers=here)

    def test_a_folder_with_an_odd_name(self):
        odd = os.path.join(os.path.realpath(self.tmp), 'mes fichiers \u00e9t\u00e9 100% #1')
        shutil.copytree(self.root, odd, symlinks=True)
        self.start(odd)
        root = self.json('GET', '/api/info')['root']
        self.assertEqual(self.ask('GET', '/api/config', headers={'X-Shader-Maker-Folder': quote(root, safe='')})[0], 200)
        self.refused('GET', '/api/config', 409, 'otherFolder', headers={'X-Shader-Maker-Folder': quote(self.root, safe='')})

    def test_origin(self):
        mine = 'http://' + self.host
        self.assertEqual(self.json('GET', '/api/info', headers={'Origin': mine})['version'], 1)
        self.assertEqual(self.json('GET', '/api/info', headers={'Origin': 'HTTP://' + self.host})['version'], 1)
        local = 'localhost:%d' % self.port
        both = {'Host': local, 'Origin': 'http://' + local}
        self.assertEqual(self.json('GET', '/api/info', headers=both)['version'], 1)
        self.save_shader('one.glsl', 'from our own page\n', sha(ONE), headers={'Origin': mine})
        before = snapshot(self.tmp)
        other = self.port + 1 if self.port < 65535 else self.port - 1
        foreign = ['http://evil.example', 'https://evil.example', 'null', '', 'http://127.0.0.1', 'http://localhost',
                   'http://127.0.0.1:%d' % other, 'https://' + self.host, 'http://' + local,
                   'http://' + self.host + '/', 'http://' + self.host + '.evil.example',
                   'http://evil.example:%d' % self.port, self.host,
                   'file://', 'http://[::1]:%d' % self.port, mine + ' ' + mine, mine + ', http://evil.example',
                   'chrome-extension://abc']
        for origin in foreign:
            headers = {'Origin': origin}
            self.refused('GET', '/api/info', 403, 'origin', headers=headers)
            self.refused('GET', '/api/config', 403, 'origin', headers=headers)
            self.refused('GET', '/', 403, 'origin', headers=headers, page=False)
            self.refused('PUT', '/api/shader', 403, 'origin',
                         {'file': 'one.glsl', 'text': 'x', 'baseHash': sha('from our own page\n')}, headers=headers)
            self.refused('POST', '/api/shader', 403, 'origin', {'file': 'one.glsl'}, headers=headers)
        twice = self.request_bytes('GET', '/api/info', headers=['Origin: ' + mine, 'Origin: http://evil.example'])
        self.raw_refused(twice, 403, 'origin')
        self.assertEqual(snapshot(self.tmp), before)

    def test_other_pages_get_no_leave_to_read_us(self):
        # what a browser sends before a request from another page. It must not be told "go ahead".
        headers = {'Origin': 'http://evil.example', 'Access-Control-Request-Method': 'PUT',
                   'Access-Control-Request-Headers': 'x-shader-maker, content-type'}
        for path in ('/api/shader', '/api/config', '/api/info', '/'):
            self.refused('OPTIONS', path, 403, 'origin', headers=headers, page=False)
        # and even from our own address it is not a thing this server does
        self.refused('OPTIONS', '/api/shader', 405, 'method', page=False,
                     headers={'Origin': 'http://' + self.host, 'Access-Control-Request-Method': 'PUT'})

    def test_what_the_browser_says_about_where_a_request_comes_from(self):
        for value in ('same-origin', 'none', 'Same-Origin'):
            self.assertEqual(self.json('GET', '/api/info', headers={'Sec-Fetch-Site': value})['version'], 1)
        for value in ('cross-site', 'same-site', 'anything', ''):
            self.refused('GET', '/api/info', 403, 'origin', headers={'Sec-Fetch-Site': value})
            self.refused('PUT', '/api/shader', 403, 'origin', {'file': 'one.glsl', 'text': 'x', 'baseHash': sha(ONE)},
                         headers={'Sec-Fetch-Site': value})
        self.assertEqual(read(os.path.join(self.shaders, 'one.glsl')), ONE.encode('utf-8'))

    def test_methods(self):
        before = snapshot(self.tmp)
        body = {'file': 'one.glsl', 'text': 'x', 'baseHash': sha(ONE), 'animationsText': ANIMATIONS}
        for method in ('DELETE', 'PATCH', 'OPTIONS', 'TRACE', 'CONNECT', 'PROPFIND', 'MKCOL', 'MOVE', 'COPY', 'LOCK',
                       'get', 'Put', 'FOO', 'GETT', '__class__', 'do_GET'):
            for path in ('/api/info', '/api/shader', '/api/config', '/api/shader?file=one.glsl', '/', '/index.html',
                         '/api/nothing'):
                for page in (True, False):
                    status, headers, data = self.ask(method, path, body if method != 'TRACE' else None, page=page)
                    self.assertEqual(self.code_of(status, data), (405, 'method'), method + ' ' + path)
                    self.assertEqual(headers['allow'], 'GET, PUT, POST')
        # a method that is known, at an address that does not take it
        for path, allow in (('/api/info', 'GET'), ('/api/list?kind=shaders', 'GET'),
                            ('/api/asset?kind=images&file=dot.png', 'GET')):
            for method in ('PUT', 'POST'):
                status, headers, data = self.ask(method, path, body)
                self.assertEqual(self.code_of(status, data) + (headers['allow'],), (405, 'method', allow))
        for path in ('/api/shader', '/api/config', '/api/shader?file=one.glsl'):
            status, headers, data = self.ask('POST', path, body)
            self.assertEqual(self.code_of(status, data) + (headers['allow'],), (405, 'method', 'GET, PUT'))
        for path in ('/', '/index.html', '/js/core.js', '/nothing.html', '/server.py'):
            for method in ('PUT', 'POST'):
                status, headers, data = self.ask(method, path, body, page=False)
                self.assertEqual(self.code_of(status, data) + (headers['allow'],), (405, 'method', 'GET'))
        self.assertEqual(snapshot(self.tmp), before)

    def test_head_gets_no_body(self):
        for path in ('/', '/api/info', '/index.html'):
            status, headers, data = self.ask('HEAD', path)
            self.assertEqual((status, data, headers['allow']), (405, b'', 'GET, PUT, POST'))
        status, headers, body = self.raw(self.request_bytes('HEAD', '/api/info'))
        self.assertEqual((status, body), (405, b''))


# ---- what is sent to the server

class TestBodies(ServerCase):

    LIMIT = 2 * 1024 * 1024

    def body_of(self, size, name='big.glsl'):
        """A request body that is fine JSON and exactly this many bytes long."""
        start = json.dumps({'file': name, 'baseHash': None, 'text': ''}).encode('utf-8')
        return start[:-2] + b'x' * (size - len(start)) + b'"}'

    def test_the_limit(self):
        self.assertEqual(server.MAX_BODY, self.LIMIT)
        fits = self.body_of(self.LIMIT)
        self.assertEqual(len(fits), self.LIMIT)
        self.assertEqual(self.ask('PUT', '/api/shader', fits)[0], 200)
        self.assertEqual(os.path.getsize(os.path.join(self.shaders, 'big.glsl')), self.LIMIT - len(self.body_of(0)))
        before = snapshot(self.tmp)
        too_big = self.body_of(self.LIMIT + 1, 'bigger.glsl')
        for method in ('PUT', 'POST'):
            self.refused(method, '/api/shader', 413, 'tooBig', too_big)
            self.refused(method, '/api/config', 413, 'tooBig', too_big)
            self.refused(method, '/', 413, 'tooBig', too_big, page=False)
        self.assertEqual(snapshot(self.tmp), before)

    def test_the_size_is_checked_before_anything_is_read(self):
        # only the first lines are sent. The answer comes without waiting for a body.
        for size in (self.LIMIT + 1, 10 ** 9, 10 ** 17):
            started = time.time()
            head = self.request_bytes('PUT', '/api/shader', headers=['Content-Length: %d' % size])
            self.raw_refused(head, 413, 'tooBig')
            self.assertLess(time.time() - started, 5)
        self.assertNotIn('bigger.glsl', os.listdir(self.shaders))

    def test_a_refused_body_that_never_ends(self):
        # more than the server is willing to throw away: it still answers, then hangs up
        self.count(sent=1)
        sock = socket.create_connection(('127.0.0.1', self.port), timeout=30)
        try:
            sock.sendall(self.request_bytes('PUT', '/api/shader', headers=['Content-Length: 50000000']))
            blob = sock.recv(65536)
            self.assertTrue(blob.startswith(b'HTTP/1.1 413 '), blob[:40])
        finally:
            sock.close()

    def test_length_missing(self):
        before = snapshot(self.tmp)
        body = json.dumps({'file': 'one.glsl', 'text': 'x', 'baseHash': sha(ONE)}).encode()
        for method in ('PUT', 'POST'):
            for path in ('/api/shader', '/api/config', '/api/info', '/api/nothing', '/'):
                self.raw_refused(self.request_bytes(method, path, body), 411, 'length')
                self.raw_refused(self.request_bytes(method, path), 411, 'length')
        self.assertEqual(snapshot(self.tmp), before)

    def test_length_that_is_no_number(self):
        before = snapshot(self.tmp)
        body = json.dumps({'file': 'one.glsl', 'text': 'x', 'baseHash': sha(ONE)}).encode()
        for value in ('abc', '-1', '+%d' % len(body), '1e2', '0x40', '%d.0' % len(body), '', ' ', '%d %d' % (1, 2),
                      '%d,%d' % (len(body), len(body)), '\u0663\u0663'.encode('utf-8').decode('latin-1'), '\xb2',
                      '1_0', '9' * 30, '%da' % len(body)):
            for method in ('PUT', 'POST'):
                head = self.request_bytes(method, '/api/shader', body, headers=['Content-Length: ' + value])
                self.raw_refused(head, 400, 'length')
        twice = ['Content-Length: %d' % len(body), 'Content-Length: %d' % len(body)]
        self.raw_refused(self.request_bytes('PUT', '/api/shader', body, headers=twice), 400, 'length')
        twice = ['Content-Length: %d' % len(body), 'Content-Length: 0']
        self.raw_refused(self.request_bytes('PUT', '/api/shader', body, headers=twice), 400, 'length')
        self.assertEqual(snapshot(self.tmp), before)

    def test_a_body_in_pieces_is_refused(self):
        before = snapshot(self.tmp)
        body = json.dumps({'file': 'one.glsl', 'text': 'x', 'baseHash': sha(ONE)}).encode()
        pieces = b'%x\r\n%s\r\n0\r\n\r\n' % (len(body), body)
        for headers in (['Transfer-Encoding: chunked'],
                        ['Transfer-Encoding: chunked', 'Content-Length: %d' % len(body)],
                        ['Content-Length: %d' % len(body), 'Transfer-Encoding: identity']):
            self.raw_refused(self.request_bytes('PUT', '/api/shader', pieces, headers=headers), 400, 'length')
        self.assertEqual(snapshot(self.tmp), before)

    def test_a_body_that_stops_short(self):
        before = snapshot(self.tmp)
        body = json.dumps({'file': 'one.glsl', 'text': 'x', 'baseHash': sha(ONE)}).encode()
        head = self.request_bytes('PUT', '/api/shader', body[:-5], headers=['Content-Length: %d' % len(body)])
        self.raw_refused(head, 400, 'badRequest')
        self.assertEqual(snapshot(self.tmp), before)

    def test_reading_takes_no_body(self):
        for path in ('/api/info', '/', '/api/shader?file=one.glsl'):
            self.refused('GET', path, 400, 'badRequest', b'{"a": 1}')
            self.raw_refused(self.request_bytes('GET', path, headers=['Transfer-Encoding: chunked']), 400, 'badRequest')
            self.raw_refused(self.request_bytes('GET', path, headers=['Content-Length: x']), 400, 'badRequest')
        self.assertEqual(self.json('GET', '/api/info', headers={'Content-Length': '0'})['version'], 1)

    def test_bodies_that_are_not_what_is_asked_for(self):
        before = snapshot(self.tmp)
        good = {'file': 'one.glsl', 'text': 'x', 'baseHash': sha(ONE)}
        bad = [b'', b'   ', b'not json', b'{', b'[]', b'[1, 2]', b'"text"', b'7', b'null', b'true',
               b'{"file": "one.glsl", "text": "x", "baseHash": null,}', b"{'file': 'one.glsl'}",
               b'\xef\xbb\xbf' + json.dumps(good).encode(), json.dumps(good).encode('utf-16'),
               json.dumps(good).encode('utf-8') + b'\xff', b'{"file": "one.glsl", "text": "\xff", "baseHash": null}',
               b'{"file": "one.glsl", "file": "two.glsl", "text": "x", "baseHash": null}',
               b'{"file": "one.glsl", "text": NaN, "baseHash": null}', b'{"file": "one.glsl", "text": Infinity}',
               b'[' * 100000 + b']' * 100000, b'{"a":' * 50000 + b'1' + b'}' * 50000,
               json.dumps(good).encode() + b' trailing']
        for body in bad:
            self.refused('PUT', '/api/shader', 400, 'badRequest', body)
            self.refused('PUT', '/api/config', 400, 'badRequest', body)
        fields = [{}, {'file': 'one.glsl'}, {'file': 'one.glsl', 'text': 'x'}, {'text': 'x', 'baseHash': None},
                  {'file': 'one.glsl', 'text': None, 'baseHash': None},
                  {'file': 'one.glsl', 'text': 7, 'baseHash': None},
                  {'file': 'one.glsl', 'text': ['x'], 'baseHash': None},
                  {'file': 'one.glsl', 'text': {'a': 'x'}, 'baseHash': None},
                  {'file': 'one.glsl', 'text': 'x', 'baseHash': 7}, {'file': 'one.glsl', 'text': 'x', 'baseHash': ''},
                  {'file': 'one.glsl', 'text': 'x', 'baseHash': 'abc'},
                  {'file': 'one.glsl', 'text': 'x', 'baseHash': False},
                  {'file': 'one.glsl', 'text': 'x', 'baseHash': sha(ONE).upper()},
                  {'file': 'one.glsl', 'text': 'x', 'baseHash': sha(ONE) + '0'},
                  {'file': 'one.glsl', 'text': 'x', 'baseHash': sha(ONE) + '\n'},
                  {'file': 'one.glsl', 'text': 'x', 'baseHash': [sha(ONE)]},
                  {'FILE': 'one.glsl', 'TEXT': 'x', 'BASEHASH': None}]
        for body in fields:
            self.refused('PUT', '/api/shader', 400, 'badRequest', body)
        for body in [{}, {'animationsText': ANIMATIONS}, {'baseHash': sha(ANIMATIONS)},
                     {'animationsText': None, 'baseHash': sha(ANIMATIONS)}, {'animationsText': 7, 'baseHash': None},
                     {'animationsText': [ANIMATIONS], 'baseHash': sha(ANIMATIONS)},
                     {'animationsText': ANIMATIONS, 'baseHash': 'abc'}, {'animationsText': ANIMATIONS, 'baseHash': 0},
                     {'animationsText': ANIMATIONS, 'baseHash': sha(ANIMATIONS), 'allowLink': 'yes'},
                     {'text': ANIMATIONS, 'baseHash': sha(ANIMATIONS)}]:
            self.refused('PUT', '/api/config', 400, 'badRequest', body)
        self.assertEqual(snapshot(self.tmp), before)
        # a field the server does not know is left alone, and the kind of the body is not looked at
        self.save_shader('one.glsl', 'fine\n', sha(ONE), extra='ignored', number=7, more=[1.5, {'a': None}])
        got = self.ask('PUT', '/api/shader', json.dumps({'file': 'one.glsl', 'text': 'plain\n',
                                                         'baseHash': sha('fine\n')}).encode(),
                       headers={'Content-Type': 'text/plain'})
        self.assertEqual(got[0], 200)

    def test_a_number_with_a_million_digits_does_not_keep_the_server_busy(self):
        body = b'{"file": "one.glsl", "text": "x", "baseHash": null, "n": ' + b'9' * 1500000 + b'}'
        started = time.time()
        self.refused('PUT', '/api/shader', 400, 'badRequest', body)
        self.assertLess(time.time() - started, 5)

    def test_text_that_can_not_be_a_file(self):
        before = snapshot(self.tmp)
        for text in ('a\x00b', '\x00'):
            self.assertEqual(self.save_shader('one.glsl', text, sha(ONE), 422)['code'], 'badText')
            self.assertEqual(self.save_shader('new.glsl', text, None, 422)['code'], 'badText')
        body = b'{"file": "one.glsl", "text": "half \\ud83d", "baseHash": "' + sha(ONE).encode() + b'"}'
        self.refused('PUT', '/api/shader', 422, 'badText', body)
        body = b'{"animationsText": "animations:\\n  a: \\udc00\\n", "baseHash": "' + sha(ANIMATIONS).encode() + b'"}'
        self.refused('PUT', '/api/config', 422, 'badBlock', body)
        self.assertEqual(snapshot(self.tmp), before)
        # any other text is the person's own business
        odd = 'tabs\tand\r\nline ends, \u00e9\u4e2d\U0001F506 \ufeff\x07 \\ "\n\n'
        self.save_shader('one.glsl', odd, sha(ONE))
        self.assertEqual(read(os.path.join(self.shaders, 'one.glsl')), odd.encode('utf-8'))
        self.assertEqual(self.json('GET', '/api/shader?file=one.glsl')['text'], odd)
        self.save_shader('one.glsl', '', sha(odd))
        self.assertEqual(read(os.path.join(self.shaders, 'one.glsl')), b'')

    def test_may_i_send_the_body(self):
        body = json.dumps({'file': 'one.glsl', 'text': 'asked first\n', 'baseHash': sha(ONE)}).encode()
        self.count(sent=1)
        with socket.create_connection(('127.0.0.1', self.port), timeout=30) as sock:
            sock.sendall(self.request_bytes('PUT', '/api/shader', headers=['Content-Length: %d' % len(body),
                                                                         'Expect: 100-continue']))
            self.assertEqual(sock.recv(65536), b'HTTP/1.1 100 Continue\r\n\r\n')
            sock.sendall(body)
            blob = b''
            while True:
                piece = sock.recv(65536)
                if not piece:
                    break
                blob += piece
        self.assertEqual(self.parse(blob, '/api/shader')[0], 200)
        self.assertEqual(read(os.path.join(self.shaders, 'one.glsl')), b'asked first\n')
        # a request that is refused anyway is not told to go on, and gets its answer at once
        for headers, status in ((['Content-Length: 3000000', 'Expect: 100-continue'], 413),
                                (['Content-Length: %d' % len(body), 'Expect: 100-continue',
                                  'Origin: http://evil.example'], 403)):
            started = time.time()
            got = self.raw(self.request_bytes('PUT', '/api/shader', headers=headers), half_close=False)
            self.assertEqual(got[0], status)
            self.assertLess(time.time() - started, 1.5)


# ---- saving a shader

class TestSaving(ServerCase):

    def test_a_save_changes_the_file_and_keeps_a_copy(self):
        path = os.path.join(self.shaders, 'one.glsl')
        new = ONE + '// ' + BODY_MARK + ' \u2764\n'
        got = self.save_shader('one.glsl', new, sha(ONE))
        self.assertEqual(sorted(got), ['backup', 'hash', 'ok'])
        self.assertIs(got['ok'], True)
        self.assertEqual(got['hash'], sha(new))
        self.assertEqual(read(path), new.encode('utf-8'))
        self.assertRegex(got['backup'], r'^backups/\d{4}-\d\d-\d\d_\d{6}_one\.glsl$')
        self.assertEqual(self.copies(), [got['backup'][len('backups/'):]])
        self.assertEqual(read(os.path.join(self.tool, got['backup'])), ONE.encode('utf-8'))
        self.assertEqual(time.strftime('%Y-%m-%d'), got['backup'][8:18])
        self.assertEqual(self.json('GET', '/api/shader?file=one.glsl'),
                         {'file': 'one.glsl', 'text': new, 'hash': sha(new), 'link': None})
        self.assertEqual(self.leftovers(), [])
        # the next save starts from the hash that came back
        newer = new + '// more\n'
        again = self.save_shader('one.glsl', newer, got['hash'])
        self.assertEqual(read(os.path.join(self.tool, again['backup'])), new.encode('utf-8'))
        self.assertEqual(len(self.copies()), 2)
        self.assertEqual(read(os.path.join(self.shaders, 'two.glsl')), TWO.encode('utf-8'))

    def test_a_new_file(self):
        path = os.path.join(self.shaders, 'fresh.glsl')
        got = self.save_shader('fresh.glsl', 'brand new\n', None)
        self.assertEqual(got, {'ok': True, 'hash': sha('brand new\n'), 'backup': None})
        self.assertEqual(read(path), b'brand new\n')
        self.assertEqual(self.copies(), [])
        self.assertIn('fresh.glsl', self.json('GET', '/api/list?kind=shaders')['files'])
        self.assertEqual(os.stat(path).st_nlink, 1)
        if POSIX:
            mask = os.umask(0)
            os.umask(mask)
            self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), 0o666 & ~mask)
        # the name is taken now
        self.assertEqual(self.save_shader('fresh.glsl', 'again', None, 409)['code'], 'exists')
        self.assertEqual(self.save_shader('one.glsl', 'again', None, 409)['code'], 'exists')
        # a name that a folder has can't be written over, and the answer says so in its own way
        self.assertEqual(self.save_shader('folder.glsl', 'again', None, 422)['code'], 'taken')
        self.assertEqual(self.save_shader('folder.glsl', 'again', sha('x'), 422)['code'], 'taken')
        self.assertEqual(read(path), b'brand new\n')
        self.assertTrue(os.path.isdir(os.path.join(self.shaders, 'folder.glsl')))
        self.assertEqual(self.leftovers(), [])

    def test_a_new_file_never_takes_the_place_of_one_that_turned_up(self):
        path = os.path.join(self.shaders, 'fresh.glsl')
        keep = server.Checkout._replace

        def meddle(checkout, target, data, seen, old=None):
            write(path, 'somebody else was faster\n')      # between the look and the writing
            return keep(checkout, target, data, seen, old)

        with mock.patch.object(server.Checkout, '_replace', meddle):
            self.assertEqual(self.save_shader('fresh.glsl', 'mine\n', None, 409)['code'], 'exists')
        self.assertEqual(read(path), b'somebody else was faster\n')
        self.assertEqual(self.leftovers(), [])

    def test_a_disk_that_can_not_do_it_the_careful_way(self):
        # some disks have no way to add a second name to a file. Then the new file is moved in place.
        path = os.path.join(self.shaders, 'fresh.glsl')
        with mock.patch.object(server.os, 'link', side_effect=OSError(errno.EPERM, 'not here')):
            self.save_shader('fresh.glsl', 'moved in\n', None)
            self.assertEqual(read(path), b'moved in\n')
            self.assertEqual(self.save_shader('fresh.glsl', 'again\n', None, 409)['code'], 'exists')
            keep = server.Checkout._replace

            def meddle(checkout, target, data, seen, old=None):
                write(target, 'somebody else was faster\n')
                return keep(checkout, target, data, seen, old)

            with mock.patch.object(server.Checkout, '_replace', meddle):
                self.assertEqual(self.save_shader('other.glsl', 'mine\n', None, 409)['code'], 'exists')
        self.assertEqual(read(os.path.join(self.shaders, 'other.glsl')), b'somebody else was faster\n')
        self.assertEqual(read(path), b'moved in\n')
        self.assertEqual(self.leftovers(), [])

    def test_a_text_that_went_stale(self):
        path = os.path.join(self.shaders, 'one.glsl')
        write(path, 'changed by another program\n')
        before = snapshot(self.tmp)
        self.assertEqual(self.save_shader('one.glsl', 'mine\n', sha(ONE), 409)['code'], 'conflict')
        self.assertEqual(self.save_shader('one.glsl', 'mine\n', sha('mine\n'), 409)['code'], 'conflict')
        self.assertEqual(self.save_shader('gone.glsl', 'mine\n', sha(ONE), 409)['code'], 'conflict')
        self.assertEqual(snapshot(self.tmp), before)
        # with the hash of what is there now it goes through
        self.save_shader('one.glsl', 'mine\n', sha('changed by another program\n'))
        self.assertEqual(read(path), b'mine\n')

    def test_the_same_text_changes_nothing(self):
        before = snapshot(self.tmp)
        facts = os.stat(os.path.join(self.shaders, 'one.glsl'))
        got = self.save_shader('one.glsl', ONE, sha(ONE))
        self.assertEqual(got, {'ok': True, 'hash': sha(ONE), 'backup': None})
        after = os.stat(os.path.join(self.shaders, 'one.glsl'))
        self.assertEqual((facts.st_ino, facts.st_mtime_ns), (after.st_ino, after.st_mtime_ns))
        self.assertEqual(snapshot(self.tmp), before)

    @unittest.skipUnless(POSIX, 'needs permissions as on Linux or a Mac')
    def test_permissions_are_kept(self):
        path = os.path.join(self.shaders, 'one.glsl')
        for mode in (0o640, 0o600, 0o755, 0o664):
            os.chmod(path, mode)
            text = read(path).decode('utf-8')
            got = self.save_shader('one.glsl', text + '// %o\n' % mode, sha(text))
            self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), mode)
            # the copies are for the owner only: a copy of config.yaml holds passwords
            self.assertEqual(stat.S_IMODE(os.stat(os.path.join(self.tool, got['backup'])).st_mode), 0o600)
        shutil.rmtree(self.backups)
        text = read(path).decode('utf-8')
        self.save_shader('one.glsl', 'again\n', sha(text))
        self.assertEqual(stat.S_IMODE(os.stat(self.backups).st_mode), 0o700)

    @unittest.skipUnless(NOT_ROOT, 'needs a user who can be told no')
    def test_a_file_marked_read_only_is_left_alone(self):
        path = os.path.join(self.shaders, 'one.glsl')
        os.chmod(path, 0o444)
        os.chmod(self.config_path, 0o400)
        before = snapshot(self.tmp)
        said = self.save_shader('one.glsl', 'new\n', sha(ONE), 403)
        self.assertEqual(said['code'], 'noAccess')
        self.assertIn('read only', said['error'])
        self.assertEqual(self.save_config(ANIMATIONS.replace('"One"', '"Uno"'), sha(ANIMATIONS), 403)['code'],
                         'noAccess')
        self.assertEqual(snapshot(self.tmp), before)
        # reading still works
        self.assertEqual(self.json('GET', '/api/shader?file=one.glsl')['text'], ONE)
        self.assertEqual(self.block(), (ANIMATIONS, sha(ANIMATIONS)))

    @unittest.skipUnless(NOT_ROOT, 'needs a user who can be told no')
    def test_a_folder_that_can_not_be_written(self):
        os.chmod(self.shaders, 0o555)
        self.addCleanup(os.chmod, self.shaders, 0o755)
        before = snapshot(self.tmp)
        self.assertEqual(self.save_shader('fresh.glsl', 'new\n', None, 403)['code'], 'noAccess')
        said = self.save_shader('one.glsl', 'new\n', sha(ONE), 403)
        self.assertEqual(said['code'], 'noAccess')
        self.assertIn('folder', said['error'])
        # nothing at all was touched, not even a copy was made
        self.assertEqual(snapshot(self.tmp), before)
        self.assertEqual(self.copies(), [])

    def test_saves_within_one_second_keep_all_their_copies(self):
        texts = [ONE, 'first\n', 'second\n', 'third\n', 'fourth\n']
        real = time.strftime

        def frozen(form, *more):
            # the clock of the copies stands still, the one of the log keeps going
            return '2030-01-02_030405' if 'Y' in form else real(form, *more)

        with mock.patch.object(server.time, 'strftime', side_effect=frozen):
            for old, new in zip(texts, texts[1:]):
                self.save_shader('one.glsl', new, sha(old))
        names = ['2030-01-02_030405_one.glsl', '2030-01-02_030405-2_one.glsl', '2030-01-02_030405-3_one.glsl',
                 '2030-01-02_030405-4_one.glsl']
        self.assertEqual(self.copies(), sorted(names))
        for name, text in zip(names, texts):
            self.assertEqual(read(os.path.join(self.backups, name)), text.encode('utf-8'))

    def test_no_copy_no_save(self):
        path = os.path.join(self.shaders, 'one.glsl')
        shutil.rmtree(self.backups)
        write(self.backups, 'a file where the folder should be')
        before = snapshot(self.tmp)
        self.assertEqual(self.save_shader('one.glsl', 'new', sha(ONE), 500)['code'], 'backup')
        self.assertEqual(snapshot(self.tmp), before)
        os.unlink(self.backups)
        if CAN_LINK:
            elsewhere = os.path.join(self.tmp, 'elsewhere')
            os.makedirs(elsewhere)
            os.symlink(elsewhere, self.backups)
            before = snapshot(self.tmp)
            self.assertEqual(self.save_shader('one.glsl', 'new', sha(ONE), 500)['code'], 'backup')
            self.assertEqual(snapshot(self.tmp), before)
            os.unlink(self.backups)
        # a new file needs no copy, and the folder is made again when it is gone
        self.save_shader('fresh.glsl', 'new', None)
        self.assertFalse(os.path.exists(self.backups))
        self.save_shader('one.glsl', 'new', sha(ONE))
        self.assertEqual(len(os.listdir(self.backups)), 1)
        self.assertEqual(read(path), b'new')

    def test_a_save_that_fails_half_way_leaves_the_file_alone(self):
        path = os.path.join(self.shaders, 'one.glsl')
        fresh = os.path.join(self.shaders, 'fresh.glsl')
        full = OSError(errno.ENOSPC, 'no room')
        # the last step fails
        with mock.patch.object(server.os, 'replace', side_effect=full), \
                mock.patch.object(server.os, 'link', side_effect=full):
            self.assertEqual(self.save_shader('one.glsl', 'new\n', sha(ONE), 500)['code'], 'server')
            self.assertEqual(self.save_shader('fresh.glsl', 'new\n', None, 500)['code'], 'server')
        self.assertEqual(read(path), ONE.encode('utf-8'))
        self.assertFalse(os.path.lexists(fresh))
        self.assertEqual(self.leftovers(), [])
        # the copy of the old file was made by then. It holds what the file still holds.
        self.assertEqual([read(os.path.join(self.backups, name)) for name in self.copies()], [ONE.encode('utf-8')])
        # the disk is full while the new bytes are written
        with mock.patch.object(server.os, 'fsync', side_effect=full):
            self.assertEqual(self.save_shader('one.glsl', 'new\n', sha(ONE), 500)['code'], 'backup')
            self.assertEqual(self.save_shader('fresh.glsl', 'new\n', None, 500)['code'], 'server')
        self.assertEqual(read(path), ONE.encode('utf-8'))
        self.assertFalse(os.path.lexists(fresh))
        self.assertEqual(self.leftovers(), [])
        self.assertEqual(len(self.copies()), 1)
        with mock.patch.object(server.os, 'replace', side_effect=PermissionError(errno.EACCES, 'no')):
            self.assertEqual(self.save_shader('one.glsl', 'new\n', sha(ONE), 403)['code'], 'noAccess')
        self.assertEqual(read(path), ONE.encode('utf-8'))
        self.assertEqual(self.leftovers(), [])
        # and when nothing fails any more the save goes through
        self.save_shader('one.glsl', 'new\n', sha(ONE))
        self.assertEqual(read(path), b'new\n')

    def test_a_file_that_changes_at_the_last_moment_is_not_replaced(self):
        path = os.path.join(self.shaders, 'one.glsl')
        keep = server.Checkout._keep

        def meddle(checkout, name, data):
            write(path, 'somebody else was faster\n')     # between the reading and the replacing
            return keep(checkout, name, data)

        with mock.patch.object(server.Checkout, '_keep', meddle):
            self.assertEqual(self.save_shader('one.glsl', 'mine\n', sha(ONE), 409)['code'], 'conflict')
        self.assertEqual(read(path), b'somebody else was faster\n')
        self.assertEqual(self.leftovers(), [])

    def test_no_folder_no_save(self):
        shutil.rmtree(self.shaders)
        before = snapshot(self.tmp)
        self.assertEqual(self.save_shader('new.glsl', 'x', None, 404)['code'], 'noFolder')
        self.assertEqual(self.json('GET', '/api/info')['layout'], 'none')
        write(self.shaders, 'a file where the folder should be')
        self.assertEqual(self.save_shader('new.glsl', 'x', None, 404)['code'], 'noFolder')
        os.unlink(self.shaders)
        self.assertEqual(snapshot(self.tmp), before)

    def test_many_saves_at_once(self):
        path = os.path.join(self.shaders, 'one.glsl')
        results = []

        def save(n):
            results.append((n, self.ask('PUT', '/api/shader', {'file': 'one.glsl', 'text': 'writer %d\n' % n,
                                                              'baseHash': sha(ONE)})))

        threads = [threading.Thread(target=save, args=(n,)) for n in range(12)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(30)
        won = [n for n, got in results if got[0] == 200]
        lost = [json.loads(got[2])['code'] for n, got in results if got[0] != 200]
        self.assertEqual(len(won), 1, results)
        self.assertEqual(lost, ['conflict'] * 11)
        self.assertEqual(read(path), b'writer %d\n' % won[0])
        self.assertEqual(len(self.copies()), 1)
        self.assertEqual(self.leftovers(), [])

    def test_many_new_files_at_once(self):
        results = []

        def save(n):
            results.append((n, self.ask('PUT', '/api/shader', {'file': 'fresh.glsl', 'text': 'writer %d\n' % n,
                                                              'baseHash': None})))

        threads = [threading.Thread(target=save, args=(n,)) for n in range(12)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(30)
        won = [n for n, got in results if got[0] == 200]
        self.assertEqual(len(won), 1, results)
        self.assertEqual([json.loads(got[2])['code'] for n, got in results if got[0] != 200], ['exists'] * 11)
        self.assertEqual(read(os.path.join(self.shaders, 'fresh.glsl')), b'writer %d\n' % won[0])
        self.assertEqual(self.leftovers(), [])

    def test_a_reader_never_sees_half_a_file(self):
        path = os.path.join(self.shaders, 'one.glsl')
        size = 400000
        texts = ['a' * size, 'b' * size]
        self.save_shader('one.glsl', texts[0], sha(ONE))
        seen, stop = [], threading.Event()

        def watch():
            while not stop.is_set():
                seen.append(read(path))

        watcher = threading.Thread(target=watch)
        watcher.start()
        try:
            for turn in range(1, 25):
                self.save_shader('one.glsl', texts[turn % 2], sha(texts[(turn + 1) % 2]))
                got = self.json('GET', '/api/shader?file=one.glsl')
                self.assertEqual(got['text'], texts[turn % 2])
        finally:
            stop.set()
            watcher.join(30)
        self.assertGreater(len(seen), 10)
        for data in seen:
            self.assertIn(data, (texts[0].encode(), texts[1].encode()))


# ---- saving the animations block of config.yaml

class TestConfig(ServerCase):

    def setUp(self):
        ServerCase.setUp(self)
        self.old = read(self.config_path)
        self.new = ANIMATIONS.replace('name: "One"', 'name: "Uno"').replace(
            '\n# sound\n', '  three:\n    type: base\n    name: "Three \u2764"\n\n# sound\n')

    def test_only_the_block_changes(self):
        text, base = self.block()
        start = self.old.index(text.encode('utf-8'))
        end = start + len(text.encode('utf-8'))
        got = self.save_config(self.new, base)
        self.assertEqual(sorted(got), ['backup', 'hash', 'ok'])
        self.assertEqual((got['ok'], got['hash']), (True, sha(self.new)))
        now = read(self.config_path)
        self.assertEqual(now, self.old[:start] + self.new.encode('utf-8') + self.old[end:])
        self.assertIn(PASSWORD.encode(), now)
        self.assertIn(TOKEN.encode(), now)
        self.assertEqual(self.block(), (self.new, sha(self.new)))
        # the copy is the whole old file
        self.assertRegex(got['backup'], r'^backups/\d{4}-\d\d-\d\d_\d{6}_config\.yaml$')
        self.assertEqual(read(os.path.join(self.tool, got['backup'])), self.old)
        self.assertEqual(self.leftovers(), [])
        # and the copy can't be fetched
        self.refused('GET', '/' + got['backup'], 403, 'forbidden', page=False)
        self.refused('GET', '/api/asset?kind=images&file=' + got['backup'][8:], 400, 'badName')
        # the other blocks the page sees are as they were
        blocks = self.json('GET', '/api/config')['blocks']
        self.assertEqual((blocks['audio_capture'], blocks['display'], blocks['transitions']),
                         ({'text': AUDIO}, {'text': DISPLAY}, {'text': TRANSITIONS}))
        if server.yaml:
            self.assertEqual(sorted(server.yaml.safe_load(now.decode('utf-8'))['animations']), ['one', 'three', 'two'])

    def test_a_block_that_went_stale(self):
        text, base = self.block()
        write(self.config_path, CONFIG.replace('name: "Two"', 'name: "Deux"'))
        before = snapshot(self.tmp)
        self.assertEqual(self.save_config(self.new, base, 409)['code'], 'conflict')
        self.assertEqual(self.save_config(self.new, sha(self.new), 409)['code'], 'conflict')
        self.assertEqual(self.save_config(self.new, None, 409)['code'], 'conflict')
        self.assertEqual(snapshot(self.tmp), before)
        # a change in another part of the file does not make the block stale
        write(self.config_path, CONFIG.replace('width: 720', 'width: 360'))
        got = self.save_config(self.new, base)
        self.assertEqual(read(self.config_path),
                         CONFIG.replace('width: 720', 'width: 360').replace(ANIMATIONS, self.new).encode('utf-8'))
        self.assertEqual(got['hash'], sha(self.new))

    def test_the_same_block_changes_nothing(self):
        before = snapshot(self.tmp)
        self.assertEqual(self.save_config(ANIMATIONS, sha(ANIMATIONS)),
                         {'ok': True, 'hash': sha(ANIMATIONS), 'backup': None})
        self.assertEqual(snapshot(self.tmp), before)

    def test_windows_line_endings_stay(self):
        crlf = CONFIG.replace('\n', '\r\n')
        write(self.config_path, crlf)
        text, base = self.block()
        self.assertEqual(text, ANIMATIONS.replace('\n', '\r\n'))
        self.assertEqual(self.json('GET', '/api/config')['blocks']['display'], {'text': DISPLAY.replace('\n', '\r\n')})
        data = read(self.config_path)
        start = data.index(text.encode('utf-8'))
        end = start + len(text.encode('utf-8'))
        new = self.new.replace('\n', '\r\n')
        self.save_config(new, base)
        now = read(self.config_path)
        self.assertEqual(now, data[:start] + new.encode('utf-8') + data[end:])
        self.assertNotIn(b'\n', now.replace(b'\r\n', b''))
        # the block is written the way it is given, the rest is not touched
        self.save_config(self.new, sha(new))
        self.assertEqual(read(self.config_path), data[:start] + self.new.encode('utf-8') + data[end:])
        # a block without a last line break gets the kind the file uses
        self.save_config(new.rstrip('\r\n'), sha(self.new))
        self.assertEqual(read(self.config_path),
                         data[:start] + new.rstrip('\r\n').encode('utf-8') + b'\r\n' + data[end:])

    def test_a_file_without_a_last_line_break(self):
        short = CONFIG.rstrip('\n')
        write(self.config_path, short)
        text, base = self.block()
        got = self.save_config(self.new, base)
        now = read(self.config_path)
        self.assertEqual(now, short.replace(ANIMATIONS, self.new).encode('utf-8'))
        self.assertFalse(now.endswith(b'\n'))
        self.assertEqual(got['hash'], sha(self.new))

    def test_the_block_at_the_end_of_the_file(self):
        head = 'display:\n  width: 720\nnetworking:\n  password: "' + PASSWORD + '"\n'
        write(self.config_path, head + 'animations:\n  one:\n    name: "One"')
        text, base = self.block()
        self.assertEqual(text, 'animations:\n  one:\n    name: "One"')
        # written as given: without a last line break the file ends without one
        self.save_config('animations:\n  one:\n    name: "Uno"', base)
        self.assertEqual(read(self.config_path), (head + 'animations:\n  one:\n    name: "Uno"').encode())
        got = self.save_config('animations:\n  one:\n    name: "Eins"\n', sha('animations:\n  one:\n    name: "Uno"'))
        self.assertEqual(read(self.config_path), (head + 'animations:\n  one:\n    name: "Eins"\n').encode())
        self.assertEqual(got['hash'], sha('animations:\n  one:\n    name: "Eins"\n'))
        self.assertEqual(self.block()[1], got['hash'])

    def test_a_block_without_a_last_line_break_is_not_glued_to_the_next_one(self):
        text, base = self.block()
        start = self.old.index(text.encode('utf-8'))
        end = start + len(text.encode('utf-8'))
        cut = self.new.rstrip('\n')
        got = self.save_config(cut, base)
        self.assertEqual(read(self.config_path), self.old[:start] + cut.encode('utf-8') + b'\n' + self.old[end:])
        self.assertEqual(got['hash'], sha(cut + '\n'))
        self.assertEqual(self.block(), (cut + '\n', got['hash']))

    def test_a_mark_at_the_start_of_the_file_stays(self):
        write(self.config_path, b'\xef\xbb\xbf' + CONFIG.encode('utf-8'))
        text, base = self.block()
        self.save_config(self.new, base)
        self.assertEqual(read(self.config_path), b'\xef\xbb\xbf' + CONFIG.replace(ANIMATIONS, self.new).encode('utf-8'))
        write(self.config_path, b'\xef\xbb\xbf' + ANIMATIONS.encode('utf-8'))
        text, base = self.block()
        self.assertEqual(text, ANIMATIONS)
        self.save_config(self.new, base)
        self.assertEqual(read(self.config_path), b'\xef\xbb\xbf' + self.new.encode('utf-8'))

    def test_a_file_that_starts_with_three_dashes(self):
        write(self.config_path, '---\n' + CONFIG)
        text, base = self.block()
        self.assertEqual(text, ANIMATIONS)
        self.save_config(self.new, base)
        self.assertEqual(read(self.config_path), ('---\n' + CONFIG.replace(ANIMATIONS, self.new)).encode('utf-8'))

    def test_the_text_must_be_the_block_and_nothing_else(self):
        before = snapshot(self.tmp)
        base = sha(ANIMATIONS)
        bad = ['', 'x: 1\n', ' ' + ANIMATIONS, '\n' + ANIMATIONS, 'animations :\n', '"animations":\n  a: 1\n',
               'networking:\n  password: x\n', CONFIG,
               ANIMATIONS + 'networking:\n  password: changed\n',
               ANIMATIONS + 'cast:\n  token: changed\n',
               ANIMATIONS + 'web:\n  host: 0.0.0.0\n',
               ANIMATIONS + '"networking":\n  password: changed\n',
               ANIMATIONS + 'animations:\n  again: {}\n',
               ANIMATIONS + '---\nother: 1\n', ANIMATIONS + '...\n', ANIMATIONS + '- item\n', ANIMATIONS + 'words\n',
               ANIMATIONS + '\tfour:\n', ANIMATIONS + '? key\n: value\n', ANIMATIONS + '}\n',
               ANIMATIONS.replace('\n  two:', '\ntwo:'),
               ANIMATIONS + '  x: 1\u2028networking:\n  password: changed\n',
               ANIMATIONS + '  x: 1\u2029networking:\n  password: changed\n',
               ANIMATIONS + '  x: 1\x85networking:\n  password: changed\n',
               ANIMATIONS + '  x: 1\rnetworking:\n  password: changed\n',
               ANIMATIONS + '  x: "\x00"\n', ANIMATIONS + '  x: "\x1b"\n', ANIMATIONS + '  x: "\x7f"\n']
        for text in bad:
            got = self.save_config(text, base, 422)
            self.assertEqual(got['code'], 'badBlock', repr(text)[-60:])
        self.assertEqual(snapshot(self.tmp), before)

    @unittest.skipUnless(server.yaml, 'PyYAML is not installed here')
    def test_a_text_that_is_not_yaml_leaves_the_file_alone(self):
        before = snapshot(self.tmp)
        base = sha(ANIMATIONS)
        bad = [ANIMATIONS.replace('name: "One"', 'name: "One'),               # a quote that never closes
               ANIMATIONS.replace('name: "One"', "name: 'One"),
               ANIMATIONS.replace('    name: "One"', '   name: "One"'),         # a line that stands too far left
               ANIMATIONS.replace('step: 0.01}', 'step: 0.01'),                 # a bracket that never closes
               ANIMATIONS.replace('name: "Two"', 'name: [Two'),
               ANIMATIONS.replace('name: "Two"', 'name: "Two" extra: 1'),
               ANIMATIONS.replace('name: "Two"', 'name: *nothing'),
               ANIMATIONS.replace('name: "Two"', 'name: 2001-99-99'),
               ANIMATIONS.replace('    type: base\n    name: "Two"', '    type: base\n      name: "Two"'),
               ANIMATIONS.replace('name: "Two"', 'name: &a [*a, &a x]'),
               'animations: [\n' + '  [' * 3000 + '\n']
        for text in bad:
            got = self.save_config(text, base, 422)
            self.assertEqual(got['code'], 'notYaml', repr(text)[:80])
            self.assertIn('Nothing was saved', got['error'])
        self.assertEqual(snapshot(self.tmp), before)
        # the answer says where to look, counted from the first line of the text that was sent
        got = self.save_config(ANIMATIONS.replace('    name: "One"', '   name: "One"'), base, 422)
        self.assertIn('line 5 of the animations text', got['error'])
        # and it never quotes the file
        self.assertNotIn('name', got['error'])
        self.assertEqual(self.block(), (ANIMATIONS, base))

    @unittest.skipUnless(server.yaml, 'PyYAML is not installed here')
    def test_the_animations_must_be_named_entries(self):
        before = snapshot(self.tmp)
        for text in ('animations: 7\n', 'animations: "words"\n', 'animations: [a, b]\n', 'animations:\n  - a\n'):
            self.assertEqual(self.save_config(text, sha(ANIMATIONS), 422)['code'], 'badBlock')
        self.assertEqual(snapshot(self.tmp), before)
        for text in ('animations:\n', 'animations: {}\n', 'animations:\n  # none yet\n'):
            text_now, base = self.block()
            self.save_config(text, base)

    @unittest.skipUnless(server.yaml, 'PyYAML is not installed here')
    def test_the_block_can_not_swallow_what_comes_after_it(self):
        # A quote left open in the block would run on into the next parts of the
        # file. Here the file even stays readable, with a part gone.
        tail = 'audio_capture:\n  max_freq_hz: 6000\n  size: 5"\ncast:\n  token: ' + TOKEN + '\n'
        write(self.config_path, 'animations:\n  one:\n    name: "One"\n' + tail)
        text, base = self.block()
        trick = 'animations:\n  one:\n    name: "One\n'
        whole = server.yaml.safe_load(trick + tail)
        self.assertEqual(sorted(whole), ['animations', 'cast'])           # the trick works on paper
        before = snapshot(self.tmp)
        got = self.save_config(trick, base, 422)
        self.assertEqual(got['code'], 'badBlock')
        self.assertEqual(snapshot(self.tmp), before)

    @unittest.skipUnless(server.yaml, 'PyYAML is not installed here')
    def test_the_block_can_not_change_what_another_part_means(self):
        # another part of the file uses a value by its nickname. The block must not get to say what that is.
        text = 'animations:\n  one: {name: "One"}\ncast:\n  shared: &same {token: ' + TOKEN + '}\n  again: *same\n'
        write(self.config_path, text)
        base = sha('animations:\n  one: {name: "One"}\n')
        before = snapshot(self.tmp)
        got = self.save_config('animations:\n  one: &same {name: "Mine"}\n', base, 422)
        self.assertIn(got['code'], ('notYaml', 'badBlock'))
        self.assertEqual(snapshot(self.tmp), before)

    @unittest.skipUnless(server.yaml, 'PyYAML is not installed here')
    def test_a_file_that_was_broken_already(self):
        broken = CONFIG.replace('  enabled: true', '\tenabled: true')
        write(self.config_path, broken)
        before = snapshot(self.tmp)
        got = self.save_config(self.new, sha(ANIMATIONS), 422)
        self.assertEqual(got['code'], 'notYaml')
        self.assertIn('near line %d' % (broken[:broken.index('\tenabled')].count('\n') + 1), got['error'])
        self.assertIn('Nothing was saved', got['error'])
        self.assertEqual(snapshot(self.tmp), before)

    def test_without_pyyaml_the_text_rules_still_hold(self):
        with mock.patch.object(server, 'yaml', None):
            text, base = self.block()
            got = self.save_config(self.new, base)
            self.assertEqual(read(self.config_path), CONFIG.replace(ANIMATIONS, self.new).encode('utf-8'))
            before = snapshot(self.tmp)
            self.assertEqual(self.save_config(self.new + 'networking:\n  password: x\n', got['hash'], 422)['code'],
                             'badBlock')
            self.assertEqual(snapshot(self.tmp), before)
            self.assertEqual(sorted(self.json('GET', '/api/config')['blocks']),
                             ['animations', 'audio_capture', 'display', 'transitions'])

    def test_what_pyyaml_read_is_remembered_for_the_right_file_only(self):
        text, base = self.block()
        got = self.save_config(self.new, base)
        # another program changes another part. The next save must not judge by what it remembers.
        write(self.config_path, read(self.config_path).replace(b'duration: 0.75', b'duration: 2.5'))
        newer = self.new.replace('"Uno"', '"Ein"')
        self.save_config(newer, got['hash'])
        now = read(self.config_path).decode('utf-8')
        self.assertEqual(now, CONFIG.replace(ANIMATIONS, newer).replace('duration: 0.75', 'duration: 2.5'))
        self.assertEqual(self.json('GET', '/api/config')['blocks']['transitions'],
                         {'text': 'transitions:\n  duration: 2.5\n'})

    def test_a_file_with_no_animations_yet(self):
        rest = CONFIG.replace(ANIMATIONS, '')
        write(self.config_path, rest)
        self.assertNotIn('animations', self.json('GET', '/api/config')['blocks'])
        before = snapshot(self.tmp)
        self.assertEqual(self.save_config(self.new, sha(ANIMATIONS), 409)['code'], 'conflict')
        self.assertEqual(snapshot(self.tmp), before)
        got = self.save_config(self.new, None)
        self.assertEqual(read(self.config_path), (rest + self.new).encode('utf-8'))
        self.assertEqual(self.block(), (self.new, got['hash']))
        self.assertEqual(read(os.path.join(self.tool, got['backup'])), rest.encode('utf-8'))
        # the last line of the file had no line break: it gets one, the rest stays
        write(self.config_path, rest.rstrip('\n'))
        self.save_config(self.new, None)
        self.assertEqual(read(self.config_path), (rest.rstrip('\n') + '\n' + self.new).encode('utf-8'))
        # an empty file works too
        write(self.config_path, '')
        self.save_config('animations:\n  one:\n    name: "One"\n', None)
        self.assertEqual(read(self.config_path), b'animations:\n  one:\n    name: "One"\n')

    def test_files_that_can_not_be_changed(self):
        os.unlink(self.config_path)
        self.assertEqual(self.save_config(self.new, None, 404)['code'], 'noConfig')
        self.assertEqual(self.save_config(self.new, sha(ANIMATIONS), 404)['code'], 'noConfig')
        self.assertFalse(os.path.exists(self.config_path))
        for data, base, code in ((CONFIG + 'animations:\n  again: {}\n', sha(ANIMATIONS), 'configShape'),
                                 (CONFIG.encode('utf-8') + b'\xff', sha(ANIMATIONS), 'encoding'),
                                 ('{"display": {"width": 1}}\n', None, 'configShape'),
                                 ('- a\n- b\n', None, 'configShape'),
                                 ('display:\n  width: 1\n...\n', None, 'configShape')):
            write(self.config_path, data)
            before = snapshot(self.tmp)
            self.assertEqual(self.save_config(self.new, base, 422)['code'], code, data[-40:])
            self.assertEqual(snapshot(self.tmp), before)

    @unittest.skipUnless(POSIX, 'needs permissions as on Linux or a Mac')
    def test_permissions_of_config_are_kept(self):
        os.chmod(self.config_path, 0o600)
        text, base = self.block()
        got = self.save_config(self.new, base)
        self.assertEqual(stat.S_IMODE(os.stat(self.config_path).st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(os.stat(os.path.join(self.tool, got['backup'])).st_mode), 0o600)

    def test_a_save_that_fails_half_way_leaves_config_alone(self):
        with mock.patch.object(server.os, 'replace', side_effect=OSError(errno.ENOSPC, 'no room')):
            self.assertEqual(self.save_config(self.new, sha(ANIMATIONS), 500)['code'], 'server')
        self.assertEqual(read(self.config_path), self.old)
        self.assertEqual(self.leftovers(), [])
        shutil.rmtree(self.backups)
        write(self.backups, 'in the way')
        self.assertEqual(self.save_config(self.new, sha(ANIMATIONS), 500)['code'], 'backup')
        self.assertEqual(read(self.config_path), self.old)
        self.assertEqual(self.leftovers(), [])

    def test_many_config_saves_at_once(self):
        results = []

        def save(n):
            text = ANIMATIONS.replace('"One"', '"Writer %d"' % n)
            results.append((n, self.ask('PUT', '/api/config', {'animationsText': text, 'baseHash': sha(ANIMATIONS)})))

        threads = [threading.Thread(target=save, args=(n,)) for n in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(30)
        won = [n for n, got in results if got[0] == 200]
        self.assertEqual(len(won), 1, results)
        self.assertEqual([json.loads(got[2])['code'] for n, got in results if got[0] != 200], ['conflict'] * 7)
        self.assertEqual(read(self.config_path), CONFIG.replace('"One"', '"Writer %d"' % won[0]).encode('utf-8'))
        self.assertEqual(len(self.copies()), 1)


# ---- the secrets

class TestSecrets(ServerCase):

    def test_a_walk_over_every_address(self):
        """Every answer is checked in look(). This test makes sure every corner is visited."""
        self.assertIn(PASSWORD.encode(), read(self.config_path))
        self.assertIn(TOKEN.encode(), read(self.config_path))
        reads = ['/api/info', '/api/config', '/api/config?block=networking', '/api/config?file=config.yaml',
                 '/api/shader?file=one.glsl', '/api/shader?file=two.glsl', '/api/shader?file=config.yaml',
                 '/api/shader?file=..%2F..%2F..%2Fconfig.yaml', '/api/shader?file=../../../config.yaml',
                 '/api/shader?file=%2e%2e/config.yaml', '/api/shader?file=nothing.glsl',
                 '/api/list?kind=shaders', '/api/list?kind=images', '/api/list?kind=video', '/api/list?kind=config',
                 '/api/list?kind=..', '/api/asset?kind=images&file=dot.png', '/api/asset?kind=images&file=config.yaml',
                 '/api/asset?kind=images&file=..%2F..%2Fconfig.yaml', '/api/asset?kind=shaders&file=one.glsl',
                 '/api/asset?kind=config&file=config.yaml', '/api/asset?kind=..&file=config.yaml',
                 '/api', '/api/', '/api/nothing', '/api/config.yaml', '/api/config/', '/api/backups',
                 '/', '/index.html', '/config.yaml', '/server.py', '/backups', '/backups/',
                 '/backups/2026-01-01_000000_config.yaml', '/Backups/2026-01-01_000000_config.yaml',
                 '/BACKUPS/2026-01-01_000000_config.yaml', '/tests/test_x.js', '/.gitignore', '/nothing.html',
                 '/js/core.js', '/extras/sample.yaml']
        if CAN_LINK:
            reads += ['/api/shader?file=escape.glsl', '/api/shader?file=link.glsl', '/api/shader?file=broken.glsl',
                      '/api/asset?kind=images&file=leak.png', '/leak.yaml', '/bk/2026-01-01_000000_config.yaml',
                      '/inner.txt']
        for path in reads:
            for more in ({}, {'page': False}, {'headers': {'Host': 'evil.example'}},
                         {'headers': {'Origin': 'http://evil.example'}}):
                self.ask('GET', path, **more)
            for method in ('PUT', 'POST', 'DELETE', 'OPTIONS'):
                self.ask(method, path, {'file': 'config.yaml', 'text': 'x', 'baseHash': None})
        for path in ('/../config.yaml', '/..%2fconfig.yaml', '/%2e%2e/config.yaml', '/js/../../../config.yaml',
                     '//config.yaml', '/backups/../backups/2026-01-01_000000_config.yaml',
                     '/backups%2f2026-01-01_000000_config.yaml', '/./backups/2026-01-01_000000_config.yaml',
                     '/js/..\\..\\..\\config.yaml', '/api/../config.yaml', '/api/shader?file=one.glsl\x00',
                     '/index.html\x00.yaml'):
            self.raw(self.request_bytes('GET', path))
            self.raw(self.request_bytes('GET', path, page=False))
        # saves, the ones that work and the ones that do not
        text, base = self.block()
        saves = [({'animationsText': text.replace('"One"', '"Uno"'), 'baseHash': base}, 200),
                 ({'animationsText': text, 'baseHash': base}, 409),
                 ({'animationsText': 'networking:\n', 'baseHash': base}, 422),
                 ({'animationsText': CONFIG, 'baseHash': base}, 422),
                 ({'animationsText': text + 'cast:\n  token: x\n', 'baseHash': base}, 422),
                 ({'animationsText': text + '  more: "\n', 'baseHash': sha(text.replace('"One"', '"Uno"'))},
                  422 if server.yaml else 200)]
        for body, status in saves:
            self.assertEqual(self.ask('PUT', '/api/config', body)[0], status, body)
        for body, status in (({'file': 'one.glsl', 'text': 'x\n', 'baseHash': sha(ONE)}, 200),
                             ({'file': 'one.glsl', 'text': 'y\n', 'baseHash': sha(ONE)}, 409),
                             ({'file': 'config.yaml', 'text': 'y\n', 'baseHash': None}, 400),
                             ({'file': '../../../config.yaml', 'text': 'y\n', 'baseHash': None}, 400)):
            self.assertEqual(self.ask('PUT', '/api/shader', body)[0], status, body)
        self.ask('GET', '/api/config')
        self.assertGreater(self.checked, 400)
        # the copies on disk do hold the secrets, that is what the rule about backups/ is for
        held = [name for name in os.listdir(self.backups)
                if PASSWORD.encode() in read(os.path.join(self.backups, name))]
        self.assertGreaterEqual(len(held), 2)
        for name in held:
            self.refused('GET', '/backups/' + name, 403, 'forbidden', page=False)
            self.refused('GET', '/backups/' + name, 403, 'forbidden')
        # and they are still in the file where they belong
        self.assertIn(PASSWORD.encode(), read(self.config_path))
        self.assertIn(TOKEN.encode(), read(self.config_path))

    def test_each_private_part_in_each_place(self):
        # the private part first, last, in the middle, right above and right under a part that is sent
        private = 'networking:\n  password: "' + PASSWORD + '"\n'
        parts = [DISPLAY, 'animations:\n  one:\n    name: "One"\n', AUDIO, TRANSITIONS]
        for at in range(len(parts) + 1):
            for line_end in ('\n', '\r\n'):
                for last in ('\n', ''):
                    text = ''.join(parts[:at] + [private] + parts[at:]).replace('\n', line_end)
                    text = text[:len(text) - len(line_end)] + last.replace('\n', line_end)
                    write(self.config_path, text)
                    blocks = self.json('GET', '/api/config')['blocks']
                    self.assertEqual(sorted(blocks), ['animations', 'audio_capture', 'display', 'transitions'])
                    base = blocks['animations']['hash']
                    got = self.save_config('animations:\n  one:\n    name: "Uno"\n', base)
                    now = read(self.config_path).decode('utf-8')
                    self.assertEqual(now.count(PASSWORD), 1)
                    self.assertIn(private.replace('\n', line_end).rstrip('\r\n'), now)
                    self.assertEqual(self.block()[1], got['hash'])

    def test_what_the_server_says_never_repeats_what_it_was_sent(self):
        mark = 'ECHO-MARK-7'
        for method, path, body in (('GET', '/api/shader?file=' + mark, None), ('GET', '/api/' + mark, None),
                                   ('GET', '/' + mark + '.html', None), ('GET', '/api/list?kind=' + mark, None),
                                   ('GET', '/api/asset?kind=images&file=' + mark, None),
                                   ('PUT', '/api/shader', {'file': mark, 'text': mark, 'baseHash': None}),
                                   ('PUT', '/api/shader', {'file': 'one.glsl', 'text': mark, 'baseHash': sha(mark)}),
                                   ('PUT', '/api/config', {'animationsText': mark, 'baseHash': sha(mark)}),
                                   ('PUT', '/api/config', {'animationsText': 'animations:\n  a: "' + mark + '\n',
                                                           'baseHash': sha(mark)}),
                                   (mark, '/api/info', None)):
            status, headers, data = self.ask(method, path, body, headers={'X-Other': mark})
            self.assertGreaterEqual(status, 400)
            self.assertNotIn(mark.encode(), data + repr(headers).encode())


# ---- the pages of the tool

class TestPages(ServerCase):

    def page(self, path, **more):
        more.setdefault('page', False)
        return self.ask('GET', path, **more)

    def test_the_page(self):
        for path in ('/', '/index.html', '/?x=1', '/index.html?v=3&w=4', '/?'):
            status, headers, body = self.page(path)
            self.assertEqual((status, headers['content-type'], body), (200, 'text/html; charset=utf-8', INDEX.encode()))
            self.assertEqual(headers['content-length'], str(len(INDEX)))
        os.unlink(os.path.join(self.tool, 'index.html'))
        self.refused('GET', '/', 404, 'notFound', page=False)

    def test_kinds_of_files(self):
        for path, kind in (('/css/style.css', 'text/css; charset=utf-8'),
                           ('/js/core.js', 'text/javascript; charset=utf-8'),
                           ('/js/data.json', 'application/json; charset=utf-8'),
                           ('/img/logo.svg', 'image/svg+xml; charset=utf-8'), ('/img/dot.png', 'image/png'),
                           ('/img/pic.jpg', 'image/jpeg'), ('/img/pic.jpeg', 'image/jpeg'),
                           ('/img/pic.gif', 'image/gif'), ('/img/pic.webp', 'image/webp'),
                           ('/img/clip.mp4', 'video/mp4'), ('/img/clip.webm', 'video/webm'),
                           ('/favicon.ico', 'image/x-icon'), ('/extras/readme.md', 'text/markdown; charset=utf-8'),
                           ('/extras/notes.txt', 'text/plain; charset=utf-8'),
                           ('/extras/sample.glsl', 'text/plain; charset=utf-8'),
                           ('/extras/sample.yaml', 'text/plain; charset=utf-8')):
            status, headers, body = self.page(path)
            self.assertEqual((status, headers['content-type']), (200, kind), path)
            self.assertEqual(body, read(os.path.join(self.tool, *path[1:].split('/'))))
        self.assertEqual(sorted(server.STATIC_EXTENSIONS),
                         sorted(['html', 'css', 'js', 'json', 'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'glsl',
                                 'yaml', 'md', 'txt', 'ico', 'mp4', 'webm']))
        for extension in server.STATIC_EXTENSIONS:
            self.assertIn(extension, server.TYPES)

    def test_what_is_never_shown(self):
        hidden = ['/server.py', '/SERVER.PY', '/Server.Py', '/extras/server.py', '/extras/tool.py', '/extras/run.sh',
                  '/extras/noext', '/backups/2026-01-01_000000_config.yaml', '/Backups/2026-01-01_000000_config.yaml',
                  '/BACKUPS/2026-01-01_000000_config.yaml', '/backups/nothing.txt', '/backups', '/tests/test_x.js',
                  '/Tests/test_x.js', '/tests/fixtures/a.glsl', '/tests', '/js/tests/deep.js', '/extras/backups/x.txt',
                  '/js', '/css', '/img', '/extras', '/index', '/index.html.bak', '/index.htm', '/index.php',
                  '/js/core.js.', '/server.py.', '/extras/sample.yml', '/extras/x.bmp', '/extras/x.exe']
        for path in hidden:
            self.refused('GET', path, 403, 'forbidden', page=False)
            self.refused('GET', path, 403, 'forbidden')
        gone = ['/.gitignore', '/.hidden/secret.txt', '/js/.secret.js', '/.', '/..', '/js/', '/css/', '/backups/',
                '/tests/', '/index.html/', '/js/core.js/', '/nothing.html', '/js/nothing.js', '/extras/folder.css',
                '/a/b/c/d/e/f/g/h/i.html', '/' + 'a' * 82 + '.html', '/-x.html', '/_x.html', '/index.html;x',
                '/js;x/core.js']
        for path in gone:
            self.refused('GET', path, 404, 'notFound', page=False)
        # a folder with a dot in its name is still a folder, and what is in it is still a file
        self.assertEqual(self.page('/extras/folder.css/inside.txt')[0], 200)

    def test_addresses_that_try_to_get_out(self):
        for path in ('/../config.yaml', '/../../config.yaml', '/js/../../../config.yaml', '/js/../index.html',
                     '/./index.html', '/js/./core.js', '//index.html', '/js//core.js', '///', '/..%2fconfig.yaml',
                     '/%2e%2e/config.yaml', '/%2e%2e%2fconfig.yaml', '/js/%2e%2e/index.html', '/index%2ehtml',
                     '/%69ndex.html', '/js\\core.js', '/..\\..\\config.yaml', '/index.html%00', '/index.html\x00',
                     '/index.html\x00.png', '/js/core.js#x', '/~/index.html', '/index.html:x', '/C:/index.html',
                     '/\xe9.html', '/\x1b[2Jindex.html', '/index.html\x7f'):
            status, headers, body = self.raw(self.request_bytes('GET', path, page=False))
            self.assertEqual(self.code_of(status, body), (404, 'notFound'), repr(path))
        self.raw_refused(self.request_bytes('GET', 'index.html', page=False), 400, 'badRequest')
        self.raw_refused(self.request_bytes('GET', '\\index.html', page=False), 400, 'badRequest')
        self.raw_refused(self.request_bytes('GET', 'http://evil.example/', page=False), 400, 'badRequest')

    def test_headers_on_pages(self):
        status, headers, body = self.page('/')
        self.assertEqual(headers['x-frame-options'], 'SAMEORIGIN')
        self.assertEqual(headers['server'], 'ShaderMaker/1')
        self.assertNotIn('python', repr(headers).lower())
        self.assertNotIn('set-cookie', headers)

    @unittest.skipUnless(NOT_ROOT, 'needs a file that can not be read')
    def test_a_file_the_server_may_not_read(self):
        os.chmod(os.path.join(self.tool, 'css', 'style.css'), 0)
        self.refused('GET', '/css/style.css', 404, 'notFound', page=False)
        os.chmod(os.path.join(self.shaders, 'one.glsl'), 0)
        self.refused('GET', '/api/shader?file=one.glsl', 403, 'noAccess')
        os.chmod(self.config_path, 0)
        self.refused('GET', '/api/config', 403, 'noAccess')
        os.chmod(self.config_path, 0o644)


# ---- the wire

class TestWire(ServerCase):

    def test_requests_that_are_no_requests(self):
        for data in (b'\x00\x01\x02\r\n\r\n', b'GET\r\n\r\n', b'one two three four\r\n\r\n',
                     b'GET / HTTP/1.1 extra\r\n\r\n', b'GET / FTP/1.1\r\n\r\n', b'GET / HTTP/x.y\r\n\r\n',
                     b'GET / HTTP/1\r\n\r\n', b'PUT /api/shader\r\n\r\n',
                     b'\x16\x03\x01\x02\x00\x01\x00\x01\xfc\x03\x03' + b'\x00' * 40 + b'\r\n\r\n'):
            self.raw_refused(data, 400, 'badRequest')
        self.raw_refused(b'GET / HTTP/2.0\r\n\r\n', 505, 'badRequest')
        self.raw_refused(b'GET /' + b'a' * 70000 + b' HTTP/1.1\r\nHost: x\r\n\r\n', 414, 'badRequest')
        self.raw_refused(b'GET / HTTP/1.1\r\n' + b''.join(b'X-%d: 1\r\n' % n for n in range(150)) + b'\r\n',
                         431, 'badRequest')
        self.raw_refused(b'GET / HTTP/1.1\r\nX-Long: ' + b'a' * 70000 + b'\r\n\r\n', 431, 'badRequest')

    def test_a_request_in_the_oldest_style(self):
        # no version on the first line, as in the first days of the web: refused, with a whole answer
        self.raw_refused(b'GET /api/info\r\n', 400, 'badRequest')
        self.raw_refused(b'GET /\r\n', 400, 'badRequest')
        with_headers = 'GET /api/config\r\nHost: %s\r\nX-Shader-Maker: 1\r\n\r\n' % self.host
        self.raw_refused(with_headers.encode(), 400, 'badRequest')

    def test_a_connection_that_says_nothing(self):
        with mock.patch.object(server.Handler, 'timeout', 0.3):
            quiet = socket.create_connection(('127.0.0.1', self.port), timeout=30)
            try:
                # the others are served in the meantime
                self.assertEqual(self.json('GET', '/api/info')['version'], 1)
                started = time.time()
                self.assertEqual(quiet.recv(100), b'')
                self.assertLess(time.time() - started, 10)
            finally:
                quiet.close()
            slow = socket.create_connection(('127.0.0.1', self.port), timeout=30)
            try:
                body = b'{"file": "one.glsl"'
                slow.sendall(self.request_bytes('PUT', '/api/shader', body, headers=['Content-Length: 500']))
                blob = b''
                while True:
                    piece = slow.recv(65536)
                    if not piece:
                        break
                    blob += piece
                self.count(sent=1)
                self.assertEqual(self.parse(blob)[0], 408)
            finally:
                slow.close()
        self.assertEqual(read(os.path.join(self.shaders, 'one.glsl')), ONE.encode('utf-8'))

    def test_a_client_that_leaves(self):
        gone = socket.create_connection(('127.0.0.1', self.port), timeout=30)
        gone.close()
        gone = socket.create_connection(('127.0.0.1', self.port), timeout=30)
        gone.sendall(b'GET /api/in')
        gone.close()
        self.count(sent=1)      # half a first line still counts as a request, and gets its line in the log
        self.assertEqual(self.json('GET', '/api/info')['version'], 1)

    def test_a_second_request_on_the_same_connection_is_not_read(self):
        # One connection, one request. What comes after it is thrown away, so nothing
        # can ride in behind a request that passed the checks.
        before = snapshot(self.tmp)
        second = json.dumps({'file': 'one.glsl', 'text': 'rode in behind\n', 'baseHash': sha(ONE)}).encode()
        both = (self.request_bytes('GET', '/api/info')
                + self.request_bytes('PUT', '/api/shader', second, headers=['Content-Length: %d' % len(second)]))
        self.count(sent=1)
        with socket.create_connection(('127.0.0.1', self.port), timeout=30) as sock:
            sock.sendall(both)
            sock.shutdown(socket.SHUT_WR)
            blob = b''
            while True:
                piece = sock.recv(65536)
                if not piece:
                    break
                blob += piece
        self.assertEqual(blob.count(b'HTTP/1.1 '), 1)
        status, headers, body = self.parse(blob, '/api/info')
        self.assertEqual((status, json.loads(body)['version']), (200, 1))
        self.assertEqual(snapshot(self.tmp), before)
        # the same with a body that says it is shorter than it is
        short = b'{"file": "one.glsl", "text": "x", "baseHash": null}'
        smuggled = self.request_bytes('PUT', '/api/shader', short + self.request_bytes('GET', '/api/config'),
                                      headers=['Content-Length: %d' % len(short)])
        status, headers, body = self.raw(smuggled, '/api/shader')
        self.assertEqual(self.code_of(status, body), (409, 'exists'))
        self.assertEqual(snapshot(self.tmp), before)

    def test_the_log(self):
        self.ask('GET', '/api/info')
        self.ask('GET', '/api/shader?file=one.glsl')
        self.ask('PUT', '/api/shader', {'file': 'one.glsl', 'text': BODY_MARK, 'baseHash': sha(ONE)})
        self.ask('PUT', '/api/shader', {'file': 'one.glsl', 'text': BODY_MARK, 'baseHash': sha(ONE)})
        self.ask('GET', '/api/info', headers={'Host': 'evil.example'})
        self.ask('GET', '/nothing.html', page=False)
        self.raw(self.request_bytes('GET', '/\x1b[31mred\x07\x9b' + 'x' * 500))
        self.raw(b'\x1b]0;title\x07 / HTTP/1.1\r\nHost: ' + self.host.encode() + b'\r\n\r\n')
        end = time.time() + 5
        while len(self.request_lines()) < 8 and time.time() < end:
            time.sleep(0.01)
        lines = self.request_lines()
        self.assertEqual(len(lines), 8)
        for line, tail in zip(lines, ('GET /api/info  200', 'GET /api/shader?file=one.glsl  200',
                                      'PUT /api/shader  200', 'PUT /api/shader  409 conflict',
                                      'GET /api/info  403 host', 'GET /nothing.html  404 notFound')):
            self.assertRegex(line, r'^\d\d:\d\d:\d\d  ' + re.escape(tail) + '$')
        self.assertRegex(lines[6], r'^\d\d:\d\d:\d\d  GET /\?\[31mred\?\?x+\.\.\.  404 notFound$')
        self.assertLess(len(lines[6]), 260)
        self.assertRegex(lines[7], r'^\d\d:\d\d:\d\d  \?\]0;title\? /  405 method$')

    def test_the_server_listens_on_this_computer_only(self):
        self.assertEqual(self.srv.server_address, ('127.0.0.1', self.port))
        self.assertEqual(self.srv.socket.getsockname(), ('127.0.0.1', self.port))
        self.assertEqual(server.ADDRESS, '127.0.0.1')
        self.assertEqual(self.srv.url, 'http://localhost:%d/' % self.port)
        self.assertEqual(sorted(self.srv.origins), ['127.0.0.1:%d' % self.port, 'localhost:%d' % self.port])

    def test_two_servers_can_not_share_a_port(self):
        try:
            second = server.ShaderMakerServer(self.root, port=self.port, tool=self.tool, log=self.log.append)
        except OSError as problem:
            self.assertEqual(problem.errno, errno.EADDRINUSE)
        else:
            second.server_close()
            self.fail('a second server got the same port')


# ---- the command line

# Ctrl C must reach the program, however the tests themselves were started
RUN = '\n'.join([
    'import runpy, signal, sys',
    'signal.signal(signal.SIGINT, signal.default_int_handler)',
    'sys.argv = sys.argv[1:]',
    'runpy.run_path(sys.argv[0], run_name="__main__")',
])


def start_program(args, folder, code=RUN):
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE='1')
    return subprocess.Popen([sys.executable, '-B', '-c', code, SERVER_PY] + list(args), stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, stdin=subprocess.DEVNULL, universal_newlines=True, env=env,
                            cwd=folder)


def first_line(program, seconds=30):
    got = []
    reader = threading.Thread(target=lambda: got.append(program.stdout.readline()), daemon=True)
    reader.start()
    reader.join(seconds)
    return got[0] if got else None


class TestCommandLine(unittest.TestCase):

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='sm-test-')
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.root = os.path.join(os.path.realpath(self.tmp), 'engine')
        build(self.root, os.path.join(self.root, 'tools', 'shader-maker'))

    def start(self, args, code=RUN):
        program = start_program(args, self.tmp, code)
        self.addCleanup(self.end, program)
        return program

    def end(self, program):
        if program.poll() is None:
            program.kill()
        program.communicate()

    def finish(self, program):
        try:
            out, err = program.communicate(timeout=30)
        except subprocess.TimeoutExpired:
            program.kill()
            out, err = program.communicate()
            self.fail('the program did not stop: ' + err[-300:])
        return out, err

    def test_help_is_in_plain_words(self):
        program = self.start(['--help'])
        out, err = self.finish(program)
        self.assertEqual(program.returncode, 0)
        for word in ('--root', '--port', '--open', '8770', 'Ctrl C', 'engine folder', 'browser'):
            self.assertIn(word, out)
        for mark in (';', '\u2014', '\u2013'):
            self.assertNotIn(mark, out)
        self.assertEqual(err, '')

    def test_the_words_in_the_files(self):
        with open(SERVER_PY, encoding='utf-8') as f:
            source = f.read()
        for mark in ('\u2014', '\u2013'):
            self.assertNotIn(mark, source)
        # a semicolon is only there as a part of a content type
        self.assertEqual(source.count(';'), 1)
        self.assertIn("UTF8 = '; charset=utf-8'", source)
        self.assertNotIn('\t', source)
        self.assertEqual([line for line in source.split('\n') if len(line) > 120], [])
        self.assertIsNone(re.search(r'[^\x00-\x7f]', source))
        with open(os.path.join(TOOL, '.gitignore'), encoding='utf-8') as f:
            ignored = f.read()
        self.assertIn('backups/', ignored.split('\n'))
        for mark in (';', '\u2014', '\u2013'):
            self.assertNotIn(mark, ignored)

    def test_a_port_that_is_taken(self):
        taken = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.addCleanup(taken.close)
        taken.bind(('127.0.0.1', 0))
        taken.listen(1)
        port = taken.getsockname()[1]
        program = self.start(['--root', self.root, '--port', str(port)])
        out, err = self.finish(program)
        self.assertEqual(program.returncode, 1)
        self.assertEqual(out, '')
        self.assertEqual(err, 'Port %d is already in use, so close the other program or pick another port with '
                              '--port.\n' % port)

    def test_wrong_words_on_the_command_line(self):
        program = self.start(['--root', os.path.join(self.tmp, 'nothing-here')])
        out, err = self.finish(program)
        self.assertEqual((program.returncode, out), (1, ''))
        self.assertIn('is not a folder', err)
        self.assertEqual(err.count('\n'), 1)
        self.assertNotIn('Traceback', err)
        for port in ('abc', '-1', '65536', '8770.5'):
            program = self.start(['--root', self.root, '--port', port])
            out, err = self.finish(program)
            self.assertEqual(program.returncode, 2)
            self.assertIn('the port is a number from 0 to 65535', err)
            self.assertNotIn('Traceback', err)

    @unittest.skipUnless(POSIX, 'needs Ctrl C as on Linux or a Mac')
    def test_start_and_ctrl_c(self):
        program = self.start(['--root', self.root, '--port', '0'])
        line = first_line(program)
        self.assertIsNotNone(line, 'the program printed nothing')
        found = re.match(r'^Shader maker is ready at (http://localhost:(\d+)/) \(Ctrl C stops it\)\n$', line)
        self.assertIsNotNone(found, line)
        port = int(found.group(2))
        conn = http.client.HTTPConnection('127.0.0.1', port, timeout=30)
        conn.request('GET', '/api/info', headers={'X-Shader-Maker': '1'})
        answer = conn.getresponse()
        info = json.loads(answer.read())
        conn.close()
        self.assertEqual((answer.status, info['root'], info['hasConfig']), (200, self.root, True))
        # the name localhost is answered too
        conn = http.client.HTTPConnection('127.0.0.1', port, timeout=30)
        conn.request('GET', '/api/config', headers={'X-Shader-Maker': '1', 'Host': 'localhost:%d' % port})
        answer = conn.getresponse()
        body = answer.read()
        conn.close()
        self.assertEqual(answer.status, 200)
        self.assertNotIn(b'do-not-leak', body)
        program.send_signal(signal.SIGINT)
        out, err = self.finish(program)
        self.assertEqual(program.returncode, 0, err)
        self.assertEqual(out, '')
        self.assertNotIn('Traceback', err)
        self.assertTrue(err.endswith('\nShader maker stopped.\n'), err)
        lines = [line for line in err.split('\n') if line and not line.startswith('A note: PyYAML')]
        self.assertEqual(len(lines), 3, err)
        self.assertRegex(lines[0], r'^\d\d:\d\d:\d\d  GET /api/info  200$')
        self.assertRegex(lines[1], r'^\d\d:\d\d:\d\d  GET /api/config  200$')
        self.assertEqual('A note: PyYAML' in err, server.yaml is None)
        # nothing listens on the port any more
        with self.assertRaises(OSError):
            socket.create_connection(('127.0.0.1', port), timeout=5).close()

    @unittest.skipUnless(POSIX, 'needs Ctrl C as on Linux or a Mac')
    def test_a_folder_that_is_no_engine_gets_a_warning(self):
        empty = os.path.join(self.tmp, 'empty')
        os.makedirs(empty)
        program = self.start(['--root', empty, '--port', '0'])
        line = first_line(program)
        self.assertIsNotNone(line)
        program.send_signal(signal.SIGINT)
        out, err = self.finish(program)
        self.assertEqual(program.returncode, 0)
        self.assertIn('does not look like an engine folder', err)
        self.assertIn('--root', err)

    def test_a_browser_that_does_not_open(self):
        import webbrowser
        said = []
        with mock.patch.object(server, '_to_stderr', said.append):
            with mock.patch.object(webbrowser, 'open', return_value=False):
                server._open_browser('http://localhost:1/')
            with mock.patch.object(webbrowser, 'open', side_effect=RuntimeError('no browser here')):
                server._open_browser('http://localhost:1/')
            with mock.patch.object(webbrowser, 'open', return_value=True):
                server._open_browser('http://localhost:1/')
        self.assertEqual(said, ['The browser could not be opened. Open http://localhost:1/ yourself.'] * 2)

    @unittest.skipUnless(POSIX, 'needs Ctrl C as on Linux or a Mac')
    def test_open_opens_the_page_once_the_server_listens(self):
        # The real browser stays shut: the program runs with a stand-in that
        # only writes down the address it was asked to open, and tries it.
        note = os.path.join(self.tmp, 'opened.txt')
        code = '\n'.join([
            'import http.client, runpy, signal, sys, webbrowser',
            'signal.signal(signal.SIGINT, signal.default_int_handler)',
            'program, note, root = sys.argv[1:4]',
            'def stand_in(url, *more, **named):',
            '    conn = http.client.HTTPConnection("127.0.0.1", int(url.rsplit(":", 1)[1].strip("/")), timeout=20)',
            '    conn.request("GET", "/api/info", headers={"Host": url.split("/")[2], "X-Shader-Maker": "1"})',
            '    status = conn.getresponse().status',
            '    with open(note, "w") as out:',
            '        out.write("%s %d" % (url, status))',
            '    return True',
            'webbrowser.open = stand_in',
            'sys.argv = [program, "--open", "--port", "0", "--root", root]',
            'runpy.run_path(sys.argv[0], run_name="__main__")',
        ])
        program = self.start([note, self.root], code)
        line = first_line(program)
        self.assertIsNotNone(line, 'the program printed nothing')
        url = line.split(' ')[5]
        end = time.time() + 20
        while not (os.path.exists(note) and read(note)) and time.time() < end:
            time.sleep(0.05)
        self.assertEqual(read(note).decode(), url + ' 200')
        program.send_signal(signal.SIGINT)
        out, err = self.finish(program)
        self.assertEqual(program.returncode, 0, err)
        self.assertNotIn('Traceback', err)


if __name__ == '__main__':
    unittest.main()
