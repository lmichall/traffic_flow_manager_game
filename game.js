// Управление браузерной игрой. Заставка и партия используют одну модель.
// В начале партии копируем кадр для игрока и двух автоматов, затем сравниваем итоги.
"use strict";
const $ = id => document.getElementById(id);
const {config, tick, stats, create, startFrom, select} = Traffic;
// Номер выпуска берём из адреса game.js в index.html. Все ресурсы
// одного выпуска имеют общий номер, чтобы браузер обновил и модель, и стили.
const gameVersion=new URL(document.currentScript.src).searchParams.get("v");
// Время показа сообщения и стрелок на карте в реальных секундах.
const eventSeconds=5;
// Подсказки на заставке в реальных секундах, независимо от скорости игры.
// first — ожидание до первого показа, visible — обычный показ, gap — перерыв.
// afterGreen — сколько минимум показывать результат после нажатия и смены сигнала.
// Все значения положительные. Без нажатий показы начинаются на 3-й, 23-й, 43-й секунде.
// fade — длительность каждого перехода в секундах. Появление и исчезновение
// входят во время показа. Например, при 0.5 из 10 секунд кнопки полностью видны 9.
const previewTiming={first:3,visible:10,gap:10,afterGreen:2,fade:0.5};
const speeds = [1, 2, 5]; // Доступные множители игрового времени.
// Интервал сохранения в игровых секундах, целое число больше нуля.
// 10 чаще обновляет историю, 60 уменьшает число записей в хранилище.
const saveInterval = 30;
// Файл содержит полные ряды для 50 партий. Размер ограничен до разбора JSON.
const maxArchiveMB=32;
const cycleLabel="Автомат по заданным светофорным циклам";
const detectorLabel="Автомат по детекторам потока";
const sides = ["Слева", "Сверху", "Справа", "Снизу"]; // Порядок въездов модели.
const city = createCity($("city"));
const directions = [$("horizontal"), $("vertical")];
window.addEventListener("error", event=>{
  $("error").hidden=false;
  $("error").textContent="Ошибка игры. " + event.message;
});
// Начальная партия, сброс и резерв для старых записей используют один вариант.
const defaultRound=$("duration").querySelector("option[selected]");
let rates = config.rates.slice(), turns = Traffic.defaultTurns(), duration = Number(defaultRound.value);
$("duration").value=defaultRound.value;
const defaultBuses=()=>sides.map(()=>config.busShare);
let busShares=defaultBuses();
let state = create(rates,turns,busShares), original, cyclic, adaptive;
// Обычный день и свои настройки продолжают заставку. Испытания начинают
// с фиксированной расстановки, чтобы время выбора не влияло на результат.
let plan=Scenarios.list[0], scenarioSeed=0, flowSecond=-1, eventUntil=0;
const custom={id:"custom",version:1,title:"Свой сценарий",question:"Сам настроил. Справишься?"};
// Игрок выбирает режим один раз. Повтор из архива не меняет этот выбор.
const modeKey="regulator.competition.v1";
// Уровень хранится отдельно от сценария. Для повтора используем уровень
// самой партии, не перезаписывая предпочтение игрока в браузере.
const levelKey="regulator.detectorLevel.v1";
const levelHelp={
  easy:"Видит, есть ли машины и ждут ли пешеходы. Может раньше закрыть свободное направление.",
  medium:"Считает людей в транспорте и у переходов. Чем дольше они ждут, тем выше их приоритет.",
  hard:"Прогнозирует разгон и проезд очереди, учитывает ожидание пешеходов и даёт приоритет автобусам."
};
let detectorLevel=config.defaultDetectorLevel;
let competition=config.competitionModeByDefault;
try {
  const level=localStorage.getItem(levelKey);
  if(Object.hasOwn(levelHelp,level)) detectorLevel=level;
  const saved=localStorage.getItem(modeKey);
  if(saved!==null) competition=saved==="true";
} catch { /* При недоступном хранилище выбор действует в этой вкладке. */ }
let ranked=false, warmup=0, demoTicks=0, previewStart=performance.now(), roundInfo;
let previewEnd=0, previewTarget=null;
let pauseStart=null, pauseSeconds=0, pauseCount=0, maxSpeed=1, commands=[];
const regularHelp=$("instructions").textContent;
function rangeText(profile) {
  return "Дальность детекторов — "+profile.range+" м.";
}
for(const id of Object.keys(levelHelp)) {
  const item=Traffic.detectorProfile(id);
  const label=document.createElement("label"), radio=document.createElement("input");
  radio.type="radio";
  radio.name="detector-level";
  radio.value=id;
  radio.checked=id===detectorLevel;
  radio.onchange=()=>{
    detectorLevel=id;
    reflectMode();
    try {localStorage.setItem(levelKey,id);}
    catch {notice("Браузер не сохранил уровень. Он действует до перезагрузки.");}
  };
  label.append(radio,item.title);
  $("level-options").append(label);
}
function reflectMode() {
  const detector=Traffic.detectorProfile(detectorLevel);
  put($("version"),"v"+gameVersion+" · Детекторы "+Traffic.detectorVersion+" · "+detector.title);
  put($("level-help"),levelHelp[detectorLevel]+" "+rangeText(detector));
  $("competition").checked=competition;
  $("scenario-cup").toggleAttribute("hidden",!competition);
  $("duration").querySelector('[value="0"]').disabled=competition;
  const city=$("choices").querySelector('[data-scenario="city"] span');
  if(city) city.textContent=competition ? "Каждые 45 секунд потоки меняются. Порядок событий одинаков для всех." :
    Scenarios.list.find(item=>item.id==="city").description;
  if($("endless")) {
    $("endless").disabled=competition;
    $("endless").querySelector("span").textContent=competition ?
      "Для игры без ограничения снимите галочку соревнования." :
      "События меняются каждые 45 секунд. Завершите партию через меню паузы.";
  }
}
$("competition").onchange=()=>{
  competition=$("competition").checked;
  // Если выбрали соревнование во время бессрочной заставки, задаём конечный раунд.
  if(competition && !duration) {
    duration=plan.seconds || Number(defaultRound.value);
    put($("chosen"),plan.title+" · "+duration/60+" мин");
    $("choose").click();
    notice("Для соревнования выбрано время "+duration/60+" мин.");
  }
  reflectMode();
  try {localStorage.setItem(modeKey,String(competition));}
  catch {notice("Браузер не сохранил режим. Он действует до перезагрузки.");}
};

