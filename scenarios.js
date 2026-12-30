// Сценарии перекрёстка. По игровому времени возвращаем актуальный спрос
// и сообщение. Один расчёт применяется к игроку и обоим автоматам.
// Примеры изменения сценариев и единицы измерения — в docs/scenarios.md.
"use strict";
const Scenarios=(()=>{
  // seconds — длительность в секундах, level — сложность от 1 до 5.
  // В frames каждая строка задаёт секунду и ТС/ч слева, сверху, справа, снизу.
  // Значения от 1 до 1500. Между строками поток меняется плавно.
  // step:true переключает его сразу. При изменении задачи повышайте version.
  // events — секунда, текст под таймером, номера въездов и подпись на карте.
  // Стороны идут по часовой стрелке от левой (0) до нижней (3).
  const list=[
    {id:"day",question:"Сможешь управлять движением?",version:1,title:"Обычный день",seconds:180,level:1,
      description:"Распределите зелёное время между четырьмя въездами. Потоки постоянны."},
    {id:"morning",question:"Все успеют на работу?",version:1,title:"Все на работу",seconds:300,level:2,
      description:"Слева растёт очередь в центр. Оставьте время и для боковых улиц.",
      frames:[[0,500,350,350,300],[60,800,400,400,350],[120,1200,450,450,400],
        [180,1450,500,500,450],[240,1100,450,450,400],[300,750,400,400,350]],
      events:[[30,"Поток слева растёт",[0],"Больше машин"],[180,"Утренний пик · 1 450 ТС/ч слева",[0],"Час пик"],[240,"Утренний поток спадает",[0],"Поток спадает"]]},
    {id:"evening",question:"Поможешь городу добраться домой?",version:1,title:"Все домой",seconds:300,level:2,
      description:"К концу смены основной поток переместится с горизонтали на вертикаль.",
      frames:[[0,1100,250,950,200],[60,1000,350,850,300],[120,800,600,700,500],
        [180,550,850,450,750],[240,350,1100,300,950],[300,250,1200,200,1000]],
      events:[[60,"Сверху и снизу всё больше машин",[1,3],"Больше машин"],[150,"Основной поток теперь по вертикали",[1,3],"Главный поток"]]},
    {id:"left",question:"Кому уступить дорогу?",version:1,title:"Все хотят налево",seconds:180,level:3,
      description:"Два встречных потока поворачивают налево. Следите за разрывами в потоке.",
      frames:[[0,710,360,710,360]],
      // Интервалы в секундах [начало, конец). Доля легковых налево в процентах.
      windows:[{from:25,to:130,approaches:[0,2],left:55}],
      events:[[25,"Слева и справа больше левых поворотов",[0,2],"Налево 55%"],[130,"Левые повороты снова редки",[0,2],"Меньше левых"]]},
    {id:"bus",question:"Кому дать зелёный?",version:1,title:"Один автобус или двадцать машин?",seconds:180,level:3,
      description:"Сверху и снизу идут автобусы. Решите, когда прервать плотный поток машин.",
      frames:[[0,1050,340,930,350]],
      // bus — вероятность автобуса от 0 до 1. При 0,4 примерно 4 из 10 машин — автобусы.
      windows:[{from:15,to:55,approaches:[1],bus:.4},{from:95,to:135,approaches:[3],bus:.4}],
      events:[[15,"Автобусный поток сверху",[1],"Автобусы"],[95,"Автобусный поток снизу",[3],"Автобусы"]]},
    {id:"wave",question:"Сможешь поймать волну?",version:1,title:"Зелёная волна",seconds:180,level:3,
      description:"Соседний светофор выпускает группы машин слева. Попробуйте поймать ритм.",
      frames:[[0,600,440,460,380]],
      // За 60 с приходит 10 машин с интервалом 2,5 с. Средний поток 600 ТС/ч.
      pulse:{approach:0,period:60,count:10,gap:2.5}},
    {id:"train",question:"Все успеют на пересадку?",version:2,title:"Электричка прибыла",seconds:300,level:4,
      description:"Две электрички привезут пассажиров. Дайте им перейти дорогу и пропустите автобусы.",
      frames:[[0,780,430,590,380]],
      // walk — средний интервал между группами в секундах. Станция за краем
      // карты, от неё до перехода нужно ещё пройти по тротуару.
      // Доли групп в процентах. Остаток (5%) возвращается к станции.
      routes:{straight:45,sideStreet:25,twoCrossings:25},
      windows:[{from:35,to:60,approaches:[1],bus:.3},{from:60,to:90,walk:.65,side:1},
        {from:155,to:180,approaches:[1],bus:.3},{from:180,to:220,walk:.55,side:1}],
      events:[[35,"Автобусы едут к станции",[1],"Автобусы"],[60,"Прибыла первая электричка",[1],"Электричка"],
        [155,"Новые автобусы у станции",[1],"Автобусы"],[180,"Прибыла вторая электричка",[1],"Электричка"]]},
    // Сначала 90 секунд плотного движения под управлением обычного автомата.
    // После передачи управления спрос снижается. За три минуты очередь можно разобрать.
    {id:"legacy",question:"Сумеешь разобрать пробку?",version:1,title:"Наследство предыдущей смены",seconds:180,level:4,
      description:"На въездах уже пробка. Поток ослабевает. Сократите очередь за три минуты.",
      warmupSeconds:90,initialRates:[1350,670,900,570],frames:[[0,530,290,450,240]]},
    {id:"city",question:"Сколько продержишься?",version:1,title:"Город не спит",seconds:600,level:5,
      description:"Каждые 45 секунд город меняет ритм. Каждый новый старт даёт другую последовательность.",
      frames:[[0,740,420,590,390]],period:45}
  ];
  // Для случайного города храним только число, задающее выбор событий.
  // Номер интервала позволяет повторить серию даже в бесконечной партии.
  const surprises=[
    {rates:[1350,300,950,300],message:"Плотный поток слева",sources:[0],label:"Плотный поток"},
    {rates:[300,1100,350,1150],message:"Растёт поток по вертикали",sources:[1,3],label:"Больше машин"},
    {rates:[650,520,700,450],walk:.8,message:"С тротуаров подходят группы людей",sources:[0,1,2,3],label:"Пешеходы"},
    {rates:[790,470,610,480],approaches:[1,3],bus:.28,message:"Чаще идут автобусы",sources:[1,3],label:"Автобусы"},
    {rates:[620,470,850,350],approaches:[2],left:60,message:"Справа многие едут налево",sources:[2],label:"Налево 60%"}
  ];
  function demand(plan,t,seed) {
    if(!plan?.frames) return null;
    const before=plan.frames.findLast(row=>row[0]<=t);
    const after=plan.frames.find(row=>row[0]>t);
    const part=after && !plan.step ? (t-before[0])/(after[0]-before[0]) : 0;
    const rates=before.slice(1).map((v,i)=>part ? v+(after[i+1]-v)*part : v);
    const window=plan.windows?.find(w=>t>=w.from && t<w.to);
    const [,message,sources,label]=plan.events?.find(e=>e[0]===t) ?? [];
    if(plan.period && t>=plan.period) {
      const n=Math.floor(t/plan.period);
      // Чётные и нечётные интервалы берут разные группы событий.
      // Номер эпохи замешиваем в seed без хранения всей истории.
      let value=(seed+Math.imul(n,0x9e3779b9))>>>0;
      value=Math.imul(value^(value>>>16),0x7feb352d);
      value=(value^(value>>>15))>>>0;
      const event=surprises[(n%2)+2*(value%(n%2 ? 2 : 3))];
      return {...event,message:t%plan.period===0 ? event.message : undefined};
    }
    if(plan.pulse) {
      const {approach,period,count,gap}=plan.pulse;
      const phase=t%period;
      rates[approach]=phase<count*gap ? 3600/gap : 0;
      const change=phase===0 || phase===count*gap;
      const side=["слева","сверху","справа","снизу"][approach];
      const signal=phase===0 ? "открыл" : "закрыл";
      return {rates,pulse:plan.pulse,sources:[approach],label:phase===0 ? "Выпуск машин" : "Пауза потока",
        message:change ? "Соседний светофор "+signal+" проезд "+side : undefined};
    }
    return {rates,...window,message,sources,label,routes:window?.side!==undefined ? plan.routes : undefined};
  }

  // Меняем только будущие прибытия. Существующие участники сохраняют
  // свой маршрут. При изменении темпа учитываем уже прошедшую часть интервала.
  function apply(state,flow,turns,config) {
    state.lanes.forEach((lane,i)=>{
      const rate=flow.rates[i];
      if(flow.pulse?.approach===i) {
        lane.period=flow.pulse.gap;
        if(!lane.rate || !rate) lane.next=config.step;
      } else if(rate && lane.rate) lane.next*=lane.rate/rate;
      lane.rate=rate;
      const active=flow.approaches?.includes(i);
      // По окончании автобусной волны возвращаем исходную долю этого въезда.
      lane.busShare=active && flow.bus!==undefined ? flow.bus : lane.baseBusShare;
      const [right,left]=turns[i];
      lane.left=(active ? flow.left ?? left : left)/100;
      lane.right=Math.min(right/100,1-lane.left);
    });
    const f=state.foot;
    const interval=flow.walk ?? config.walkInterval;
    f.next*=interval/(f.interval ?? config.walkInterval);
    f.interval=interval;
    f.side=flow.side;
    f.routes=flow.routes;
  }
  return {list,demand,apply};
})();
if(typeof module!=="undefined") module.exports=Scenarios;
