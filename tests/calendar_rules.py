#!/usr/bin/env python3
"""Calendar access end boundaries including DST. Uses isolated temporary DB."""
import os,sys,tempfile,datetime,importlib
from pathlib import Path
from zoneinfo import ZoneInfo
with tempfile.TemporaryDirectory() as tmp:
 os.environ['DATA_DIR']=tmp
 sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'portal'))
 s=importlib.import_module('server')
 def tz(name): s.DB.execute('INSERT OR REPLACE INTO settings VALUES(?,?)',('timezone',s.json.dumps(name)))
 tz('Asia/Yekaterinburg'); z=ZoneInfo('Asia/Yekaterinburg');s.now=lambda:datetime.datetime(2026,12,13,23,59,59,tzinfo=z).timestamp()
 assert datetime.datetime.fromtimestamp(s.expiry(1),z)==datetime.datetime(2026,12,14,0,0,tzinfo=z)
 assert s.expiry(0) is None
 assert s.date_expiry('2026-12-31')==datetime.datetime(2027,1,1,0,0,tzinfo=z).timestamp()
 tz('Europe/Berlin');z=ZoneInfo('Europe/Berlin');s.now=lambda:datetime.datetime(2026,3,29,0,0,tzinfo=z).timestamp()
 assert s.expiry(1)-s.now()==23*3600
 assert s.status({'status':'active','until':s.now()})=='expired'
 s.now=lambda:datetime.datetime(2026,10,25,0,0,tzinfo=z).timestamp()
 assert s.expiry(1)-s.now()==25*3600
 s.DB.close()
 print('PASS: local midnight, year boundary, unlimited, exact expiration, 23/25-hour DST days')