function choosePlan(item,seconds=item.seconds) {
  plan=item;
  warmup=item.warmupSeconds || 0;
  duration=seconds;
  rates=item.frames ? item.frames[0].slice(1) : config.rates.slice();
  turns=Traffic.defaultTurns();
  busShares=defaultBuses();
  home();
}

// Меняем спрос раз в модельную секунду до обновления всех трёх копий.
// Каждый участник соревнования получает один и тот же поток независимо от очереди.
function updateFlow() {
  const second=Math.floor(state.ticks*config.step);
  if(second===flowSecond) return;
  flowSecond=second;
  const flow=Scenarios.demand(plan,second,scenarioSeed);
  for(const copy of [state,cyclic,adaptive]) Scenarios.apply(copy,flow,turns,config);
  if(flow.message) {
    put($("event"),flow.message);
    $("event").hidden=false;
    // Номер въезда совпадает с порядком в настройках. Полный текст уже
    // озвучивается под таймером, поэтому подписи на карте декоративные.
    const markers=$("sources");
    markers.replaceChildren();
    for(const side of flow.sources) {
      const badge=document.createElement("span");
      badge.dataset.side=side;
      badge.textContent=flow.label+" "+["→","↓","←","↑"][side];
      markers.append(badge);
    }
    markers.hidden=false;
    // Отмеряем время чтения независимо от ускорения симуляции.
    eventUntil=performance.now()+eventSeconds*1000;
  }
}
let pilot=false, autoTicks=0, sessionId, previousRecords, profile;
// Смена названия не затрагивает ключ локального архива партий.
$("game-title").textContent=config.title.trim();
document.title=config.title.trim()+" — игра о городском движении";
let mode = "demo", speed = 1, elapsed = 0, last = performance.now();
const modal = $("modal");

// Меняем текст только при изменении значения, чтобы не перестраивать интерфейс каждый кадр.
function put(node, value) {
  if (node.textContent !== String(value)) node.textContent = value;
}

// До часа хватает минут и секунд. В длинной игре показываем и часы.
function timeText(seconds) {
  const n=Math.floor(seconds);
  const parts=[Math.floor(n/60)%60,n%60];
  if(n>=3600) parts.unshift(Math.floor(n/3600));
  return parts.map(v=>String(v).padStart(2,"0")).join(":");
}

