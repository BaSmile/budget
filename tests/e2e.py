# End-to-end test against `wrangler dev` (local D1). Run: python3 tests/e2e.py
import json, re, urllib.request
from playwright.sync_api import sync_playwright
BASE='http://localhost:8787'
def http(method, path, body=None, token=None):
    req=urllib.request.Request(BASE+path, method=method, data=json.dumps(body).encode() if body is not None else None,
        headers={'content-type':'application/json', **({'authorization':'Bearer '+token} if token else {})})
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read())
def api(pg, path, body=None):  # call the API from inside the logged-in page
    return pg.evaluate("""async ([p,b]) => { const r = await fetch('/api/'+p, b ? {method:'POST', headers:{'content-type':'application/json','x-budget':'1'}, body: JSON.stringify(b)} : {}); return [r.status, await r.json()]; }""", [path, body])
from playwright.sync_api import Page
_it=Page.inner_text
Page.inner_text=lambda self,*a,**k: _it(self,*a,**k).replace('\u00a0',' ').replace('\u202f',' ')
errs=[]; ok=lambda c,m: print(('PASS ' if c else 'FAIL ')+m) or (errs.append(m) if not c else None)
with sync_playwright() as p:
    b=p.chromium.launch()
    A=b.new_context(viewport={'width':1280,'height':900}); pa=A.new_page(); pa.on('dialog',lambda d:d.accept())
    pa.on('pageerror',lambda e:errs.append('js:'+str(e)))
    pa.goto(BASE); pa.wait_for_selector('#af')
    pa.fill('[name=token]','wrong'); pa.fill('[name=name]','Papa'); pa.fill('[name=username]','bsmile'); pa.fill('[name=password]','motdepasse1'); pa.click('#af button[type=submit]'); pa.wait_for_timeout(1200)
    ok('incorrect' in pa.inner_text('#aerr'), 'setup refuses a wrong setup code')
    pa.fill('[name=token]','test-setup-123'); pa.click('#af button[type=submit]'); pa.wait_for_selector('#app:not(.hide)'); pa.wait_for_timeout(800)
    ok('Bonjour Papa' in pa.inner_text('#view') or 'Bonsoir Papa' in pa.inner_text('#view'), 'admin lands on home')
    # income
    pa.click('#addBtn'); pa.click('#ttype [data-t=in]'); pa.fill('[name=amt]','22000'); pa.fill('[name=payee]','Salaire'); pa.click('#txf button[type=submit]'); pa.wait_for_timeout(900)
    ok('22 000' in pa.inner_text('.rta'), 'income goes to Ready to Assign')
    # courses target + maison auto-debit
    pa.click('[data-tab=budget]'); pa.click('[data-cat=c-courses]'); pa.fill('[name=tamt]','3000'); pa.click('#cf button[type=submit]'); pa.wait_for_timeout(300)
    pa.click('[data-cat=c-house]'); pa.click('label.toggle:has([name=isauto]) span'); pa.fill('[name=aday]','1'); pa.click('#cf button[type=submit]'); pa.wait_for_timeout(300)
    pa.click('[data-cat=c-thermomix]'); pa.click('label.toggle:has([name=isdebt]) span'); pa.fill('[name=debt]','9600'); pa.click('#cf button[type=submit]'); pa.wait_for_timeout(300)
    pa.click('[data-act=fill]'); pa.wait_for_selector('#go'); plan=pa.inner_text('.sheet'); pa.click('#go'); pa.wait_for_timeout(1200)
    rta=pa.inner_text('.rta'); ok('1 473,41' in rta, 'fill targets leaves 22000-17526.59-3000 = 1 473,41 DH  ->  '+rta.split(chr(10))[1])
    # assign via typing an expression
    pa.fill('[data-assign=c-abo]','200+50'); pa.press('[data-assign=c-abo]','Tab'); pa.wait_for_timeout(1200)
    ok(pa.input_value('[data-assign=c-abo]').replace(' ',' ')=='250', 'assignment accepts 200+50')
    # reload -> auto-debit for Maison created by the server
    pa.reload(); pa.wait_for_selector('#app:not(.hide)'); pa.wait_for_timeout(1000)
    pa.click('[data-tab=tx]'); pa.wait_for_timeout(300); txt=pa.inner_text('#view')
    ok('🔁 auto' in txt and '5 817,31' in txt, 'auto-debit for Maison was created on its day')
    # invite
    pa.click('[data-tab=settings]'); pa.click('[data-act=invite]'); pa.fill('#if [name=name]','Maman'); pa.click('#if button'); pa.wait_for_selector('.bigcode'); code=pa.inner_text('.bigcode')
    pa.click('[data-close]')
    M=b.new_context(viewport={'width':390,'height':844}, device_scale_factor=2); pm=M.new_page(); pm.on('dialog',lambda d:d.accept()); pm.on('pageerror',lambda e:errs.append('js-m:'+str(e)))
    pm.goto(BASE+'/#invite='+code); pm.wait_for_selector('#af [name=code]')
    pm.fill('[name=username]','maman'); pm.fill('[name=password]','motdepasse2'); pm.click('#af button[type=submit]'); pm.wait_for_selector('#app:not(.hide)'); pm.wait_for_timeout(900)
    v=pm.inner_text('#view'); ok('Courses' in v and 'Gasoil' in v and 'Maison' not in v and 'Crèche' not in v, 'member sees only the shared envelopes')
    ok(pm.inner_text('#tabs').split()==['Accueil','Mes','dépenses','Réglages'], 'member gets the simple 3-tab app')
    pm.screenshot(path='/tmp/e2e-maman-home.png')
    pm.click('[data-addcat=c-courses]'); pm.fill('[name=amt]','230'); pm.fill('[name=payee]','Marjane'); pm.click('#txf button[type=submit]'); pm.wait_for_timeout(1200)
    ok('il reste 2 770' in pm.inner_text('.toast'), 'member adds an expense and sees what is left: '+pm.inner_text('.toast'))
    s,r=api(pm,'ops',{'ops':[{'k':'assign','id':'x|c-courses','d':{'ym':'2026-11','cat':'c-courses','amt':999}}]}); ok(s==403,'member cannot change assignments (%s)'%s)
    s,r=api(pm,'ops',{'ops':[{'k':'tx','id':'hack1','d':{'date':'2026-11-28','amt':-100,'cat':'c-house','acct':'a-main'}}]}); ok(s==403,'member cannot spend from a private envelope (%s)'%s)
    s,r=api(pm,'state'); kinds={i['k'] for i in r['items']}; cats=[i['d']['name'] for i in r['items'] if i['k']=='cat' and i['d']]
    ok(sorted(cats)==['Courses','Gasoil'], 'server only sends shared categories to the member: %s'%cats)
    ok(not any(i['k']=='tx' and i['d'] and i['d'].get('payee')=='Salaire' for i in r['items']), 'member does not receive the salary transaction')
    # admin sees Maman's expense after a sync
    pa.click('[data-tab=home]'); pa.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); pa.wait_for_timeout(1500)
    ok('Marjane' in pa.inner_text('#view'), 'admin sees the member expense after sync')
    # tokens
    s,r=api(pa,'tokens',{'name':'iPhone','scope':'quick'}); tq=r['token']
    s,r=api(pa,'tokens',{'name':'Frigo','scope':'board'}); tb=r['token']
    s,r=http('POST','/api/quick',{'text':'CIH BANK: Paiement par carte de 1 250,00 MAD chez MARJANE HAY RIAD le 28/11/2026 a 12:31'},tq)
    ok(s==200 and r['amount']==-1250 and r['category']=='Courses', 'bank SMS parsed + Marjane remembered as Courses: %s'%r)
    s,r=http('POST','/api/quick',{'amount':'89','payee':'Pharmacie'},tq); ok(s==200 and r['category']=='À catégoriser','unknown payee goes to the review inbox')
    s,r=http('POST','/api/quick',{'amount':'89'},tb); ok(s==401,'board token cannot write')
    s,r=http('GET','/api/board',None,tb); ok(s==200 and r['envelopes'][0]['name']=='Courses' and r['envelopes'][0]['available']==1520, 'board summary: %s'%r['envelopes'][0])
    s,r=http('GET','/api/state'); ok(s==401,'state requires login')
    s,r=http('POST','/api/ops',{'ops':[]}); ok(s==401,'ops requires login')
    pa.reload(); pa.wait_for_selector('#app:not(.hide)'); pa.wait_for_timeout(900)
    pa.screenshot(path='/tmp/e2e-admin-home.png', full_page=True)
    pa.click('[data-tab=tx]'); pa.wait_for_timeout(300)
    ok('À valider' in pa.inner_text('#view'), 'review inbox shows quick-added items')
    while pa.query_selector('[data-approve]'):
        pa.select_option('[data-revcat] >> nth=0', 'c-abo'); pa.click('[data-approve] >> nth=0'); pa.wait_for_timeout(500)
    pa.wait_for_timeout(600)
    ok('À valider' not in pa.inner_text('#view'), 'approving clears the inbox')
    pa.screenshot(path='/tmp/e2e-admin-tx.png', full_page=True)
    pa.click('[data-tab=reports]'); pa.wait_for_timeout(300); ok('Crédit Thermomix' in pa.inner_text('#view'),'debt tracker shows Thermomix')
    # wrong password rate limit sanity
    s,r=http('POST','/api/login',{'username':'maman','password':'nope'}); ok(s==401,'wrong password rejected')
    print('ERRORS:', [e for e in errs if e.startswith('js')] or 'none'); b.close()
print('FAILED:' if errs else 'ALL PASSED', [e for e in errs if not e.startswith('js')])
