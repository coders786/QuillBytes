#!/usr/bin/env python3
"""
Deploy SonarDocs (Antigravity) into the existing `sonar-docs` Vercel project
(the vercel token is project-scoped to it). Single project hosts BOTH:
  - Next.js frontend (framework nextjs, project root)
  - FastAPI backend as Python function (frontend/api/index.py) with the
    backend source staged into api/backend/ at deploy time.
Files are uploaded INLINE (base64) — payload is only a few MB.
"""
import base64
import hashlib
import json
import os
import re
import secrets
import shutil
import sys
import time
import urllib.request
import urllib.error

_VC = re.findall(r'vcp_[A-Za-z0-9]+', open('/home/z/my-project/upload/tokens.txt').read())
# tokens.txt order: [0]=smartboard token, [1]=sonardocs token (user-provided)
TOKEN = _VC[1]
TEAM = 'team_L9MwO5aMxclG5s4V1SNtHnNb'
PROJECT = 'sonar-docs'
API = 'https://api.vercel.com'
REPO = '/home/z/repos/SonarDocs'
STAGING = '/tmp/sonar-staging'

def api(method, path, body=None, retries=3):
    url = API + path
    if '?' not in path:
        url += '?teamId=' + TEAM
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header('Authorization', 'Bearer ' + TOKEN)
    if data is not None:
        req.add_header('Content-Type', 'application/json')
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                txt = r.read().decode()
                return r.status, (json.loads(txt) if txt.strip().startswith(('{', '[')) else txt)
        except urllib.error.HTTPError as e:
            txt = e.read().decode()
            try:
                return e.code, json.loads(txt)
            except Exception:
                return e.code, txt
        except Exception:
            if attempt == retries - 1:
                raise
            time.sleep(3)
    raise RuntimeError('unreachable')

def collect_files(root):
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in
                       {'node_modules', '.git', '__pycache__', '.next', '.vercel',
                        'tests', 'storage', '.pytest_cache', 'agent-ctx', 'venv', '.venv'}]
        for fn in filenames:
            if fn.lower() in {'.env', '.ds_store', 'sonardocs.db', 'tsconfig.tsbuildinfo'}:
                continue
            if fn.endswith(('.pyc', '.log')):
                continue
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, root).replace(os.sep, '/')
            out.append((rel, full))
    return out

