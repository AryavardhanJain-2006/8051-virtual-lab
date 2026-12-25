"use strict";

const $ = id => document.getElementById(id);
const ports = Array.from({length:32}, (_, i) => "P" + Math.floor(i/8) + "." + i%8);
const pinout = [
  "P1.0","P1.1","P1.2","P1.3","P1.4","P1.5","P1.6","P1.7",
  "RST","P3.0","P3.1","P3.2","P3.3","P3.4","P3.5","P3.6","P3.7",
  "XTAL2","XTAL1","GND","P2.0","P2.1","P2.2","P2.3","P2.4","P2.5","P2.6","P2.7",
  "PSEN","ALE","EA","P0.7","P0.6","P0.5","P0.4","P0.3","P0.2","P0.1","P0.0","VCC"
];
const fixedInfo = {
  RST:"Reset circuit (preconnected)", XTAL2:"Crystal oscillator output (preconnected)",
  XTAL1:"Crystal oscillator input (preconnected)", GND:"Ground (preconnected)",
  VCC:"+5 V supply (preconnected)", EA:"Internal program memory enabled (preconnected)",
  ALE:"Address latch enable (not used)", PSEN:"External program strobe (not used)"
};
const programs = {
  follow:{
    description:"Press the switch to turn ON the LED; release it to turn OFF.",
    lines:["", "void main(void) {", "    SW = 1;   // Release pin for input", "    LED = 1;  // LED initially OFF",
      "    while (1) {", "        LED = SW; // LOW turns LED ON", "    }", "}"]
  },
  inverse:{
    description:"The LED is normally ON and turns OFF while the switch is pressed.",
    lines:["", "void main(void) {", "    SW = 1;  // Release pin for input", "    while (1) {",
      "        LED = !SW;", "    }", "}"]
  },
  toggle:{
    description:"Each new press toggles the LED; keeping the switch held does not toggle again.",
    lines:["", "void main(void) {", "    bit previous = 1;", "    SW = 1;", "    LED = 1;  // Initially OFF",
      "    while (1) {", "        if (previous && !SW)", "            LED = !LED;",
      "        previous = SW;", "    }", "}"]
  }
};
const color = {switch:"#2475c5", led:"#b97513", error:"#c93c44"};
const state = {
  input:"P3.2", output:"P1.0", program:"follow",
  wires:{switch:null, led:null}, history:[], selected:null, verified:false,
  touched:false, running:false, pressed:false, previous:1, latch:[255,255,255,255],
  samples:[], origin:0, elapsed:0, timer:null, copyTimer:null
};

const pinButtons = new Map();
const terminalButtons = {switch:$("switchTerminal"), led:$("ledTerminal")};
function isPort(pin){return typeof pin==="string" && /^P[0-3]\.[0-7]$/.test(pin);}
function isComponent(id){return id==="switch" || id==="led";}
function expected(component){return component==="switch" ? state.input : state.output;}
function componentName(component){return component==="switch" ? "switch signal" : "LED cathode";}
function getBit(pin){const [p,b]=pin.slice(1).split(".").map(Number);return [p,b];}
function latchValue(pin){const [p,b]=getBit(pin);return (state.latch[p] >> b)&1;}
function setLatch(pin,val){const [p,b]=getBit(pin);state.latch[p]=val ? state.latch[p]|(1<<b) : state.latch[p]&~(1<<b);}
function pullupProvided(pin){return pin===state.input || pin===state.output;}
function pinValue(pin){
  if(latchValue(pin)===0) return 0;
  if(state.running && state.wires.switch===pin && state.pressed) return 0;
  return pin.startsWith("P0.") && !pullupProvided(pin) ? "Z" : 1;
}
function correctCount(){return Number(state.wires.switch===state.input)+Number(state.wires.led===state.output);}
function isValid(){return correctCount()===2;}
function wrongWire(){return Object.keys(state.wires).find(c=>state.wires[c] && state.wires[c]!==expected(c));}
function message(text,type="info"){
  $("instructionText").textContent=text;
  $("instruction").className="instruction"+(type==="info"?"":" "+type);
  $("instruction").querySelector(".info-symbol").textContent=type==="success"?"✓":type==="error"?"!":"i";
}
function defaultMessage(){
  const wrong=wrongWire();
  if(state.running){message("Simulation running. Press and hold the push button, then release it. Observe the LED and the live signals.","success");return;}
  if(wrong){message("Incorrect: the "+componentName(wrong)+" is connected to "+state.wires[wrong]+". Connect it to "+expected(wrong)+" instead.","error");return;}
  if(state.verified){message("Connections verified! Click Run simulation to test the switch and LED.","success");return;}
  if(isValid()){message("Both wires are correct. Click Check connections to verify the circuit.","success");return;}
  const c=state.wires.switch===state.input?"led":"switch";
  if($("showHints").checked) message("Click the "+componentName(c)+" terminal, then click "+expected(c)+" to complete the connection.");
  else message("Connect the remaining signal terminals to the pins selected in the configuration.");
}