// Для пробы используем настоящие кнопки и сигналы. На низком экране
// оставляем доступными стартовую карточку и счётчики.
function fitPreview() {
  if(mode!=="demo" || $("controls").hidden) return;
  const intro=$("intro").getBoundingClientRect();
  const stats=document.querySelector(".stats").getBoundingClientRect();
  const controls=$("controls");
  controls.classList.remove("paired");
  const [horizontal,vertical]=directions;
  for(const button of directions) button.hidden=false;
  const overlaps=(r,b)=>r.left<b.right && r.right>b.left && r.top<b.bottom && r.bottom>b.top;
  // Если над дорогой мало места, показываем обе кнопки под перекрёстком.
  if(overlaps(vertical.getBoundingClientRect(),intro)) {
    controls.style.setProperty("--preview-top",horizontal.getBoundingClientRect().top+"px");
    controls.classList.add("paired");
  }
  for(const button of directions) {
    const rect=button.getBoundingClientRect();
    button.hidden=overlaps(rect,intro) || overlaps(rect,stats);
  }
}
function previewControls(now) {
  const {first,visible,gap,afterGreen}=previewTiming;
  // Не сдвигаем previewStart — он нужен для истории партии. Ждём и минимальный
  // зелёный, и жёлтый, и освобождение перекрёстка, сколько бы они ни заняли.
  if(previewTarget!==null && state.phase==="green" && state.axis===previewTarget) {
    previewEnd=Math.max(previewEnd,now+afterGreen*1000);
    previewTarget=null;
  }
  // Отсчитываем перерыв от конца продлённого показа. После долгого отсутствия
  // во вкладке сразу пропускаем все уже закончившиеся интервалы.
  const next=previewEnd+gap*1000;
  if(previewTarget===null && now>=next) {
    const period=(visible+gap)*1000;
    previewEnd+=period*(1+Math.floor((now-next)/period));
  }
  const show=previewTarget!==null || (now>=previewStart+first*1000 && now<previewEnd);
  const controls=$("controls");
  // Кнопки остаются активными до конца затухания. Новый запрос отменяет его.
  controls.classList.toggle("fading",show && previewTarget===null && now>=previewEnd-previewTiming.fade*1000);
  if(controls.hidden===show) {
    controls.hidden=!show;
    if(show) {refresh();fitPreview();}
  }
}
function refresh() {
  const {queued, waiting, counts} = stats(state);
  put($("queue"), queued);
  put($("waiting"), waiting);
  put($("passed"), state.score.passengers);
  put($("passed-cars"), state.score.cars);
  if (mode === "demo" && $("controls").hidden) return;
  if (mode !== "demo") {
    put($("delay"), Math.round(state.score.delay / 60));
    const played=Math.floor(state.ticks*config.step);
    put($("clock-label"),duration ? "Осталось" : "Прошло");
    put($("time"),timeText(duration ? Math.max(0,duration-played) : played));
    put($("opponent"), "Циклы · "+cyclic.score.passengers+" пасс.");
    put($("detector-count"), "Детекторы · "+adaptive.score.passengers+" пасс.");
  }
  const green = state.phase === "green";
  directions.forEach((button,axis)=>{
    const open = state.axis === axis && green;
    const next = state.request === axis;
    const tag = open ? "open" : next ? "next" : "closed";
    if (button.dataset.state !== tag) button.dataset.state = tag;
    const action=next ? "Далее" : !green || state.request!==null ? "Смена сигнала" :
      mode!=="demo" && pilot ? "Взять управление" : open ? "Нажми, чтобы закрыть" : "Нажми, чтобы открыть";
    put(button.querySelector("em"),action);
    put(button.querySelector("small"),"Очередь "+(counts[axis]+counts[axis+2])+" ТС");
  });
  const min = Math.max(0, Math.ceil(config.green - state.age));
  if(mode==="demo") {
    if(green && min && state.request!==null)
      put(directions[state.request].querySelector("em"),"Смена через "+min+" с");
    return;
  }
  put($("hint"), !green ? (state.phase === "yellow" ? "Жёлтый сигнал" : "Освобождаем перекрёсток")
    : state.request !== null ? (min ? "Смена через " + min + " с" : "Завершаем проезд")
    : pilot ? "Автоуправление по детекторам"
    : "");
  $("hint").hidden=!$("hint").textContent;
}

function layout() {
  const demo = mode === "demo";
  previewTarget=null;
  previewEnd=previewStart+(previewTiming.first+previewTiming.visible)*1000;
  $("controls").classList.remove("paired","fading");
  $("controls").style.setProperty("--preview-fade",previewTiming.fade+"s");
  $("controls").classList.toggle("preview",demo);
  for(const button of directions) button.hidden=false;
  put($("challenge"),plan.question);
  put($("chosen"),plan.title+" · "+(duration ? duration/60+" мин" : "∞"));
  $("event").hidden=$("sources").hidden=true;
  for (const id of ["intro","archive"]) $(id).hidden = !demo;
  for (const id of ["controls","clock","pause","pilot","loss","hint"]) $(id).hidden = demo;
  reflectMode();
  $("time-cup").toggleAttribute("hidden",demo || !ranked);
  $("pilot").disabled=ranked && !demo;
  $("pilot").hidden=demo || ranked;
  $("instructions").textContent=ranked ?
    "В соревновании управляйте вручную. Пауза и ускорение разрешены. Продолжите до конца раунда для зачёта." : regularHelp;
  // Ускорение заставки не должно отнимать первые секунды новой партии.
  speed = 1;
  put($("speed"), "×1");
  elapsed = 0;
  refresh();
  city.draw(state);
}

// Время ожидания на заставке не засчитывается. Для повтора сохраняется
// исходный кадр, включая остаток текущей фазы и очередь за экраном.
// Сравниваем только одинаковые условия. Сохраняем их точно, без округления
// и без настроек внешнего вида. Короткий код для таблиц вычисляет блокнот.
function taskKey(detectorProfile) {
  const {title,showLabgradLogo,rememberPlayerByDefault,competitionModeByDefault,defaultDetectorLevel,
    detectorLevels,easyEarlySwitch,mediumRatio,busPriority,busyGreen,busShare,customBusShares,...model}=config;
  model.detectorProfile=detectorProfile;
  model.busShares=busShares;
  return JSON.stringify([gameVersion,Traffic.detectorVersion,plan.id,plan.version,
    duration,rates,turns,warmup,scenarioSeed,model]);
}
function start(replay,seed,competitive=competition,level=detectorLevel) {
  flowSecond=-1;
  if(!replay) {
    ranked=competitive && duration>0;
    scenarioSeed=seed ?? (plan.id==="city" && !ranked ? Math.floor(Math.random()*4294967296) : 0);
    const demoSimulationSeconds=mode==="demo" && seed===undefined ? state.ticks*config.step : 0;
    const demoRealSeconds=seed===undefined ? (performance.now()-previewStart)/1000 : 0;
    if(ranked || plan.frames || warmup) {
      state=create(plan.initialRates || rates,turns,busShares);
      // События сценария и игровой таймер запускаются только после подготовки.
      for(let i=0;i<Math.round(warmup/config.step);i++) tick(state,"normal");
      if(plan.initialRates) Scenarios.apply(state,{rates},turns,config);
    }
    demoTicks=state.ticks;
    const detectorProfile=Traffic.detectorProfile(level);
    roundInfo={detectorProfile,gameMode:ranked ? "competition" : "normal",simulationStep:config.step,
      demoSimulationSeconds,demoRealSeconds,initialSimulationSeconds:demoTicks*config.step,
      competitionKey:ranked ? taskKey(detectorProfile) : undefined};
    original = startFrom(state);
  }
  if(replay) roundInfo={...roundInfo,demoRealSeconds:0,demoSimulationSeconds:0};
  state = startFrom(original);
  cyclic = startFrom(original);
  adaptive = startFrom(original);
  profile=Records.openProfile(config.rememberPlayerByDefault);
  pauseStart=null;
  pauseSeconds=pauseCount=0;
  maxSpeed=1;
  commands=[];
  previousRecords=Records.list;
  sessionId=Date.now();
  while(Records.list.some(r=>r.id===sessionId)) sessionId++;
  setPilot(false);
  autoTicks=0;
  last=performance.now();
  mode = "play";
  modal.close();
  layout();
}
function home() {
  previewStart=performance.now();
  if(competition && !duration) duration=plan.seconds || Number(defaultRound.value);
  state = create(rates,turns,busShares);
  mode = "demo";
  modal.close();
  layout();
}

