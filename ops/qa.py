import json,urllib.request,sys
H={"x-admin":open('/tmp/.adm').read().strip(),"Content-Type":"application/json","User-Agent":"Mozilla/5.0"}
U="https://erth-bot.erth-bot.workers.dev"
def call(ch,body,t=100):
    r=urllib.request.Request(U+"/app/api?chat_id=%d"%ch,data=json.dumps(body).encode(),headers=H)
    try: return json.load(urllib.request.urlopen(r,timeout=t))
    except Exception as e: return {"_err":str(e)[:200]}
def say(ch,texts):
    cid=call(ch,{"a":"newconv"}).get("id")
    for t in texts:
        r=call(ch,{"a":"chat","cid":cid,"text":t})
        print("> ",t); 
        for o in r.get("out",[]) or [r]: print("   ",(o.get("text") or str(o))[:600].replace("\n","\n    "))
if __name__=="__main__": say(int(sys.argv[1]),sys.argv[2:])
