#!/usr/bin/env python3
"""Мастер установки в настоящем браузере: шаги, проверка полей, подсказки, кнопки, ошибки консоли."""
import os, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[1]
SHOTS = Path(os.environ['SHOTS']) if os.environ.get('SHOTS') else None
URL = (ROOT / 'dist/ScreenMic-Studio-Installer.html').as_uri()
errors = []
def shot(page, name):
    if SHOTS: SHOTS.mkdir(parents=True, exist_ok=True); page.screenshot(path=str(SHOTS / f'{name}.png'), full_page=True)
with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 900}, color_scheme='light', permissions=['clipboard-read', 'clipboard-write'])
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e))); page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.goto(URL); page.wait_for_selector('.choice')
    page.wait_for_function("document.getElementById('badge').textContent.includes('проверена')")
    shot(page, '1-step1-light')
    for typ, addr, bad in [('domain', 'screen.example.com', '192.168.1.1'), ('public', '203.0.113.10', 'example.com'), ('local', '192.168.1.10', '999.1.1.1')]:
        page.goto(URL); page.wait_for_selector('.choice')
        page.click(f'input[name=TYPE][value={typ}]')
        page.click('#b-next')
        assert page.is_disabled('#b-next'), 'Далее должно быть выключено без адреса'
        page.fill('#f-ADDRESS', bad); page.dispatch_event('#f-ADDRESS', 'blur')
        assert page.inner_text('#e-ADDRESS').strip(), f'нет понятной ошибки для {bad}'
        assert page.is_disabled('#b-next')
        page.fill('#f-ADDRESS', 'https://' + addr + '/'); assert page.input_value('#f-ADDRESS') == 'https://' + addr + '/'
        page.dispatch_event('#f-ADDRESS', 'input')
        page.wait_for_function('!document.getElementById("b-next").disabled')
        if typ == 'domain': shot(page, '2-step2-address')
        page.click('#b-next')
        page.fill('#f-ADMIN_EMAIL', 'bad'); page.dispatch_event('#f-ADMIN_EMAIL', 'blur'); assert page.inner_text('#e-ADMIN_EMAIL').strip()
        page.fill('#f-ADMIN_EMAIL', 'ivan@example.com'); page.dispatch_event('#f-ADMIN_EMAIL', 'input')
        if typ == 'domain':
            page.click('details.adv summary'); shot(page, '3-step3-advanced')
        page.click('#b-next')
        txt = page.inner_text('.main')
        assert 'ivan@example.com' in page.inner_text('#sum') and addr in page.inner_text('#sum')
        assert page.is_visible('#b-dry') and page.is_visible('#b-ssh') and page.is_visible('#b-file')
        page.click('#b-ssh'); clip = page.evaluate('navigator.clipboard.readText()')
        assert 'SCREENMIC_SCRIPT_END' in clip and f"ADDRESS='{addr}'" in clip and "ADMIN_EMAIL='ivan@example.com'" in clip and '--dry-run' not in clip.split('SCREENMIC_SCRIPT_END\nthen')[1], 'неверный скрипт установки'
        page.click('#b-dry'); clip = page.evaluate('navigator.clipboard.readText()')
        assert '--dry-run' in clip.split('SCREENMIC_SCRIPT_END\nthen')[1]
        if typ == 'domain': shot(page, '4-step4-ready')
        with page.expect_download() as d: page.click('#b-file')
        assert d.value.suggested_filename == 'install-screenmic.sh'
    # остальные вкладки
    for name in ['Обновить', 'Обслуживание', 'Инструкции', 'Исходники']:
        page.click(f'button[data-tab="{name}"]'); page.wait_for_timeout(150); shot(page, 'tab-' + name)
    page.click('button[data-tab="Инструкции"]'); assert 'Сертификат на телефоне' in page.inner_text('.doc') and 'iPhone' in page.inner_text('.doc')
    page.click('button[data-tab="Исходники"]'); page.wait_for_function("document.getElementById('integrity').textContent.includes('проверена')")
    with page.expect_download() as d: page.click('#b-src')
    assert d.value.suggested_filename.endswith('.tar.gz')
    page.click('button[data-tab="Обновить"]')
    with page.expect_download() as d: page.click('#b-upd-file')
    assert d.value.suggested_filename == 'update-screenmic.sh'
    # телефон и тёмная тема, без горизонтальной прокрутки
    m = b.new_context(viewport={'width': 390, 'height': 844}, color_scheme='dark', is_mobile=True, has_touch=True); mp = m.new_page()
    mp.on('pageerror', lambda e: errors.append(str(e)))
    mp.goto(URL); mp.wait_for_selector('.choice'); shot(mp, '5-mobile-dark')
    assert mp.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), 'горизонтальная прокрутка на телефоне'
    b.close()
assert not errors, errors
print('PASS: мастер: 3 способа входа, понятные ошибки, кнопки копирования и скачивания, вкладки, проверка целостности, телефон без прокрутки вбок')