function show(kind) {
  put($("heading"), {scenarios:"Выберите сценарий",about:"Как играть",options:"Настроить свой сценарий",results:"Итоги партии",pause:"Пауза",library:"История партий"}[kind]);
  for (const id of ["options","library","about","scenarios"]) $(id).hidden=kind!==id;
  $("instructions").hidden = $("pause-actions").hidden = kind!=="pause";
  $("results").hidden = kind!=="pause" && kind!=="results";
  $("close").hidden = kind==="pause";
  const report=kind==="results", archived=report && mode==="demo";
  $("finish-actions").hidden=!report;
  $("replay").hidden=$("replay-info").hidden=!archived;
  $("record-form").hidden=true;
  $("close").className=report || ["options","scenarios","library","about"].includes(kind) ? "secondary" : "minor";
  if(report) $("finish-actions").append($("again"),$("close"));
  else $(kind==="options" ? "option-actions" : "footer-actions").append($("close"));
  if(kind==="pause") $("pause-actions").append($("again"));
  $("again").hidden = mode==="demo";
  $("backup").hidden = !Records.warning;
  notice(kind==="options" ? "" : Records.warning);
  put($("close"), kind==="options" ? "Отмена" : kind==="library" ? "Назад" : mode==="demo" ?
    (kind==="results" ? "К истории" : "Закрыть") : "На стартовый экран");
  if (!modal.open) modal.showModal();
  modal.scrollTop=0;
}

function notice(text) {
  $("notice").hidden=!text;
  put($("notice"),text);
}

// Сохраняем числа для всех трёх копий на одном шаге. После продолжения
// партии новые проезды не должны менять уже записанные таблицы.
function saveResult() {
  const result=structuredClone({formatVersion:2,id:sessionId,startedAt:new Date(sessionId).toISOString(),
    ...roundInfo,completed:Boolean(duration && state.ticks*config.step>=duration),
    pauseCount,pauseSeconds,maxSpeed,commands,sourceId:profile.sourceId,playerName:profile.playerName,
    gameVersion,detectorVersion:Traffic.detectorVersion,demoTicks,duration:state.ticks*config.step,planned:duration,
    scenario:{id:plan.id,title:plan.title,version:plan.version,seed:scenarioSeed,warmupSeconds:warmup,source:plan===custom ? "custom" : "builtin"},
    assisted:autoTicks*config.step,rates,turns,busShares,player:Traffic.report(state),auto:Traffic.report(cyclic),detectors:Traffic.report(adaptive)});
  if(state.ticks) Records.merge([result]);
  return result;
}
function pause() {
  if(mode!=="play" || modal.open) return;
  pauseStart=performance.now();
  pauseCount++;
  const result=saveResult();
  displayResult(result,"pause");
  if(result.duration && !Records.warning) notice("Результат сохранён. Выход без сохранения отменит эту запись.");
}
function endPause(){
  if(pauseStart===null) return;
  pauseSeconds+=(performance.now()-pauseStart)/1000;
  pauseStart=null;
  last=performance.now();
}
function finish() {
  mode="done";
  displayResult(saveResult());
}
function playedText(r) {
  const played=timeText(r.duration);
  if(r.planned===0) return played+" · Без ограничения";
  if(r.planned>r.duration) return played+" из "+timeText(r.planned);
  return played;
}
function controlText(r) {
  if(!r.assisted) return "Вручную";
  return r.assisted===r.duration ? "Автоуправление" : "С автоуправлением";
}

