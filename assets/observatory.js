/* V3 interaction layer. Reads the original renderer's already-computed live record;
   does not fetch data, change trades, alter the source calculation, or submit forms. */
(function(){
  "use strict";
  const $=id=>document.getElementById(id);
  // Art-only layered motion. No data or card transforms; no animation loops in JS.
  const visual=document.querySelector(".hero-visual"),sage=document.querySelector(".sage-character");
  const motion=matchMedia("(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)");
  if(visual&&sage){
    let frame=0,position=null;
    function reset(){if(frame)cancelAnimationFrame(frame);frame=0;position=null;sage.style.removeProperty("--sage-x");sage.style.removeProperty("--sage-y");}
    visual.addEventListener("pointermove",e=>{
      if(!motion.matches||e.pointerType==="touch")return;
      const rect=visual.getBoundingClientRect(),x=Math.max(-.5,Math.min(.5,(e.clientX-rect.left)/rect.width-.5)),y=Math.max(-.5,Math.min(.5,(e.clientY-rect.top)/rect.height-.5));
      position=[(x*12).toFixed(1)+"px",(y*7).toFixed(1)+"px"];
      if(!frame)frame=requestAnimationFrame(()=>{frame=0;if(position){sage.style.setProperty("--sage-x",position[0]);sage.style.setProperty("--sage-y",position[1]);}});
    },{passive:true});
    visual.addEventListener("pointerleave",reset);
    motion.addEventListener?.("change",e=>{if(!e.matches)reset();});
  }
  const railLinks=[...document.querySelectorAll(".rail-link")];
  function mark(active){railLinks.forEach(a=>{a.classList.toggle("current",a===active);if(a===active)a.setAttribute("aria-current","location");else a.removeAttribute("aria-current")});}
  railLinks.forEach(a=>a.addEventListener("click",()=>mark(a)));if(railLinks.length)mark(railLinks[0]);
  const currency=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",minimumFractionDigits:2,maximumFractionDigits:2});
  const fmt=n=>(Number(n)<0?"−":"+")+currency.format(Math.abs(Number(n)));
  const sign=n=>Number(n)<0?"minus":Number(n)>0?"plus":"flat";
  const month={Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11};
  const dayFmt=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
  const axisDate=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
  function timeOf(date){const p=String(date||"").trim().split(/\s+/);if(p.length!==3||!(p[1] in month))return null;const t=Date.UTC(+p[2],month[p[1]],+p[0]);return Number.isFinite(t)?t:null;}
  function keyOf(date){const t=timeOf(date);return t===null?null:new Date(t).toISOString().slice(0,10);}
  function text(id,v){const el=$(id);if(el)el.textContent=v;}
  function money(id,n){const el=$(id);if(!el)return;el.textContent=fmt(n);el.dataset.sign=sign(n);}
  function node(tag,cls,label){const x=document.createElement(tag);if(cls)x.className=cls;if(label!==undefined)x.textContent=label;return x;}
  function svg(tag,attrs={},label){const x=document.createElementNS("http://www.w3.org/2000/svg",tag);for(const [k,v] of Object.entries(attrs))x.setAttribute(k,String(v));if(label!==undefined)x.textContent=label;return x;}
  function clip(n,a,b){return Math.max(a,Math.min(b,n));}
  let view=null, views=[], active=0, selectedIndex=0, selectedDay=null, mode="selected",geometry=null;
  let comparison=null, compIndex=0, compFrame=null, compCursor=null, compDots=null;
  // Brief presentation-only feedback: render the exact new record first, then fade
  // its graph in. No numerical/path interpolation, layout transform, or extra fetch.
  const reducedMotion=matchMedia("(prefers-reduced-motion:reduce)");
  const feedback=new Map();
  function settleFeedback(el,frames,duration){
    if(!el)return;
    feedback.get(el)?.cancel();
    if(reducedMotion.matches||typeof el.animate!=="function")return;
    const animation=el.animate(frames,{duration,easing:"cubic-bezier(.2,.65,.35,1)"});
    feedback.set(el,animation);
    const clear=()=>{if(feedback.get(el)===animation)feedback.delete(el);};
    animation.onfinish=clear;animation.oncancel=clear;
  }
  function chartFeedback(){settleFeedback(mode==="compare"?$("compare-plot"):$("equity-plot"),[{opacity:.72},{opacity:1}],180);}
  reducedMotion.addEventListener?.("change",e=>{if(e.matches)feedback.forEach(animation=>animation.cancel());});

  const colors=["#e8b84f","#72b8f4","#c9a3f4","#67d7a7","#f795ae","#b5c37b"];
  const dashes=["","6 4","2 4","9 5","4 2 1 2","1 3"];
  const plot=$("equity-plot"), range=$("selected-range"), cp=$("compare-plot"), cr=$("compare-range"), calendar=$("wk-cal-grid"), tip=$("wk-cal-tip"), selector=$("wk-bystrat");

  // The crosshair is placed on the existing SVG path, not a separately computed price curve.
  function selectedCoords(){
    const d=$("eq-line").getAttribute("d")||"";
    return [...d.matchAll(/[ML]\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)].map(m=>[+m[1],+m[2]]);
  }
  function selectedPoint(i){
    const eq=view?.equity||[];
    if(!eq.length){text("point-index","—");text("point-date","No logged fills");text("point-cum","—");text("point-pnl","—");$("selected-cursor").setAttribute("hidden","");range.disabled=true;$("point-latest").disabled=true;return;}
    selectedIndex=clip(Math.round(i),0,eq.length-1);
    const point=eq[selectedIndex],coords=geometry?.coords||selectedCoords(),xy=coords[Math.min(selectedIndex,coords.length-1)];
    range.max=String(eq.length-1);range.value=String(selectedIndex);range.disabled=eq.length<=1;
    $("point-latest").disabled=eq.length<=1;
    text("point-index",selectedIndex+" / "+(eq.length-1));
    text("point-date",point.date||"Before first fill");
    money("point-cum",point.cum);
    if(point.date)money("point-pnl",point.pnl);else{text("point-pnl","—");delete $("point-pnl").dataset.sign;}
    range.setAttribute("aria-valuetext",(point.date||"Before first fill")+", cumulative "+fmt(point.cum));
    if(xy&&eq.length>1){
      $("selected-cursor").removeAttribute("hidden");
      $("selected-crosshair").setAttribute("x1",xy[0]);$("selected-crosshair").setAttribute("x2",xy[0]);$("selected-dot").setAttribute("cx",xy[0]);$("selected-dot").setAttribute("cy",xy[1]);
    }else $("selected-cursor").setAttribute("hidden","");
    const y=geometry?.zeroY??290;
    if(eq.length>1){$("selected-zero").removeAttribute("hidden");$("selected-zero").setAttribute("y1",y);$("selected-zero").setAttribute("y2",y);}else $("selected-zero").setAttribute("hidden","");
  }
  function pointAt(e){
    const eq=view?.equity||[];if(eq.length<2)return;
    const r=plot.getBoundingClientRect();if(r.width<=0)return;
    selectedPoint((e.clientX-r.left)/r.width*(eq.length-1));
  }
  plot.addEventListener("pointermove",e=>{if(e.pointerType==="mouse"||e.pointerType==="pen")pointAt(e);},{passive:true});
  plot.addEventListener("click",pointAt);range.addEventListener("input",()=>selectedPoint(+range.value));
  $("point-latest").addEventListener("click",()=>selectedPoint((view?.equity?.length||1)-1));
  function keyExplore(e,current,max,apply){let next=current;if(e.key==="ArrowLeft")next--;else if(e.key==="ArrowRight")next++;else if(e.key==="Home")next=0;else if(e.key==="End")next=max;else return;e.preventDefault();apply(clip(next,0,max));}
  plot.addEventListener("keydown",e=>keyExplore(e,selectedIndex,Math.max(0,(view?.equity?.length||1)-1),selectedPoint));

  // Time-aligned comparison consumes the FINAL existing cumulative point for each ET date.
  // We never add returns, interpolate fills, or normalize by size. Before a book's first
  // fill its recorded cumulative value is zero; days without new fills carry that value.
  function makeComparison(next){
    const series=next.slice(1).map((v,i)=>{
      const daily=new Map();
      for(const p of (v.equity||[])){const t=timeOf(p.date);if(t!==null)daily.set(t,Number(p.cum));}
      return {name:v.name,viewIndex:i+1,daily,visible:true,color:colors[i%colors.length],dash:dashes[i%dashes.length],points:[]};
    });
    const dates=[...new Set(series.flatMap(s=>[...s.daily.keys()]))].sort((a,b)=>a-b);
    if(dates.length)dates.unshift(dates[0]-86400000); // explicit baseline, one day before first recorded date.
    series.forEach(s=>{let current=0;s.points=dates.map(t=>{if(s.daily.has(t))current=s.daily.get(t);return current;});});
    return {series,dates};
  }
  function compactMoney(v){const a=Math.abs(v);const n=a>=1000?(a/1000).toFixed(a>=10000?0:1)+"k":Math.round(a).toString();return (v<0?"−":"")+"$"+n;}
  function buildLegend(){
    const host=$("compare-legend");host.replaceChildren();if(!comparison)return;
    comparison.series.forEach((s,i)=>{
      const b=node("button");b.type="button";b.dataset.series=String(i);b.setAttribute("aria-pressed",String(s.visible));b.classList.toggle("is-emphasis",active===s.viewIndex);
      b.title="Show or hide "+s.name+" (the original selected record is unaffected)";
      const row=node("span","legend-label"),key=node("i","legend-key");
      key.style.setProperty("--series-color",s.color);if(s.dash)key.style.borderTopStyle="dashed";
      row.append(key,node("span","",s.name));const val=node("strong","legend-value","—");b.append(row,val);
      b.addEventListener("click",()=>{if(s.visible&&comparison.series.filter(x=>x.visible).length===1)return;s.visible=!s.visible;b.setAttribute("aria-pressed",String(s.visible));drawComparison();});
      host.append(b);
    });
  }
  function drawComparison(){
    if(mode!=="compare"||!comparison)return;
    const graph=$("compare-svg");graph.replaceChildren();const {series,dates}=comparison;
    const w=Math.max(280,Math.round(cp.clientWidth||600)),h=284,x0=w<400?59:65,x1=w-14,y0=12,y1=h-28;
    graph.setAttribute("viewBox","0 0 "+w+" "+h);
    if(!dates.length){graph.append(svg("text",{x:w/2,y:h/2,"text-anchor":"middle",fill:"#a6adb7","font-size":13},"No logged fills to compare."));cr.disabled=true;$("compare-latest").disabled=true;$("compare-date").textContent="—";return;}
    let min=0,max=0;series.forEach(s=>s.points.forEach(v=>{min=Math.min(min,v);max=Math.max(max,v);}));if(max===min){min=-1;max=1;}
    const span=max-min;min-=span*.07;max+=span*.07;
    const x=t=>x0+(t-dates[0])/(dates[dates.length-1]-dates[0]||1)*(x1-x0),y=v=>y1-(v-min)/(max-min)*(y1-y0);
    compFrame={w,h,x0,x1,y0,y1,x,y};
    for(let i=0;i<=4;i++){const v=max-(max-min)*i/4,yy=y(v);graph.append(svg("line",{x1:x0,x2:x1,y1:yy,y2:yy,stroke:"#333943","stroke-width":1}),svg("text",{x:x0-7,y:yy+4,"text-anchor":"end",fill:"#adb5c0","font-size":10.5,"font-family":"JetBrains Mono,monospace"},compactMoney(v)));}
    if(min<0&&max>0)graph.append(svg("line",{x1:x0,x2:x1,y1:y(0),y2:y(0),stroke:"#a18e65","stroke-dasharray":"3 5","stroke-width":1}));
    const ticks=w<420?3:5;
    for(let i=0;i<ticks;i++){const k=Math.round(i*(dates.length-1)/(ticks-1)),t=dates[k];graph.append(svg("text",{x:x(t),y:h-7,"text-anchor":i===0?"start":i===ticks-1?"end":"middle",fill:"#a4aeb9","font-size":10,"font-family":"JetBrains Mono,monospace"},axisDate.format(t)));}
    // Step after day close, no invented intra-session fills.
    series.forEach((s,i)=>{if(!s.visible)return;let d="M"+x(dates[0])+" "+y(s.points[0]);for(let k=1;k<dates.length;k++)d+=" H"+x(dates[k])+" V"+y(s.points[k]);
      const line=svg("path",{d,fill:"none",stroke:s.color,"stroke-width":active===s.viewIndex?3.3:2.2,"stroke-linejoin":"round","stroke-linecap":"round","data-series":i,"data-last":String(s.points[s.points.length-1])});
      if(s.dash)line.setAttribute("stroke-dasharray",s.dash);graph.append(line);
    });
    compCursor=svg("line",{y1:y0,y2:y1,stroke:"#e6d2a5","stroke-width":1,"stroke-dasharray":"3 4"});graph.append(compCursor);
    compDots=svg("g");graph.append(compDots);
    cr.max=String(dates.length-1);cr.disabled=dates.length<2;$("compare-latest").disabled=dates.length<2;
    comparePoint(clip(compIndex,0,dates.length-1));
  }
  function comparePoint(i){
    if(!comparison?.dates.length||!compFrame||!compCursor)return;
    const {series,dates}=comparison;compIndex=clip(Math.round(i),0,dates.length-1);cr.value=String(compIndex);
    const t=dates[compIndex],xx=compFrame.x(t),label=compIndex===0?"Before first fill":dayFmt.format(t);
    text("compare-date",label);cr.setAttribute("aria-valuetext",label);
    compCursor.setAttribute("x1",xx);compCursor.setAttribute("x2",xx);compDots.replaceChildren();
    series.forEach((s,i)=>{let val=s.points[compIndex],b=$("compare-legend").querySelector('[data-series="'+i+'"]');if(b)b.querySelector(".legend-value").textContent=fmt(val);
      if(s.visible)compDots.append(svg("circle",{cx:xx,cy:compFrame.y(val),r:4,fill:s.color,stroke:"#101318","stroke-width":1.5}));});
  }
  function compareAt(e){if(!comparison?.dates.length||!compFrame)return;const {dates}=comparison,r=cp.getBoundingClientRect(),p=clip((e.clientX-r.left-compFrame.x0)/(compFrame.x1-compFrame.x0),0,1),target=dates[0]+p*(dates[dates.length-1]-dates[0]);let best=0;for(let i=1;i<dates.length;i++)if(Math.abs(dates[i]-target)<Math.abs(dates[best]-target))best=i;comparePoint(best);}
  cp.addEventListener("pointermove",e=>{if(e.pointerType==="mouse"||e.pointerType==="pen")compareAt(e);},{passive:true});cp.addEventListener("click",compareAt);
  cp.addEventListener("keydown",e=>keyExplore(e,compIndex,Math.max(0,(comparison?.dates.length||1)-1),comparePoint));
  cr.addEventListener("input",()=>comparePoint(+cr.value));$("compare-latest").addEventListener("click",()=>comparePoint((comparison?.dates.length||1)-1));
  function chooseMode(which){
    const previous=mode;
    if(which==="compare"&&(!comparison||comparison.series.length<2))which="selected";
    mode=which;$("selected-pane").hidden=which!=="selected";$("compare-pane").hidden=which!=="compare";
    $("eq-range").hidden=which==="compare";$("compare-span").hidden=which!=="compare";
    const dates=comparison?.dates||[];
    text("compare-span",dates.length>1?dayFmt.format(dates[1])+" — "+dayFmt.format(dates[dates.length-1])+" · all books":"No logged dates");
    text("chart-instruction",which==="compare"?"Explore common dates":"Explore any recorded point");
    $("selected-mode").setAttribute("aria-pressed",String(which==="selected"));$("compare-mode").setAttribute("aria-pressed",String(which==="compare"));
    if(which==="compare"){buildLegend();drawComparison();}else selectedPoint(selectedIndex);
    if(previous!==mode)chartFeedback();
  }
  $("selected-mode").addEventListener("click",()=>chooseMode("selected"));$("compare-mode").addEventListener("click",()=>chooseMode("compare"));
  // Public primary CTA opens the actual comparison mode, not a signup or simulated action.
  $("hero-compare")?.addEventListener("click",()=>chooseMode(views.length>=3?"compare":"selected"));
  new ResizeObserver(()=>{if(mode==="compare")drawComparison();}).observe(cp);

  // The financial renderer replaces strategy buttons after selection; preserve
  // keyboard focus on the exact replacement without stealing touch/pointer focus.
  selector.addEventListener("click",e=>{
    const button=e.target.closest(".wk-bystrat-card");
    if(!button||button.getAttribute("aria-pressed")==="true")return;
    const index=button.dataset.idx,keyboard=e.detail===0&&document.activeElement===button;
    requestAnimationFrame(()=>{
      const current=selector.querySelector('.wk-bystrat-card[data-idx="'+index+'"]');
      if(!current||Number(index)!==active)return;
      syncAccessibility();
      if(keyboard)current.focus({preventScroll:true});
      settleFeedback(current,[{boxShadow:"inset 0 0 0 1px #e8b23a, 0 0 12px #d4a34330"},{boxShadow:"inset 0 0 13px #d4a3430b"}],220);
    });
  },true);
  // Optional hover context from the rendered ledger itself. No new trade fields,
  // computations, extra tab stops, or custom overlay that might intercept scrolling.
  function syncLedgerTooltips(){
    $("wk-trades").querySelectorAll("tr").forEach(row=>{
      const cells=[...row.cells];
      if(cells.length!==9)return;
      row.title=cells[0].textContent+" ET · "+cells[1].textContent+" · "+cells[2].textContent+" · "+cells[8].textContent+" realized P&L";
    });
  }
  // A persistent local session inspector complements the original hover breakout without
  // changing calendar calculations or applying any extra filter to the full ledger.
  function dayRows(k){return (view?.tradeRows||[]).filter(r=>keyOf(r.t.date)===k).slice().reverse();}
  function clearDay(){selectedDay=null;text("day-label","Select a trading day");text("day-detail","See the actual fills behind any green or red calendar cell.");$("day-rows").replaceChildren();$("day-clear").hidden=true;$("day-back").hidden=true;calendar.querySelectorAll("[data-cal-day]").forEach(c=>c.setAttribute("aria-pressed","false"));}
  function inspectDay(k){
    const rows=dayRows(k);if(!rows.length){clearDay();return;}
    selectedDay=k;text("day-label",dayFmt.format(Date.parse(k+"T00:00:00Z")));text("day-detail",view.name+" · "+rows.length+" logged fill"+(rows.length===1?"":"s")+" · ET");
    const host=$("day-rows");host.replaceChildren();const total=node("div","day-total"),net=node("strong","","");net.id="day-net";net.textContent=fmt(rows.reduce((sum,r)=>sum+Number(r.t.pnl),0));net.dataset.sign=sign(rows.reduce((sum,r)=>sum+Number(r.t.pnl),0));total.append(node("span","","Session net"),net);host.append(total);
    rows.forEach(r=>{const row=node("div","day-row");const t=r.t,v=node("strong","day-value",fmt(t.pnl));v.dataset.sign=sign(t.pnl);row.append(node("span","",String(t.time||"").slice(0,5)),node("span","day-name",r.strategy+" · "+r.symbol),node("span","",String(t.side)+" ×"+t.contracts),v);host.append(row);});
    $("day-clear").hidden=false;$("day-back").hidden=false;calendar.querySelectorAll("[data-cal-day]").forEach(c=>c.setAttribute("aria-pressed",String(c.dataset.calDay===k)));
  }
  $("day-clear").addEventListener("click",clearDay);
  $("day-back").addEventListener("click",()=>{const c=selectedDay&&calendar.querySelector('[data-cal-day="'+selectedDay+'"]');if(c){c.scrollIntoView({block:"center",behavior:matchMedia("(prefers-reduced-motion:reduce)").matches?"auto":"smooth"});c.focus({preventScroll:true});}});
  function syncAccessibility(){
    document.querySelectorAll("#wk-cal-grid [data-cal-day]").forEach(c=>{
      c.tabIndex=0;c.setAttribute("role","button");c.setAttribute("aria-label",c.getAttribute("data-cal-day")+" "+c.innerText.replace(/\s+/g," ")+", inspect actual fills");c.setAttribute("aria-controls","day-inspector");c.setAttribute("aria-pressed",String(c.dataset.calDay===selectedDay));
    });
    document.querySelectorAll(".wk-bystrat-card").forEach(b=>b.setAttribute("aria-pressed",b.style.borderColor==="rgb(232, 178, 58)"?"true":"false"));
    if(selectedDay&&!calendar.querySelector('[data-cal-day="'+selectedDay+'"]'))clearDay();
  }
  [calendar,selector].forEach(el=>new MutationObserver(syncAccessibility).observe(el,{childList:true,subtree:true}));
  function target(e){return e.target.closest("[data-cal-day]");}
  calendar.addEventListener("focusin",e=>{const c=target(e);if(c&&c.onmouseenter)c.onmouseenter();});
  calendar.addEventListener("focusout",e=>{const c=target(e);if(c&&c.onmouseleave)c.onmouseleave();});
  calendar.addEventListener("click",e=>{const c=target(e);if(c){inspectDay(c.dataset.calDay);tip.style.display="none";if(e.pointerType==="touch"&&matchMedia("(max-width:580px)").matches)$("day-inspector").scrollIntoView({block:"nearest",behavior:matchMedia("(prefers-reduced-motion:reduce)").matches?"auto":"smooth"});}});
  calendar.addEventListener("keydown",e=>{const c=target(e);if(!c)return;if(e.key==="Enter"||e.key===" "){e.preventDefault();inspectDay(c.dataset.calDay);tip.style.display="none";}else if(e.key==="Escape"){clearDay();if(c.onmouseleave)c.onmouseleave();}});
  document.addEventListener("pointerdown",e=>{if(!calendar.contains(e.target))tip.style.display="none";});

  document.addEventListener("wukong:record",e=>{
    const next=e.detail,changed=view!==next.view,booksChanged=views!==next.views;
    const hadView=!!view;
    view=next.view;views=next.views;active=next.active;
    let min=0,max=0;(view.equity||[]).forEach(p=>{min=Math.min(min,p.cum);max=Math.max(max,p.cum);});
    geometry={coords:selectedCoords(),zeroY:290-(0-min)/((max-min)||1)*276};
    const scope=document.querySelector(".scope-label");scope.textContent=view.name+" · realized results";
    const portfolio=views[0]?.stats;
    if(portfolio){
      text("hero-range",portfolio.firstDate&&portfolio.lastDate?portfolio.firstDate+" – "+portfolio.lastDate:"No logged fills");
      text("hero-data-status",$("snapshot-at")?.textContent||$("last-sync")?.textContent||"Snapshot available");
    }
    text("hero-compare-label",views.length>=3?"Compare strategies":"Explore equity");
    if(booksChanged){comparison=makeComparison(views);compIndex=Math.max(0,comparison.dates.length-1);}
    $("compare-mode").hidden=views.length<3;if(views.length<3&&mode==="compare")chooseMode("selected");
    if(changed)selectedIndex=Math.max(0,(view.equity||[]).length-1);
    if(mode==="compare"){buildLegend();drawComparison();}
    selectedPoint(selectedIndex);
    if(selectedDay){if(dayRows(selectedDay).length)inspectDay(selectedDay);else clearDay();}
    syncAccessibility();syncLedgerTooltips();
    if(hadView&&changed)chartFeedback();
  });
  syncAccessibility();
  // A failed data request is not a positive signal; render the original failure status beside hero metrics.
  const status=$("last-sync");
  if(status)new MutationObserver(()=>{if(!view)text("hero-data-status",status.textContent);}).observe(status,{childList:true,subtree:true});
})();
