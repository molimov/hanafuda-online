"""ローカル確認用のサーバー（キャッシュさせないので、ファイルを直せば再読み込みですぐ反映される）。

    python3 serve.py          # http://localhost:5173
    python3 serve.py 8000     # ポートを変える
"""
import http.server
import sys
from functools import partial
from pathlib import Path


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


port = int(sys.argv[1]) if len(sys.argv) > 1 else 5173
handler = partial(NoCacheHandler, directory=str(Path(__file__).parent))
with http.server.ThreadingHTTPServer(('localhost', port), handler) as httpd:
    print(f'http://localhost:{port}  （止めるときは Ctrl+C）')
    httpd.serve_forever()
