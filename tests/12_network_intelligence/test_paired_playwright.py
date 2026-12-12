"""Protected end-to-end check for paired risk UI (requires VISAGIO_DATA_PASSWORD)."""

import contextlib
import http.server
import json
import os
import socketserver
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tests'))
from crypto_helpers import _password  # noqa: E402


@contextlib.contextmanager
def server():
    class Handler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *_args):
            pass

    class Reusable(socketserver.TCPServer):
        allow_reuse_address = True

    cwd = Path.cwd()
    os.chdir(ROOT)
    instance = Reusable(('127.0.0.1', 0), Handler)
    thread = threading.Thread(target=instance.serve_forever, daemon=True)
    thread.start()
    try:
        yield instance.server_address[1]
    finally:
        instance.shutdown()
        instance.server_close()
        os.chdir(cwd)


def test_paired_risk_both_protected_companies_and_export():
    secret = _password()
    with server() as port, sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        for company in ('empresa1', 'empresa2'):
            page = browser.new_page()
            page.goto(f'http://127.0.0.1:{port}/?company={company}#/network/overview/summary', wait_until='networkidle')
            page.locator('#cryptoPasswordInput').fill(secret)
            page.locator('#cryptoPasswordPrompt button[type="submit"]').click()
            page.locator('#cryptoPasswordPrompt').wait_for(state='detached', timeout=30000)
            page.evaluate("location.hash = '#/network/scenarios/build'")
            page.locator('[data-testid="page-scenarios-build"]').wait_for(state='visible', timeout=30000)
            page.locator('[data-testid="scenario-run"]').click()
            page.locator('[data-testid="page-scenarios-result"]').wait_for(state='visible', timeout=30000)
            page.evaluate("location.hash = '#/network/scenarios/paired'")
            page.locator('[data-testid="page-paired"]').wait_for(state='visible', timeout=30000)
            assert 'taxa de carregamento' in page.locator('#networkPage').inner_text().lower()
            assert 'cobertura fora da amostra foi baixa' in page.locator('#networkPage').inner_text().lower()
            preview = page.locator('[data-triangle-preview]').inner_text()
            assert ('0,50 (hipótese)' in preview) if company == 'empresa2' else ('proxy' in preview)
            page.locator('.ni-paired-spread > summary').click()
            page.locator('select[name="profile"]').select_option('conservative')
            assert page.locator('input[name="spread_wacc"]').input_value() == '0.012'
            page.locator('select[name="profile"]').select_option('balanced')
            assert page.locator('input[name="spread_wacc"]').input_value() == '0.02'
            page.locator('input[name="spread_wacc"]').fill('0.025')
            page.locator('input[name="iterations"]').fill('10')
            page.locator('input[name="mode"][value="premises"]').check()
            page.locator('[data-testid="paired-run"]').click()
            page.locator('[data-testid="paired-results"]').wait_for(state='visible', timeout=120000)
            assert page.locator('[data-testid="paired-service"]').is_visible()
            assert page.locator('[data-testid="paired-convergence"]').is_visible()
            assert 'Taxa de carregamento' in page.locator('#networkPage').inner_text()
            with page.expect_download(timeout=15000) as download:
                page.locator('[data-action="export-paired"]').click()
            assert download.value.suggested_filename == f'monte-carlo-pareado-{company}.json'
            report = json.loads(Path(download.value.path()).read_text(encoding='utf-8'))
            assert report['input']['config']['spread']['wacc'] == 0.025
            page.close()
        browser.close()


if __name__ == '__main__':
    test_paired_risk_both_protected_companies_and_export()
