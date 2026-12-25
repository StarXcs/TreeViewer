"""Checks the scan rules and the local server's locks. Run: python -m unittest discover tests"""

import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import start  # noqa: E402

FILES = ['README.md', 'src/app.py', 'src/deep/er/notes.txt', 'node_modules/lib/index.js', '.secret/key.txt']


def scan(root, **options):
    messages = []
    start.Scan({'root': root, **options}, lambda message: messages.append(json.loads(json.dumps(message)))).run()
    nodes = [node for message in messages for node in message.get('nodes', [])]
    summaries = [message['summary'] for message in messages if 'summary' in message]
    return [node[2] for node in nodes], summaries[-1] if summaries else None, messages


class ScanRules(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = self.folder.name
        for path in FILES:
            full = os.path.join(self.root, *path.split('/'))
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, 'w') as file:
                file.write('x' * 10)

    def tearDown(self):
        self.folder.cleanup()

    def test_counts_everything_but_hidden(self):
        names, summary, _ = scan(self.root)
        self.assertEqual((summary['total_files'], summary['total_folders'], summary['total_size']), (4, 5, 40))
        self.assertNotIn('.secret', names)
        self.assertIn('.secret', scan(self.root, hidden=True)[0])

    def test_exclusions_by_name_inner_path_and_full_path(self):
        for exclusion in ('node_modules', 'node_modules/', 'src/deep', os.path.join(self.root, 'src')):
            _, summary, _ = scan(self.root, exclusions=[exclusion])
            self.assertEqual(summary['excluded_items'], 1, exclusion)

    def test_a_name_in_the_path_above_does_not_exclude_everything(self):
        above = os.path.basename(self.root)
        self.assertEqual(scan(self.root, exclusions=[above])[1]['total_files'], 4)

    def test_limits(self):
        self.assertEqual(scan(self.root, extensions=['.py'])[1]['total_files'], 1)
        _, summary, _ = scan(self.root, depth=1)
        self.assertEqual((summary['total_files'], summary['depth_limited_folders']), (1, 2))
        _, summary, _ = scan(self.root, files=2)
        self.assertEqual((summary['total_files'], summary['limit_reached']), (2, True))

    def test_a_link_back_to_the_top_does_not_loop(self):
        try:
            os.symlink(self.root, os.path.join(self.root, 'src', 'again'))
        except (OSError, NotImplementedError):
            self.skipTest('links need extra rights on this computer')
        self.assertEqual(scan(self.root, links=True)[1]['total_files'], 4)

    def test_missing_folder_is_reported(self):
        self.assertIn('error', scan(os.path.join(self.root, 'nope'))[2][-1])


class ServerLocks(unittest.TestCase):
    def setUp(self):
        self.server = start.Server(0, '')
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def status(self, path, body=None, **headers):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(f'http://127.0.0.1:{self.port}{path}', data,
                                         {name.replace('_', '-'): value for name, value in headers.items()})
        try:
            with urllib.request.urlopen(request) as reply:
                return reply.status
        except urllib.error.HTTPError as error:
            return error.code

    def test_needs_the_token_and_the_right_host(self):
        token = self.server.token
        self.assertEqual(self.status('/api/start', {}, X_TreeViewer_Token=token), 200)
        self.assertEqual(self.status('/api/start', {}), 403)
        self.assertEqual(self.status('/api/start', {}, X_TreeViewer_Token='guess'), 403)
        self.assertEqual(self.status('/api/start', {}, X_TreeViewer_Token=token, Host='example.com'), 403)

    def test_serves_only_its_own_page(self):
        self.assertEqual(self.status('/'), 200)
        for path in ('/start.py', '/../start.py', '/style.css/../../start.py'):
            self.assertEqual(self.status(path), 404, path)


if __name__ == '__main__':
    unittest.main()
