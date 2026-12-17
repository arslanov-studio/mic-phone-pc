#!/usr/bin/env python3
"""API and WebSocket integration with real SQLite, no browser or Docker."""
import asyncio,os,subprocess,tempfile,time,uuid,sqlite3,json,hashlib,hmac,base64
from pathlib import Path
import aiohttp
ROOT=Path(__file__).resolve().parents[1]
async def run():
 with tempfile.TemporaryDirectory() as tmp:
  origin='http://127.0.0.1:38492'; env=os.environ|{'DATA_DIR':tmp,'LISTEN_HOST':'127.0.0.1','PUBLIC_ORIGIN':origin,'BASE_PATH':'/screenmic/','PORT':'38492','ADMIN_EMAIL':'admin@example.test','TURN_SECRET':'test-only-secret','TURN_HOST':'turn.example.test'}
  password='Test-admin-2026!'; subprocess.run(['python',str(ROOT/'portal/server.py'),'init'],input=password+'\n',text=True,env=env,check=True);subprocess.run(['python',str(ROOT/'portal/server.py'),'init'],input='Another-password-2026!\n',text=True,env=env,check=True)
  proc=subprocess.Popen(['python',str(ROOT/'portal/server.py')],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
  try:
   # API backend receives stripped paths as it would behind Caddy handle_path.
   # Cookie jar configured for the backend root only for this test; Set-Cookie path verified separately.
   async with aiohttp.ClientSession(cookie_jar=aiohttp.DummyCookieJar(),headers={'Origin':origin}) as s:
    for _ in range(60):
     try:
      async with s.get(origin+'/healthz') as r:
       if r.ok:break
     except aiohttp.ClientError:await asyncio.sleep(.1)
    async def request(a,d=None,code=200,cookie=None,headers=None):
     h=headers or {};h=h|({'Cookie':cookie} if cookie else {});r=await s.request('GET' if d is None else 'POST',origin+'/api/'+a,json=d,headers=h);assert r.status==code,(a,r.status,await r.text());return await r.json(),r.headers
    _,h=await request('login',{'email':'admin@example.test','password':password}); assert 'HttpOnly' in h['Set-Cookie'] and 'SameSite=Strict' in h['Set-Cookie'] and 'Path=/screenmic/' in h['Set-Cookie'];cookie=h['Set-Cookie'].split(';')[0]
    await request('register',{'email':'user@example.test','password':'Test-user-2026!'});await request('register',{'email':'user@example.test','password':'Test-user-2026!'},409)
    _,h=await request('login',{'email':'user@example.test','password':'Test-user-2026!'});uc=h['Set-Cookie'].split(';')[0];await request('room',{},403,uc);await request('admin',None,403,uc)
    d,_=await request('admin',None,200,cookie);uid=next(x['id'] for x in d['users'] if x['email']=='user@example.test');await request('admin',{'op':'approve','id':uid,'days':7},200,cookie)
    await request('room',{},200,uc);await request('admin',{'op':'block','id':uid},200,cookie);await request('room',{},403,uc)
    await request('admin',{'op':'unblock','id':uid},200,cookie);await request('admin',{'op':'approve','id':uid,'date':'2099-01-01'},400,cookie)
    con=sqlite3.connect(Path(tmp)/'studio.sqlite3');con.execute('UPDATE users SET until=? WHERE id=?',(time.time()-10,uid));con.commit();await request('room',{},403,uc)
    await request('admin',{'op':'create','email':'made@example.test','password':'Made-by-admin-2026','days':5},200,cookie);await request('admin',{'op':'create','email':'made@example.test','password':'Made-by-admin-2026','days':5},409,cookie);await request('admin',{'op':'create','email':'weak@example.test','password':'short','days':5},400,cookie);await request('admin',{'op':'create','email':'x@example.test','password':'Made-by-admin-2026','days':99999},400,cookie);await request('admin',{'op':'create','email':'y@example.test','password':'Made-by-admin-2026','days':1},403,uc)
    _,h=await request('login',{'email':'made@example.test','password':'Made-by-admin-2026'});mc=h['Set-Cookie'].split(';')[0];me,_=await request('me',None,200,mc);assert me['status']=='active' and me['ca'] is None
    (Path(tmp)/'ca.crt').write_text('-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n');me,_=await request('me',None,200,mc);assert me['ca']['url'].endswith('/ca.crt') and me['ca']['qr'].startswith('data:image/svg+xml;base64,'),me['ca']
    d,_=await request('admin',None,200,cookie);mid=next(x['id'] for x in d['users'] if x['email']=='made@example.test');await request('admin',{'op':'delete','id':mid},200,cookie);await request('me',None,401,mc);await request('login',{'email':'made@example.test','password':'Made-by-admin-2026'},401)
    inv,_=await request('admin',{'op':'invite','uses':1,'days':7,'ttl':1},200,cookie);assert inv['qr'].startswith('data:image/svg+xml;base64,');it=inv['url'].split('#')[1];await request('register',{'email':'invite@example.test','password':'Test-user-2026!','invite':it});await request('register',{'email':'invite2@example.test','password':'Test-user-2026!','invite':it},403)
    await request('lease',{'op':'start'},403,cookie,{'Origin':'https://other.example'});l,_=await request('lease',{'op':'start'},200,cookie);await request('lease',{'op':'start'},409,cookie);await request('room',{},409,cookie);await request('lease',{'op':'ping','lease':l['lease']},200,cookie);await request('lease',{'op':'stop','lease':l['lease']},200,cookie)
    Path(tmp,'maintenance').touch();await request('lease',{'op':'start'},503,cookie);Path(tmp,'maintenance').unlink()
    room,_=await request('room',{},200,cookie);assert '/screenmic/?phone=1#' in room['url'];assert room['qr'].startswith('data:image/svg+xml;base64,');creds=room['ice'][-1];assert creds['credential']==base64.b64encode(hmac.new(b'test-only-secret',creds['username'].encode(),hashlib.sha1).digest()).decode()
    phone,_=await request('pair',{'key':room['code']});await request('pair',{'key':room['code']},404)
    try:await s.ws_connect(origin+'/ws',headers={'Origin':'https://evil.example'});raise AssertionError('Origin accepted')
    except aiohttp.WSServerHandshakeError as e:assert e.status==403
    async with s.ws_connect(origin+'/ws',headers={'Cookie':cookie}) as pc:
     await pc.send_json({'role':'pc','room':room['room']});assert (await pc.receive_json(timeout=3))['type']=='ready'
     async with s.ws_connect(origin+'/ws') as ph:
      await ph.send_json({'role':'phone','room':room['room'],'phone':phone['phone']});assert (await ph.receive_json(timeout=3))['peer'];assert (await pc.receive_json(timeout=3))['type']=='peer'
      neg=str(uuid.uuid4());await pc.send_json({'type':'offer','sdp':'v=0\r\n','neg':neg});assert (await ph.receive_json(timeout=3))['neg']==neg
      await ph.send_json({'type':'answer','sdp':'v=0\r\n','neg':neg});assert (await pc.receive_json(timeout=3))['type']=='answer'
      await pc.send_json({'type':'ice','neg':neg,'candidate':{'candidate':'candidate:test','sdpMid':'0','sdpMLineIndex':0}});assert (await ph.receive_json(timeout=3))['type']=='ice'
      await ph.send_json({'type':'state','state':'recording'});await ph.send_bytes(b'fake binary media');await ph.send_json({'type':'command','command':'pause'});assert (await pc.receive_json(timeout=3))=={'type':'command','command':'pause'}
      await pc.send_json({'type':'state','state':'recording','elapsed':10,'limit':10800});assert (await ph.receive_json(timeout=3))['elapsed']==10
     assert (await pc.receive_json(timeout=3))['type']=='lost'
     async with s.ws_connect(origin+'/ws') as ph:
      await ph.send_json({'role':'phone','room':room['room'],'phone':phone['phone']});assert (await ph.receive_json(timeout=3))['peer'];assert (await pc.receive_json(timeout=3))['type']=='peer'
    async with s.put(origin+'/api/upload',data=b'fake media') as r:assert r.status==405
    assert not any(p.suffix in ('.mp4','.webm','.m4a','.wav') for p in Path(tmp).iterdir());assert con.execute('PRAGMA integrity_check').fetchone()[0]=='ok';assert con.execute("SELECT COUNT(*) FROM users WHERE pw LIKE '%Test-%'").fetchone()[0]==0;con.close()
    # Invalid codes hit the limit. Two attempts were already consumed above.
    for i in range(10):await request('pair',{'key':'000000'},404)
    await request('pair',{'key':'000000'},429)
    print('PASS: bootstrap, repeated init, registration, approval/block/expiry, duplicate/invite, permissions, cookie path, CSRF, lease/maintenance, QR/token, TURN HMAC, WS Origin/offer/answer/ICE/roles/reconnect, binary ignored, code rate limit, SQLite integrity')
  finally:
   proc.terminate();proc.wait(timeout=10);err=proc.stderr.read().decode();assert not err,err
asyncio.run(run())