// Таблицы разделены, чтобы и в портретной ориентации было видно все столбцы.
// Пешеходы сгруппированы по направлению шага, машины — по исходному въезду.
function showFlows(result,participants) {
  const box=$("flows");
  box.replaceChildren();
  $("breakdown").open=false;
  $("breakdown").hidden=participants.some(([,side])=>!side.directions);
  if($("breakdown").hidden) return;
  function paragraph(text) {
    const p=document.createElement("p");
    p.className="note";
    p.textContent=text;
    box.append(p);
  }
  function table(title,columns,rows) {
    const el=document.createElement("table");
    el.createCaption().textContent=title;
    const tr=el.createTHead().insertRow();
    for(const name of columns) {
      const cell=document.createElement("th");
      cell.textContent=name;
      tr.append(cell);
    }
    const body=el.createTBody();
    for(const row of rows) {
      const line=body.insertRow();
      for(const value of row) line.insertCell().textContent=value;
    }
    box.append(el);
  }
  paragraph("Въезд указан со стороны прибытия. ОТ входит в число ТС и в прямой поток. Повороты указаны со стороны водителя.");
  for(const [name,side] of participants) {
    table(name+" · транспорт",["Въезд","Все ТС","ОТ","Прямо","Направо","Налево"],
      side.directions.map((r,i)=>[sides[i],r.straight+r.right+r.left,r.buses,r.straight,r.right,r.left]));
  }
  paragraph("Пешком и на ровере учитывается направление движения по экрану на обеих параллельных зебрах. Ребёнок в коляске тоже учитывается.");
  const arrows=["→ Вправо","↓ Вниз","← Влево","↑ Вверх"];
  for(const [name,side] of participants) {
    table(name+" · завершённые переходы",["Куда","Люди","Роверы"],
      side.directions.map((r,i)=>[arrows[i],r.people,r.rovers]));
  }
  if(result.turns) table("Заданные доли легковых, %",["Въезд","Прямо","Направо","Налево"],
    result.turns.map(([r,l],i)=>[sides[i],100-r-l,r,l]));
}
// Для архивной партии показываем только тот автомат, который тогда участвовал.
function verdict(node,player,auto) {
  const delta=Math.round((auto.delay-player.delay)/6)/10;
  node.dataset.result=delta>0 ? "win" : delta<0 ? "loss" : "tie";
  // Победитель определяется только по потерям пассажиров. У очереди
  // и числа проехавших свой цвет, поскольку они могут дать другой результат.
  put(node,delta===0 ? "Потери времени одинаковы" :
    delta>0 ? "Вы выиграли по времени" : "Автомат выиграл по времени");
  if(delta!==0) {
    const saving=document.createElement("span");
    put(saving,"Экономия — "+
      Math.abs(delta).toLocaleString("ru-RU")+" пасс·мин.");
    node.append(saving);
  }
}

// Из истории воспроизводим спрос и плановую длительность. У старых файлов
// без долей поворотов берём значения из настроек и заранее сообщаем об этом.
function prepareReplay(result) {
  const seconds=result.planned ?? result.duration;
  const supported=Array.from($("duration").options).some(o=>+o.value===seconds);
  const saved=result.scenario;
  // В первой версии электрички пассажиры чаще возвращались к станции.
  // Сохраняем исходные маршруты для повторов из старого архива.
  const legacyTrain=saved?.id==="train" && saved.version===1;
  const match=legacyTrain ? {...Scenarios.list.find(p=>p.id==="train"),version:1,routes:undefined} :
    saved ? [...Scenarios.list,custom].find(p=>p.id===saved.id && p.version===saved.version) : custom;
  if(!match) {
    $("replay").disabled=true;
    put($("replay-info"),"Этот выпуск сценария недоступен. Результаты сохранены.");
    return;
  }
  const possible=result.rates.every(rate=>rate<=1500);
  $("replay").disabled=!possible;
  put($("replay-info"),possible ?
    (result.gameMode==="competition" ? "Соревновательный режим. Старт фиксирован для текущей версии модели." :
      match.frames ? "Повторим сценарий с тем же порядком событий." :
      "Новая партия с теми же потоками. Начальная расстановка может отличаться.")+
    " Уровень сложности при повторе — "+Traffic.detectorProfile(result.detectorProfile?.id ?? "hard").title+"."+
    (!result.turns ? " Доли поворотов не сохранены, применим стандартные." : "")+
    (!supported ? " Время раунда — "+defaultRound.textContent+"." : "") :
    "Для повтора нужны потоки не более 1500 ТС/ч на каждом въезде.");
  $("replay").onclick=()=>{
    plan=match;
    warmup=saved?.warmupSeconds ?? plan.warmupSeconds ?? 0;
    rates=result.rates.slice();
    busShares=result.busShares?.slice() ?? defaultBuses();
    turns=result.turns ? structuredClone(result.turns) : Traffic.defaultTurns();
    duration=supported ? seconds : +defaultRound.value;
    state=create(rates,turns,busShares);
    start(false,saved?.seed,result.gameMode==="competition",result.detectorProfile?.id ?? "hard");
  };
}

