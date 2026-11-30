# Code-only deploy: keeps every existing Worker secret/plain_text binding (no secret files needed).
import json,requests,sys
A="0f07f304eaf75600b2d422978ede0cb9"
T=open('/tmp/.cfadm').read().strip()
bindings=[{"type":"durable_object_namespace","name":"CHAT","class_name":"ChatDO"},{"type":"kv_namespace","name":"BOT_STATE","namespace_id":"2fc219cf11aa4ec2b3f628b58f2fb170"}]
meta={"main_module":"worker.js","compatibility_date":"2025-01-01","bindings":bindings,"keep_bindings":["secret_text","plain_text"]}
r=requests.put(f"https://api.cloudflare.com/client/v4/accounts/{A}/workers/scripts/erth-bot",headers={"Authorization":"Bearer "+T},files={"metadata":(None,json.dumps(meta),"application/json"),"worker.js":("worker.js",open("worker.js","rb").read(),"application/javascript+module")})
print(r.status_code,r.text[:300])
