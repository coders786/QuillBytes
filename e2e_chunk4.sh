#!/bin/bash
# Chunk 4 E2E v5 — same-origin proxy (no CORS) + guest-id-bound fixture.
OUT=/tmp/e2e
mkdir -p $OUT
echo "=== PHASE 1: servers ==="
cd /home/z/repos/SonarDocs/backend
./.venv/bin/python mock_engine_run.py > /tmp/e2e_mock.log 2>&1 &
MOCK=$!
cd ../frontend
BACKEND_ORIGIN=http://127.0.0.1:8111 ./node_modules/.bin/next dev -p 3210 > /tmp/e2e_fe.log 2>&1 &
FE=$!
for i in $(seq 1 30); do
  c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 http://127.0.0.1:8000/api/health 2>/dev/null)
  [ "$c" = "200" ] && { echo "mock(8000) healthy t+$((i*2))s"; break; }
  sleep 2
done
for i in $(seq 1 60); do
  c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:3210/ 2>/dev/null)
  [ "$c" = "200" ] && { echo "frontend healthy t+$((i*2))s"; break; }
  sleep 2
done

click_el() {
  agent-browser eval "(function(){var els=[].slice.call(document.querySelectorAll('button,div[role=button],a,[role=tab]'));for(var i=0;i<els.length;i++){var e=els[i];var hay=(e.getAttribute('aria-label')||'')+' '+(e.textContent||'');if(hay.indexOf('$1')>=0){e.click();return 'CLICKED: $1';}}return 'NOTFOUND: $1';})()"
}

echo "=== PHASE 2: open app + bind fixture to this browser's guest id ==="
agent-browser set viewport 390 844
agent-browser open http://127.0.0.1:3210/
sleep 8
GID=$(agent-browser eval "localStorage.getItem('sd_guest_id')" | tr -d '"')
echo "guest id: $GID"
python3 - <<EOF
import sqlite3
con = sqlite3.connect('/home/z/repos/SonarDocs/backend/sonardocs.db')
con.execute("UPDATE compose_sessions SET institution_id=? WHERE title='Class 6 Science Test'", ("$GID",))
con.commit()
print("bound rows:", con.execute("SELECT count(*) FROM compose_sessions WHERE institution_id=?", ("$GID",)).fetchone()[0])
EOF
agent-browser reload
sleep 6

click_el "Baad mein"; sleep 2
agent-browser eval "document.body.innerText.includes('Aap kaun hain') ? 'ONBOARDING STILL UP' : 'onboarding dismissed'"

echo "=== PHASE 3: drawer -> chat row ==="
click_el "Open chat history"; sleep 4
click_el "Class 6 Science Test"; sleep 7
agent-browser screenshot $OUT/60_after_row.png
agent-browser eval "document.body.innerText.includes('Class 6 Science Test') ? 'CHAT LOADED' : 'chat missing'"

echo "=== PHASE 4: open the doc (PaperSheet) ==="
click_el "ka poora A4 view kholein"; sleep 4
click_el "Document kholein — poora A4 view"; sleep 4
agent-browser screenshot $OUT/61_papersheet.png
agent-browser eval "document.body.innerText.includes('Edit karein') || document.body.innerText.includes('App editor') ? 'PAPERSHEET OPEN' : 'papersheet?'"

echo "=== PHASE 5: pane Edit -> PaperSheet -> card editor ==="
click_el "Document edit kholen"; sleep 3
click_el "App editor kholen"; sleep 4
agent-browser screenshot $OUT/62_card_editor.png
agent-browser eval "document.querySelector('[role=tablist]') ? 'TABLIST OK' : 'NO TABLIST'"
agent-browser eval "document.querySelectorAll('[role=listitem]').length + ' cards'"
agent-browser eval "document.body.innerText.includes('Sawal cards') && document.body.innerText.includes('Seedha likhein') ? 'TABS OK' : 'TABS MISSING'"
agent-browser eval "document.body.innerText.includes('Page 2') ? 'PAGE DIVIDERS OK' : 'no page divider'"
agent-browser eval "document.body.innerText.includes('Delete') && document.body.innerText.includes('Wapas') ? 'ACTION BARS OK' : 'action bars missing'"

echo "=== PHASE 6: multi-select 3 cards + Delete + Wapas ==="
click_el "Q1. The basic unit of life is"; sleep 1
click_el "Q2. Which gas do plants absorb"; sleep 1
click_el "Q3. The process by which water changes"; sleep 1
agent-browser screenshot $OUT/63_multiselect.png
agent-browser eval "document.querySelectorAll('[aria-pressed=true]').length + ' selected'"
click_el "Chuni hui lines hatayen"; sleep 1
agent-browser screenshot $OUT/64_deleted.png
agent-browser eval "document.querySelectorAll('[role=listitem]').length + ' cards after delete'"
click_el "Wapas"; sleep 1
agent-browser eval "document.querySelectorAll('[role=listitem]').length + ' cards after wapas'"
agent-browser screenshot $OUT/65_wapas.png

echo "=== PHASE 7: Poora section sweep ==="
click_el "Section A — Multiple Choice"; sleep 1
click_el "Poora section chunein"; sleep 1
agent-browser eval "document.querySelectorAll('[aria-pressed=true]').length + ' selected (section sweep)'"
agent-browser screenshot $OUT/66_section.png
click_el "Selection clear karein"; sleep 1

