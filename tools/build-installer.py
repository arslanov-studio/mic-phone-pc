#!/usr/bin/env python3
from pathlib import Path
import tarfile,io,hashlib,base64,json,gzip
root=Path(__file__).resolve().parents[1]
files=[]
for d in ('portal','installer','docs','tools','tests'):
 for p in sorted((root/d).rglob('*')):
  if p.is_file() and '__pycache__' not in p.parts and 'screenshots' not in p.parts and not any(x in p.relative_to(root).parts for x in ('data','node_modules')): files.append(p)
files.append(root/"VERSION")
assert {"portal/server.py","portal/public/app.js","installer/manage.sh","portal/Dockerfile"} <= {str(p.relative_to(root)) for p in files}
buf=io.BytesIO()
with tarfile.open(fileobj=buf,mode='w') as t:
 for p in files:
  rel=str(p.relative_to(root)); content=p.read_bytes(); i=tarfile.TarInfo(rel); i.size=len(content);i.mode=0o755 if p.suffix=='.sh' else 0o644;i.mtime=0;t.addfile(i,io.BytesIO(content))
archive=gzip.compress(buf.getvalue(),mtime=0); sha=hashlib.sha256(archive).hexdigest(); payload=base64.b64encode(archive).decode()
manifest={'name':'ScreenMic Studio','version':'0.1.0','channel':'preview','sha256':sha,'compressed_bytes':len(archive),'files':[str(p.relative_to(root)) for p in files]}
def j(x):return json.dumps(x,ensure_ascii=False).replace('<','\\u003c')
html=(root/'installer/template.html').read_text(); subs={'@@CSS@@':(root/'portal/public/style.css').read_text(),'@@JS@@':(root/'installer/wizard.js').read_text(),'@@PAYLOAD_JSON@@':j(payload),'@@SHA_JSON@@':j(sha),'@@INSTALL_JSON@@':j((root/'installer/install.sh').read_text()),'@@DOC_JSON@@':j((root/'docs/GUIDE.md').read_text()),'@@MANIFEST_JSON@@':j(manifest)}
# Single pass: placeholders inside JS/templates remain literal.
import re
html=re.sub('|'.join(map(re.escape,subs)),lambda m:subs[m.group()],html)
(root/'dist').mkdir(exist_ok=True);out=root/'dist/ScreenMic-Studio-Installer.html';out.write_text(html)
print(out, out.stat().st_size, 'bytes; archive',len(archive),'SHA256',sha)
