#!/bin/bash
# Chunk A local E2E — onboarding 1/2→2/2 + unified memory store.
OUT=/tmp/e2e_a
mkdir -p $OUT
cd /home/z/repos/SonarDocs/backend
./.venv/bin/python mock_engine_run.py > /tmp/m.log 2>&1 &
cd ../frontend
BACKEND_ORIGIN=http://127.0.0.1:8111 ./node_modules/.bin/next dev -p 3210 > /tmp/f.log 2>&1 &
for i in $(seq 1 30); do c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 http://127.0.0.1:8000/api/health 2>/dev/null); [ "$c" = "200" ] && break; sleep 2; done
for i in $(seq 1 60); do c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:3210/ 2>/dev/null); [ "$c" = "200" ] && break; sleep 2; done
click_el() { agent-browser eval "(function(){var els=[].slice.call(document.querySelectorAll('button,input,div[role=button],a,[role=tab]'));for(var i=0;i<els.length;i++){var e=els[i];var hay=(e.getAttribute('aria-label')||'')+' '+(e.textContent||'');if(hay.indexOf('$1')>=0){e.click();return 'CLICKED';}}return 'NOTFOUND: $1';})()"; }
agent-browser set viewport 390 844
agent-browser open http://127.0.0.1:3210/ >/dev/null
sleep 8
agent-browser storage local clear >/dev/null
agent-browser reload >/dev/null
sleep 9
echo "=== PHASE 1: fresh guest — onboarding opens at SAWAL 1/2 ==="
agent-browser eval "var h=document.body.innerText.match(/Sawal \\d\\/\\d/); h ? h[0] : 'no step counter'"
agent-browser screenshot $OUT/01_step1.png
echo "--- four personas only?"
agent-browser eval "var t=document.body.innerText; (t.indexOf('School teacher hoon')>=0 ? 'teacher OK ' : 'teacher MISSING ') + (t.indexOf('Academy')>=0 ? 'academy OK ' : '') + (t.indexOf('Parent')>=0 ? 'parent OK ' : '') + (t.indexOf('Student hoon')>=0 ? 'student OK' : '') + (t.indexOf('Advocate')>=0 ? ' ADVOCATE STILL THERE!' : '') + (t.indexOf('Typist')>=0 ? ' TYPIST STILL THERE!' : '')"
echo "=== PHASE 2: pick teacher -> SAWAL 2/2 setup ==="
click_el "School teacher hoon"; sleep 2
agent-browser eval "var h=document.body.innerText.match(/Sawal \\d\\/\\d/); h ? h[0] : 'no counter'"
agent-browser eval "var t=document.body.innerText; (t.indexOf('English medium')>=0?'chips OK ':'') + (t.indexOf('School ka naam')>=0?'school input OK':'')"
agent-browser screenshot $OUT/02_step2.png
echo "--- Wapas visible on step 2?"
agent-browser eval "document.body.innerText.indexOf('Wapas')>=0 ? 'WAPAS OK' : 'NO WAPAS'"
echo "=== PHASE 3: fill setup -> done ==="
agent-browser eval "var i=document.querySelector('input[aria-label=\"School ka naam (optional)\"]'); if(!i){'NO INPUT'}else{var st=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set; st.call(i,'City Public School Sukkur'); i.dispatchEvent(new Event('input',{bubbles:true})); 'school typed'}"
click_el "English medium"; sleep 1
click_el "Ho gaya — paper banayen"; sleep 4
agent-browser screenshot $OUT/03_done.png
agent-browser eval "document.body.innerText.indexOf('Quill yaad rakhta hai')>=0 || document.body.innerText.indexOf('English')>=0 ? 'DONE SCREEN' : 'done?'"
echo "=== PHASE 4: Settings General — seeded from the ONE store ==="
sleep 4
click_el "Open chat history"; sleep 2
click_el "Mehmaan"; sleep 2
click_el "General"; sleep 2
agent-browser screenshot $OUT/04_general.png
agent-browser eval "var i=document.querySelector('#sd-prof-school'); i ? ('SCHOOL SEEDED: '+i.value) : 'no input'"
agent-browser eval "var b=[].slice.call(document.querySelectorAll('button')).some(function(x){return x.textContent.indexOf('Save Changes')>=0}) ? 'SAVE CHANGES BTN OK' : 'no save-changes button'"
echo "=== PHASE 5: change school + Save Changes -> Saved and synced ==="
agent-browser eval "var i=document.querySelector('#sd-prof-school'); if(!i){'NO INPUT'}else{var st=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set; st.call(i,'Sir Agha Khan Boys Secondary'); i.dispatchEvent(new Event('input',{bubbles:true})); 'edited'}"
click_el "Save changes"; sleep 3
agent-browser screenshot $OUT/05_saved.png
agent-browser eval "document.body.innerText.indexOf('Saved ✓')>=0 ? 'SAVED CHECKMARK VISIBLE' : 'no saved check'"
echo "--- backend truth (the ONE store):"
python3 - <<'PYEOF'
import sqlite3, json
con = sqlite3.connect('/home/z/repos/SonarDocs/backend/sonardocs.db')
rows = con.execute("SELECT profile FROM teacher_memory ORDER BY updated_at DESC LIMIT 3").fetchall()
best = None
for (pj,) in rows:
    p = json.loads(pj)
    if p.get('school_name'):
        best = p
print('BACKEND STORE:', json.dumps({k: best.get(k) for k in ('school_name','teacher_name','role','medium')} if best else {'note':'no row with school'}, ensure_ascii=False))
PYEOF
echo "=== PHASE 6: Yaad pane — full rows + Edit + Clear Old Memory ==="
click_el "Yaad"; sleep 2
agent-browser screenshot $OUT/06_yaad.png
agent-browser eval "var t=document.body.innerText; (t.indexOf('Sir Agha Khan Boys Secondary')>=0?'SCHOOL ROW FULL ':'') + (t.indexOf('Edit')>=0?'EDIT OK ':'') + (t.indexOf('Clear Old Memory')>=0?'CLEAR OK':'')"
echo "--- two-tap clear:"
click_el "Clear Old Memory"; sleep 1
click_el "Pakka? Sab yaad bhool jayega"; sleep 3
python3 - <<'PYEOF'
import sqlite3, json
con = sqlite3.connect('/home/z/repos/SonarDocs/backend/sonardocs.db')
rows = con.execute("SELECT profile FROM teacher_memory ORDER BY updated_at DESC LIMIT 3").fetchall()
emptied = all(not (json.loads(pj).get('school_name')) for pj, in rows) if rows else True
print('AFTER CLEAR: all mirror rows school-free =', emptied, '| rows checked =', len(rows))
PYEOF
agent-browser screenshot $OUT/07_cleared.png
echo "--- errors:"
agent-browser errors | head -4
echo "=== CHUNK A E2E DONE ==="
kill %1 %2 2>/dev/null