$("player-name").maxLength=Records.playerLimit;
$("record-name").maxLength=Records.nameLimit;
put($("record-limit"),Records.limit);
function displayResult(result,kind="results") {
  const both=Boolean(result.detectors);
  const oldDetector=result.difficulty==="hard";
  const firstLabel=oldDetector ? detectorLabel : cycleLabel;
  const participants=[["Вы",result.player],[firstLabel,result.auto]];
  if(both) participants.push([detectorLabel,result.detectors]);
  showFlows(result,participants);
  put($("cycle-label"),firstLabel);
  $("detector-result").hidden=!both;
  verdict($("verdict"),result.player,result.auto);
  if(both) {
    const level=result.detectorProfile ? "уровень сложности "+result.detectorProfile.title : "уровень не записан";
    put($("detector-label"),detectorLabel+" · "+level);
    verdict($("detector-verdict"),result.player,result.detectors);
  }
  const help=result.assisted ? " · Автоуправление "+(both || oldDetector ? "по детекторам" : "по циклам")+
    " — "+timeText(result.assisted) : "";
  const episode=result.scenario;
  put($("summary"),(episode ? episode.title+" · v"+episode.version+" · " : "")+new Date(result.id).toLocaleString("ru-RU")+help+
    ". Начальный поток слева, сверху, справа и снизу — "+result.rates.join(", ")+" ТС/ч. "+
    (episode?.warmupSeconds ? "Подготовка — "+episode.warmupSeconds+" с. " : "")+
    (result.busShares ? "Доли автобусов в том же порядке — "+result.busShares.map(busPercent).join(", ")+". " : "")+
    (result.detectorProfile ? rangeText(result.detectorProfile)+" " : "")+
    (result.gameVersion ? "Игра v"+result.gameVersion+" · Детекторы "+result.detectorVersion : "Версия не записана."));

  const columns=participants.map(([,side])=>side);
  Results.render(columns,result.duration,oldDetector);
  const history=$("history");
  history.closest("details").open=false;
  history.replaceChildren();
  if(columns.some(s=>s.history.some(rows=>rows[0]?.start>0))) {
    history.append("Показаны только последние интервалы. Итоги рассчитаны за всю партию.");
  }
  for (const [label,side] of participants) {
    side.history.forEach((rows,i)=>{
      const heading=document.createElement("b");
      heading.textContent=label+" · "+(i ? "Вверх и вниз" : "Влево и вправо");
      const band=document.createElement("div");
      band.className="band";
      const names={green:"Зелёный",yellow:"Жёлтый",red:"Красный"};
      for (const r of rows) {
        const chip=document.createElement("span");
        chip.className=r.color;
        chip.textContent=r.duration.toLocaleString("ru-RU",{maximumFractionDigits:2});
        chip.title=names[r.color]+" с "+r.start.toFixed(2)+" с";
        chip.setAttribute("aria-label",chip.title+", длительность "+chip.textContent+" с");
        band.append(chip);
      }
      history.append(heading,band);
    });
  }
  show(kind);
  if(mode==="demo") prepareReplay(result);
  const entry=Records.list.find(r=>r.id===result.id && r.sourceId===result.sourceId);
  const form=$("record-form"), archived=mode==="demo";
  form.hidden=!entry;
  $("player-name").value=entry?.playerName || "";
  $("record-name").value=entry?.name || "";
  // В истории редактируем только выбранную партию, даже если она из чужого файла.
  $("remember-label").hidden=archived;
  $("remember-player").checked=profile?.remember ?? config.rememberPlayerByDefault;
  $("record-source").hidden=!archived;
  put($("record-source"),entry?.sourceId ? "Код браузера · "+entry.sourceId : "Код браузера не записан");
  function saveNames() {
    if(!entry) return;
    const name=$("record-name").value.trim(), playerName=$("player-name").value.trim();
    Records.rename(entry.id,name,playerName,entry.sourceId);
    if(!archived) Records.saveProfile(playerName,$("remember-player").checked);
    $("record-name").value=name;
    $("player-name").value=playerName;
    $("backup").hidden=!Records.warning;
    notice(Records.warning || "Изменения сохранены.");
  }
  // Выход по кнопке или переход к другому полю тоже сохраняет подпись.
  form.onchange=saveNames;
  form.onsubmit=event=>{event.preventDefault();saveNames();};
  const title=kind==="pause" ? "Пауза" : result.planned>result.duration ? "Досрочно" : "Итоги партии";
  const type=result.gameMode==="competition" ?
    (result.completed || kind==="pause" ? "Соревнование" : "Соревнование вне зачёта") :
    result.gameMode==="normal" ? "Обычная игра" : "Архив";
  put($("heading"),title+" · "+playedText(result)+" · "+type);
}

