"""TreeViewer - see any folder as an old tree.

This file is the engine: it scans folders and serves the page in docs/ to your
own browser. Standard library only. It never changes, opens or uploads files.

    python start.py              start and open the browser
    python start.py C:\\Projects  start with a folder already filled in
"""

import argparse
import ctypes
import json
import os
import secrets
import stat
import string
import sys
import threading
import time
import webbrowser
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PAGE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'docs')
PAGE_FILES = {
    '/': ('index.html', 'text/html; charset=utf-8'),
    '/style.css': ('style.css', 'text/css; charset=utf-8'),
    '/app.js': ('app.js', 'text/javascript; charset=utf-8'),
    '/fira-regular.woff': ('fira-regular.woff', 'font/woff'),
    '/fira-medium.woff': ('fira-medium.woff', 'font/woff'),
    '/fira-semibold.woff': ('fira-semibold.woff', 'font/woff'),
}

# What each scanned item is. src/model.ts uses the same numbers.
FOLDER, FILE, ERROR, EXCLUDED = range(4)
LINK, NOT_FOLLOWED, DEPTH_LIMITED, UNREADABLE = 1, 2, 4, 8


class PageClosed(Exception):
    """The page went away or Stop was pressed, so stop scanning."""


class Scan:
    """Walks one folder and passes everything it finds to send(message)."""

    BATCH_SIZE = 500
    BATCH_SECONDS = 0.12

    def __init__(self, options, send):
        self.root = os.path.abspath(options['root'])
        self.include_hidden = bool(options.get('hidden'))
        self.include_size = bool(options.get('sizes', True))
        self.follow_links = bool(options.get('links'))
        self.max_depth = max(1, int(options.get('depth') or 10))
        self.max_files = max(0, int(options.get('files') or 0))
        self.extensions = tuple(str(ext).lower() for ext in options.get('extensions') or [])
        self.send = send
        self.batch = []
        self.patches = []
        self.last_flush = 0.0
        self.next_id = 1                # the scanned folder itself is 0
        self.followed = set()           # real folders already reached through a link
        self.summary = {
            'total_files': 0, 'total_folders': 0, 'total_size': 0, 'excluded_items': 0,
            'symlinks_found': 0, 'symlinks_followed': 0, 'unreadable_items': 0,
            'depth_limited_folders': 0, 'limit_reached': False, 'stopped': False,
        }

        # An exclusion can be a folder name (node_modules), a path inside the
        # scanned folder (src/build) or a full path
        self.excluded_names = set()
        self.excluded_paths = set()
        for exclusion in options.get('exclusions') or []:
            folder = os.path.normpath(str(exclusion))
            if not os.path.isabs(folder) and os.sep not in folder:
                self.excluded_names.add(os.path.normcase(folder))
            else:
                self.excluded_paths.add(self.normalize(os.path.join(self.root, folder)))

    def run(self):
        self.send({'root': self.root, 'sep': os.sep, 'time': datetime.now().isoformat()})
        try:
            self.scan_folder(self.root, 0, 1, os.path.realpath(self.root), frozenset())
        except OSError as error:
            self.send({'error': self.describe(error)})
            return
        self.flush()
        self.send({'done': True})

    # ---- sending

    def add(self, parent, kind, name, size=None, modified=None, flags=0, extra=None):
        node_id = self.next_id
        self.next_id += 1
        self.batch.append([parent, kind, name, size, modified, flags, extra])
        return node_id

    def flush(self):
        self.send({'nodes': self.batch, 'patches': self.patches, 'summary': self.summary})
        self.batch, self.patches = [], []
        self.last_flush = time.monotonic()

    # ---- rules

    @staticmethod
    def normalize(path):
        return os.path.normcase(os.path.normpath(path))

    def is_excluded(self, entry):
        return (os.path.normcase(entry.name) in self.excluded_names
                or (self.excluded_paths and self.normalize(entry.path) in self.excluded_paths))

    @staticmethod
    def is_hidden(entry):
        if entry.name.startswith('.'):
            return True
        if os.name == 'nt':
            attributes = entry.stat(follow_symlinks=False).st_file_attributes
            return bool(attributes & stat.FILE_ATTRIBUTE_HIDDEN)
        return False

    @staticmethod
    def is_link(entry):
        # Windows junctions behave like links (is_junction needs Python 3.12+)
        is_junction = getattr(entry, 'is_junction', None)
        return entry.is_symlink() or bool(is_junction and is_junction())

    @staticmethod
    def describe(error):
        if isinstance(error, PermissionError):
            return 'Permission denied'
        return error.strerror or str(error)

    # ---- walking

    def scan_folder(self, directory, folder_id, depth, real_path, parents):
        """Send everything in one folder. Depth 1 is the top level"""
        parents = parents | {real_path}
        with os.scandir(directory) as listing:
            entries = sorted(listing, key=lambda entry: entry.name)

        for entry in entries:
            if (len(self.batch) >= self.BATCH_SIZE
                    or time.monotonic() - self.last_flush > self.BATCH_SECONDS):
                self.flush()
            if self.max_files and self.summary['total_files'] >= self.max_files:
                self.summary['limit_reached'] = True
                return
            try:
                if not self.include_hidden and self.is_hidden(entry):
                    continue
                link = self.is_link(entry)
                if entry.is_dir() or (link and os.path.isdir(entry.path)):
                    self.add_folder(entry, folder_id, link, depth,
                                    os.path.join(real_path, entry.name), parents)
                elif not self.extensions or entry.name.lower().endswith(self.extensions):
                    self.add_file(entry, folder_id, link)
            except OSError as error:
                self.add(folder_id, ERROR, entry.name, extra=self.describe(error))
                self.summary['unreadable_items'] += 1

    def add_file(self, entry, folder_id, link):
        size = modified = target = None
        flags = 0
        if link:
            self.summary['symlinks_found'] += 1
            target = os.readlink(entry.path)
            flags = LINK if self.follow_links else LINK | NOT_FOLLOWED
            self.summary['symlinks_followed'] += self.follow_links
        try:
            info = entry.stat()
            size, modified = info.st_size, int(info.st_mtime)
        except OSError:
            size = 0
        if self.include_size:
            self.summary['total_size'] += size
        else:
            size = None
        self.add(folder_id, FILE, entry.name, size, modified, flags, target)
        self.summary['total_files'] += 1

    def add_folder(self, entry, folder_id, link, depth, real_path, parents):
        if self.is_excluded(entry):
            self.summary['excluded_items'] += 1
            self.add(folder_id, EXCLUDED, entry.name)
            return

        flags, target = 0, None
        if link:
            self.summary['symlinks_found'] += 1
            target = os.readlink(entry.path)
            flags = LINK
            if not self.follow_links:
                self.add(folder_id, FOLDER, entry.name, flags=LINK | NOT_FOLLOWED, extra=target)
                self.summary['total_folders'] += 1
                return

            # Follow the link, unless it loops back or repeats a folder
            real_path = os.path.realpath(entry.path)
            if real_path in parents or real_path in self.followed:
                reason = 'Circular symlink' if real_path in parents else 'Already scanned'
                self.add(folder_id, ERROR, entry.name, flags=LINK, extra=[reason, target])
                return
            self.followed.add(real_path)
            self.summary['symlinks_followed'] += 1

        self.summary['total_folders'] += 1
        if depth >= self.max_depth:
            self.summary['depth_limited_folders'] += 1
            self.add(folder_id, FOLDER, entry.name, flags=flags | DEPTH_LIMITED, extra=target)
            return

        new_id = self.add(folder_id, FOLDER, entry.name, flags=flags, extra=target)
        try:
            self.scan_folder(entry.path, new_id, depth + 1, real_path, parents)
        except OSError as error:
            # Say so, instead of showing the folder as empty
            self.patches.append([new_id, UNREADABLE, self.describe(error)])
            self.summary['unreadable_items'] += 1


