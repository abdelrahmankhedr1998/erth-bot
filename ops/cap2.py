import subprocess,json,time,urllib.request,websocket,sys,base64,random
url,out,W,Hh=sys.argv[1],sys.argv[2],390,800
port=random.randint(9400,9800)
p=subprocess.Popen(["google-chrome","--headless=new","--no-sandbox","--disable-gpu","--remote-debugging-port=%d"%port,"--window-size=390,800","about:blank"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(3)
tabs=json.load(urllib.request.urlopen("http://127.0.0.1:%d/json"%port))
ws=websocket.create_connection([t for t in tabs if t['type']=='page'][0]['webSocketDebuggerUrl'],timeout=60)
i=0
def cmd(m,pr=None):
    global i;i+=1;ws.send(json.dumps({"id":i,"method":m,"params":pr or {}}))
    while True:
        r=json.loads(ws.recv())
        if r.get("id")==i:return r
cmd("Page.enable");cmd("Emulation.setDeviceMetricsOverride",{"width":390,"height":800,"deviceScaleFactor":1,"mobile":True})
cmd("Page.navigate",{"url":url});time.sleep(6)
ev=lambda e:cmd("Runtime.evaluate",{"expression":e,"returnByValue":True})["result"]["result"].get("value")
print("text:",ev("document.body.innerText.replace(/\\s+/g,' ').slice(0,100)"),"h=",ev("document.documentElement.scrollHeight"))
print("imgs:",ev("[...document.images].map(i=>i.complete&&i.naturalWidth>0).join(',')"))

H=ev("document.documentElement.scrollHeight");n=0
y=0
while y<H and n<8:
    ev("window.scrollTo(0,%d)"%y);time.sleep(1.2)
    r=cmd("Page.captureScreenshot",{"format":"png"})
    open(out%n,"wb").write(base64.b64decode(r["result"]["data"]));n+=1;y+=780
print("shots",n)
p.kill()
