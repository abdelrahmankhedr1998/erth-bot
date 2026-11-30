import json,urllib.request,concurrent.futures as cf,sys
H={"x-admin":open('/tmp/ws_secret').read().strip(),"Content-Type":"application/json","User-Agent":"Mozilla/5.0"}
U="https://erth-bot.erth-bot.workers.dev"
def call(ch,body,t=100):
    r=urllib.request.Request(U+"/app/api?chat_id=%d"%ch,data=json.dumps(body).encode(),headers=H)
    try:
        return json.load(urllib.request.urlopen(r,timeout=t))
    except Exception as e: return {"_err":str(e)[:100]}
cmds=[("/start",""),("/help",""),("/menu",""),("/mode",""),("/new",""),("/clear",""),("/reset",""),("/memory",""),("/ذاكرتي",""),("/تفتكر","مشروع"),("/recall","x"),("/forget","1"),("/reminders",""),("/تذكيراتي",""),("/clients",""),("/عملائي",""),("/deals",""),("/صفقاتي",""),("/expenses",""),("/مصاريفي",""),("/brief",""),("/ملخص",""),("/history",""),("/chats",""),("/المحادثات",""),("/limits",""),("/export",""),("/تصدير",""),("/share",""),("/side",""),("/جانبية",""),("/main",""),("/اساسية",""),("/rename","اسم جديد"),("/search","سعر الاسمنت النهاردة"),("/search",""),("/agent",""),("/poem","قصيدة عن الصبر"),("/poem",""),("/imagine","بيت على البحر"),("/imagine",""),("/pdf",""),("/pdf","تقرير قصير عن الحديد"),("/excel","جدول مصاريف"),("/word","خطاب رسمي"),("/docx","خطاب"),("/site","موقع لمحل ورد"),("/site",""),("/website",""),("/video",""),("/montage",""),("/code","اكتب كود بايثون يطبع 1 لـ 5"),("/code",""),("/run","```py\nprint(1)\n```"),("/edit",""),("/audio",""),("/link","https://example.com"),("/mail",""),("/drive",""),("/done","1"),("/clearreminders",""),("/clearexpenses",""),("/app",""),("/إرث",""),("/تعديل",""),("/مسح",""),("/سجل",""),("/صورة",""),("/فيديو",""),("/قصيدة",""),("/كود",""),("/موقع",""),("/مهمة","")]
def run(i):
    c,a=cmds[i]; ch=99001000+i
    n=call(ch,{"a":"newconv"}); cid=n.get("id")
    if not cid: return (c,a,"NO_CONV",str(n)[:60])
    r=call(ch,{"a":"chat","cid":cid,"text":(c+" "+a).strip()})
    if "_err" in r: return (c,a,"HTTP_ERR",r["_err"])
    out=r.get("out",[])
    txt=" | ".join((o.get("text") or "")[:70].replace("\n"," ") for o in out)
    kb=sum(len(row) for o in out for row in (o.get("kb") or []))
    cleanup=call(ch,{"a":"memwipe"},20)
    return (c,a,"OK" if out else "EMPTY",txt[:150],kb)
with cf.ThreadPoolExecutor(6) as ex:
    res=list(ex.map(run,range(len(cmds))))
json.dump(res,open('/tmp/audit_cmds.json','w'),ensure_ascii=False)
for r in res: print(r)
