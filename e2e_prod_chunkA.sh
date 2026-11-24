#!/bin/bash
# Chunk A PROD smoke — fresh profile on sonar-docs.vercel.app.
OUT=/tmp/e2e_prod_a
mkdir -p $OUT
click_el() { agent-browser eval "(function(){var els=[].slice.call(document.querySelectorAll('button,div[role=button],a,[role=tab]'));for(var i=0;i<els.length;i++){var e=els[i];var hay=(e.getAttribute('aria-label')||'')+' '+(e.textContent||'');if(hay.indexOf('$1')>=0){e.click();return 'CLICKED';}}return 'NOTFOUND: $1';})()"; }
agent-browser set viewport 390 844
agent-browser open https://sonar-docs.vercel.app/ >/dev/null
sleep 10
agent-browser storage local clear >/dev/null
agent-browser reload >/dev/null
sleep 10
echo "=== fresh guest: the wizard opens at SAWAL 1/2 ==="
agent-browser screenshot $OUT/01_prod_step1.png
agent-browser eval "var t=document.body.innerText; (t.match(/SAWAL \d\/\d/i)||['none'])[0] + ' | ' + (t.indexOf('School teacher hoon')>=0?'4-personas OK':'missing') + (t.indexOf('Advocate')>=0?' ADVOCATE STILL THERE!':'') + (t.indexOf('Abhi paper banayen')>=0?' | prominent skip OK':'')"
echo "=== who -> setup 2/2 -> done ==="
click_el "School teacher hoon"; sleep 2
agent-browser eval "var t=document.body.innerText; (t.match(/SAWAL \d\/\d/i)||['none'])[0] + ' | ' + (t.indexOf('Wapas')>=0?'Wapas OK':'') + (t.indexOf('English medium')>=0?'chips OK':'')"
click_el "Urdu medium"; sleep 1
click_el "Ho gaya — paper banayen"; sleep 5
echo "=== settings: General seeds from the store, save syncs ==="
click_el "Open chat history"; sleep 2
click_el "Mehmaan"; sleep 2
click_el "General"; sleep 2
agent-browser screenshot $OUT/02_prod_general.png
echo "--- school input carries the onboarding answer?"
agent-browser eval "var i=document.querySelector('#sd-prof-school'); i && i.value ? 'SEEDED: '+i.value : 'not seeded'"
echo "=== Yaad pane full rows ==="
click_el "Yaad"; sleep 2
agent-browser screenshot $OUT/03_prod_yaad.png
agent-browser eval "var t=document.body.innerText; (t.indexOf('School Teacher')>=0||t.indexOf('Teacher')>=0?'ROLE ROW ':'') + (t.indexOf('Urdu')>=0?'MEDIUM ROW ':'') + (t.indexOf('Edit')>=0?'EDIT ':'') + (t.indexOf('Clear Old Memory')>=0?'CLEAR':'')"
echo "--- errors:"
agent-browser errors | head -4
echo "=== PROD CHUNK A SMOKE DONE ==="