function buildPins(){
  pinout.forEach((label,i)=>{
    const pinNo=i+1,left=i<20,row=left?i:39-i;
    const b=document.createElement("button");
    b.type="button";
    b.className="pin "+(left?"left":"right")+(isPort(label)?"":" fixed");
    b.style.top="calc("+((row+.5)/20*100)+"% - 7.5px)";
    b.dataset.endpoint=label;
    b.dataset.pinNumber=pinNo;
    b.setAttribute("aria-label",label+", physical pin "+pinNo+(fixedInfo[label]?", "+fixedInfo[label]:""));
    b.title=label+" · Pin "+pinNo+(fixedInfo[label]?" · "+fixedInfo[label]:" · Digital I/O");
    const n=document.createElement("span");n.className="pin-number";n.textContent=pinNo;
    const l=document.createElement("span");l.className="pin-label";l.textContent=label;
    const m=document.createElement("span");m.className="pin-metal";
    b.append(n,l,m);
    if(isPort(label)){b.addEventListener("click",()=>handleEndpoint(label));pinButtons.set(label,b);}
    else {b.disabled=true;b.tabIndex=-1;}
    $("pins").append(b);
  });
}
function buildSelects(){
  for(const element of [$("inputPin"),$("outputPin")]){
    for(let p=0;p<4;p++){
      const group=document.createElement("optgroup");group.label="Port "+p+" (P"+p+")";
      for(let b=0;b<8;b++){
        const opt=document.createElement("option");opt.value="P"+p+"."+b;opt.textContent=opt.value;
        group.append(opt);
      }
      element.append(group);
    }
  }
}
function syncSelects(){
  $("inputPin").value=state.input;$("outputPin").value=state.output;
  for(const opt of $("inputPin").options) opt.disabled=opt.value===state.output;
  for(const opt of $("outputPin").options) opt.disabled=opt.value===state.input;
  $("programSelect").value=state.program;
  $("programDesc").textContent=programs[state.program].description;
  const p0=[state.input,state.output].filter(p=>p.startsWith("P0."));
  $("p0Board").hidden=!p0.length;
  $("pullupNote").replaceChildren();
  const strong=document.createElement("strong"), description=document.createElement("span");
  if(p0.length){
    strong.textContent="External pull-up provision";
    description.textContent="10 kΩ pull-up(s) to +5 V automatically provided for "+p0.join(", ")+". Port 0 is open-drain.";
  }else{
    strong.textContent="Internal pull-up";
    description.textContent="Pressing the switch connects the input to GND (logic 0).";
  }
  $("pullupNote").append(strong,description);
  $("inputSignalLabel").textContent=state.input;$("outputSignalLabel").textContent=state.output;
}

