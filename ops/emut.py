import subprocess,json,time,urllib.request,websocket,sys,base64,random,tempfile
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
cmd("Page.navigate",{"url":"https://erth-bot.erth-bot.workers.dev/app?demo=1"});time.sleep(5)
def ev(e):
    r=cmd("Runtime.evaluate",{"expression":e,"returnByValue":True,"awaitPromise":True})["result"]
    return r.get("result",{}).get("value") if "exceptionDetails" not in r else "EXC:"+json.dumps(r["exceptionDetails"])[:300]
def shot(f):
    r=cmd("Page.captureScreenshot",{"format":"png"});open(f,'wb').write(base64.b64decode(r['result']['data']))
steps=json.load(open(sys.argv[1]))
for s in steps:
    if s.get("js"): print(s.get("note",""),"->",ev(s["js"]))
    if s.get("click"):
        x,y=s["click"]
        for _ in range(2):
            cmd("Input.dispatchMouseEvent",{"type":"mousePressed","x":x,"y":y,"button":"left","clickCount":1});cmd("Input.dispatchMouseEvent",{"type":"mouseReleased","x":x,"y":y,"button":"left","clickCount":1});time.sleep(.4)
        print("log:",ev("EMU.tabs[EMU.cur].log.map(function(l){return l[1]}).join('//')"))
    if s.get("wait"): time.sleep(s["wait"])
    if s.get("shot"): shot(s["shot"])
p.kill()
