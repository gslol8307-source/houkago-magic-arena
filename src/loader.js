/* Three.js をCDNから読み込み、失敗したら次のCDN、それでも駄目なら案内を表示する。
   Apps Script(HtmlService)でも通常のWebページでも同じ形で動く。 */
(function(){
  var CDNS=[
    'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js',
    'https://cdn.jsdelivr.net/npm/three@0.128.0/build/three.min.js',
    'https://unpkg.com/three@0.128.0/build/three.min.js'
  ];
  var started=false;
  function fail(){
    if(started)return;
    var el=document.getElementById('loadFail');
    if(el)el.classList.remove('hidden');
  }
  function tryLoad(i){
    if(i>=CDNS.length){ fail(); return; }
    var s=document.createElement('script');
    s.src=CDNS[i];
    s.onload=function(){
      if(window.THREE && !started){ started=true; startGame(); }
      else tryLoad(i+1);
    };
    s.onerror=function(){ tryLoad(i+1); };
    document.head.appendChild(s);
  }
  setTimeout(fail,20000);
  tryLoad(0);
})();