function library() {
  const box=$("records");
  box.replaceChildren();
  if (!Records.list.length) box.textContent="Сохранённых партий пока нет.";
  for (const r of Records.list) {
    const button=document.createElement("button");
    const title=document.createElement("strong");
    title.textContent=[r.playerName || "Без имени",r.name,r.scenario?.title].filter(Boolean).join(" · ");
    button.append(title);
    button.append(r.gameMode==="competition" ? (r.completed ? "Соревнование · " : "Соревнование вне зачёта · ") :
      r.gameMode==="normal" ? "Обычная игра · " : "Архив · ");
    if(r.detectors) button.append(r.detectorProfile ? "Уровень сложности "+r.detectorProfile.title+" · " : "Уровень не записан · ");
    button.append(new Date(r.id).toLocaleString("ru-RU")+" · "+playedText(r)+
      " · "+r.player.passengers+" пасс."+(r.planned!==undefined ? " · "+controlText(r) : ""));
    button.onclick=()=>displayResult(r);
    box.append(button);
  }
  $("clear-history").disabled=$("export").disabled=!Records.list.length;
  show("library");
}
$("archive").onclick=library;
$("clear-history").onclick=()=>{
  const count=Records.list.length;
  if(!count || !confirm("Удалить все сохранённые партии в этом браузере ("+count+")? "+
    "Отменить удаление нельзя. Скачанные файлы истории сохранятся.")) return;
  const cleared=Records.clear();
  library();
  if(cleared) notice("История партий очищена.");
};
$("info").onclick=()=>{
  $("terms").open=false;
  show("about");
};
$("backup").onclick=$("export").onclick=Records.download;
$("import").onclick=()=>$("file").click();
$("file").onchange=async event=>{
  const file=event.target.files[0];
  if(!file) return;
  event.target.value="";
  try {
    if(file.size>maxArchiveMB*1000000) throw new Error("Размер файла превышает "+maxArchiveMB+" МБ.");
    const incoming=Records.parse(await file.text());
    Records.merge(incoming);
    library();
    notice(Records.warning || "История обновлена. Записей — "+Records.list.length+".");
  } catch (e) {
    notice("Не удалось загрузить историю. Выберите сохранённый JSON-файл игры. "+e.message);
  }
};
// В форме доли заданы в процентах, в модели и истории — от 0 до 1.
function busPercent(share) {
  return (share*100).toLocaleString("ru-RU",{maximumFractionDigits:1})+"%";
}
// До сохранения все изменения остаются в форме.
const inputs = sides.map((side,i)=>{
  const panel=document.createElement("section");
  const detail=document.createElement("details");
  const title=document.createElement("summary");
  detail.append(title);
  function range(parent,name,max) {
    const label=document.createElement("label");
    const slider=document.createElement("input"),output=document.createElement("output");
    slider.type="range";
    slider.max=max;
    slider.min=0;
    slider.step=max===100?1:10;
    slider.setAttribute("aria-label",max===1500 ? side+" · ТС в час" : side+" · "+name);
    label.append(name,slider,output);
    parent.append(label);
    return slider;
  }
  const rate=range(panel,side,1500);
  const bus=range(panel,"Автобусы",100);
  bus.step=0.1;
  bus.parentElement.className="bus-share";
  const right=range(detail,"Направо",100),left=range(detail,"Налево",100);
  const bars=document.createElement("div");
  bars.className="shares";
  for(let n=0;n<3;n++) bars.append(document.createElement("span"));
  function update(active=right) {
    const other=active===right ? left : right;
    const {adjacent,straight}=Traffic.distribute(+active.value,+other.value);
    other.value=adjacent;
    for (const el of [rate,right,left]) el.nextElementSibling.value=el.value+(el===rate ? "" : "%");
    const share=+bus.value/100;
    bus.nextElementSibling.value=busPercent(share);
    const hourly=Traffic.volumes(+rate.value,[+right.value,+left.value],share);
    title.replaceChildren();
    for (const [label,percent,volume] of [["Прямо",straight,hourly.straight],
      ["Направо",right.value,hourly.right],["Налево",left.value,hourly.left]]) {
      const item=document.createElement("span");
      item.textContent=label+" "+percent+"% (≈"+volume+")";
      title.append(item);
    }
    const buses=document.createElement("small");
    buses.textContent="Автобусы ≈"+hourly.buses+" ТС/ч · Легковые ≈"+(+rate.value-hourly.buses)+" ТС/ч";
    title.append(buses);
    [straight,right.value,left.value].forEach((v,j)=>bars.children[j].style.width=v+"%");
  }
  rate.oninput=bus.oninput=()=>update();
  right.oninput=()=>update(right);
  left.oninput=()=>update(left);
  detail.open=i===0;
  panel.append(bars,detail);
  $("rates").append(panel);
  return {rate,bus,right,left,update};
});
function fill(values, percentages, seconds, shares) {
  inputs.forEach(({rate,bus,right,left,update},i)=>{
    bus.value=shares[i]*100;
    rate.value=values[i];
    [right.value,left.value]=percentages[i];
    update();
  });
  $("duration").value=seconds;
}
// Карточка возвращает на живую заставку. Время задания идёт с «Попробовать».
$("choose").onclick=()=>{
  const choices=$("choices");
  choices.replaceChildren();
  $("settings").setAttribute("aria-pressed",String(plan===custom));
  for(const item of Scenarios.list) {
    const button=document.createElement("button");
    button.dataset.scenario=item.id;
    button.setAttribute("aria-pressed",String(item===plan && duration!==0));
    for(const [tag,value] of [["strong",item.title],
        ["small",item.seconds/60+" мин · Сложность "+item.level+" из 5"],["span",item.description]]) {
      const part=document.createElement(tag);
      part.textContent=value;
      button.append(part);
    }
    button.onclick=()=>choosePlan(item);
    choices.append(button);
    if(item.id==="city") {
      const endless=document.createElement("button");
      const title=document.createElement("strong");
      title.textContent="Город не спит — время без ограничений";
      const description=document.createElement("span");
      description.textContent="События меняются каждые 45 секунд. Завершите партию через меню паузы.";
      endless.setAttribute("aria-pressed",String(item===plan && !duration));
      endless.append(title,description);
      endless.id="endless";
      endless.onclick=()=>choosePlan(item,0);
      choices.append(endless);
    }
  }
  reflectMode();
  show("scenarios");
};
$("settings").onclick = ()=>{
  fill(rates,turns,duration,plan===custom ? busShares : config.customBusShares);
  show("options");
};
$("defaults").onclick = ()=>{
  fill(config.rates,Traffic.defaultTurns(),defaultRound.value,config.customBusShares);
};
$("apply").onclick = ()=>{
  // Подготовка сохраняется у готовых сценариев и в повторах старых партий.
  warmup=0;
  busShares=inputs.map(el=>+el.bus.value/100);
  plan=custom;
  rates=inputs.map(el=>Number(el.rate.value));
  turns=inputs.map(el=>[+el.right.value,+el.left.value]);
  duration = Number($("duration").value);
  home();
};
// Возврат к ручному управлению сохраняет уже начавшуюся смену сигналов.
function setPilot(active) {
  pilot=active && !ranked;
  $("pilot").setAttribute("aria-pressed",String(active));
  $("pilot").title=active ? "Вернуть ручное управление" : "Включить автоуправление по детекторам";
}
$("pilot").onclick=()=>{setPilot(!pilot);refresh();};
directions.forEach((button,axis)=>button.onclick = ()=>{
  if(mode==="demo" && !$("controls").hidden && !modal.open) {
    select(state,axis);
    // Нажатие на зелёную кнопку открывает противоположное направление.
    previewTarget=state.request;
    $("controls").classList.remove("fading");
  } else if (mode === "play") {
    setPilot(false);
    commands.push([state.ticks,axis]);
    select(state,axis);
  }
  refresh();
});
$("play").onclick = ()=>start(false);
$("pause").onclick = pause;
$("resume").onclick = ()=>{endPause();modal.close();};
$("save-exit").onclick=()=>{
  endPause();
  saveResult();
  home();
  if(Records.warning) library();
};
$("discard").onclick=()=>{
  Records.discard(sessionId,previousRecords);
  home();
  if(Records.warning) {
    library();
    notice("Не удалось подтвердить удаление автосохранения в браузере. "+Records.warning);
  }
};
$("speed").onclick = ()=>{
  speed = speeds[(speeds.indexOf(speed)+1)%speeds.length];
  if(mode==="play") maxSpeed=Math.max(speed,maxSpeed);
  put($("speed"), "×"+speed);
};
$("again").onclick = ()=>{
  if (mode === "done" || confirm("Начать заново с исходной ситуации? Продолжить текущую партию будет нельзя.")) start(true);
};
// Закрытие паузы продолжает партию. После финиша обязательно создаём
// движущуюся заставку, иначе игра останется в остановленном режиме done.
function dismissMenu() {
  if (mode==="done") home();
  else if (mode==="demo" && !$("results").hidden) library();
  else {endPause();modal.close();}
}
// Отмена возвращает к выбору без применения ползунков. Крестик, Esc
// и нажатие за пределами окна по-прежнему закрывают всё меню.
$("close").onclick=()=>{
  if(!$("options").hidden) {
    show("scenarios");
    $("settings").focus();
  } else dismissMenu();
};
$("dismiss").onclick=dismissMenu;
modal.oncancel=event=>{
  event.preventDefault();
  dismissMenu();
};
// Страховка для браузеров, закрывающих диалог без события cancel.
modal.onclose=()=>{if(!modal.open) endPause();if(!modal.open && mode==="done") home();};
// Не закрываем окно при отпускании ползунка за границей или клике по отступу.
function outsideMenu(event) {
  const box=modal.getBoundingClientRect();
  return event.target===modal && (event.clientX<box.left || event.clientX>box.right ||
    event.clientY<box.top || event.clientY>box.bottom);
}
let pressedOutside=false;
modal.onpointerdown=event=>{pressedOutside=outsideMenu(event);};
modal.onclick=event=>{
  if(pressedOutside && outsideMenu(event)) dismissMenu();
  pressedOutside=false;
};
document.addEventListener("visibilitychange",()=>{
  last = performance.now();
  if (document.hidden) pause();
});
window.addEventListener("pagehide",()=>{if(mode==="play" && !modal.open) saveResult();});
function resize() {
  city.resize();
  city.draw(state);
  fitPreview();
}
window.addEventListener("resize",resize);
resize();
layout();

// Накопитель переводит время браузера в целые шаги модели.
// После переключения вкладок не пытаемся быстро отыграть пропущенную паузу.
function frame(now) {
  if (!modal.open && !document.hidden && mode !== "done") {
    elapsed += Math.min(0.25, Math.max(0, now - last) / 1000) * speed;
    let changed = false;
    while (elapsed >= config.step) {
      if(mode==="play" && plan.frames) updateFlow();
      tick(state,mode==="demo" ? "normal" : pilot ? roundInfo.detectorProfile.id : false);
      if (mode === "play") {
        tick(cyclic,"normal");
        tick(adaptive,roundInfo.detectorProfile.id);
        if(pilot) autoTicks++;
      }
      elapsed -= config.step;
      changed = true;
      if (mode === "play" && duration && state.ticks >= duration / config.step) {
        finish();
        break;
      }
      if(mode==="play" && state.ticks%Math.round(saveInterval/config.step)===0) saveResult();
    }
    if(mode==="demo") previewControls(now);
    if (changed) refresh();
    city.draw(state, mode === "done" ? 1 : elapsed / config.step);
  }
  if(!$("event").hidden && performance.now()>=eventUntil) $("event").hidden=$("sources").hidden=true;
  last = now;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
