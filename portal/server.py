import asyncio, base64, hashlib, hmac, io, json, os, re, secrets, sqlite3, time
from datetime import datetime, timedelta, time as dt_time, date as dt_date
from pathlib import Path
from zoneinfo import ZoneInfo
from aiohttp import web, WSMsgType
import qrcode
import qrcode.image.svg

DATA=Path(os.getenv('DATA_DIR','data')); DATA.mkdir(parents=True,exist_ok=True)
DB=sqlite3.connect(DATA/'studio.sqlite3', isolation_level=None); DB.row_factory=sqlite3.Row
if DB.execute('PRAGMA user_version').fetchone()[0]>2: raise RuntimeError('Database schema is newer than this version')
DB.executescript('''PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE NOT NULL,pw TEXT NOT NULL,role TEXT DEFAULT 'user',status TEXT DEFAULT 'pending',until REAL,created REAL,last_login REAL,recordings INTEGER DEFAULT 0,local_id TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid INTEGER REFERENCES users(id) ON DELETE CASCADE,expires REAL);
CREATE TABLE IF NOT EXISTS invites(token TEXT PRIMARY KEY,uses INTEGER,expires REAL,days INTEGER,created REAL);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,ts REAL,actor TEXT,action TEXT,target TEXT);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT);
''')
if 'local_id' not in [r[1] for r in DB.execute('PRAGMA table_info(users)')]: DB.execute('ALTER TABLE users ADD COLUMN local_id TEXT')
DB.execute('CREATE UNIQUE INDEX IF NOT EXISTS local_user_id ON users(local_id)')
for u in DB.execute('SELECT id FROM users WHERE local_id IS NULL').fetchall(): DB.execute('UPDATE users SET local_id=? WHERE id=?',(secrets.token_hex(16),u['id']))
DB.execute('PRAGMA user_version=2')
BASE=os.getenv('BASE_PATH','/'); ORIGIN=os.getenv('PUBLIC_ORIGIN','http://127.0.0.1:3000').rstrip('/')
if BASE not in ('/','/screenmic/'): raise ValueError('Invalid base')
SECURE=ORIGIN.startswith('https://'); COOKIE='screenmic_'+hashlib.sha256((ORIGIN+BASE).encode()).hexdigest()[:12]
DEFAULTS={'registration':os.getenv('REGISTRATION','approval'),'minutes':180,'password':'strong','trial':0,'timezone':os.getenv('TZ','Asia/Yekaterinburg'),'title':'ScreenMic Studio'}
ROOMS={}; LEASES={}; LIMITS={}
def now(): return time.time()
def token(): return secrets.token_urlsafe(32)
def digest(s): return hashlib.sha256(s.encode()).hexdigest()
def setting(k):
 r=DB.execute('SELECT value FROM settings WHERE key=?',(k,)).fetchone(); return json.loads(r[0]) if r else DEFAULTS[k]
def audit(actor,action,target=''): DB.execute('INSERT INTO audit(ts,actor,action,target) VALUES(?,?,?,?)',(now(),actor,action,str(target)))
def password_hash(p):
 s=secrets.token_bytes(16); return s.hex()+':'+hashlib.scrypt(p.encode(),salt=s,n=32768,r=8,p=1,maxmem=64*1024**2).hex()
def verify(p,h):
 try:
  s,k=h.split(':'); return hmac.compare_digest(hashlib.scrypt(p.encode(),salt=bytes.fromhex(s),n=32768,r=8,p=1,maxmem=64*1024**2).hex(),k)
 except (ValueError,TypeError): return False
DUMMY=password_hash('not a real password')
def email(s):
 s=str(s).strip().lower()
 if not re.fullmatch(r'[^\s@]{1,64}@[^\s@.]+(?:\.[^\s@.]+)+',s) or len(s)>254: fail(400,'Проверьте email')
 return s
def validpw(p,admin=False):
 if not isinstance(p,str) or len(p)>128 or not (len(p)>=12 if admin or setting('password')=='strong' else re.fullmatch(r'\d{6}',p)): fail(400,'Нужен пароль от 12 символов или 6 цифр согласно политике')
 if admin and len(p)<18 and sum([any(c.isupper() for c in p),any(c.islower() for c in p),any(c.isdigit() for c in p),any(not c.isalnum() for c in p)])<3: fail(400,'Пароль администратора: 18+ символов или минимум три группы символов')