def stage():
    # The Vercel project has Root Directory = "frontend" — the direct-upload
    # bundle must therefore be rooted INSIDE frontend/ (everything nested one
    # level deeper than the pre-2026-11-13 layout).
    if os.path.exists(STAGING):
        shutil.rmtree(STAGING)
    os.makedirs(STAGING)
    # 1. frontend -> frontend/
    for rel, full in collect_files(os.path.join(REPO, 'frontend')):
        dst = os.path.join(STAGING, 'frontend', rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(full, dst)
    # 2. backend/app -> frontend/api/backend/app
    for rel, full in collect_files(os.path.join(REPO, 'backend', 'app')):
        dst = os.path.join(STAGING, 'frontend', 'api', 'backend', 'app', rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(full, dst)
    # 3. repo-root prompts -> frontend/api/backend/prompts (serverless bundle copy)
    for rel, full in collect_files(os.path.join(REPO, 'prompts')):
        dst = os.path.join(STAGING, 'frontend', 'api', 'backend', 'prompts', rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(full, dst)

    # 4. backend/models -> frontend/api/backend/models (on-device AI SR model files)
    if os.path.isdir(os.path.join(REPO, 'backend', 'models')):
        for rel, full in collect_files(os.path.join(REPO, 'backend', 'models')):
            dst = os.path.join(STAGING, 'frontend', 'api', 'backend', 'models', rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy2(full, dst)

def set_env(envs):
    for k, v in envs.items():
        # DELETE takes the env ID (not the key name); remove every existing
        # binding of this key first, then create fresh across all targets
        code, lst = api('GET', f'/v9/projects/{PROJECT}/env')
        for e in (lst.get('envs', []) if isinstance(lst, dict) else []):
            if e.get('key') == k:
                dc, _ = api('DELETE', f'/v9/projects/{PROJECT}/env/{e["id"]}')
                print(f'  env {k}: removed old binding {e["id"]} -> {dc}')
        code, resp = api('POST', f'/v9/projects/{PROJECT}/env?upsert=true',
                         body={'key': k, 'value': v, 'type': 'encrypted',
                               'target': ['production', 'preview', 'development']})
        print(f'  env {k}:', 'ok' if code in (200, 201) else f'HTTP {code}: {json.dumps(resp)[:150]}')
        if code not in (200, 201):
            return False
    return True

def deploy():
    stage()
    files = []
    total = 0
    for rel, full in collect_files(STAGING):
        content = open(full, 'rb').read()
        total += len(content)
        files.append({'file': rel, 'data': base64.b64encode(content).decode(), 'encoding': 'base64'})
    print(f'staged {len(files)} files, {total // 1024} KB raw')
    payload = {
        'name': PROJECT,
        'target': 'production',
        'files': files,
        'projectSettings': {'framework': 'nextjs'},
    }
    code, resp = api('POST', '/v13/deployments?skipAutoDetectionConfirmation=1', payload)
    if code not in (200, 201):
        print(f'!! deployment create failed: HTTP {code} {json.dumps(resp)[:400]}')
        return None
    dep_id = resp['id']
    url = resp.get('url')
    print(f'deployment {dep_id} building -> {url}')
    for i in range(150):
        time.sleep(5)
        c, d = api('GET', f'/v13/deployments/{dep_id}')
        state = d.get('readyState')
        print(f'  [{i*5}s] {state}')
        if state in {'READY', 'ERROR', 'CANCELED'}:
            if state == 'READY':
                return url
            print('!! deployment failed; build log tail:')
            c, logs = api('GET', f'/v13/deployments/{dep_id}/events?limit=100&builds=1')
            if isinstance(logs, list):
                for ev in logs[-40:]:
                    p = ev.get('payload', {})
                    txt = p.get('text', '') if isinstance(p, dict) else str(ev)[:200]
                    if txt and txt.strip():
                        print('   |', txt[:220])
            return None
    print('!! timeout')
    return None

def unlink_git():
    code, resp = api('DELETE', f'/v9/projects/{PROJECT}/link')
    print('git unlink:', 'ok' if code in (200, 204) else f'HTTP {code}: {json.dumps(resp)[:200]}')
    return code in (200, 204)

if __name__ == '__main__':
    action = sys.argv[1] if len(sys.argv) > 1 else 'all'

    raw = open('/home/z/my-project/upload/gemini_keys.env').read().strip().split('=', 1)[1]
    all_keys = [p.strip() for p in raw.replace(';', ',').split(',') if p.strip()]
    # PROVEN ORDER (do not 'improve' it): the first entry of the file is
    # the credential production has run on for months — it stays first and
    # primary. The rest follow as the rotation pool (the agent survives a
    # Gemini-side 504 storm by rotating; see _is_transient_error).
    ordered = all_keys
    gemini_key = ordered[0]
    gemini_pool = ','.join(ordered)

    if action in ('all', 'env'):
        # THE DURABLE STORE (P1): the GitStore PAT is read from the persistent
        # credential store at DEPLOY time — it rides only as an encrypted
        # Vercel env var and never enters the repo. Key match rule is the
        # standing recovery law: the entry whose KEY contains 'full access'.
        store_token = ''
        try:
            _gh = json.load(open('/home/z/my-project/upload/github_tokens.json')).get('github', {})
            store_token = next((v for k, v in _gh.items() if isinstance(v, str) and 'full access' in k), '')
        except Exception as e:
            print(f'  github_tokens.json unreadable ({e}) — GitStore stays local-only')
        set_env({
            'BACKEND_ORIGIN': '/api/index',
            'NEXT_PUBLIC_API_URL': '/api',
            'GEMINI_API_KEY': gemini_key,
            'GEMINI_API_KEYS': gemini_pool,
            'DATABASE_URL': 'sqlite:////tmp/sonardocs.db',
            'STORAGE_DIR': '/tmp/sonardocs/storage/uploads',
            'GENERATED_PDF_DIR': '/tmp/sonardocs/storage/pdfs',
            'OCR_FALLBACK_ENABLED': 'false',
            'SECRET_KEY': secrets.token_hex(24),
            'ALLOWED_ORIGINS': 'https://sonar-docs.vercel.app,http://localhost:3000',
            'GEMINI_MODEL': 'gemini-3.7-flash',
            'GEMINI_THINKING_LEVEL': 'medium',
            'GEMINI_MEDIA_RESOLUTION': 'high',
            'GEMINI_ENABLE_CODE_EXECUTION': 'true',
            'GITHUB_STORE_TOKEN': store_token,
            'GITHUB_STORE_REPO': 'coders786/SonarDocs-AntigravityVer',
        })
        if not store_token:
            print('  WARNING: GITHUB_STORE_TOKEN empty — saved templates degrade to local-only')
    if action in ('all', 'firebase'):
        # The cloud identity activation switch (PLAN-auth-onboarding-v3-free.md).
        # Reads KEY=VALUE lines from upload/firebase.env (the teacher-owner's
        # Firebase web-app config) and binds them project-wide. Until that file
        # exists the cloud layer stays dormant — the expected, safe state.
        p = '/home/z/my-project/upload/firebase.env'
        try:
            cfg = {}
            for line in open(p).read().splitlines():
                line = line.strip()
                if line and not line.startswith('#') and '=' in line:
                    k, v = line.split('=', 1)
                    cfg[k.strip()] = v.strip()
            if cfg:
                set_env(cfg)
            else:
                print('firebase.env is empty — nothing to set (cloud stays dormant)')
        except FileNotFoundError:
            print('no firebase.env — the cloud identity layer stays dormant (expected)')
    if action in ('all', 'unlink'):
        unlink_git()
    if action in ('all', 'store'):
        # The GitStore branch must exist before any Contents-API write can
        # land (the API does not create refs). Idempotent: skips when present.
        _gh = json.load(open('/home/z/my-project/upload/github_tokens.json')).get('github', {})
        store_token = next((v for k, v in _gh.items() if isinstance(v, str) and 'full access' in k), '')
        import urllib.request as _ur, urllib.error as _ue
        def gh(method, path, body=None):
            data = json.dumps(body).encode() if body is not None else None
            req = _ur.Request('https://api.github.com' + path, data=data, method=method)
            req.add_header('Authorization', 'Bearer ' + store_token)
            req.add_header('Accept', 'application/vnd.github+json')
            if data: req.add_header('Content-Type', 'application/json')
            try:
                with _ur.urlopen(req, timeout=30) as r:
                    t = r.read().decode()
                    return r.status, (json.loads(t) if t.strip().startswith(('{', '[')) else t)
            except _ue.HTTPError as e:
                try: return e.code, json.loads(e.read().decode())
                except Exception: return e.code, 'x'
        REPO_GH = 'coders786/SonarDocs-AntigravityVer'
        c, _b = gh('GET', f'/repos/{REPO_GH}/branches/store-data')
        if c == 200:
            print('store branch store-data: present')
        else:
            c2, ref = gh('GET', f'/repos/{REPO_GH}/git/ref/heads/main')
            c3, new = gh('POST', f'/repos/{REPO_GH}/git/refs',
                         {'ref': 'refs/heads/store-data', 'sha': ref['object']['sha']})
            print('store branch create:', c3)
    if action in ('all', 'deploy'):
        u = deploy()
        print('URL:', f'https://{u}' if u else None)