function codeLines(){
  return ["#include <reg51.h>","","sbit SW  = "+state.input.replace(".","^")+";","sbit LED = "+state.output.replace(".","^")+";",...programs[state.program].lines];
}
function highlight(source){
  const escaped=source.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  if(source.trim().startsWith("#")) return '<span class="directive">'+escaped+"</span>";
  const idx=escaped.indexOf("//");
  const main=idx<0?escaped:escaped.slice(0,idx),tail=idx<0?"":escaped.slice(idx);
  const token=main.replace(/\b(sbit|bit|void|while|if)\b|\b([01])\b/g,(m,k,n)=>'<span class="'+(k?"kw":"num")+'">'+m+"</span>");
  return token+(tail?'<span class="comment">'+tail+"</span>":"");
}
function renderCode(){
  $("codeDisplay").querySelector("code").innerHTML=codeLines().map((line,i)=>'<span class="code-line"><span class="line-num">'+(i+1)+'</span>'+highlight(line)+"</span>").join("");
}
async function copyCode(){
  const source=codeLines().join("\n");
  let success=false;
  try{
    if(navigator.clipboard && navigator.clipboard.writeText){await navigator.clipboard.writeText(source);success=true;}
  }catch(e){}
  if(!success){
    const textarea=document.createElement("textarea");textarea.value=source;
    textarea.style.cssText="position:fixed;left:-9999px;top:0";
    document.body.append(textarea);textarea.select();
    try{success=document.execCommand("copy");}catch(e){}
    textarea.remove();
  }
  $("copyCode").textContent=success?"Copied ✓":"Select code to copy";
  clearTimeout(state.copyTimer);
  state.copyTimer=setTimeout(()=>$("copyCode").textContent="Copy",1600);
}

function renderPins(){
  const guide=$("showHints").checked;
  for(const [label,b] of pinButtons){
    b.classList.toggle("selected-input",label===state.input);
    b.classList.toggle("selected-output",label===state.output);
    b.classList.toggle("is-selected",state.selected===label);
    b.classList.toggle("is-target",guide && isComponent(state.selected) && label===expected(state.selected));
    b.setAttribute("aria-pressed",String(state.selected===label));
  }
  for(const [name,b] of Object.entries(terminalButtons)){
    b.classList.toggle("is-selected",state.selected===name);
    b.classList.toggle("is-target",guide && state.selected===expected(name));
    b.classList.toggle("connected",state.wires[name]===expected(name));
    b.classList.toggle("wrong",!!state.wires[name] && state.wires[name]!==expected(name));
    b.setAttribute("aria-pressed",String(state.selected===name));
  }
  drawWires();
}
function updateSteps(){
  const stage=state.running||state.verified?4:isValid()?3:state.touched?2:1;
  for(let i=1;i<=4;i++){
    const el=$("step"+i);
    el.classList.toggle("active",i===stage);
    el.classList.toggle("complete",i<stage);
    el.firstElementChild.textContent=i<stage?"✓":i;
    if(i===stage)el.setAttribute("aria-current","step");else el.removeAttribute("aria-current");
  }
}
function renderControls(){
  $("wireCount").textContent=correctCount()+" / 2";
  $("countDot").classList.toggle("valid",isValid());
  $("undoWire").disabled=state.running || state.history.length===0;
  $("clearWires").disabled=state.running || (!state.wires.switch&&!state.wires.led&&!state.selected);
  $("checkWires").disabled=state.running;
  $("checkWires").textContent=state.verified?"✓ Verified":"Check connections";
  $("runBtn").disabled=state.running || !state.verified || !isValid();
  $("stopBtn").disabled=!state.running;
  $("pushButton").disabled=!state.running;
  $("runStatus").textContent=state.running?"Running":state.verified?"Ready to run":"Not running";
  $("runIndicator").classList.toggle("running",state.running);
  $("sampleStatus").textContent=state.running?"Live":state.samples.length?"Stopped":"Waiting";
  $("sampleStatus").classList.toggle("live",state.running);
  $("executionNote").textContent=state.running?"Press and hold the push button to test the program.":state.verified?"Circuit verified. Run the selected program.":"Check connections to enable execution.";
  updateSteps();
}
function refresh(){syncSelects();renderCode();renderPins();renderControls();renderValues();drawScope();}

