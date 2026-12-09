(() => {
"use strict";

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
if (!$(".studio")) return;
const en = document.documentElement.lang === "en";
const l = (zh, english) => en ? english : zh;
let mode='topology',counter=0;
const reduce=matchMedia('(prefers-reduced-motion: reduce)');
const sampleID=i=>'device-0'+(i+1);
const sampleTopic=i=>'demo/'+sampleID(i)+'/status';
const genericIcon='M2 3h16v13H2zM5 7h3m-3 4h4m5 0h1';
const devices=[0,1,2].map(i=>[sampleID(i),'',genericIcon]);
const subscribers=[
 ['MQTT Pilot',l('订阅 demo/#','demo/#'),'M1 3h18v12H1zM6 18h8M6 9l2 2 5-5'],
 [l('订阅端','Subscriber'),l('订阅 demo/+/status','demo/+/status'),'M2 3h16v14H2zM5 13l3-3 3 1 4-5']
];
const topics=devices.map((_,i)=>sampleTopic(i));
const simSeconds=11;
function simulation(t){
 const sent=i=>Math.max(0,Math.floor((t-i)/3));
 const publish=i=>t>=3+i&&(t-i)%3===0;
 const cards=devices.map(([id],i)=>
 '<article class="sim-card'+(publish(i)?' sending':'')+'" data-sim-device="'+id+'"><div class="sim-card-title"><span class="sim-indicator"></span><strong><code>'+id+'</code></strong></div><small>'+(t<i?l('等待启动','Starting soon'):l('已发送 '+sent(i)+' 条',sent(i)+' sent'))+'</small></article>').join('');
 const request=t>=4;
 const replied=t>=5;
 return '<div class="sim-view" data-sim-second="'+t+'"><section class="sim-group" aria-label="'+l('设备模拟：定时发送','Device simulation: scheduled publishing')+'"><header class="sim-head"><strong>'+l('设备模拟','Device simulation')+'</strong><span>'+l('3 台 · 每 3 秒发送一次','3 devices · Publish every 3 s')+'</span></header><div class="sim-devices">'+cards+'</div><div class="sim-note">'+l('统一设置发送间隔、主题和报文模板，分批启动。','Shared interval and templates. Staggered start.')+'</div></section><section class="sim-group rule-group" aria-label="'+l('自动回复规则','Auto-reply rule')+'"><header class="sim-head"><strong>'+l('自动回复','Auto-reply')+'</strong><span>'+l('按主题匹配 · 示例规则','Example topic rule')+'</span></header><div class="rule-steps"><div class="rule-step'+(request?' rule-hit':'')+'"><span>'+l('收到请求','Request topic')+'</span><code>demo/request</code></div><span class="rule-link" aria-hidden="true"></span><div class="rule-step'+(replied?' rule-hit rule-replied':'')+'"><span>'+l('发送回复','Reply topic')+'</span><code>demo/reply</code></div></div><div class="sim-note">'+(replied?l('已发送示例回复：','Reply sent: ')+'<code>{"ok":true}</code>':request?l('收到 <code>demo/request</code>，匹配规则','Rule matched <code>demo/request</code>.'):l('收到匹配的消息才回复，不按固定间隔发送。','A matching request triggers the reply, not a timer.'))+'</div></section></div>';
}
function graphNode(x,y,w,h,[label,sub,icon],i,out){
 const color=out?'#d6f88b':'#8ff9bf';
 return '<g class="map-node" data-kind="'+(out?'subscriber':'device')+'" transform="translate('+x+' '+y+')"><g class="node-pulse" style="--offset:'+(-i*.62)+'s;--signal:'+color+'"><rect class="map-shell" width="'+w+'" height="'+h+'" rx="10" fill="url(#node-fill)" stroke="#588570" stroke-opacity=".65"/><path d="'+icon+'" transform="translate(10 '+(h/2-10)+')" fill="none" stroke="'+color+'" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/><text class="map-label" x="37" y="'+(sub?h/2-1:h/2+5)+'">'+label+'</text>'+(sub?'<text class="map-sub" x="37" y="'+(h/2+12)+'">'+sub+'</text>':'')+'<circle cx="'+(w-10)+'" cy="9" r="2.4" fill="'+color+'"/></g></g>';
}
function connection(path,i,out){
 const bright=out?'#dafa8b':'#71ffc0';
 const duration=(3.3+(i%3)*.73).toFixed(2),delay=(-.5-i*.59).toFixed(2);
 return '<g class="map-route"><path d="'+path+'" class="route-base" stroke="'+bright+'"/><path d="'+path+'" class="route-glow" stroke="'+bright+'" style="--offset:'+delay+'s"/><g class="stream-packet" style="color:'+bright+'"><circle r="3" fill="currentColor"><animateMotion path="'+path+'" begin="'+delay+'s" dur="'+duration+'s" repeatCount="indefinite"/></circle></g></g>';
}
function diagram(){
 const inY=[85,185,285], outY=[125,245];
 const inbound=devices.map((_,i)=>connection('M158 '+inY[i]+' C 221 '+inY[i]+', 216 '+(165+i*30)+', 289 '+(165+i*30),i,false)).join('');
 const outbound=subscribers.map((_,i)=>connection('M391 '+(178+i*33)+' C 466 '+(178+i*33)+', 465 '+outY[i]+', 519 '+outY[i],i,true)).join('');
 const senders=devices.map((d,i)=>graphNode(18,inY[i]-21,140,42,d,i,false)).join('');
 const receivers=subscribers.map((d,i)=>graphNode(519,outY[i]-26,143,52,d,i,true)).join('');
 return '<svg class="scene-shell network-map" data-phase="'+mode+'" viewBox="0 0 680 369" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><defs><pattern id="graph-grid" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M22 0H0V22" fill="none" stroke="#8de6b2" stroke-opacity=".10"/></pattern><radialGradient id="graph-halo"><stop stop-color="#2aad74" stop-opacity=".46"/><stop offset="1" stop-color="#2aad74" stop-opacity="0"/></radialGradient><linearGradient id="node-fill" x2="1" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="#18392a"/><stop offset="1" stop-color="#0c231a"/></linearGradient><linearGradient id="broker-fill" x2="0" y2="1"><stop stop-color="#265d42"/><stop offset="1" stop-color="#102c20"/></linearGradient></defs><rect x="2" y="6" width="676" height="353" rx="22" fill="url(#graph-grid)"/><circle cx="340" cy="195" r="145" fill="url(#graph-halo)"/><g class="radar-rings" fill="none" stroke="#8dfec2"><circle cx="340" cy="195" r="71" opacity=".22"/><circle cx="340" cy="195" r="102" opacity=".16" stroke-dasharray="3 5"/><circle cx="340" cy="195" r="124" opacity=".12"/><circle class="broker-wave" cx="340" cy="195" r="58" opacity=".3"/></g><g class="orbit" fill="#c2ffdd"><circle cx="340" cy="93" r="2.6"/><circle cx="340" cy="297" r="1.8"/></g><g class="map-head"><text x="18" y="25">'+l('发布端 · 3 台设备','PUBLISHERS / 3')+'</text><text x="519" y="25">'+l('订阅端 · 2 个客户端','SUBSCRIBERS / 2')+'</text></g>'+inbound+outbound+senders+receivers+'<g class="broker-core"><path d="M310 142h60l21 21v64l-21 21h-60l-21-21v-64z" fill="url(#broker-fill)" stroke="#8ff9bf" stroke-opacity=".76" stroke-width="1.5"/><path d="m340 156 15 8-15 8-15-8zm-15 15 15 8 15-8m-30 15 15 8 15-8" fill="none" stroke="#b3ffcc" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><text x="340" y="212" class="broker-name" text-anchor="middle">MQTT Broker</text><text x="340" y="229" class="map-sub" text-anchor="middle">'+l('按主题分发','Routes by topic')+'</text></g><text class="map-foot" x="340" y="347" text-anchor="middle">'+l('发布 / 转发 / 接收','PUBLISH / ROUTE / RECEIVE')+'</text></svg>';
}
function sampleMessage(seq) {
  const channel = (seq - 1) % topics.length;
  return {
    topic: topics[channel],
    q: channel % 2 ? 'QoS 0' : 'QoS 1',
    type: 'PUBLISH',
    payload: JSON.stringify({ online: true, seq, uptime_s: 420 + seq * 3 }),
  };
}
function messageRows() {
  return '<div class="activity-feed">'+feed.map((m,i)=>
    '<article class="row" style="--i:'+i+'"><strong>'+m.type+'</strong><span>'+m.topic+
    '</span><span>'+m.q+'</span><div class="message-payload"><span>'+l('载荷','Payload')+
    '</span><code>'+m.payload+'</code></div></article>'
  ).join('')+'</div>';
}
let feed=[3,2,1].map(sampleMessage);
const phases=['topology','stream','sim'];
const scene=$('#scene'),studio=$('.studio');
let timer=0,tick=0,inView=false;
const phaseSeconds=[5,5,simSeconds];
function render(){
  scene.innerHTML=mode==='sim'?simulation(tick):mode==='stream'?messageRows():diagram();
  if(reduce.matches||!inView||document.hidden)scene.querySelector('svg')?.pauseAnimations?.();
}
function playPhase(index){
  mode=phases[index];
  studio.dataset.phase=mode;
  $$('.phase').forEach(c=>c.classList.toggle('active',c.dataset.phase===mode));
  $('#stageStatus').textContent=reduce.matches?l('模拟演示','Static demo'):l('自动演示 · 0','Auto demo · 0')+(index+1)+'/03';
  if(!reduce.matches){const bar=$('#phaseFill');bar.getAnimations().forEach(animation=>animation.cancel());bar.animate([{transform:'scaleX(0)'},{transform:'scaleX(1)'}],{duration:phaseSeconds[index]*1000,fill:'forwards'});}
  if(mode==='topology'){$('#trace').textContent=topics[0];$('#count').textContent=reduce.matches?l('模拟数据','Simulated'):l(counter+' 条模拟消息',counter+' demo '+(counter===1?'message':'messages'));}
  if(mode==='sim'){$('#trace').textContent=l('定时发送 · 自动回复','Scheduled publish · Auto-reply');$('#count').textContent=l('模拟数据','Simulated');}
  render();
}
function step(){
  tick++;
  if(tick>=phaseSeconds[phases.indexOf(mode)]){
    tick=0;
    playPhase((phases.indexOf(mode)+1)%phases.length);
    return;
  }
  if(mode==='sim'){render();return;}
  const m=sampleMessage(++counter+3);
  feed=[m,...feed].slice(0,3);
  $('#trace').textContent=m.topic;
  $('#count').textContent=l(counter+' 条模拟消息',counter+' demo '+(counter===1?'message':'messages'));
  if(mode==='stream') render();
}
function sync(){
  clearInterval(timer);
  const staticMode=reduce.matches||!inView||document.hidden;
  studio.classList.toggle('motion-idle',staticMode);
  if(staticMode){scene.querySelector('svg')?.pauseAnimations?.();$('#phaseFill').getAnimations().forEach(animation=>animation.cancel());
    if(reduce.matches){tick=0;counter=0;$('#count').textContent=l('模拟数据','Simulated');playPhase(0);}return;}
  tick=0;playPhase(0);timer=setInterval(step,1000);
}
document.addEventListener('visibilitychange',sync);
reduce.addEventListener?.('change',sync);
if('IntersectionObserver' in window)new IntersectionObserver(([entry])=>{if(entry.isIntersecting!==inView){inView=entry.isIntersecting;sync()}},{threshold:.16}).observe(studio);

else inView = true;
playPhase(0);
sync();
})();
