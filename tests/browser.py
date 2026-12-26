"""Run with Playwright, Chromium and an optional WAV file saying 'order spicy vegetarian food under three hundred rupees'."""
import os, sys
from playwright.sync_api import sync_playwright
base = os.environ.get('BASE_URL','http://localhost:3000')
args=['--use-fake-device-for-media-stream']
if len(sys.argv)>1:
    args+=['--use-file-for-fake-audio-capture='+os.path.abspath(sys.argv[1])]
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium'),args=args)
    page=browser.new_page(permissions=['microphone'],viewport={'width':375,'height':760})
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.on('dialog',lambda d:d.accept())
    page.goto(base)
    page.wait_for_selector('#basket .empty')
    assert page.evaluate('document.body.scrollWidth')<=375
    page.evaluate('()=>{window.realMic=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException("Denied","NotAllowedError")}}')
    page.click('#mic')
    assert 'blocked' in page.inner_text('#voiceStatus')
    page.evaluate('()=>{navigator.mediaDevices.getUserMedia=window.realMic}')
    page.click('#mic')
    page.wait_for_selector('#mic[aria-pressed=true]')
    page.keyboard.press('Escape')
    page.wait_for_function("document.querySelector('#voiceStatus').textContent.includes('cancelled')")
    if len(sys.argv)>1:
        page.click('#mic')
        page.wait_for_selector('#mic[aria-pressed=true]')
        page.wait_for_timeout(4150)
        page.click('#mic')
        page.wait_for_selector('#mic[aria-pressed=false]:enabled')
        print(page.inner_text('#voiceStatus'),page.input_value('#msg'),flush=True)
        assert 'spicy' in page.input_value('#msg').lower()
        assert page.locator('.mine').count()==0
    page.fill('#msg','Something spicy under ₹300')
    page.press('#msg','Enter')
    page.wait_for_selector('#basket .hot')
    assert 'Reply yes' in page.inner_text('#feed')
    assert page.is_hidden('#orders')
    page.fill('#msg','yes')
    page.press('#msg','Enter')
    page.wait_for_selector('#orders:visible')
    assert 'PLACED' in page.inner_text('#orders')
    page.click('#orders button')
    page.wait_for_function("document.querySelector('#orders').innerText.includes('CANCELLED')")
    assert not errors,errors
    print('Browser checks passed')
