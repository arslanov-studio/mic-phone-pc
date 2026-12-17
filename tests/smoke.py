#!/usr/bin/env python3
import os,subprocess,tempfile,time,json,re,base64,hashlib,tarfile,io,urllib.request,asyncio
from pathlib import Path
from playwright.sync_api import sync_playwright
import requests
ROOT=Path(__file__).resolve().parents[1]; OUT=ROOT/'tests'/'screenshots'; OUT.mkdir(exist_ok=True)
ORIGIN='http://127.0.0.1:38491'; password='Test-admin-2026!'
with tempfile.TemporaryDirectory() as tmp:
 env=os.environ|{'DATA_DIR':tmp,'LISTEN_HOST':'127.0.0.1','PUBLIC_ORIGIN':ORIGIN,'PORT':'38491','ADMIN_EMAIL':'admin@example.test'}
 subprocess.run(['python',str(ROOT/'portal/server.py'),'init'],input=password+'\n',text=True,env=env,check=True)
 subprocess.run(['python',str(ROOT/'portal/server.py'),'init'],input='Another-password-2026!\n',text=True,env=env,check=True)
 (Path(tmp)/'ca.crt').write_text('-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n')
 log=open(Path(tmp)/'log','w+');proc=subprocess.Popen(['python',str(ROOT/'portal/server.py')],env=env,stdout=log,stderr=log)
 try:
  for i in range(50):
   try:
    if requests.get(ORIGIN+'/healthz',timeout=.5).ok:break
   except requests.RequestException:time.sleep(.1)
  s=requests.Session();s.headers['Origin']=ORIGIN
  def post(a,d,code=200,session=s):
   r=session.post(ORIGIN+'/api/'+a,json=d);assert r.status_code==code,(a,r.status_code,r.text);return r.json()
  post('login',{'email':'admin@example.test','password':password});post('register',{'email':'person@example.test','password':'Test-user-2026!'});post('register',{'email':'person@example.test','password':'Test-user-2026!'},409)
  u=requests.Session();u.headers['Origin']=ORIGIN;post('login',{'email':'person@example.test','password':'Test-user-2026!'},session=u);post('room',{},403,u)
  user=s.get(ORIGIN+'/api/admin').json()['users'][0];assert user['email']=='person@example.test';post('admin',{'op':'approve','id':user['id'],'days':7});post('room',{},session=u);post('admin',{'op':'block','id':user['id']});post('room',{},403,u)
  inv=post('admin',{'op':'invite','uses':1,'days':7,'ttl':1})['url'].split('#')[1];post('register',{'email':'invite@example.test','password':'Test-user-2026!','invite':inv});post('register',{'email':'invite2@example.test','password':'Test-user-2026!','invite':inv},403)
  assert requests.post(ORIGIN+'/api/login',json={'email':'x','password':'x'}).status_code==403
  l=post('lease',{'op':'start'})['lease'];post('lease',{'op':'start'},409);post('lease',{'op':'ping','lease':l});post('lease',{'op':'stop','lease':l});r=post('room',{});post('pair',{'key':r['code']});post('pair',{'key':r['code']},404)
  assert requests.put(ORIGIN+'/api/upload',data=b'media',headers={'Origin':ORIGIN}).status_code==405
  print('API: passed',flush=True)
  with sync_playwright() as pw:
   browser=pw.chromium.launch(headless=True,args=['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required'])
   pc=browser.new_context(bypass_csp=True,viewport={'width':1440,'height':1000},permissions=['microphone'],accept_downloads=True); page=pc.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.goto(ORIGIN);page.get_by_role('heading',name='Вход в студию').wait_for();page.screenshot(path=str(OUT/'login.png'));page.fill('#email','admin@example.test');page.fill('#password',password);page.locator('button[type=submit]').click();page.get_by_role('heading',name='Ваша студия').wait_for();page.screenshot(path=str(OUT/'studio.png'),full_page=True)
   page.click('#theme');page.screenshot(path=str(OUT/'studio-dark.png'),full_page=True);page.click('#pairButton');page.locator('.code').wait_for();code=page.locator('.code').inner_text();page.screenshot(path=str(OUT/'studio-pair.png'),full_page=True)
   phone=browser.new_context(bypass_csp=True,viewport={'width':390,'height':844},is_mobile=True,has_touch=True,permissions=['microphone']); ph=phone.new_page();ph.on('pageerror',lambda e:errors.append(str(e)));ph.goto(ORIGIN+'/?phone=1');ph.screenshot(path=str(OUT/'phone-pair.png'),full_page=True);ph.fill('#pairKey',code);ph.click('#join');ph.locator('#micToggle').wait_for();ph.click('#micToggle');ph.wait_for_function("document.getElementById('micLabel').textContent==='Микрофон включён'");page.wait_for_function("document.getElementById('phoneStatus').textContent==='Микрофон подключён'",timeout=20000);ph.screenshot(path=str(OUT/'phone-mic.png'),full_page=True)
   # Audio-only recording. FSA unavailable in headless test; exercise real IDB fallback.
   page.evaluate("Object.defineProperty(window,'showSaveFilePicker',{value:undefined,configurable:true})");page.on('dialog',lambda d:d.accept());page.uncheck('#screen');page.click('#choose');page.click('#start');page.wait_for_function("document.getElementById('recStatus').textContent.includes('Идёт запись')");ph.wait_for_function("document.getElementById('phoneRec').textContent.includes('ИДЁТ ЗАПИСЬ')");page.wait_for_timeout(3000);page.screenshot(path=str(OUT/'recording.png'),full_page=True);ph.screenshot(path=str(OUT/'phone-recording.png'),full_page=True);ph.click('#phonePause');page.wait_for_function("document.getElementById('recStatus').textContent.includes('Пауза')");ph.click('#phonePause');page.wait_for_function("document.getElementById('recStatus').textContent.includes('Идёт запись')");page.wait_for_timeout(2000)
   peak=page.evaluate("""async()=>{const c=new AudioContext();await c.resume();const a=c.createAnalyser();a.fftSize=2048;c.createMediaStreamSource(mix.stream).connect(a);const d=new Float32Array(a.fftSize);let m=0;const t=performance.now();while(performance.now()-t<6000){a.getFloatTimeDomainData(d);for(const v of d)m=Math.max(m,Math.abs(v));await new Promise(r=>setTimeout(r,40))}return m}""");print('Звук телефона в потоке записи, пик:',round(peak,3),flush=True);assert peak>0.02,'звук телефона не попадает в запись'
   with page.expect_download(timeout=15000) as download:page.click('#stop')
   dl=download.value;dl.save_as(str(Path(tmp)/('audio.'+dl.suggested_filename.split('.')[-1])));page.wait_for_function("document.getElementById('recordMessage').textContent.includes('скачивания')");assert page.evaluate('LocalMedia.list().then(x=>x.some(y=>y.size>1000&&y.state==="finished"))'); print('WebRTC + audio record + pause/resume + download: passed',flush=True)
   page.get_by_role('button',name='Открыть локально').first.click();page.locator('dialog.modal video').wait_for();page.screenshot(path=str(OUT/'open-local.png'));page.click('dialog.modal button');page.locator('dialog.modal').wait_for(state='detached')
   page.click('#certLink');page.locator('dialog.modal img.certqr').wait_for();page.screenshot(path=str(OUT/'cert-popup.png'));page.click('dialog.modal button');page.locator('dialog.modal').wait_for(state='detached')
   assert 'пластиковый звук' in ph.text_content('body') and ph.locator('#comp').count()==1,'подписи телефона'
   assert page.locator('#pcComp').count()==1,'компрессор ПК'
   page.goto(ORIGIN+'/?admin=1');page.get_by_role('heading',name='Администрирование').wait_for();page.screenshot(path=str(OUT/'admin.png'),full_page=True);page.fill('#newEmail','made@example.test');page.click('#newGen');page.click('#newCreate');page.get_by_text('Создано. Логин: made@example.test').wait_for();page.wait_for_function("document.body.innerText.includes('made@example.test')");page.screenshot(path=str(OUT/'admin-created.png'),full_page=True);page.locator('tr',has_text='made@example.test').locator('select').select_option('delete');page.wait_for_function("!document.getElementById('users').innerText.includes('made@example.test')");page.goto(ORIGIN+'/?register=1');page.get_by_role('heading',name='Регистрация').wait_for();page.screenshot(path=str(OUT/'register.png'),full_page=True)
   assert not errors,errors
   browser.close()
 finally:
  proc.terminate();proc.wait(timeout=10);log.seek(0);print(log.read()[-3000:]);log.close()
