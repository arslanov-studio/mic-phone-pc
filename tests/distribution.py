#!/usr/bin/env python3
"""Verify the HTML archive and execute generated scripts ONLY with --dry-run."""
import base64,hashlib,io,json,re,tarfile,tempfile,subprocess,os
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];html=(ROOT/'dist/ScreenMic-Studio-Installer.html').read_text()
# JS JSON strings are read as data, not evaluated.
def get(k):
 m=re.search(r'(?:const |, )'+k+r'=',html);return json.JSONDecoder().raw_decode(html[m.end():])[0]
payload=get('PAYLOAD'); sha=get('SHA'); template=get('INSTALL'); manifest=get('MANIFEST'); archive=base64.b64decode(payload,validate=True)
assert hashlib.sha256(archive).hexdigest()==sha
with tarfile.open(fileobj=io.BytesIO(archive)) as tf:
 members=tf.getmembers(); assert set(x.name for x in members)==set(manifest['files']);assert all(x.isfile() and not x.name.startswith('/') and '..' not in Path(x.name).parts for x in members)
 for item in members:assert tf.extractfile(item).read()==(ROOT/item.name).read_bytes(),item.name
print('Archive SHA-256, manifest, safe paths and bytes:',len(members),'files')
# Evaluate the actual wizard generator in Node without rendering the DOM: pure configuration functions only.
js=(ROOT/'installer/wizard.js').read_text()
parts=js[:js.index('const cfg')]+js[js.index('const cfg'):js.index('// ---------- что получится')]+js[js.index('// ---------- сборка скрипта'):js.index('// ---------- разметка')]
node='const PAYLOAD='+json.dumps(payload)+', SHA='+json.dumps(sha)+', INSTALL='+json.dumps(template)+';\n'+parts+'\nObject.assign(cfg, JSON.parse(process.argv[2])); process.stdout.write(generated(process.argv[3]==="update"));'
NODEFILE=Path(tempfile.mkdtemp())/'gen.js'; NODEFILE.write_text(node)   # аргумент командной строки слишком мал для архива
base={'ADDRESS':'screen.example.com','ADMIN_EMAIL':'admin@example.com','INSTANCE':'drytest'}
# Заглушки docker/ss/ip/systemctl: тест не зависит от того, есть ли на машине Docker.
stubs_tmp=tempfile.TemporaryDirectory(); stubs=Path(stubs_tmp.name)
def stub(name,body):
 f=stubs/name;f.write_text('#!/usr/bin/env bash\nset -eu\n'+body);f.chmod(0o755)
DOCKER_MOCK=r'''
case "$1 $2" in
 'info ') [[ "${SCENARIO:-}" != stopped ]];;
 'compose version') echo 'Docker Compose version test';;
 'ps --format')
   case "$3" in
    *Names*Image*) if [[ "${SCENARIO:-}" == multi ]]; then printf 'proxy1 caddy:2\nproxy2 caddy:2\n'; elif [[ "${SCENARIO:-}" == docker ]]; then echo 'proxy1 caddy:2'; fi;;
    *Ports*) if [[ "${SCENARIO:-}" == busy ]]; then echo '127.0.0.1:3780->3000/tcp'; fi;;
   esac;;
 'inspect -f') if [[ "$3" == *'range $k'* ]]; then echo proxy-test-net; else echo 'mock Caddy inspect'; fi;;
 'network inspect') if [[ "$4" == *Driver* ]]; then echo bridge; else echo proxy1; fi;;
 'port proxy1') echo '0.0.0.0:443';;
 'ps -aq'|'volume ls'|'network ls'|'images -q') :;;
 *) echo "Unexpected docker invocation: $*" >&2; exit 99;;
esac
'''.replace('case "$1 $2"','case "$1 ${2:-}"')
stub('docker',DOCKER_MOCK)
stub('ss','exit 0\n'); stub('ip',"echo '2: eth0 inet 192.168.50.2/24 brd 192.168.50.255 scope global eth0'\n"); stub('systemctl','exit 1\n')
with tempfile.TemporaryDirectory() as d:
 for typ,address,port in [('domain','screen.example.com','443'),('public','203.0.113.50','443'),('local','192.168.50.2','8443')]:
  for mode in ('auto','own','host','docker'):
   for path in ('/','/screenmic/'):
    if mode=='own' and path!='/':continue
    conf=base|{'TYPE':typ,'ADDRESS':address,'HTTPS_PORT':port,'MODE':mode,'BASE':path,'NETWORK':'testproxy' if mode=='docker' else '','CADDY_EDIT':'manual' if path!='/' else 'auto'}
    data=subprocess.check_output(['node',str(NODEFILE),json.dumps(conf)]);p=Path(d)/'install.sh';p.write_bytes(data);subprocess.run(['bash','-n',str(p)],check=True)
    if mode=='host':
     result=subprocess.run(['bash',str(p),'--dry-run'],capture_output=True,text=True,env=os.environ|{'PATH':str(stubs)+':'+os.environ['PATH'],'SCENARIO':'none'});assert result.returncode==0,(conf,result.stdout,result.stderr);assert 'DRY-RUN' in result.stdout
     assert not Path('/opt/screenmic/drytest').exists()
 print('Generated Bash combinations (all with bash -n); host dry-runs without application directory')
 bad=base|{'ADDRESS':'evil; touch /tmp/oops'};r=subprocess.run(['node',str(NODEFILE),json.dumps(bad)],capture_output=True);assert r.returncode!=0
