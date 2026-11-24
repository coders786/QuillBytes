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
echo "PROBE START"
agent-browser eval "window.__SD_MEASURE_LOG__=[]" >/dev/null
agent-browser eval "var h='<!DOCTYPE html><html><head><style>@page{size:A4;margin:0}.page{width:210mm;height:297mm;padding:14mm;overflow:hidden;page-break-after:always}p{font-size:12pt}</style></head><body><div class=page>' + Array.from({length:70},function(_,i){return '<p>Line '+i+' the quick brown fox jumps over the lazy dog again and again until overflow happens surely today</p>'}).join('') + '</div></body></html>'; window.__QUILL_MEASURE_TEST__(h).then(function(r){window.__MEASURE_RESULT__=r}); 'measure started'"
sleep 10
echo "MEASURE: $(agent-browser eval "window.__MEASURE_RESULT__ || 'not done'")"
agent-browser eval "var h='<!DOCTYPE html><html><head><style>@page{size:A4;margin:0}.page{width:210mm;height:297mm;padding:14mm;overflow:hidden;page-break-after:always}p{font-size:12pt}</style></head><body><div class=page>' + Array.from({length:70},function(_,i){return '<p>Line '+i+' the quick brown fox jumps over the lazy dog again and again until overflow happens surely today</p>'}).join('') + '</div></body></html>'; window.__QUILL_REFLOW_TEST__(h).then(function(r){window.__REFLOW_RESULT__=r.moved+' moved, stillOver='+JSON.stringify(r.stillOver)}); 'reflow started'"
sleep 18
echo "REFLOW: $(agent-browser eval "window.__REFLOW_RESULT__ || 'not done'")"
kill %1 %2 2>/dev/null
