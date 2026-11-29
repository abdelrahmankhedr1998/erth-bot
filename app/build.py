import json,re
w=open('worker.js').read()
h=open('app/app.html').read()
blk="// APP_HTML_BEGIN\nconst APP_HTML = "+json.dumps(h,ensure_ascii=False)+";\n// APP_HTML_END"
if "// APP_HTML_BEGIN" in w:
    w=re.sub(r"// APP_HTML_BEGIN.*?// APP_HTML_END",lambda m:blk,w,flags=re.S)
else:
    w=w.replace("async function setupProfile(env) {",blk+"\n\nasync function setupProfile(env) {",1)
open('worker.js','w').write(w)