print('Invalid shell-injection address rejected')
# Dry-run against explicit mocked read-only host probes. No Docker command is executed.
with tempfile.TemporaryDirectory() as d:
 fake=Path(d); p=fake/'install.sh';
 def gen(**kw):
  data=subprocess.check_output(['node',str(NODEFILE),json.dumps(base|kw)]);p.write_bytes(data);subprocess.run(['bash','-n',str(p)],check=True)
 def make(name,body):
  f=fake/name;f.write_text('#!/usr/bin/env bash\nset -eu\n'+body);f.chmod(0o755)
 make('docker',r'''
case "$1 $2" in
 'info ') [[ "${SCENARIO:-}" != stopped ]];;
 'compose version') echo 'Docker Compose version test';;
 'ps --format')
   case "$3" in
    *Names*Image*) if [[ "${SCENARIO:-}" == multi ]]; then printf 'proxy1 caddy:2\nproxy2 caddy:2\n'; elif [[ "${SCENARIO:-}" == docker ]]; then echo 'proxy1 caddy:2'; fi;;
    *Ports*) if [[ "${SCENARIO:-}" == busy ]]; then echo '127.0.0.1:3780->3000/tcp'; fi;;
   esac;;
 'inspect -f') if [[ "$3" == *'range $k'* ]]; then echo proxy-test-net; else echo 'mock Caddy inspect'; fi;;
 'network inspect') if [[ "$4" == *Driver* ]]; then echo bridge; else echo proxy1; fi;;
 'port proxy1') echo '0.0.0.0:443';;
 'ps -aq'|'volume ls'|'network ls'|'images -q') :;;
 *) echo "Unexpected docker invocation: $*" >&2; exit 99;;
esac
'''.replace('case "$1 $2"','case "$1 ${2:-}"'))
 make('ss',r'''if [[ "${SCENARIO:-}" == busy && "$1" == '-ltnH' ]]; then printf 'LISTEN 0 128 127.0.0.1:3780 0.0.0.0:*\nLISTEN 0 128 127.0.0.1:3781 0.0.0.0:*\n'; fi''')
 make('ip',"echo '2: eth0 inet 192.168.50.2/24 brd 192.168.50.255 scope global eth0'\n")
 make('systemctl','exit 1\n')
 def run(scenario,expected,ok=True):
  result=subprocess.run(['bash',str(p),'--dry-run'],capture_output=True,text=True,env=os.environ|{'PATH':str(fake)+':'+os.environ['PATH'],'SCENARIO':scenario});assert (result.returncode==0)==ok,(scenario,result.stdout,result.stderr);assert expected in result.stdout+result.stderr,(scenario,result.stdout,result.stderr);assert not Path('/opt/screenmic/drytest').exists()
 gen(MODE='auto');run('docker','Авто: Caddy proxy1, сеть proxy-test-net');run('multi','Несколько возможных Caddy',False);run('stopped','daemon недоступен',False)
 gen(MODE='host');run('busy','HTTP порт: 3782')
 gen(MODE='host',APP_PORT='3780');run('busy','Порт приложения занят',False)
 gen(MODE='own',TYPE='local',ADDRESS='192.168.50.2',HTTPS_PORT='8443',TURN_ENABLED='yes',TURN_BIND='192.168.50.2');run('none','TURN: 192.168.50.2:3478')
 # verify actual SSH paste wrapper is valid Bash, without executing it
 wrapper=node.replace('process.stdout.write(generated(process.argv[3]==="update"));','process.stdout.write(pasteBlock(false,true));').replace(parts,parts+js[js.index('function pasteBlock'):js.index('// ---------- разметка')]);WRAPFILE=NODEFILE.with_name('wrap.js');WRAPFILE.write_text(wrapper);p.write_bytes(subprocess.check_output(['node',str(WRAPFILE),json.dumps(base)]));subprocess.run(['bash','-n',str(p)],check=True)
print('PASS: mocked single/multiple Caddy, stopped daemon, occupied ports, explicit port collision, TURN dry-run, SSH heredoc syntax')
# Check actual inline script extracted from the finished HTML, not only wizard.js.
from html.parser import HTMLParser
class Scripts(HTMLParser):
 def __init__(self):super().__init__();self.in_script=False;self.scripts=[]
 def handle_starttag(self,t,a):
  if t=='script': self.in_script=True;self.scripts.append('')
 def handle_endtag(self,t):
  if t=='script':self.in_script=False
 def handle_data(self,d):
  if self.in_script:self.scripts[-1]+=d
parser=Scripts();parser.feed(html);assert len(parser.scripts)==1
with tempfile.NamedTemporaryFile(suffix='.js') as f:
 f.write(parser.scripts[0].encode());f.flush();subprocess.run(['node','--check',f.name],check=True)
print('PASS: final HTML inline JavaScript syntax')
