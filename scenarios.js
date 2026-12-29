// Сценарии перекрёстка. По игровому времени возвращаем актуальный спрос
// и сообщение. Один расчёт применяется к игроку и обоим автоматам.
// Примеры изменения сценариев и единицы измерения — в docs/scenarios.md.
"use strict";
const Scenarios=(()=>{
  // seconds — длительность в секундах, level — сложность от 1 до 5.
  // В frames каждая строка задаёт секунду и ТС/ч слева, сверху, справа, снизу.
  // Значения от 1 до 1500. Между строками поток меняется плавно.
  // step:true переключает его сразу. При изменении задачи повышайте version.
  // events — секунда и короткое сообщение по факту события.
  const list=[
    {id:"day",version:1,title:"Обычный день",seconds:180,level:1,
      description:"Распределите зелёное время между четырьмя въездами. Потоки постоянны."},
    {id:"morning",version:1,title:"Все на работу",seconds:300,level:2,
      description:"Слева растёт очередь в центр. Оставьте время и для боковых улиц.",
      frames:[[0,500,350,350,300],[60,800,400,400,350],[120,1200,450,450,400],
        [180,1450,500,500,450],[240,1100,450,450,400],[300,750,400,400,350]],
      events:[[30,"Поток слева растёт"],[180,"Утренний пик · 1 450 ТС/ч слева"],[240,"Утренний поток спадает"]]},
    {id:"evening",version:1,title:"Все домой",seconds:300,level:2,
      description:"К концу смены основной поток переместится с горизонтали на вертикаль.",
      frames:[[0,1100,250,950,200],[60,1000,350,850,300],[120,800,600,700,500],
        [180,550,850,450,750],[240,350,1100,300,950],[300,250,1200,200,1000]],
      events:[[60,"Сверху и снизу всё больше машин"],[150,"Основной поток теперь по вертикали"]]},
    {id:"left",version:1,title:"Все хотят налево",seconds:180,level:3,
      description:"Два встречных потока поворачивают налево. Следите за разрывами в потоке.",
      frames:[[0,710,360,710,360]],
      // Интервалы в секундах [начало, конец). Доля легковых налево в процентах.
      windows:[{from:25,to:130,approaches:[0,2],left:55}],
      events:[[25,"Слева и справа больше левых поворотов"],[130,"Левые повороты снова редки"]]},
    {id:"bus",version:1,title:"Один автобус или двадцать машин?",seconds:180,level:3,
      description:"Сверху и снизу идут автобусы. Решите, когда прервать плотный поток машин.",
      frames:[[0,1050,340,930,350]],
      // bus — вероятность автобуса от 0 до 1. При 0,4 примерно 4 из 10 машин — автобусы.
      windows:[{from:15,to:55,approaches:[1],bus:.4},{from:95,to:135,approaches:[3],bus:.4}],
      events:[[15,"Автобусный поток сверху"],[95,"Автобусный поток снизу"]]},
    {id:"wave",version:1,title:"Зелёная волна",seconds:180,level:3,
      description:"Соседний светофор выпускает группы машин слева. Попробуйте поймать ритм.",
      frames:[[0,600,440,460,380]],
      // За 60 с приходит 10 машин с интервалом 2,5 с. Средний поток 600 ТС/ч.
      pulse:{approach:0,period:60,count:10,gap:2.5}},
    {id:"train",version:1,title:"Электричка прибыла",seconds:300,level:4,
      description:"Две электрички привезут пассажиров. Дайте им перейти дорогу и пропустите автобусы.",
      frames:[[0,780,430,590,380]],
      // walk — средний интервал между группами в секундах. Станция за краем
      // карты, от неё до перехода нужно ещё пройти по тротуару.
      windows:[{from:35,to:60,approaches:[1],bus:.3},{from:60,to:90,walk:.65,side:1},
        {from:155,to:180,approaches:[1],bus:.3},{from:180,to:220,walk:.55,side:1}],
      events:[[35,"Автобусы едут к станции"],[60,"Прибыла первая электричка"],
        [155,"Новые автобусы у станции"],[180,"Прибыла вторая электричка"]]},
    {id:"city",version:1,title:"Город не спит",seconds:600,level:5,
      description:"Каждые 45 секунд город меняет ритм. Каждый новый старт даёт другую последовательность.",
      frames:[[0,740,420,590,390]],period:45}
  ];
  // Для случайного города храним только число, задающее выбор событий.
  // Номер интервала позволяет повторить серию даже в бесконечной партии.
  const surprises=[
    {rates:[1350,300,950,300],message:"Плотный поток слева"},
    {rates:[300,1100,350,1150],message:"Растёт поток по вертикали"},
    {rates:[650,520,700,450],walk:.8,message:"С тротуаров подходят группы людей"},
    {rates:[790,470,610,480],approaches:[1,3],bus:.28,message:"Чаще идут автобусы"},
    {rates:[620,470,850,350],approaches:[2],left:60,message:"Справа многие едут налево"}
  ];
  function demand(plan,t,seed) {
    if(!plan?.frames) return null;
    const before=plan.frames.findLast(row=>row[0]<=t);
    const after=plan.frames.find(row=>row[0]>t);
    const part=after && !plan.step ? (t-before[0])/(after[0]-before[0]) : 0;
    const rates=before.slice(1).map((v,i)=>part ? v+(after[i+1]-v)*part : v);
    const window=plan.windows?.find(w=>t>=w.from && t<w.to);
    const message=plan.events?.find(e=>e[0]===t)?.[1];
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
      return {rates,pulse:plan.pulse,message:phase===0 ? "Соседний светофор открыл проезд слева" : undefined};
    }
    return {rates,...window,message};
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
      lane.busShare=active ? flow.bus : undefined;
      const [right,left]=turns[i];
      lane.left=(active ? flow.left ?? left : left)/100;
      lane.right=Math.min(right/100,1-lane.left);
    });
    const f=state.foot;
    const interval=flow.walk ?? config.walkInterval;
    f.next*=interval/(f.interval ?? config.walkInterval);
    f.interval=interval;
    f.side=flow.side;
  }
  return {list,demand,apply};
})();
if(typeof module!=="undefined") module.exports=Scenarios;