function handleEndpoint(id){
  if(state.running){message("Stop the simulation before changing circuit wiring.","error");return;}
  state.touched=true;
  if(state.selected===id){state.selected=null;renderPins();renderControls();defaultMessage();return;}
  if(!state.selected){
    state.selected=id;renderPins();renderControls();
    if(isComponent(id))message($("showHints").checked?"Now click "+expected(id)+" on the microcontroller.":"Now click the microcontroller pin for this terminal.");
    else {
      const c=id===state.input?"switch":id===state.output?"led":null;
      message(c&&$("showHints").checked?"Now click the "+componentName(c)+" terminal.":"Now click a component signal terminal.");
    }
    return;
  }
  const prior=state.selected;
  if(isComponent(prior)===isComponent(id)){
    state.selected=id;renderPins();renderControls();
    message(isComponent(id)?"Choose a microcontroller pin, not a second component terminal.":"Choose a component terminal, not a second microcontroller pin.","error");
    return;
  }
  const component=isComponent(prior)?prior:id, pin=isComponent(prior)?id:prior;
  const other=component==="switch"?"led":"switch";
  state.selected=null;
  if(state.wires[other]===pin){
    renderPins();renderControls();
    message(pin+" is already connected to the "+componentName(other)+". Use a different pin.","error");
    return;
  }
  if(state.wires[component]!==pin){
    state.history.push({...state.wires});
    state.wires[component]=pin;
    state.verified=false;clearTrace(false);
  }
  renderPins();renderControls();renderValues();defaultMessage();
}
function selectPin(type,newPin){
  if(!isPort(newPin) || newPin===(type==="input"?state.output:state.input)){syncSelects();return;}
  stopSimulation(false);
  if(state[type]!==newPin){
    state[type]=newPin;
    const wire=type==="input"?"switch":"led";
    state.wires[wire]=null;state.history=[];state.verified=false;state.selected=null;
  }
  state.touched=true;clearTrace(false);refresh();defaultMessage();
}
function selectProgram(newProgram){
  if(!programs[newProgram])return;
  stopSimulation(false);
  state.program=newProgram;state.selected=null;state.touched=true;
  clearTrace(false);refresh();defaultMessage();
}
function checkConnections(){
  state.selected=null;state.touched=true;
  if(isValid()){state.verified=true;renderPins();renderControls();defaultMessage();}
  else {
    state.verified=false;renderPins();renderControls();
    if(wrongWire())defaultMessage();
    else {const missing=["switch","led"].filter(c=>!state.wires[c]).map(componentName);message("Incomplete circuit. Connect the "+missing.join(" and ")+" before running.","error");}
  }
}
function undo(){
  if(state.running || !state.history.length)return;
  state.wires=state.history.pop();state.selected=null;state.verified=false;
  clearTrace(false);refresh();defaultMessage();
}
function clearWires(){
  if(state.running)return;
  if(state.wires.switch||state.wires.led)state.history.push({...state.wires});
  state.wires={switch:null,led:null};state.selected=null;state.verified=false;state.touched=true;
  clearTrace(false);refresh();defaultMessage();
}
function resetExperiment(){
  stopSimulation(false);
  Object.assign(state,{input:"P3.2",output:"P1.0",program:"follow",wires:{switch:null,led:null},
    history:[],selected:null,verified:false,touched:false,pressed:false,previous:1,latch:[255,255,255,255]});
  $("showHints").checked=true;clearTrace(false);refresh();defaultMessage();
}