def places():
    """Good starting points for the folder picker."""
    home = os.path.expanduser('~')
    found = [('Home', home)]
    for name in ('Desktop', 'Documents', 'Downloads'):
        path = os.path.join(home, name)
        if os.path.isdir(path):
            found.append((name, path))
    if os.name == 'nt':
        drives = ctypes.windll.kernel32.GetLogicalDrives()
        found += [(f'{letter}:', f'{letter}:\\') for i, letter in enumerate(string.ascii_uppercase)
                  if drives >> i & 1]
    else:
        found.append(('Computer', '/'))
    return found


def list_folders(path):
    """The folders directly inside a folder, for the folder picker."""
    path = os.path.abspath(os.path.expanduser(path or '~'))
    folders = []
    with os.scandir(path) as listing:
        for entry in listing:
            try:
                if entry.is_dir() and not Scan.is_hidden(entry):
                    folders.append(entry.name)
            except OSError:
                pass
    parent = os.path.dirname(path)
    return {'path': path, 'parent': parent if parent != path else None,
            'folders': sorted(folders, key=str.lower)}


class Handler(BaseHTTPRequestHandler):
    """Serves the page, and scan results to that page only.

    Any website you visit can send requests to 127.0.0.1, so every request must
    name this server as its host and every /api request must carry the secret
    token that only the page opened by this program knows.
    """

    server_version = 'TreeViewer'
    sys_version = ''

    def log_message(self, *args):
        pass

    def start_reply(self, status, content_type, length=None):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        if length is not None:
            self.send_header('Content-Length', str(length))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy',
                         "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; "
                         "img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; "
                         "form-action 'none'; frame-ancestors 'none'")
        self.end_headers()

    def reply(self, status, data):
        body = json.dumps(data).encode('ascii')
        self.start_reply(status, 'application/json', len(body))
        self.wfile.write(body)

    def host_is_local(self):
        port = self.server.server_address[1]
        return self.headers.get('Host') in (f'127.0.0.1:{port}', f'localhost:{port}')

    def do_GET(self):
        path = self.path.split('?')[0]
        if not self.host_is_local() or path not in PAGE_FILES:
            self.reply(404, {'error': 'Not found'})
            return
        name, content_type = PAGE_FILES[path]
        with open(os.path.join(PAGE, name), 'rb') as file:
            body = file.read()
        self.start_reply(200, content_type, len(body))
        self.wfile.write(body)

    def do_POST(self):
        token = self.headers.get('X-TreeViewer-Token', '')
        if not self.host_is_local() or not secrets.compare_digest(
                token.encode('utf-8', 'replace'), self.server.token.encode()):
            self.reply(403, {'error': 'Open TreeViewer again from the window you started it in.'})
            return
        try:
            length = min(int(self.headers.get('Content-Length') or 0), 1_000_000)
            request = json.loads(self.rfile.read(length) or b'{}')
            if self.path == '/api/start':
                self.reply(200, {'folder': self.server.first_folder, 'places': places()})
            elif self.path == '/api/folders':
                self.reply(200, list_folders(str(request.get('path') or '')))
            elif self.path == '/api/scan':
                self.scan(request)
            else:
                self.reply(404, {'error': 'Not found'})
        except (PageClosed, ConnectionError, TimeoutError):
            pass
        except OSError as error:
            self.reply(400, {'error': Scan.describe(error)})
        except (ValueError, TypeError, KeyError, AttributeError):
            self.reply(400, {'error': 'That request could not be read.'})

    def scan(self, options):
        root = str(options.get('root') or '').strip()
        if not root:
            self.reply(400, {'error': 'Choose a folder to scan.'})
            return
        if not os.path.isdir(root):
            missing = not os.path.exists(root)
            self.reply(400, {'error': 'That folder does not exist.' if missing
                             else 'That is a file, not a folder.'})
            return

        def send(message):
            try:
                self.wfile.write(json.dumps(message, separators=(',', ':')).encode('ascii') + b'\n')
                self.wfile.flush()
            except OSError:
                raise PageClosed from None

        scan = Scan({**options, 'root': root}, send)
        self.start_reply(200, 'application/x-ndjson')
        scan.run()


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, port, first_folder):
        super().__init__(('127.0.0.1', port), Handler)      # this computer only
        self.token = secrets.token_urlsafe(24)
        self.first_folder = first_folder


def main():
    parser = argparse.ArgumentParser(description='See any folder as an old tree.')
    parser.add_argument('folder', nargs='?', default='', help='folder to fill in at the start')
    parser.add_argument('--port', type=int, default=0, help='port to use (default: any free one)')
    parser.add_argument('--no-browser', action='store_true', help='only print the address')
    options = parser.parse_args()

    folder = os.path.abspath(options.folder) if options.folder else ''
    server = Server(options.port, folder)
    # The token sits after the # so it is never sent to a server or logged
    address = f'http://127.0.0.1:{server.server_address[1]}/#{server.token}'
    print(f'TreeViewer is open at {address}')
    print('Keep this window open while you use it. Press Ctrl+C to quit.')
    sys.stdout.flush()
    if not options.no_browser:
        threading.Timer(0.3, webbrowser.open, [address]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('Goodbye.')
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