def expiry(days):
 if days==0: return None
 z=ZoneInfo(setting('timezone')); day=datetime.fromtimestamp(now(),z).date()+timedelta(days=days)
 return datetime.combine(day,dt_time.min,z).timestamp()
def date_expiry(value):
 z=ZoneInfo(setting('timezone')); day=dt_date.fromisoformat(value)+timedelta(days=1)
 return datetime.combine(day,dt_time.min,z).timestamp()
def qr_of(url):
 img=qrcode.make(url,image_factory=qrcode.image.svg.SvgPathImage,box_size=7); buf=io.BytesIO(); img.save(buf)
 return 'data:image/svg+xml;base64,'+base64.b64encode(buf.getvalue()).decode()
_CA={}
def ca_info():
 if not (DATA/'ca.crt').is_file(): return None
 if not _CA:
  url=ORIGIN+BASE+'ca.crt'; _CA.update({'url':url,'qr':qr_of(url)})
 return dict(_CA)
def status(u): return 'expired' if u['status']=='active' and u['until'] is not None and u['until']<=now() else u['status']
def public(u): return {k:u[k] for k in ('id','email','role','until','created','last_login','recordings','local_id')}|{'status':status(u)}
def fail(code,msg): raise APIError(code,msg)
class APIError(Exception):
 def __init__(self,code,msg): self.code=code; self.msg=msg
async def body(r):
 if r.content_type!='application/json': fail(415,'Требуется JSON')
 d=await r.json();
 if not isinstance(d,dict): fail(400,'Неверные данные')
 return d
def user(r,active=True,admin=False):
 t=r.cookies.get(COOKIE,''); u=DB.execute('SELECT u.* FROM users u JOIN sessions s ON s.uid=u.id WHERE s.token=? AND s.expires>?',(digest(t),now())).fetchone()
 if not u: fail(401,'Войдите в аккаунт')
 if active and status(u)!='active': fail(403,'Доступ не активен')
 if admin and u['role']!='admin': fail(403,'Недостаточно прав')
 return u
def limit(r,key,count=10,period=600):
 # Global + per-address limits; never trust spoofable forwarded headers.
 for k in (key+':global',key+':'+str(r.remote)):
  a=[x for x in LIMITS.get(k,[]) if x>now()-period]; cap=count*10 if k.endswith(':global') else count
  if len(a)>=cap: fail(429,'Слишком много попыток. Повторите позже.')
  a.append(now()); LIMITS[k]=a