function getCanvas(canvas){
  const rect=canvas.getBoundingClientRect(), dpr=Math.min(window.devicePixelRatio||1,2);
  const w=Math.round(rect.width*dpr),h=Math.round(rect.height*dpr);
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  const ctx=canvas.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,rect.width,rect.height);
  return {ctx,w:rect.width,h:rect.height};
}
function anchor(endpoint){
  const board=$("board").getBoundingClientRect();
  const element=isComponent(endpoint)?terminalButtons[endpoint].querySelector("span"):pinButtons.get(endpoint).querySelector(".pin-metal");
  const r=element.getBoundingClientRect();
  let x=r.left+r.width/2;
  if(!isComponent(endpoint))x=pinButtons.get(endpoint).classList.contains("left")?r.left:r.right;
  return{x:x-board.left,y:r.top+r.height/2-board.top};
}
function pointsFor(component,pin,w,h){
  const a=anchor(pin),b=anchor(component);
  const left=pinButtons.get(pin).classList.contains("left");
  const targetLeft=component==="switch";
  const sideX=left?w*.285:w*.715, destX=targetLeft?w*.235:w*.765;
  if(left===targetLeft)return [a,{x:sideX,y:a.y},{x:sideX,y:b.y},b];
  const pathY=component==="switch"?h-24:35;
  return [a,{x:sideX,y:a.y},{x:sideX,y:pathY},{x:destX,y:pathY},{x:destX,y:b.y},b];
}
function roundPath(ctx,pts){
  ctx.beginPath();ctx.moveTo(pts[0].x,pts[0].y);
  for(let i=1;i<pts.length-1;i++){
    const prev=pts[i-1],cur=pts[i],next=pts[i+1];
    const len1=Math.hypot(cur.x-prev.x,cur.y-prev.y),len2=Math.hypot(next.x-cur.x,next.y-cur.y);
    const r=Math.min(8,len1/2,len2/2);
    if(!len1||!len2){ctx.lineTo(cur.x,cur.y);continue;}
    ctx.lineTo(cur.x+(prev.x-cur.x)*r/len1,cur.y+(prev.y-cur.y)*r/len1);
    ctx.quadraticCurveTo(cur.x,cur.y,cur.x+(next.x-cur.x)*r/len2,cur.y+(next.y-cur.y)*r/len2);
  }
  const end=pts[pts.length-1];ctx.lineTo(end.x,end.y);
}
function drawWire(ctx,component,pin,w,h,dotted,incorrect=false){
  const pts=pointsFor(component,pin,w,h);
  const selected=state.selected===component||state.selected===pin;
  ctx.save();ctx.lineCap="round";ctx.lineJoin="round";
  if(!dotted){roundPath(ctx,pts);ctx.strokeStyle="#ffffff";ctx.lineWidth=5.2;ctx.stroke();}
  ctx.strokeStyle=incorrect?color.error:color[component];
  ctx.globalAlpha=dotted?(selected?.95:.58):1;
  ctx.lineWidth=dotted?(selected?2.8:2.1):3;
  ctx.setLineDash(dotted?[5,5]:[]);
  roundPath(ctx,pts);ctx.stroke();ctx.restore();
}
function drawWires(){
  const {ctx,w,h}=getCanvas($("wires"));
  if(!w||!h)return;
  if($("showHints").checked){
    for(const name of ["switch","led"]){
      if(state.wires[name]!==expected(name))drawWire(ctx,name,expected(name),w,h,true);
    }
  }
  for(const name of ["switch","led"]){
    if(state.wires[name])drawWire(ctx,name,state.wires[name],w,h,false,state.wires[name]!==expected(name));
  }
}

function buildRegisters(){
  for(let p=0;p<4;p++){
    const tr=document.createElement("tr");
    const name=document.createElement("td");name.textContent="P"+p;
    const bitCell=document.createElement("td"), row=document.createElement("div");row.className="bit-row";
    for(let b=7;b>=0;b--){const bit=document.createElement("span");bit.className="bit";bit.id="bit"+p+b;row.append(bit);}
    bitCell.append(row);
    const latch=document.createElement("td");latch.id="latch"+p;
    tr.append(name,bitCell,latch);$("registers").append(tr);
  }
}
function renderValues(){
  const out=pinValue(state.output), input=pinValue(state.input);
  const lit=state.running&&state.wires.led===state.output&&out===0;
  $("pushButton").classList.toggle("pressed",state.pressed);
  $("pushButton").setAttribute("aria-pressed",String(state.pressed));
  $("switchCaption").textContent=state.pressed?"Pressed":"Released";
  $("switchCaption").classList.toggle("on",state.pressed);
  $("ledBody").classList.toggle("lit",lit);$("ledBody").setAttribute("aria-label",lit?"LED on":"LED off");
  $("ledCaption").textContent=lit?"ON":"OFF";$("ledCaption").classList.toggle("on",lit);
  $("inputLogic").textContent=input;$("outputLogic").textContent=out;
  for(let p=0;p<4;p++){
    for(let b=7;b>=0;b--){
      const pin="P"+p+"."+b, v=pinValue(pin), el=$("bit"+p+b);
      el.textContent=v;
      el.className="bit "+(v==="Z"?"floating":v===1?"high":"low")+
        (pin===state.input?" input-bit":"")+(pin===state.output?" output-bit":"");
      el.title=pin+" · actual pin level "+v+" · latch "+latchValue(pin);
    }
    $("latch"+p).textContent="0x"+state.latch[p].toString(16).toUpperCase().padStart(2,"0");
  }
}

