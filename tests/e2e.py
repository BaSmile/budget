# End-to-end test against `wrangler dev` (local D1). Run: python3 tests/e2e.py
import json, re, urllib.request, datetime
TODAY=datetime.date.today(); D=lambda n: (TODAY+datetime.timedelta(days=n)).isoformat()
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
    ok('Mon budget' in pm.inner_text('#tabs') and 'Restaurants' not in v, 'member gets her own budget tab; home shows family envelopes first')
    pm.screenshot(path='/tmp/e2e-maman-home.png')
    pm.click('[data-addcat=c-courses]'); pm.fill('[name=amt]','230'); pm.fill('[name=payee]','Marjane'); pm.click('#txf button[type=submit]'); pm.wait_for_timeout(1200)
    ok('il reste 2 770' in pm.inner_text('.toast'), 'member adds an expense and sees what is left: '+pm.inner_text('.toast'))
    s,r=api(pm,'ops',{'ops':[{'k':'assign','id':'x|c-courses','d':{'ym':'2026-11','cat':'c-courses','amt':999}}]}); ok(s==403,'member cannot change assignments (%s)'%s)
    s,r=api(pm,'ops',{'ops':[{'k':'tx','id':'hack1','d':{'date':'2026-11-28','amt':-100,'cat':'c-house','acct':'a-main'}}]}); ok(s==403,'member cannot spend from a private envelope (%s)'%s)
    s,r=api(pm,'state'); kinds={i['k'] for i in r['items']}; cats=[i['d']['name'] for i in r['items'] if i['k']=='cat' and i['d'] and not i['d'].get('owner')]
    mine=[i for i in r['items'] if i['d'] and i['d'].get('owner')]; mid=r['me']['id']
    ok(any(i['k']=='cat' and i['d']['name']=='Restaurants & cafés' for i in mine) and all(i['d']['owner']==mid for i in mine), 'member gets a private budget with default categories (%d items)'%len(mine))
    ok(sorted(cats)==['Courses','Gasoil'], 'server only sends shared categories to the member: %s'%cats)
    ok(not any(i['k']=='tx' and i['d'] and i['d'].get('payee')=='Salaire' for i in r['items']), 'member does not receive the salary transaction')
    # ---- private budget: rules enforced by the server
    pc=f'p-{mid}-'
    s,r=api(pm,'ops',{'ops':[{'k':'cat','id':pc+'resto','d':{'group':pc+'quot','name':'Restos','order':0,'owner':mid,'target':{'type':'monthly','amt':50000}}}]}); ok(s==200,'member renames her own category (%s)'%s)
    s,r=api(pm,'ops',{'ops':[{'k':'cat','id':pc+'tel','d':None}]}); ok(s==200,'member deletes her own category')
    s,r=api(pm,'ops',{'ops':[{'k':'tx','id':'pinc','d':{'date':'2026-12-01','amt':400000,'cat':'income','acct':pc+'compte','owner':mid}},{'k':'assign','id':'2026-12|'+pc+'resto','d':{'ym':'2026-12','cat':pc+'resto','amt':50000,'owner':mid}}]})
    ok(s==200,'member records her own income and assigns it')
    s,r=api(pm,'ops',{'ops':[{'k':'tx','id':'px','d':{'date':'2026-12-02','amt':-100,'cat':pc+'resto','acct':'a-main','owner':mid}}]}); ok(s==400,'a private expense cannot use a family account (%s)'%s)
    s,r=api(pm,'ops',{'ops':[{'k':'cat','id':'evil','d':{'group':'g-home','name':'x','owner':'someone-else'}}]}); ok(s==403,'member cannot write into another budget')
    s,r=api(pa,'ops',{'ops':[{'k':'cat','id':pc+'resto','d':{'group':pc+'quot','name':'hack'}}]}); ok(s==403,'admin cannot take over her category (%s)'%s)
    s,r=api(pa,'ops',{'ops':[{'k':'cat','id':pc+'loisirs','d':None}]}); ok(s==403,'admin cannot delete her category')
    s,r=api(pa,'state'); ok(not any(i['d'] and i['d'].get('owner') for i in r['items']) and 'Restos' not in json.dumps(r), 'admin never receives her private budget')
    pm.reload(); pm.wait_for_selector('#app:not(.hide)'); pm.wait_for_timeout(900)
    ok('À assigner' in pm.inner_text('#view') and '3 500' in pm.inner_text('.rta'), 'her home shows her own Ready to Assign: '+pm.inner_text('.rta').split(chr(10))[1])
    pm.click('[data-tab=budget]'); pm.wait_for_timeout(300); bv=pm.inner_text('#view')
    ok('Restos' in bv and 'Téléphone' not in bv and 'Crèche' not in bv, 'her Budget tab shows only her categories')
    # UI: add a private expense, then delete the category that holds it and move it
    pm.click('#fab'); pm.fill('[name=amt]','80'); pm.fill('[name=payee]','Café'); pm.select_option('#txf [name=cat]', pc+'resto'); pm.wait_for_timeout(200)
    ok(pm.eval_on_selector('#txf [name=acct]','e=>e.value')==pc+'compte', 'private category picks her own account')
    pm.click('#txf button[type=submit]'); pm.wait_for_timeout(1000)
    pm.click('[data-tab=settings]'); pm.click(f'[data-cat="{pc}resto"] >> nth=0'); pm.click('#cdel'); pm.wait_for_selector('#cdeltarget')
    pm.select_option('#cdeltarget', pc+'loisirs'); pm.click('#cdelgo'); pm.wait_for_timeout(1200)
    s,r=api(pm,'state'); txs=[i['d'] for i in r['items'] if i['k']=='tx' and i['d'] and i['d'].get('payee')=='Café']
    ok(txs and txs[0]['cat']==pc+'loisirs' and not any(i['id']==pc+'resto' and i['d'] for i in r['items']), 'deleting a used category moves its transactions')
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
    # a quick-add key in Maman's name lands in her private budget when the category is hers
    s,r=api(pa,'tokens',{'name':'iPhone Maman','scope':'quick','user':mid}); tm=r['token']
    s,r=http('POST','/api/quick',{'amount':'45','payee':'Starbucks','category':'Loisirs'},tm); ok(s==200 and r['category']=='Loisirs','member quick-add goes to her budget: %s'%r.get('message'))
    s,r=http('POST','/api/quick',{'amount':'120','payee':'BIM','category':'Courses'},tm); ok(s==200 and r['category']=='Courses','member quick-add to a shared envelope still works')
    s,r=http('GET','/api/board',None,tb); ok(all(e['name'] in ('Courses','Gasoil') for e in r['envelopes']), 'board never shows private categories')
    # ---- trips
    pa.click('[data-tab=trips]'); pa.click('[data-edittrip=""] >> nth=0'); pa.fill('#tf [name=name]','Istanbul')
    pa.fill('#tf [name=start]',D(-6)); pa.fill('#tf [name=end]',D(24)); pa.fill('#tf [name=budget]','31000'); pa.select_option('#tf [name=cur]','TRY'); pa.fill('#tf [name=rate]','0,3')
    pa.click('#tf button.primary'); pa.wait_for_timeout(1200)
    s,r=api(pa,'state'); trips=[i for i in r['items'] if i['k']=='trip' and i['d']]; tid=trips[0]['id'] if trips else None
    ok(len(trips)==1 and sorted(trips[0]['d']['members'])==sorted([r['me']['id'],mid]) and trips[0]['d']['budget']==3100000, 'admin creates a trip shared with Maman by default')
    s,r=api(pm,'ops',{'ops':[{'k':'texp','id':'te1','d':{'trip':tid,'date':D(-5),'amt':150000,'cat':'repas','note':'Kebab','by':mid}}]}); ok(s==200,'Maman adds an expense to the shared trip')
    s,r=api(pm,'ops',{'ops':[{'k':'texp','id':'te2','d':{'trip':tid,'date':D(-5),'amt':-5,'cat':'repas'}}]}); ok(s==400,'negative trip expense refused')
    s,r=api(pa,'ops',{'ops':[{'k':'trip','id':'tprivate','d':{'name':'Surprise','start':'2027-02-01','end':'2027-02-03','budget':100000,'cur':'DH','members':[]}}]}); ok(s==200,'admin creates a private trip')
    s,r=api(pm,'state'); names=[i['d']['name'] for i in r['items'] if i['k']=='trip' and i['d']]
    ok(names==['Istanbul'] and any(i['k']=='texp' and i['d'] and i['d']['note']=='Kebab' for i in r['items']), 'Maman sees the shared trip only: %s'%names)
    s,r=api(pm,'ops',{'ops':[{'k':'texp','id':'te3','d':{'trip':'tprivate','date':'2027-02-01','amt':100,'cat':'repas'}}]}); ok(s==403,'Maman cannot write into a trip not shared with her')
    s,r=api(pm,'ops',{'ops':[{'k':'trip','id':'tprivate','d':None}]}); ok(s==403,'Maman cannot delete a trip not shared with her')
    pa.reload(); pa.wait_for_selector('#app:not(.hide)'); pa.click('[data-tab=trips]'); pa.click(f'[data-trip="{tid}"] >> nth=0'); pa.wait_for_timeout(400); tv=pa.inner_text('#view')
    ok('Kebab' in tv and 'Aujourd’hui' in tv and 'TRY' in tv, 'trip page shows today, the day list and the shared expense')
    pa.click('#addBtn'); pa.fill('#ef [name=amt]','200'); pa.click('[data-tc=transport]'); pa.click('#ef button.primary'); pa.wait_for_timeout(1000)
    ok('Aujourd’hui' in pa.inner_text('.toast') or 'Reste' in pa.inner_text('.toast'), 'adding a trip expense tells what is left: '+pa.inner_text('.toast'))
    s,r=api(pa,'ops',{'ops':[{'k':'trip','id':tid,'d':{**trips[0]['d'],'members':[r_me] if (r_me:=api(pa,'state')[1]['me']['id']) else []}}]}); ok(s==200,'admin unshares the trip')
    s,r=api(pm,'state'); ok(any(i['k']=='trip' and i['id']==tid and i['d'] is None for i in r['items']) and not any(i['k']=='texp' and i['d'] for i in r['items']), 'unshared trip and its expenses leave her device')
    s,r=http('POST','/api/login',{'username':'maman','password':'nope'}); ok(s==401,'wrong password rejected')
    print('ERRORS:', [e for e in errs if e.startswith('js')] or 'none'); b.close()
print('FAILED:' if errs else 'ALL PASSED', [e for e in errs if not e.startswith('js')])
