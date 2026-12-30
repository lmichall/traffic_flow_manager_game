// Локальная история хранит результаты, графики, подписи и случайный код
// источника. Выбор автоподстановки хранится отдельно и в JSON не попадает.
"use strict";
const Records = (() => {
  const key = "regulator.results.v1"; // Ключ этой игры в локальном хранилище.
  const limit = 50; // Сколько последних партий оставлять после объединения.
  const nameLimit = 80; // Длина названия в поле ввода и при импорте, в символах.
  const playerLimit = 30; // Максимальная длина имени или псевдонима в поле и в JSON.
  const profileKey = "regulator.profile.v1"; // Настройки этого браузера для новых партий.
  let list = [], warning = "", blocked = false;
  let profile, profileWarning="";
  const validSource=id=>typeof id==="string" && /^[a-f0-9]{32}$/.test(id);
  const validPlayer=name=>typeof name==="string" && name.length<=playerLimit;

  // Код означает общий источник партий. На одном устройстве могут играть
  // разные люди, поэтому не переносим имя задним числом на весь архив.
  function openProfile(rememberByDefault) {
    if(profile) return profile;
    try {
      const saved=JSON.parse(localStorage.getItem(profileKey));
      if(saved && validSource(saved.sourceId) && typeof saved.remember==="boolean" &&
          validPlayer(saved.playerName)) return profile=saved;
    } catch {
      profileWarning="Не удалось прочитать профиль игрока. Проверьте хранилище браузера.";
    }
    const bytes=crypto.getRandomValues(new Uint8Array(16));
    const sourceId=Array.from(bytes,n=>n.toString(16).padStart(2,"0")).join("");
    profile={sourceId,remember:rememberByDefault,playerName:""};
    saveProfile("",rememberByDefault);
    return profile;
  }
  function saveProfile(name,remember) {
    profile.remember=remember;
    profile.playerName=remember ? name.trim() : "";
    try {
      localStorage.setItem(profileKey,JSON.stringify(profile));
      profileWarning="";
    } catch {
      profileWarning="Браузер не сохранил настройки игрока. После перезагрузки проверьте имя и галочку.";
    }
  }
  const number = n => Number.isFinite(n) && n>=0;
  // Архивы первой версии без детализации продолжают открываться.
  function validFlows(side) {
    if(side.directions===undefined) return true;
    return Array.isArray(side.directions) && side.directions.length===4 &&
      side.directions.every(row=>row && ["straight","right","left","buses","people","rovers"]
        .every(k=>Number.isSafeInteger(row[k]) && row[k]>=0) && row.buses<=row.straight) &&
      side.directions.reduce((total,row)=>total+row.straight+row.left+row.right,0)===side.cars;
  }
  // Первые отчёты содержат только суммарную очередь. При наличии новых
  // измерений сверяем число точек, четыре въезда и итоговые счётчики.
  function validTrends(side) {
    const m=side.metrics,t=m.trends;
    if(t===undefined) return true;
    const row=(v,check)=>Array.isArray(v) && v.length===m.queue.length && v.every(check);
    const count=x=>Number.isSafeInteger(x) && x>=0;
    const rising=(x,i,values)=>!i || x>=values[i-1];
    return t && row(t.waiting,count) && t.waiting.at(-1)===m.waiting &&
      row(t.loss,number) && t.loss.every(rising) && t.loss.at(-1)===Math.round(side.delay/6)/10 &&
      (t.peopleLoss===undefined || (row(t.peopleLoss,number) && t.peopleLoss.every(rising) &&
        t.peopleLoss.at(-1)===Math.round((side.delay+m.vehicleDelay+side.walkDelay)/6)/10)) &&
      row(t.passed,count) && t.passed.every(rising) && t.passed.at(-1)===side.passengers &&
      Array.isArray(t.approaches) && t.approaches.length===4 && t.approaches.every(v=>row(v,count)) &&
      m.queue.every((n,i)=>n===t.approaches.reduce((sum,v)=>sum+v[i],0)) &&
      Array.isArray(t.initialAge) && t.initialAge.length===2 && t.initialAge.every(number) &&
      Array.isArray(t.lastLights) && t.lastLights.length===2 &&
      t.lastLights.every(color=>["red","yellow","green"].includes(color));
  }
  // В старых партиях измерений нет. В новых у графика есть начальная
  // точка, равномерные отсчёты и точное значение на момент сохранения.
  function validMetrics(side,duration) {
    const m=side.metrics;
    if(m===undefined) return true;
    const count=x=>Number.isSafeInteger(x) && x>=0;
    return m && ["initial","arrived","waiting","vehicles","busPeople","walkers"].every(k=>count(m[k])) &&
      ["servedDelay","busDelay","vehicleDelay"].every(k=>number(m[k])) &&
      ["longest","p95","passengerP95"].every(k=>m[k]===null || number(m[k])) &&
      m.initial+m.arrived>=side.passengers+m.waiting && m.vehicles>=side.cars &&
      count(m.interval) && m.interval>0 && Array.isArray(m.queue) && m.queue.length<=1802 &&
      m.queue.length===1+Math.ceil(duration/m.interval) && m.queue.at(-1)===side.queued &&
      m.queue.every(n=>count(n) && n<=side.maxQueue) && validTrends(side);
  }
  function validSide(side,duration) {
    return side && validFlows(side) && validMetrics(side,duration) &&
      ((side.walkDelay===undefined && side.roverDelay===undefined) || (number(side.walkDelay) && number(side.roverDelay))) &&
      ["cars","passengers","delay","maxQueue","queued"].every(k=>number(side[k])) &&
      Array.isArray(side.history) && side.history.length===2 &&
      side.history.every(rows=>Array.isArray(rows) && rows.length<=2000 && rows.every(r=>
        r && ["red","yellow","green"].includes(r.color) && number(r.start) && number(r.duration)));
  }
  // В старых файлах была только длительность полной партии. В новых
  // planned=0 означает игру без лимита, assisted — секунды с помощником.
  function validSession(r) {
    // У всех линий общей диаграммы должны совпадать моменты наблюдений.
    if(r.player?.metrics?.interval!==r.auto?.metrics?.interval ||
      (r.detectors && r.player?.metrics?.interval!==r.detectors.metrics?.interval)) return false;
    // В новых партиях auto — программа по циклам, detectors — по потоку.
    // Старые файлы с одним соперником читаются без выдуманного второго результата.
    if(r.detectors!==undefined) {
      if(!validSide(r.detectors,r.duration) || r.difficulty!==undefined) return false;
    } else {
      if(r.planned===undefined && r.assisted===undefined && r.difficulty===undefined) return true;
      if(!["normal","hard"].includes(r.difficulty)) return false;
    }
    return number(r.planned) && (!r.planned || r.duration<=r.planned) &&
      number(r.assisted) && r.assisted<=r.duration;
  }
  // При нехватке места используем короткую запись только внутри браузера.
  // В файлах для обмена остаются обычные массивы чисел. В очереди чаще всего
  // меняется одна машина за шаг. Малые изменения помещаются в один символ,
  // большие (например, проезд автобуса) записываем целиком между скобками.
  function pack(values,scale=1) {
    let last=0;
    return values.map(value=>{
      const current=Math.round(value*scale),delta=current-last;
      last=current;
      return delta>=-24 && delta<=25 ? String.fromCharCode(65+delta) : "("+delta+")";
    }).join("");
  }
  function unpack(text,scale=1) {
    if(typeof text!=="string" || text.length>36040 || !/^(?:\(-?\d+\)|[)-Z])+$/.test(text))
      throw new Error("Повреждён ряд измерений графика.");
    let value=0;
    return Array.from(text.matchAll(/\(-?\d+\)|[)-Z]/g),([token])=>{
      value+=token.length===1 ? token.charCodeAt(0)-65 : Number(token.slice(1,-1));
      return value/scale;
    });
  }
  function compact(name,data) {
    if(name==="queue" && Array.isArray(data)) return pack(data);
    if(name==="history" && Array.isArray(data)) {
      return data.map(rows=>rows.map(r=>[r.color[0],r.start,r.duration]));
    }
    if(name==="trends" && data) return {...data,waiting:pack(data.waiting),loss:pack(data.loss,10),
      peopleLoss:data.peopleLoss && pack(data.peopleLoss,10),
      passed:pack(data.passed),approaches:data.approaches.map(row=>pack(row))};
    return data;
  }
  function expand(name,data) {
    // В ранней компактной записи общая очередь ещё была массивом.
    if(name==="queue" && typeof data==="string") return unpack(data);
    if(name==="history" && Array.isArray(data)) {
      const colors={r:"red",y:"yellow",g:"green"};
      return data.map(rows=>rows.map(([code,start,duration])=>({color:colors[code],start,duration})));
    }
    if(name==="trends" && data) return {...data,waiting:unpack(data.waiting),loss:unpack(data.loss,10),
      peopleLoss:data.peopleLoss && unpack(data.peopleLoss,10),
      passed:unpack(data.passed),approaches:data.approaches.map(row=>unpack(row))};
    return data;
  }
  const prefix="compact-v1:";
  // В историях до 0.6.1 уровня нет. Если он записан, проверяем границы
  // и подпись до сохранения, чтобы повтор не запускал неизвестную программу.
  function validDetector(p) {
    return p && ["easy","medium","hard"].includes(p.id) &&
      p.title===({easy:"Лёгкий",medium:"Средний",hard:"Сложный"})[p.id] &&
      number(p.minGreen) && p.minGreen>0 && p.minGreen<=p.maxGreen &&
      (p.id!=="easy" || (number(p.earlySwitch) && Array.isArray(p.cycle) && p.cycle.length===2 &&
        p.cycle.every(t=>number(t) && t>0))) &&
      (p.id!=="medium" || (number(p.ratio) && p.ratio>0)) &&
      number(p.range) && p.range>0 && number(p.busPriority) && number(p.maxGreen) && p.maxGreen>0 &&
      (p.id==="hard" ? number(p.busyGreen) && p.busyGreen>0 && p.busyGreen<=p.maxGreen :
        p.busyGreen===null && p.busPriority===0);
  }
  function parse(text,local=false) {
    const data=local && text.startsWith(prefix) ? JSON.parse(text.slice(prefix.length),expand) : JSON.parse(text);
    if (!Array.isArray(data) || data.length>limit || !data.every(r=>r &&
      Number.isSafeInteger(r.id) && r.id>0 && r.id<=8640000000000000 &&
      (r.sourceId===undefined || validSource(r.sourceId)) &&
      (r.playerName===undefined || validPlayer(r.playerName)) &&
      (r.name===undefined || (typeof r.name==="string" && r.name.length<=nameLimit)) &&
      (r.scenario===undefined || (r.scenario && typeof r.scenario.id==="string" &&
        /^[a-z_]{1,32}$/.test(r.scenario.id) && typeof r.scenario.title==="string" &&
        r.scenario.title.length<=100 && Number.isSafeInteger(r.scenario.version) && r.scenario.version>0 &&
        Number.isSafeInteger(r.scenario.seed) && r.scenario.seed>=0 && r.scenario.seed<=4294967295)) &&
      (r.detectorProfile===undefined || validDetector(r.detectorProfile)) &&
      (r.gameMode===undefined || (["normal","competition"].includes(r.gameMode) &&
        typeof r.completed==="boolean" && (r.gameMode!=="competition" ||
          (typeof r.competitionKey==="string" && r.competitionKey.length>0 && r.competitionKey.length<=12000)))) &&
      (r.scenario?.warmupSeconds===undefined || (Number.isInteger(r.scenario.warmupSeconds) &&
        r.scenario.warmupSeconds>=0 && r.scenario.warmupSeconds<=300)) &&
      (r.demoTicks===undefined || (Number.isSafeInteger(r.demoTicks) && r.demoTicks>=0)) &&
      ((r.gameVersion===undefined && r.detectorVersion===undefined) ||
        [r.gameVersion,r.detectorVersion].every(v=>typeof v==="string" && /^\d{1,5}\.\d{1,5}(?:\.\d{1,5})?$/.test(v))) &&
      number(r.duration) && validSession(r) && Array.isArray(r.rates) && r.rates.length===4 &&
      (r.busShares===undefined || (Array.isArray(r.busShares) && r.busShares.length===4 &&
        r.busShares.every(v=>number(v) && v<=1))) &&
      r.rates.every(number) && (r.turns===undefined || (Array.isArray(r.turns) && r.turns.length===4 &&
        r.turns.every(pair=>Array.isArray(pair) && pair.length===2 && pair.every(number) && pair[0]+pair[1]<=100))) &&
      validSide(r.player,r.duration) && validSide(r.auto,r.duration))) {
      throw new Error("Нужен JSON-файл, сохранённый кнопкой «Скачать свою историю».");
    }
    return data;
  }
  try {
    list=parse(localStorage.getItem(key) || "[]",true);
  } catch {
    blocked=true;
    warning="Браузер не открыл хранилище или история повреждена. Скачайте результаты до закрытия страницы.";
  }
  // В двух браузерах время начала (id) может совпасть до миллисекунды.
  const recordKey=r=>(r.sourceId || "")+":"+r.id;
  function merge(records) {
    // У всех сохранений партии один идентификатор. Оставляем самый
    // длинный сыгранный отрезок, даже если импортировали старый файл.
    const all=new Map(list.map(r=>[recordKey(r),r]));
    for(const r of records) {
      const old=all.get(recordKey(r));
      const longer=!old || r.duration>old.duration ? r : old;
      // Ручная правка важнее автосохранения или импортированной копии.
      // Пустая строка означает, что подпись намеренно удалена.
      const name=old?.name ?? r.name, playerName=old?.playerName ?? r.playerName;
      all.set(recordKey(r),{...longer,name,playerName});
    }
    list=Array.from(all.values()).sort((a,b)=>b.id-a.id).slice(0,limit);
    persist();
  }
  function rename(id,text,playerName,sourceId) {
    const name=text.trim();
    if(name.length>nameLimit) throw new Error("Сократите название до "+nameLimit+" символов.");
    if(playerName!==undefined && !validPlayer(playerName))
      throw new Error("Сократите имя игрока до "+playerLimit+" символов.");
    list=list.map(r=>r.id===id && r.sourceId===sourceId ?
      {...r,name,playerName:playerName?.trim() ?? r.playerName} : r);
    persist();
  }
  function persist() {
    if (blocked) return;
    try {
      try {
        localStorage.setItem(key,JSON.stringify(list));
      } catch {
        localStorage.setItem(key,prefix+JSON.stringify(list,compact));
      }
      warning="";
    } catch {
      warning="Браузер не сохранил историю. Скачайте результаты до закрытия страницы.";
    }
  }
  // В полной истории автосохранение вытесняет самую старую запись. При отказе
  // от партии возвращаем её из списка, который был на момент старта.
  function discard(id,before) {
    list=list.filter(r=>r.id!==id);
    merge(before);
  }
  // Удаляем только историю этой игры. При отказе браузера оставляем
  // список в памяти, чтобы его можно было скачать или повторить попытку.
  function clear() {
    try {
      localStorage.removeItem(key);
      list=[];
      blocked=false;
      warning="";
      return true;
    } catch {
      warning="Браузер не разрешил очистить историю. Проверьте доступ к хранилищу сайта.";
      return false;
    }
  }
  function download() {
    const link=document.createElement("a");
    link.href=URL.createObjectURL(new Blob([JSON.stringify(list)],{type:"application/json"}));
    link.download="traffic_results.json";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  }
  return {get list(){return list;},get warning(){return [warning,profileWarning].filter(Boolean).join(" ");},
    limit,nameLimit,playerLimit,openProfile,saveProfile,merge,rename,discard,clear,parse,download};
})();