function applyProgram(){
  if(!state.running)return;
  setLatch(state.input,1);
  const input=pinValue(state.input);
  if(state.program==="follow")setLatch(state.output,input===0?0:1);
  else if(state.program==="inverse")setLatch(state.output,input===0?1:0);
  else if(state.program==="toggle" && state.previous===1 && input===0)setLatch(state.output,latchValue(state.output)?0:1);
  state.previous=input;
}
function sampleTime(){return (performance.now()-state.origin)/1000;}
function recordSample(){
  if(!state.running)return;
  const t=sampleTime(),a=pinValue(state.input),b=pinValue(state.output);
  const last=state.samples.at(-1);
  if(!last||last.a!==a||last.b!==b)state.samples.push({t,a,b});
  state.elapsed=t;
  while(state.samples.length>2&&state.samples[1].t<t-9)state.samples.shift();
}
function tick(){
  if(!state.running)return;
  recordSample();drawScope();
}
function startSimulation(){
  if(!state.verified||!isValid()||state.running)return;
  state.selected=null;state.pressed=false;state.running=true;state.previous=1;state.latch=[255,255,255,255];
  state.origin=performance.now();state.elapsed=0;state.samples=[];
  applyProgram();recordSample();state.timer=setInterval(tick,75);
  renderPins();renderControls();renderValues();drawScope();defaultMessage();
}
function stopSimulation(showMessage=true){
  if(state.running){recordSample();state.running=false;clearInterval(state.timer);state.timer=null;}
  state.pressed=false;state.previous=1;state.latch=[255,255,255,255];
  renderControls();renderValues();drawScope();
  if(showMessage)defaultMessage();
}
function setPressed(value){
  if(!state.running||state.pressed===value)return;
  state.pressed=value;applyProgram();recordSample();renderValues();drawScope();
}
function clearTrace(render=true){
  state.samples=[];state.elapsed=0;
  if(state.running){state.origin=performance.now();recordSample();}
  if(render){renderControls();drawScope();}
}
function drawScope(){
  const {ctx,w,h}=getCanvas($("scope"));
  if(w<100||h<70)return;
  const x0=45,x1=w-12,top=12,bottom=h-24,span=8;
  const track=(bottom-top)/2, yA=top+track*.18,yB=top+track*1.18,amp=track*.62;
  const end=Math.max(state.elapsed,0), left=Math.max(0,end-span);
  const x=t=>x0+(t-left)/span*(x1-x0);
  ctx.fillStyle="#f8fbfd";ctx.fillRect(x0,top,x1-x0,bottom-top);
  ctx.strokeStyle="#dce7ef";ctx.lineWidth=1;
  ctx.font="10px Arial";ctx.fillStyle="#8091a0";ctx.textAlign="center";
  for(let i=0;i<=8;i++){
    const xx=x0+(x1-x0)*i/8;
    ctx.beginPath();ctx.moveTo(xx,top);ctx.lineTo(xx,bottom);ctx.stroke();
    ctx.fillText((left+i).toFixed(left>0?1:0),xx,bottom+15);
  }
  for(const y of [yA,yA+amp,yB,yB+amp]){
    ctx.beginPath();ctx.moveTo(x0,y);ctx.lineTo(x1,y);ctx.stroke();
  }
  ctx.textAlign="right";ctx.font="bold 10px Arial";
  ctx.fillStyle=color.switch;ctx.fillText(state.input,x0-6,yA+amp/2+3);
  ctx.fillStyle=color.led;ctx.fillText(state.output,x0-6,yB+amp/2+3);
  ctx.font="9px Arial";ctx.fillStyle="#8294a4";
  ctx.fillText("1",x0-3,yA-2);ctx.fillText("0",x0-3,yA+amp+7);
  ctx.fillText("1",x0-3,yB-2);ctx.fillText("0",x0-3,yB+amp+7);
  if(!state.samples.length){
    ctx.fillStyle="#879bab";ctx.font="11px Arial";ctx.textAlign="center";
    ctx.fillText("Run the simulation to record digital signals",x0+(x1-x0)/2,top+(bottom-top)/2+4);
    return;
  }
  const lastTime=Math.max(end,state.samples[state.samples.length-1].t);
  for(const [key,yBase,stroke] of [["a",yA,color.switch],["b",yB,color.led]]){
    const y=val=>yBase+(val===0?amp:0);
    const samples=state.samples;
    let first=0;
    while(first<samples.length-1 && samples[first+1].t<=left)first++;
    let current=samples[first][key];
    const startTime=Math.max(left,samples[first].t);
    ctx.beginPath();ctx.moveTo(x(startTime),y(current));
    for(let i=first+1;i<samples.length;i++){
      const s=samples[i];if(s.t<left)continue;
      ctx.lineTo(x(s.t),y(current));ctx.lineTo(x(s.t),y(s[key]));current=s[key];
    }
    ctx.lineTo(x(lastTime),y(current));ctx.strokeStyle=stroke;ctx.lineWidth=2.2;ctx.lineJoin="round";ctx.lineCap="round";ctx.stroke();
    ctx.beginPath();ctx.arc(x(lastTime),y(current),2.9,0,Math.PI*2);ctx.fillStyle=stroke;ctx.fill();
  }
}

