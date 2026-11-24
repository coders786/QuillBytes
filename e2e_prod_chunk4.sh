#!/bin/bash
# Chunk 4 PROD E2E — real Gemini on sonar-docs.vercel.app, one shell session.
OUT=/tmp/e2e_prod
mkdir -p $OUT
click_el() { agent-browser eval "(function(){var els=[].slice.call(document.querySelectorAll('button,div[role=button],a,[role=tab]'));for(var i=0;i<els.length;i++){var e=els[i];var hay=(e.getAttribute('aria-label')||'')+' '+(e.textContent||'');if(hay.indexOf('$1')>=0){e.click();return 'CLICKED';}}return 'NOTFOUND: $1';})()"; }
agent-browser set viewport 390 844
agent-browser open https://sonar-docs.vercel.app/
sleep 10
agent-browser screenshot $OUT/01_home.png
echo "--- dismiss onboarding if up:"
click_el "Baad mein"; sleep 2
click_el "Baad mein"; sleep 2
echo "--- ask for a real test:"
agent-browser eval "var t=document.querySelector('#composer-input'); if(!t){'NO COMPOSER'}else{var st=Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value').set; st.call(t,'Make me a class 6 science test with mcqs and short questions'); t.dispatchEvent(new Event('input',{bubbles:true})); 'typed'}"
sleep 1
agent-browser eval "var b=[].slice.call(document.querySelectorAll('button')).find(function(x){return (x.getAttribute('aria-label')||'').indexOf('Send')>=0 || (x.textContent||'').trim()==='Send';}); b ? (b.click(),'SENT') : 'no send btn'"
echo "--- waiting for the document to land (real author engine)..."
for i in $(seq 1 60); do
  sleep 5
  R=$(agent-browser eval "document.body.innerText.indexOf('poora A4 view')>=0 || document.body.innerText.indexOf('A4')>=0 ? 'DOC SEEN' : 'waiting'" 2>/dev/null)
  [ "$R" = '"DOC SEEN"' ] && { echo "doc landed at t+$((i*5))s"; break; }
done
sleep 6
agent-browser screenshot $OUT/02_doc_landed.png
echo "--- open the doc pane:"
click_el "ka poora A4 view kholein"; sleep 4
agent-browser screenshot $OUT/03_pane.png
echo "--- Edit door -> PaperSheet -> card editor:"
click_el "Document edit kholen"; sleep 3
click_el "App editor kholen"; sleep 4
agent-browser screenshot $OUT/04_editor.png
agent-browser eval "document.querySelector('[role=tablist]') ? 'TABLIST OK' : 'NO TABLIST'"
agent-browser eval "document.querySelectorAll('[role=listitem]').length + ' cards from the REAL document'"
echo "--- REAL AI action on 1 card ([Asan lafz] via the real word-surgery engine):"
click_el "Q1"; sleep 1
click_el "Asan lafz mein badlein"
sleep 14
agent-browser screenshot $OUT/05_ai_done.png
agent-browser eval "var m=(document.body.innerText.match(/(line badli|Quill abhi jawab|badal raha)[^\\n]*/)||[''])[0]; m || 'no feedback'"
echo "--- Save (v2 on the real artifact):"
click_el "Sheet save karein"; sleep 12
agent-browser screenshot $OUT/06_saved.png
click_el "Paper preview band karein"; sleep 2
click_el "Document center mein kholein"; sleep 3
agent-browser eval "document.body.innerText.includes('v2') ? 'V2 LIVE IN PANE' : 'v2 badge missing'"
agent-browser screenshot $OUT/07_v2_pane.png
echo "--- errors:"
agent-browser errors | head -4
echo "=== PROD E2E DONE ==="
