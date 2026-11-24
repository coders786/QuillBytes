#!/bin/bash
cd /home/z/repos/SonarDocs/backend
./.venv/bin/python mock_engine_run.py > /tmp/m.log 2>&1 &
cd ../frontend
BACKEND_ORIGIN=http://127.0.0.1:8111 ./node_modules/.bin/next dev -p 3210 > /tmp/f.log 2>&1 &
for i in $(seq 1 30); do c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 http://127.0.0.1:8000/api/health 2>/dev/null); [ "$c" = "200" ] && break; sleep 2; done
for i in $(seq 1 60); do c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:3210/ 2>/dev/null); [ "$c" = "200" ] && break; sleep 2; done
click_el() { agent-browser eval "(function(){var els=[].slice.call(document.querySelectorAll('button,div[role=button],a,[role=tab]'));for(var i=0;i<els.length;i++){var e=els[i];var hay=(e.getAttribute('aria-label')||'')+' '+(e.textContent||'');if(hay.indexOf('$1')>=0){e.click();return 'CLICKED';}}return 'NOTFOUND: $1';})()"; }
agent-browser set viewport 390 844
agent-browser open http://127.0.0.1:3210/ >/dev/null
sleep 8
GID=$(agent-browser eval "localStorage.getItem('sd_guest_id')" | tr -d '"')
python3 -c "
import sqlite3
con = sqlite3.connect('/home/z/repos/SonarDocs/backend/sonardocs.db')
con.execute(\"UPDATE compose_sessions SET institution_id=? WHERE title='Class 6 Science Test'\", ('$GID',))
con.commit(); print('bound')"
agent-browser reload >/dev/null; sleep 6
click_el "Open chat history"; sleep 3
click_el "Class 6 Science Test"; sleep 6
click_el "ka poora A4 view kholein"; sleep 3
click_el "Document edit kholen"; sleep 3
click_el "App editor kholen"; sleep 4
echo "BEFORE: $(agent-browser eval 'JSON.stringify(window.__QUILL_CARDDOC__())')"
click_el "Q1. The basic unit of life is"; sleep 1
click_el "Q2. Which gas do plants absorb"; sleep 1
click_el "Chuni hui lines hatayen"; sleep 2
echo "AFTER DELETE: $(agent-browser eval "var d=window.__QUILL_CARDDOC__(); d.cards + '|' + d.firstConnected + '|' + d.inParsed + '|parse=' + d.parseId")"
echo "DOM count: $(agent-browser eval "document.querySelectorAll('[role=listitem]').length")"
echo "selection UI: $(agent-browser eval "var b=[].slice.call(document.querySelectorAll('button')).filter(function(x){return x.textContent.indexOf('Wapas')>=0}).map(function(x){return x.textContent.trim()}).join(','); b || 'no wapas btn'")"
agent-browser errors | head -6
kill %1 %2 2>/dev/null