buildPins();buildSelects();buildRegisters();
for(const [name,b] of Object.entries(terminalButtons))b.addEventListener("click",()=>handleEndpoint(name));
$("inputPin").addEventListener("change",e=>selectPin("input",e.target.value));
$("outputPin").addEventListener("change",e=>selectPin("output",e.target.value));
$("programSelect").addEventListener("change",e=>selectProgram(e.target.value));
$("showHints").addEventListener("change",()=>{renderPins();defaultMessage();});
$("undoWire").addEventListener("click",undo);
$("clearWires").addEventListener("click",clearWires);
$("checkWires").addEventListener("click",checkConnections);
$("resetAll").addEventListener("click",resetExperiment);
$("runBtn").addEventListener("click",startSimulation);
$("stopBtn").addEventListener("click",()=>stopSimulation());
$("clearTrace").addEventListener("click",()=>clearTrace());
$("copyCode").addEventListener("click",copyCode);
const push=$("pushButton");
push.addEventListener("pointerdown",e=>{if(e.button!==0||!state.running)return;e.preventDefault();try{push.setPointerCapture(e.pointerId);}catch(err){}setPressed(true);});
for(const ev of ["pointerup","pointercancel","lostpointercapture"])push.addEventListener(ev,()=>setPressed(false));
push.addEventListener("keydown",e=>{if((e.key===" "||e.key==="Enter")&&!e.repeat){e.preventDefault();setPressed(true);}});
push.addEventListener("keyup",e=>{if(e.key===" "||e.key==="Enter"){e.preventDefault();setPressed(false);}});
push.addEventListener("blur",()=>setPressed(false));
window.addEventListener("blur",()=>setPressed(false));
document.addEventListener("visibilitychange",()=>{if(document.hidden)setPressed(false);});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&state.selected){state.selected=null;renderPins();defaultMessage();}});
const resize=new ResizeObserver(()=>{drawWires();drawScope();});
resize.observe($("board"));resize.observe($("scope"));
refresh();defaultMessage();
