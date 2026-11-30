import subprocess,json,time,urllib.request,websocket,sys,base64,random,tempfile
url,out=sys.argv[1],sys.argv[2]
port=random.randint(9400,9800)
p=subprocess.Popen(["google-chrome","--headless=new","--no-sandbox","--disable-gpu","--remote-debugging-port=%d"%port,"--user-data-dir="+tempfile.mkdtemp(),"about:blank"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(3)
tabs=json.load(urllib.request.urlopen("http://127.0.0.1:%d/json"%port))
ws=websocket.create_connection([t for t in tabs if t['type']=='page'][0]['webSocketDebuggerUrl'],timeout=60)
i=0
def cmd(m,pr=None):
    global i;i+=1;ws.send(json.dumps({"id":i,"method":m,"params":pr or {}}))
    while True:
        r=json.loads(ws.recv())
        if r.get("id")==i:return r
cmd("Page.enable");cmd("Emulation.setDeviceMetricsOverride",{"width":390,"height":800,"deviceScaleFactor":2,"mobile":True})
cmd("Page.navigate",{"url":url});time.sleep(6)
ev=lambda e:cmd("Runtime.evaluate",{"expression":e,"returnByValue":True,"awaitPromise":True})["result"]["result"].get("value")
print("hash:",ev("location.hash"),"dev stored:",ev("(localStorage.getItem('erth_dev')||'').length"))
print("text:",ev("document.body.innerText.replace(/\\s+/g,' ').slice(0,160)"))
print("manifest link:",ev("document.querySelector('link[rel=manifest]')&&document.querySelector('link[rel=manifest]').href"))
time.sleep(2)
print("sw:",ev("navigator.serviceWorker.getRegistration().then(r=>r?(r.active?'active':'installing'):'none')"))
print("cache:",ev("caches.keys().then(k=>k.join(','))"))
if len(sys.argv)>4: ev(sys.argv[4]); time.sleep(2.5)
r=cmd("Page.captureScreenshot",{"format":"png"});open(out,'wb').write(base64.b64decode(r['result']['data']))
if len(sys.argv)>3 and sys.argv[3]!="-":
    cmd("Network.enable");cmd("Network.emulateNetworkConditions",{"offline":True,"latency":0,"downloadThroughput":0,"uploadThroughput":0})
    cmd("Page.navigate",{"url":sys.argv[3]});time.sleep(4)
    print("offline text:",ev("document.body.innerText.replace(/\\s+/g,' ').slice(0,100)"))
    r=cmd("Page.captureScreenshot",{"format":"png"});open(out.replace('.png','_off.png'),'wb').write(base64.b64decode(r['result']['data']))
p.terminate()
