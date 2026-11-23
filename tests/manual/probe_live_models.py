"""Probe: which Gemini models exist on the key, and do the call-engine's
model names answer on the Live API WebSocket? (#82 diagnosis)"""
import json, os, sys, urllib.request, asyncio, websockets

keys_env = open('/home/z/my-project/upload/gemini_keys.env').read().strip()
keys = keys_env.split('=', 1)[1].split(',')
# prefer plain AIza keys (standard API keys)
aiza = [k for k in keys if k.startswith('AIzaSy')]
KEY = aiza[0]
print(f"probing with key ...{KEY[-6:]}  ({len(aiza)} AIza keys available)")

# --- 1. list models ---
for ver in ("v1beta", "v1alpha"):
    url = f"https://generativelanguage.googleapis.com/{ver}/models?key={KEY}&pageSize=200"
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            data = json.loads(r.read())
        names = sorted(m['name'].split('/')[-1] for m in data.get('models', []))
        liveish = [n for n in names if any(t in n for t in ('live', 'transcribe', 'audio', 'native'))]
        print(f"\n[{ver}] {len(names)} models; audio/live family:")
        for n in liveish: print("   ", n)
        other_live = [n for n in names if 'live' in n]
        print("models containing 'live':", other_live or "NONE")
    except Exception as e:
        print(f"[{ver}] list failed: {e}")