@web.middleware
async def security(r,handler):
 try:
  if r.method not in ('GET','HEAD') or r.headers.get('Upgrade','').lower()=='websocket':
   if r.headers.get('Origin')!=ORIGIN: fail(403,'Недопустимый Origin')
  resp=await handler(r)
 except APIError as e: resp=web.json_response({'error':e.msg},status=e.code)
 except web.HTTPException as e: resp=e
 except (ValueError,KeyError,TypeError,json.JSONDecodeError): resp=web.json_response({'error':'Некорректные параметры'},status=400)
 resp.headers.update({'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' "+ORIGIN.replace('https://','wss://').replace('http://','ws://')+"; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Permissions-Policy':'camera=(), microphone=(self), display-capture=(self)','Cache-Control':'no-store'})
 return resp

def room_for(uid): return next((v for v in ROOMS.values() if v['uid']==uid),None)
async def send(ws,d):
 if ws and not ws.closed: await ws.send_json(d)
async def close_room(room):
 for role in ('pc','phone'):
  if room.get(role): await room[role].close(code=4001,message=b'ended')
 ROOMS.pop(room['id'],None)
async def api(r):
 action=r.match_info['action']; d=await body(r) if r.method=='POST' else {}; result={}
 if action=='login' and r.method=='POST':
  limit(r,'login',50); e=email(d['email']); limit(r,'login-account:'+digest(e),8); p=d['password']; u=DB.execute('SELECT * FROM users WHERE email=?',(e,)).fetchone()
  if not isinstance(p,str) or len(p)>128 or not await asyncio.to_thread(verify,p,u['pw'] if u else DUMMY) or not u:
   audit(e,'login_failed'); fail(401,'Неверный email или пароль')
  t=token(); DB.execute('INSERT INTO sessions VALUES(?,?,?)',(digest(t),u['id'],now()+86400)); DB.execute('UPDATE users SET last_login=? WHERE id=?',(now(),u['id'])); audit(e,'login')
  resp=web.json_response(public(u)); resp.set_cookie(COOKIE,t,httponly=True,secure=SECURE,samesite='Strict',path=BASE,max_age=86400); return resp
 if action=='register' and r.method=='POST':
  limit(r,'register',8); e=email(d['email']); p=d['password']; validpw(p); mode=setting('registration'); inv=d.get('invite',''); ih=digest(inv) if inv else ''; i=DB.execute('SELECT * FROM invites WHERE token=? AND uses!=0 AND (expires IS NULL OR expires>?)',(ih,now())).fetchone()
  if mode=='closed' or (mode=='invite' and not i) or (inv and not i): fail(403,'Регистрация закрыта или приглашение недействительно')
  hp=await asyncio.to_thread(password_hash,p)
  DB.execute('BEGIN IMMEDIATE')
  try:
   if i:
    cur=DB.execute('UPDATE invites SET uses=CASE WHEN uses>0 THEN uses-1 ELSE uses END WHERE token=? AND uses!=0 AND (expires IS NULL OR expires>?)',(ih,now()))
    if cur.rowcount!=1: fail(403,'Приглашение использовано')
   days=i['days'] if i else setting('trial'); active=bool(i or days)
   DB.execute('INSERT INTO users(email,pw,status,until,created,local_id) VALUES(?,?,?,?,?,?)',(e,hp,'active' if active else 'pending',expiry(days),now(),secrets.token_hex(16))); DB.execute('COMMIT')
  except sqlite3.IntegrityError: DB.execute('ROLLBACK'); fail(409,'Email уже зарегистрирован')
  except Exception: DB.execute('ROLLBACK'); raise
  audit(e,'register'); return web.json_response({'status':'active' if active else 'pending'})
 if action=='pair' and r.method=='POST':
  limit(r,'pair',12); key=str(d.get('key','')); room=next((v for v in ROOMS.values() if not v['used'] and v['expires']>now() and (hmac.compare_digest(v['code'],key) or hmac.compare_digest(v['secret'],key))),None)
  if not room: fail(404,'Код неверен, просрочен или использован')
  u=DB.execute('SELECT * FROM users WHERE id=?',(room['uid'],)).fetchone()
  if not u or status(u)!='active': fail(403,'Доступ завершён')
  room['used']=True; phone=token(); room['phonehash']=digest(phone); return web.json_response({'room':room['id'],'phone':phone,'ice':ice()})
 if action=='logout' and r.method=='POST':
  DB.execute('DELETE FROM sessions WHERE token=?',(digest(r.cookies.get(COOKIE,'')),)); resp=web.json_response({}); resp.del_cookie(COOKIE,path=BASE); return resp
 u=user(r,active=action!='me'); uid=u['id']
 if action=='me' and r.method=='GET': result=public(u)|{'minutes':setting('minutes'),'title':setting('title'),'timezone':setting('timezone'),'ca':ca_info()}
 elif action=='room' and r.method=='POST':
  old=room_for(uid)
  if LEASES.get(uid,{}).get('expires',0)>now(): fail(409,'Завершите активную запись перед сопряжением')
  if old: await close_room(old)
  rid=token(); code=str(secrets.randbelow(900000)+100000)
  while any(v['code']==code for v in ROOMS.values()): code=str(secrets.randbelow(900000)+100000)
  room={'id':rid,'uid':uid,'code':code,'secret':token(),'expires':now()+600,'used':False,'pc':None,'phone':None,'phonehash':'','touched':now()}; ROOMS[rid]=room
  url=ORIGIN+BASE+'?phone=1#'+room['secret']
  result={'room':rid,'code':code,'url':url,'qr':qr_of(url),'ice':ice()}
 elif action=='lease' and r.method=='POST':
  op=d['op']; l=LEASES.get(uid); key=d.get('lease')
  if op=='start':
   if (DATA/'maintenance').exists(): fail(503,'Обслуживание портала: новые записи временно запрещены')
   if l and l['expires']>now(): fail(409,'Уже идёт запись в другой вкладке')
   key=token(); LEASES[uid]={'key':key,'expires':now()+90}; DB.execute('UPDATE users SET recordings=recordings+1 WHERE id=?',(uid,)); result={'lease':key,'minutes':setting('minutes')}
  elif not l or l['key']!=key or l['expires']<now(): fail(409,'Сеанс записи завершён')
  elif op=='ping': l['expires']=now()+90
  elif op=='stop': LEASES.pop(uid,None)
  else: fail(400,'Неизвестная команда')
 elif action=='admin' and r.method=='GET':
  user(r,admin=True); result={'users':[public(x) for x in DB.execute('SELECT * FROM users ORDER BY created DESC')],'audit':[dict(x) for x in DB.execute('SELECT ts,actor,action,target FROM audit ORDER BY id DESC LIMIT 100')],'settings':{k:setting(k) for k in DEFAULTS},'invites':[dict(x) for x in DB.execute('SELECT token,uses,expires,days,created FROM invites ORDER BY created DESC')],'active':sum(l['expires']>now() for l in LEASES.values()),'connections':sum(bool(v.get('phone') and not v['phone'].closed) for v in ROOMS.values())}
 elif action=='admin' and r.method=='POST':
  user(r,admin=True); op=d['op']
  if op=='settings':
   values=d['values'];
   if not isinstance(values,dict): fail(400,'Некорректные настройки')
   for k,v in values.items():
    if k not in DEFAULTS: fail(400,'Настройка неизвестна')
    if k=='minutes' and (type(v)!=int or not 1<=v<=720) or k=='trial' and (type(v)!=int or not 0<=v<=3650) or k=='registration' and v not in ('approval','invite','closed') or k=='password' and v not in ('strong','pin') or k=='title' and (not isinstance(v,str) or not 1<=len(v)<=80): fail(400,'Неверное значение')
    if k=='timezone': ZoneInfo(v)
   for k,v in values.items(): DB.execute('INSERT OR REPLACE INTO settings VALUES(?,?)',(k,json.dumps(v)))
  elif op=='invite':
   uses=int(d['uses']); days=int(d['days']); ttl=int(d['ttl']);
   if not (-1<=uses<=10000 and uses!=0 and 0<=days<=3650 and 0<=ttl<=3650): fail(400,'Неверные сроки')
   t=token(); DB.execute('INSERT INTO invites VALUES(?,?,?,?,?)',(digest(t),uses,now()+ttl*86400 if ttl else None,days,now())); url=ORIGIN+BASE+'?register=1#'+t; result={'url':url,'qr':qr_of(url)}
  elif op=='revoke': DB.execute('DELETE FROM invites WHERE token=?',(d['token'],))
  elif op=='create':
   e=email(d['email']); validpw(d['password']); days=int(d['days'])
   if not 0<=days<=3650: fail(400,'Неверный срок')
   hp=await asyncio.to_thread(password_hash,d['password'])
   try: DB.execute('INSERT INTO users(email,pw,status,until,created,local_id) VALUES(?,?,?,?,?,?)',(e,hp,'active',expiry(days),now(),secrets.token_hex(16)))
   except sqlite3.IntegrityError: fail(409,'Email уже зарегистрирован')
   result={'email':e}
  else:
   target=DB.execute('SELECT * FROM users WHERE id=?',(int(d['id']),)).fetchone()
   if not target or target['role']=='admin': fail(403,'Нельзя изменить администратора здесь')
   tid=target['id']
   if op=='approve':
    if 'date' in d:
     until=date_expiry(d['date']);
     if until<=now() or until>now()+3651*86400: fail(400,'Дата вне допустимого диапазона')
    else:
     days=int(d['days']);
     if not 0<=days<=3650: fail(400,'Неверный срок')
     until=expiry(days)
    DB.execute('UPDATE users SET status=?,until=? WHERE id=?',('active',until,tid))
   elif op=='block': DB.execute('UPDATE users SET status=? WHERE id=?',('blocked',tid))
   elif op=='unblock': DB.execute('UPDATE users SET status=? WHERE id=?',('active',tid))
   elif op=='delete': DB.execute('DELETE FROM users WHERE id=?',(tid,))
   elif op=='reset':
    validpw(d['password']); hp=await asyncio.to_thread(password_hash,d['password']); DB.execute('UPDATE users SET pw=? WHERE id=?',(hp,tid)); DB.execute('DELETE FROM sessions WHERE uid=?',(tid,))
   elif op!='end': fail(400,'Неизвестное действие')
   if op in ('block','delete','reset','end'):
    LEASES.pop(tid,None); room=room_for(tid)
    if room: await close_room(room)
  audit(u['email'],op,d.get('id',''))
 else: fail(404,'Нет такого маршрута')
 return web.json_response(result)
def ice():
 try: servers=json.loads(os.getenv('ICE_SERVERS','[]'))
 except ValueError: servers=[]
 if not isinstance(servers,list): servers=[]
 secret=os.getenv('TURN_SECRET'); host=os.getenv('TURN_HOST'); port=os.getenv('TURN_PORT','3478')
 if secret and host:
  # Coturn REST API: time-limited credential, scoped to one randomly named client.
  username=f"{int(now())+max(14400,setting('minutes')*60+7200)}:{secrets.token_hex(12)}"
  credential=base64.b64encode(hmac.new(secret.encode(),username.encode(),hashlib.sha1).digest()).decode()
  servers.append({'urls':[f'stun:{host}:{port}',f'turn:{host}:{port}?transport=udp',f'turn:{host}:{port}?transport=tcp'],'username':username,'credential':credential})
 return servers
async def ws(r):
 w=web.WebSocketResponse(max_msg_size=65536,heartbeat=20); await w.prepare(r); room=None; role=None
 try:
  first=await w.receive(timeout=10)
  if first.type!=WSMsgType.TEXT: return w
  d=json.loads(first.data); room=ROOMS.get(d.get('room')); role=d.get('role')
  if not room or role not in ('pc','phone'): raise ValueError()
  if role=='pc':
   if user(r)['id']!=room['uid']: raise ValueError()
  elif not room['phonehash'] or not hmac.compare_digest(room['phonehash'],digest(d.get('phone',''))): raise ValueError()
  if room.get(role) and not room[role].closed: await room[role].close()
  room[role]=w; other='phone' if role=='pc' else 'pc'; await send(w,{'type':'ready','peer':bool(room.get(other) and not room[other].closed)}); await send(room.get(other),{'type':'peer'})
  window=now(); messages=0
  async for msg in w:
   if now()-window>=10: window=now(); messages=0
   messages+=1
   if messages>300: await w.close(code=1008); break
   if msg.type!=WSMsgType.TEXT: continue
   d=json.loads(msg.data); u=DB.execute('SELECT * FROM users WHERE id=?',(room['uid'],)).fetchone()
   if not u or status(u)!='active': break
   if role=='pc': user(r)
   room['touched']=now(); typ=d.get('type'); out=None; neg=d.get('neg',''); valid_neg=isinstance(neg,str) and bool(re.fullmatch(r'[0-9a-f-]{36}',neg))
   if typ in ('offer','answer') and valid_neg and ((typ=='offer')==(role=='pc')) and isinstance(d.get('sdp'),str) and d['sdp'].startswith('v=0') and len(d['sdp'])<60000: out={'type':typ,'sdp':d['sdp'],'neg':neg}
   elif typ=='ice' and valid_neg and isinstance(d.get('candidate'),dict):
    c=d['candidate']; candidate=c.get('candidate'); mid=c.get('sdpMid'); idx=c.get('sdpMLineIndex'); uf=c.get('usernameFragment');
    if isinstance(candidate,str) and len(candidate)<2048 and (mid is None or isinstance(mid,str) and len(mid)<128) and (idx is None or type(idx)==int and 0<=idx<64) and (uf is None or isinstance(uf,str) and len(uf)<128): out={'type':typ,'candidate':{k:c.get(k) for k in ('candidate','sdpMid','sdpMLineIndex','usernameFragment')},'neg':neg}
   elif typ=='state' and role=='pc' and d.get('state') in ('idle','recording','paused','finished'): out={'type':typ,'state':d['state'],'elapsed':float(d.get('elapsed',0)),'limit':float(d.get('limit',10800))}
   elif typ=='command' and role=='phone' and d.get('command') in ('pause','resume','stop'): out={'type':typ,'command':d['command']}
   elif typ=='mic' and role=='phone': out={'type':typ,'enabled':bool(d.get('enabled'))}
   elif typ=='hello': await send(room.get(other),{'type':'peer'})
   if out: await send(room.get(other),out)
 except (Exception,asyncio.TimeoutError): pass
 finally:
  if room and role in ('pc','phone') and room.get(role) is w:
   room[role]=None; await send(room.get('phone' if role=='pc' else 'pc'),{'type':'lost'})
  await w.close()
 return w
async def cleanup(app):
 async def loop():
  while True:
   await asyncio.sleep(15); DB.execute('DELETE FROM sessions WHERE expires<?',(now(),))
   for k,l in list(LEASES.items()):
    if l['expires']<now(): LEASES.pop(k,None)
   for room in list(ROOMS.values()):
    u=DB.execute('SELECT * FROM users WHERE id=?',(room['uid'],)).fetchone()
    if not u or status(u)!='active' or (not room.get('pc') and room['touched']<now()-900): await close_room(room)
   for k,v in list(LIMITS.items()):
    if max(v,default=0)<now()-600: LIMITS.pop(k,None)
 t=asyncio.create_task(loop()); yield; t.cancel()
async def index(r): return web.FileResponse(Path(__file__).parent/'public/index.html')
async def asset(r):
 name=r.match_info['name'];
 if name not in ('app.js','style.css','storage.js'): raise web.HTTPNotFound()
 return web.FileResponse(Path(__file__).parent/'public'/name)
async def cacert(r):
 f=DATA/'ca.crt'
 if not f.is_file() or f.is_symlink() or f.stat().st_size>20000: raise web.HTTPNotFound()
 return web.Response(body=f.read_bytes(),content_type='application/x-x509-ca-cert')
async def health(r): DB.execute('SELECT 1'); return web.json_response({'ok':True,'version':'0.1.0','active':sum(l['expires']>now() for l in LEASES.values()),'maintenance':(DATA/'maintenance').exists()})
def bootstrap(e,p,reset=False):
 e=email(e); validpw(p,True); existing=DB.execute("SELECT id FROM users WHERE role='admin'").fetchone()
 if existing:
  if reset: DB.execute('UPDATE users SET pw=? WHERE id=?',(password_hash(p),existing['id'])); DB.execute('DELETE FROM sessions WHERE uid=?',(existing['id'],))
  return
 DB.execute('INSERT INTO users(email,pw,role,status,created,local_id) VALUES(?,?,?,?,?,?)',(e,password_hash(p),'admin','active',now(),secrets.token_hex(16)))
if __name__=='__main__':
 import sys
 if len(sys.argv)>1 and sys.argv[1] in ('init','reset'):
  bootstrap(os.environ.get('ADMIN_EMAIL','admin@example.invalid'),sys.stdin.readline().rstrip('\n'),sys.argv[1]=='reset'); sys.exit(0)
 if not DB.execute("SELECT 1 FROM users WHERE role='admin'").fetchone(): raise SystemExit('Initialize admin first')
 app=web.Application(middlewares=[security],client_max_size=65536); app.cleanup_ctx.append(cleanup)
 app.router.add_get('/healthz',health); app.router.add_get('/ca.crt',cacert); app.router.add_get('/',index); app.router.add_get('/{name:app.js|style.css|storage.js}',asset); app.router.add_get('/ws',ws); app.router.add_route('GET','/api/{action}',api); app.router.add_route('POST','/api/{action}',api)
 web.run_app(app,host=os.getenv('LISTEN_HOST','0.0.0.0'),port=int(os.getenv('PORT','3000')),access_log=None)