echo "=== PHASE 8: Edit Text on a single card ==="
click_el "Q4. Define photosynthesis"; sleep 1
click_el "Text badlein"; sleep 1
agent-browser eval "document.querySelectorAll('[role=listitem] textarea').length + ' editor textarea(s)'"
agent-browser eval "var t=document.querySelector('[role=listitem] textarea'); if(!t){'NO TA'}else{var st=Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value').set; st.call(t,'Q4. Define photosynthesis and write its word equation clearly. (4 marks)'); t.dispatchEvent(new Event('input',{bubbles:true})); 'typed'}"
sleep 1
click_el "Text theek karein"; sleep 1
agent-browser eval "document.body.innerText.includes('word equation clearly') ? 'EDIT LANDED' : 'EDIT MISSING'"
agent-browser screenshot $OUT/67_edited.png

echo "=== PHASE 9: Nayi Line (add) ==="
click_el "Nayi line add karein"; sleep 1
agent-browser eval "document.querySelectorAll('[role=listitem] textarea').length + ' add textarea(s)'"
agent-browser eval "var t=document.querySelector('[role=listitem] textarea'); if(!t){'NO TA'}else{var st=Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value').set; st.call(t,'Q13b. What is the boiling point of water? (2 marks)'); t.dispatchEvent(new Event('input',{bubbles:true})); 'typed'}"
click_el "Text theek karein"; sleep 1
agent-browser eval "document.body.innerText.includes('boiling point') ? 'ADD LANDED' : 'ADD MISSING'"
agent-browser screenshot $OUT/68_added.png

echo "=== PHASE 10: overflow guard ==="
sleep 4
agent-browser eval "document.body.innerText.includes('lamba ho gaya') ? 'OVERFLOW WARN SHOWN' : 'no overflow warn'"
agent-browser screenshot $OUT/69_overflow.png
echo "--- reflow probe (deterministic page-fitter vs an overflowing doc):"
agent-browser eval "var h='<!DOCTYPE html><html><head><style>@page{size:A4;margin:0}.page{width:210mm;height:297mm;padding:14mm;overflow:hidden;page-break-after:always}p{font-size:12pt}</style></head><body><div class=page>' + Array.from({length:70},function(_,i){return '<p>Line '+i+' the quick brown fox jumps over the lazy dog again and again until overflow happens surely today</p>'}).join('') + '</div></body></html>'; window.__QUILL_REFLOW_TEST__(h).then(function(r){window.__REFLOW_RESULT__=r.moved+' moved, stillOver='+JSON.stringify(r.stillOver)}); 'probe started'"
sleep 14
agent-browser eval "window.__REFLOW_RESULT__ || 'reflow not done in 14s'"

echo "=== PHASE 11: AI chip honest error (no engine key) ==="
click_el "Q5. Name the three states of matter"; sleep 1
click_el "Asan lafz mein badlein"; sleep 8
agent-browser screenshot $OUT/70_ai_result.png
agent-browser eval "var m=(document.body.innerText.match(/(Quill abhi jawab|jawab nahi|AI ne khaali|line badli|badal raha)[^\\n]*/)||[''])[0]; m || 'no ai feedback'"

echo "=== PHASE 12: Save (reflow + v3) ==="
click_el "Sheet save karein"; sleep 12
agent-browser screenshot $OUT/71_saved.png
python3 - <<'PYEOF'
import sqlite3, json
con = sqlite3.connect('/home/z/repos/SonarDocs/backend/sonardocs.db')
rows = con.execute("SELECT document_json, updated_at FROM compose_sessions WHERE title='Class 6 Science Test' ORDER BY updated_at DESC LIMIT 1").fetchall()
if not rows:
    print('SAVE CHECK: session row missing!')
else:
    doc = json.loads(rows[0][0])
    vs = doc.get('versions') or []
    print('SAVE CHECK: current =', doc.get('current'), '| versions =', [v.get('v') for v in vs], '| last note =', (vs[-1].get('note') if vs else None), '| updated_at =', rows[0][1])
    last = vs[-1]['html'] if vs else ''
    print('last version has edit:', 'word equation clearly' in last, '| has add:', 'boiling point' in last)
    print('pages in saved html:', last.count('class="page"'))
PYEOF

echo "=== PHASE 13: pin mode + toast position ==="
click_el "App editor band karein"; sleep 2
click_el "Paper preview band karein"; sleep 2
click_el "Document center mein kholein"; sleep 3
agent-browser screenshot $OUT/72_docpane.png
click_el "Document par jagah mark karein"; sleep 2
agent-browser eval "document.querySelector('div[role=application]') ? 'SHIELD PRESENT' : 'no shield'"
for i in 1 2 3 4 5 6 7; do
  agent-browser eval "var s=document.querySelector('div[role=application]'); if(s){s.click(); 'tap'}else{'no shield'}" >/dev/null
  sleep 0.6
done
sleep 2
agent-browser screenshot $OUT/73_pintoast.png
agent-browser eval "var t=[...document.querySelectorAll('div[role=status]')].find(function(d){return (d.className||'').indexOf('fixed')>=0}); t ? ('TOAST top='+Math.round(t.getBoundingClientRect().top)+' bottom='+Math.round(t.getBoundingClientRect().bottom)+' vh='+window.innerHeight) : 'NO TOAST FOUND'"
agent-browser eval "var b=document.querySelector('button[aria-label=\"Marking mukammal\"]'); b ? ('DONE top='+Math.round(b.getBoundingClientRect().top)+' bottom='+Math.round(b.getBoundingClientRect().bottom)) : 'no done btn'"
agent-browser errors | head -4
echo "=== ALL PHASES DONE ==="
kill $MOCK $FE 2>/dev/null
echo "servers stopped"
