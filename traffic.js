// Модель одного перекрёстка. Получает интенсивности по четырём въездам,
// создаёт поток, переключает сигналы и считает результаты. Время в секундах,
// расстояния в метрах. Отрисовка и частота кадров на расчёт не влияют.
"use strict";
const Traffic = (() => {
  const config = typeof module !== "undefined" ? require("./settings.js") : settings;
  // В старых наборах настроек одна граница для всех участников.
  const {step: dt, stop, entry, vehicleEntry=entry, gap} = config;
  // Расширяем переход наружу, сохраняя место перед зеброй для поворота.
  const zebraEdge=stop-3.75, crosswalkWidth=2.5*1.35;
  const crosswalk=zebraEdge+crosswalkWidth/2;
  const turnYield=zebraEdge-.7; // Зазор от бампера до первой полосы зебры, м.
  const laneOffset=3.05; // Ось полосы от середины дороги, м. Общая для рисунка и конфликтов.
  const busWidth=2.85; // Самый широкий кузов в модели, м.
  // График начинается с шага 1 с. Через 30 минут оставляем каждую вторую
  // точку, после часа снова удваиваем шаг. Пик очереди считаем на каждом такте.
  const queueIntervals=1800;
  // Координаты переднего бампера на подходе к центру. Встречному
  // левому повороту нужен дополнительный запас для прохода по дуге.
  const leftHold=-3.15, pairedHold=-4.85;

  const levelNames={easy:"Лёгкий",medium:"Средний",hard:"Сложный"};
  // Сохраняем фактические параметры только выбранного автомата. Изменение
  // радиуса другого уровня не должно менять код турнирного задания.
  function detectorProfile(id) {
    if(!Object.hasOwn(levelNames,id)) throw new Error("Неизвестный уровень детекторов.");
    return {id,title:levelNames[id],range:Math.min(config.detectorLevels[id],vehicleEntry-stop),
      minGreen:config.green,
      ...(id==="easy" ? {earlySwitch:config.easyEarlySwitch,cycle:config.cycle.slice()} : {}),
      ...(id==="medium" ? {ratio:config.mediumRatio} : {}),
      busPriority:id==="hard" ? config.busPriority : 0,
      busyGreen:id==="hard" ? config.busyGreen : null,maxGreen:config.maxGreen};
  }

  function validate() {
    const invalid = key => {throw new Error("Проверьте параметр " + key + " в settings.js и обновите страницу.");};
    if(typeof config.title!=="string" || !config.title.trim()) invalid("title (название игры)");
    for (const key of ["headway","busSpeed","busAcceleration","braking","maxBraking","turnSpeed","rightSpeed","walkInterval",
      "green","yellow","clearance","maxClearance","maxGreen","angryStep","entry","gap","parkingPause"]) {
      if (!Number.isFinite(config[key]) || config[key] <= 0) invalid(key);
    }
    for (const key of ["reaction","speed","acceleration","cycle","leftGap"]) {
      const pair = config[key];
      if (!Array.isArray(pair) || pair.length !== 2 ||
          pair.some(x=>!Number.isFinite(x) || (key==="reaction" ? x<0 : x<=0)) ||
          (key!=="cycle" && pair[1]<pair[0])) invalid(key);
    }
    if(!validShares(config.customBusShares)) invalid("customBusShares (четыре доли от 0 до 1)");
    if(!Object.hasOwn(levelNames,config.defaultDetectorLevel)) invalid("defaultDetectorLevel");
    for(const id of Object.keys(levelNames)) {
      const range=config.detectorLevels?.[id];
      if(!Number.isFinite(range) || range<=0) invalid("detectorLevels."+id);
    }
    if(!Number.isFinite(config.easyEarlySwitch) || config.easyEarlySwitch<0) invalid("easyEarlySwitch");
    if(!Number.isFinite(config.mediumRatio) || config.mediumRatio<=0) invalid("mediumRatio");
    if(config.maxClearance<config.clearance) invalid("maxClearance");
    if(!Number.isInteger(config.walkBatch) || config.walkBatch<3 || config.walkBatch>5) invalid("walkBatch");
    if(!Number.isFinite(config.walkMargin) || config.walkMargin<0 || config.walkMargin>1) invalid("walkMargin");
    if(!Number.isFinite(config.walkTimeGap) || config.walkTimeGap<0) invalid("walkTimeGap");
    if(!Number.isFinite(config.busyGreen) || config.busyGreen<config.green) invalid("busyGreen");
    if(config.maxGreen<config.busyGreen) invalid("maxGreen");
    if(!Number.isFinite(config.busPriority) || config.busPriority<0) invalid("busPriority");
    for (const key of ["busShare","right","left","angryAfter"]) {
      if (!Number.isFinite(config[key]) || config[key]<0 || (key!=="angryAfter" && config[key]>1)) invalid(key);
    }
    if (!Number.isFinite(config.roverShare) || config.roverShare<0 || config.roverShare>1) invalid("roverShare");
    if (!Number.isFinite(config.secondCrossing) || config.secondCrossing<0 || config.secondCrossing>1) invalid("secondCrossing");
    if (config.left+config.right>1) invalid("left и right");
    if (![0.02,0.025,0.05].includes(dt)) invalid("step");
    if (!Number.isFinite(vehicleEntry) || vehicleEntry<100) invalid("vehicleEntry");
    if (entry<100 || gap<1 || gap>3 || stop!==16 || config.headway<0.7) invalid("entry, gap, stop или headway");
    if (config.maxBraking<config.braking) invalid("maxBraking");
    if (!Number.isInteger(config.seed)) invalid("seed");
    if (!Number.isInteger(config.maxFaces) || config.maxFaces<1 || config.maxFaces>4) invalid("maxFaces");
  }

  // У каждого въезда собственная последовательность. Затор на одном въезде
  // не меняет ни время прибытия, ни свойства машин на соседнем.
  function random(lane) {
    lane.seed = (Math.imul(lane.seed, 1664525) + 1013904223) >>> 0;
    return lane.seed / 4294967296;
  }

  // Игровые габариты в метрах. Последняя колонка задаёт ширину на схеме.
  // Более длинная машина позднее освобождает полосу и занимает больше места.
  const bodies=[
    ["hatchback",4.12,2.24],["sedan",4.55,2.35],["crossover",4.66,2.48],
    ["wagon",4.81,2.36],["pickup",5.05,2.48]
  ];
  function vehicle(lane, front, speed, bus = false, turn = 0) {
    const between = ([min,max]) => min + random(lane)*(max-min);
    const [body,length,width]=bus ? ["bus",10,busWidth] : bodies[Math.floor(random(lane)*bodies.length)];
    const [low,high]=config.leftGap;
    return {
      front, speed, bus, turn, body, length, width, delay:0, released:false,
      leftGap:low+random(lane.drivers)*(high-low),
      cruise: bus ? config.busSpeed : between(config.speed),
      acceleration: bus ? config.busAcceleration : between(config.acceleration),
      reaction: between(config.reaction),
      passengers: bus ? 32 + Math.floor(30 * random(lane)) : Math.floor(3 * random(lane)),
      color: Math.floor(random(lane) * 8), wait: 0, brake: false, pass: front > -stop
    };
  }

  // Направления всегда идут по часовой стрелке: движение вправо, вниз, влево, вверх.
  function emptyScore(maxQueue=0) {
    return {cars:0, passengers:0, delay:0, walkDelay:0, roverDelay:0, maxQueue,
      directions:Array.from({length:4},()=>({straight:0,right:0,left:0,buses:0,people:0,rovers:0}))};
  }
  function defaultTurns() {
    const right=Math.round(config.right*100);
    return Array.from({length:4},()=>[right,Math.min(100-right,Math.round(config.left*100))]);
  }
  function route(lane,r) {
    return r<lane.right ? 1 : r<lane.right+lane.left ? -1 : 0;
  }

  // Сохраняем новое значение активного ползунка целиком, даже на границе 100%.
  function distribute(active, other) {
    const adjacent=Math.min(other,100-active);
    return {adjacent,straight:100-active-adjacent};
  }
  // Доли задаются для легковых авто. Распределение остатков округления
  // по наибольшей дробной части сохраняет сумму ТС/ч вместе с автобусами.
  function volumes(rate,[right,left],busShare=config.busShare) {
    const buses=Math.round(rate*busShare), cars=Math.round(rate)-buses;
    const raw=[100-right-left,right,left].map(percent=>cars*percent/100);
    const counts=raw.map(Math.floor);
    const order=[0,1,2].sort((a,b)=>(raw[b]-counts[b])-(raw[a]-counts[a]));
    for(let n=0, spare=cars-counts[0]-counts[1]-counts[2];n<spare;n++) counts[order[n]]++;
    return {straight:counts[0],right:counts[1],left:counts[2],buses};
  }

  // Доступность полос определяется заданным спросом до округления.
  // Например, на восток можно попасть с запада прямо, с севера налево или с юга направо.
  function roadUse(rates,turns,busShares) {
    const roads=rates.map(rate=>({inbound:rate>0,outbound:false}));
    rates.forEach((rate,i)=>{
      if(!rate) return;
      const [right,left]=turns[i];
      if(busShares[i]>0 || right+left<100) roads[(i+2)%4].outbound=true;
      if(busShares[i]<1 && right>0) roads[(i+3)%4].outbound=true;
      if(busShares[i]<1 && left>0) roads[(i+1)%4].outbound=true;
    });
    return roads;
  }

  // На схеме обе границы поворота удалены от центра на a метров.
  // Между ними автомобиль проходит четверть окружности радиуса radius.
  function bend(d) {
    const a=d>0 ? 8.3 : 7;
    const radius=a-d*laneOffset;
    return {a,radius,length:Math.PI*radius/2};
  }
  const bends={1:bend(1),"-1":bend(-1)};

  // Переводим координату переднего бампера в пройденные метры и обратно.
  // Это сохраняет скорость при входе на дугу и даёт путь торможения до зебры.
  function pathPosition(c,value,inverse=false) {
    if(!c.turn) return value;
    const {a,length}=bends[c.turn];
    const start=c.length/2-a;
    if(value<=start) return value;
    const from=inverse ? length : 2*a, to=inverse ? 2*a : length;
    if(value>=start+from) return value+(to-from);
    return start+(value-start)*to/from;
  }

  // Одна касательная дуга между осями полос. Угол кузова меняется монотонно.
  // Положение задаётся в местной системе въезда с запада, остальные поворачивает холст.
  function pose(c,front) {
    const u=front-c.length/2,d=c.turn;
    if(!d) return [u,laneOffset,0];
    const {a,radius}=bends[d];
    if(u<=-a) return [u,laneOffset,0];
    if(u>=a) return [-d*laneOffset,d*u,d*Math.PI/2];
    const t=(u+a)*Math.PI/(4*a);
    return [-a+radius*Math.sin(t),d*(a-radius*Math.cos(t)),d*t];
  }

  // Отдельный проезд магазина не подменяет заданный спрос на перекрёстке.
  // В узком проезде маневрирует по одной машине. Номер цвета начинается с 1.
  function updateParking(p) {
    if(p.action) {
      p.action.time+=dt;
      const a=p.action;
      if(a.time>=a.duration) {
        p.slots[a.slot]=a.arriving ? a.color : 0;
        p.action=null;
        p.next=config.parkingPause*(.45+1.1*random(p));
      }
      return;
    }
    p.next-=dt;
    if(p.next>0) return;
    const arriving=random(p)>=p.slots.filter(Boolean).length/p.slots.length;
    const options=p.slots.map((value,i)=>!value===arriving ? i : -1).filter(i=>i>=0);
    const slot=options[Math.floor(random(p)*options.length)];
    p.action={slot,arriving,time:0,duration:6+(8-slot)*.85,
      color:arriving ? 1+Math.floor(random(p)*6) : p.slots[slot]};
  }

  function validShares(values) {
    return Array.isArray(values) && values.length===4 &&
      values.every(v=>Number.isFinite(v) && v>=0 && v<=1);
  }

  // Кадр заставки уже содержит очередь. Начальные машины также подчиняются
  // сигналам и правилам следования. Нулевой спрос оставляет подход пустым.
  // busShares — доли среди всех ТС (0…1) слева, сверху, справа и снизу.
  function create(rates = config.rates, turns = defaultTurns(), busShares = Array(4).fill(config.busShare)) {
    if (!Array.isArray(turns) || turns.length!==4 || turns.some(pair=>
      !Array.isArray(pair) || pair.length!==2 || pair.some(x=>!Number.isFinite(x)||x<0) || pair[0]+pair[1]>100)) {
      throw new Error("Для каждого из четырёх въездов укажите проценты направо и налево. Сумма не должна превышать 100%.");
    }
    validate();
    if (!Array.isArray(rates) || rates.length !== 4 ||
        rates.some(r => !Number.isFinite(r) || r < 0 || r > 1500)) {
      throw new Error("Укажите для каждого из четырёх въездов от 0 до 1500 ТС в час.");
    }
    if(!validShares(busShares))
      throw new Error("Укажите долю автобусов от 0 до 1 для каждого из четырёх въездов.");
    const roads=roadUse(rates,turns,busShares);
    const lanes = rates.map((rate, i) => {
      const lane = {rate, baseBusShare:busShares[i], busShare:busShares[i], right:turns[i][0]/100, left:turns[i][1]/100, seed: config.seed + i * 314159, cars: [], outgoing: [], pending: [], next: 1 + i};
      // Свой генератор порогов сохраняет порядок прибытия и доли поворотов.
      lane.drivers={seed:lane.seed+8713};
      if (!rate) return lane;
      // Пороги для стартовых мест задают одинаковую расстановку при повторе.
      // При штатных 5,2% виден один автобус слева. При 0% и 100% уже на
      // заставке весь подход состоит только из выбранного типа транспорта.
      const thresholds=[
        [.78,.35,.92,.51,.05,.22,.64], [.88,.38,.63,.13],
        [.7,.3,.1,.9,.5], [.63,.88,.13,.38]
      ][i];
      function initialVehicle(front,speed,turn) {
        const bus=lane.busShare>=thresholds[lane.cars.length];
        return vehicle(lane,front,speed,bus,bus ? 0 : turn);
      }
      let p = -stop;
      for (let j = 0; j < [4, 0, 2, 0][i]; j++) {
        const c = initialVehicle(p, 0, route(lane,[0.95,0.65,0.38,0.82][j]));
        lane.cars.push(c);
        p -= c.length + gap;
      }
      if (i % 2) {
        for (const pos of [stop+7, -stop-1.5, -63, -87]) {
          // Первые манёвры видны уже на заставке. Дальше маршрут выбирается по долям.
          if(pos>0 && !roads[(i+2)%4].outbound) continue;
          const turn = pos>0 ? 0 : i===1 && pos===-stop-1.5 && lane.right ? 1 :
            i===3 && pos===-63 && lane.left ? -1 : route(lane,0.72);
          const speed=turn===1 ? config.rightSpeed : turn===-1 ? config.turnSpeed : 10;
          lane.cars.push(initialVehicle(pos,speed,turn));
        }
      } else {
        for (const pos of [p - 12, p - 39, p - 58]) {
          lane.cars.push(initialVehicle(pos,9,route(lane,0.58)));
        }
      }
      return lane;
    });
    return {lanes, roads, parking:{seed:config.seed+470,slots:[0,1,3,4,0,0,2,5,0],action:null,next:1},
      axis: 1, phase: "green", age: 0, request: null, ticks: 0, lock:null,
      lights:[{color:"red",since:0},{color:"green",since:0}],history:null,
      walkers:initialWalkers(), foot:{seed:config.seed+2406,next:config.walkInterval}, score:emptyScore()};
  }

  // Независимые копии одного кадра позволяют сравнить игрока и оба автомата.
  function startFrom(scene) {
    const state = structuredClone(scene);
    state.history = [[],[]];
    for (const light of state.lights) light.since -= state.ticks;
    for(const w of state.walkers) {
      w.delay=0;
      w.inReport=Boolean(w.crossing || w.stage==="wait");
      if(w.waitSince!==undefined) w.waitSince-=state.ticks;
    }
    for (const lane of state.lanes) {
      for (const c of [...lane.cars,...lane.pending,...lane.outgoing]) c.delay = 0;
    }
    state.ticks = 0;
    const snapshot=stats(state);
    state.score = emptyScore(snapshot.queued);
    state.samples={rows:[observation(state,snapshot)],interval:1,initial:0,
      initialAge:state.lights.map(light=>Math.max(0,-light.since)*dt),
      finished:emptyTotals(),distribution:new Map()};
    // Задний бампер уже за границей узла — эта поездка закончилась на заставке.
    for(const c of activeVehicles(state)) state.samples.initial+=c.passengers;
    return state;
  }

  // За поездку один водитель учитывается в статистике участников и ТС,
  // в пассажирские потери входят только пассажиры. Время в секундах.
  function emptyTotals() {
    return {passengerDelay:0,vehicleDelay:0,vehicles:0,busPeople:0,busDelay:0,walkers:0};
  }
  function* activeVehicles(s) {
    for(const lane of s.lanes) {
      yield* lane.pending;
      for(const cars of [lane.cars,lane.outgoing]) {
        for(const c of cars) if(c.front-c.length<stop) yield c;
      }
    }
  }
  // В каждой десятой доле секунды храним два количества. Автобус с 40
  // пассажирами даёт 41 участника и 40 пассажиров с одной задержкой.
  // Для зачёта отдельно считаем людей. В общем P95 по-прежнему есть роверы.
  function addDelay(distribution,delay,participants,passengers,people=participants) {
    const key=Math.round(delay*10);
    const [all,pax,human]=distribution.get(key) || [0,0,0];
    distribution.set(key,[all+participants,pax+passengers,human+people]);
  }
  function addVehicle(totals,distribution,c) {
    totals.vehicles++;
    totals.vehicleDelay+=c.delay;
    totals.passengerDelay+=c.delay*c.passengers;
    if(c.bus) {
      totals.busPeople+=c.passengers;
      totals.busDelay+=c.delay*c.passengers;
    }
    addDelay(distribution,c.delay,c.passengers+1,c.passengers);
  }
  function addWalker(totals,distribution,w) {
    totals.walkers+=w.people;
    addDelay(distribution,w.delay,w.people || 1,0,w.people || 0);
  }
  // Все графики записываем одним наблюдением. При укрупнении шага строки
  // удаляются целиком. В отчёте потери показываем с точностью до 0,1 пасс·мин.
  function observation(s,{queued,waiting,counts}) {
    // Суммируем как в рейтинге. Каждый водитель учитывается один раз,
    // в том числе в ожидающей за экраном машине. Первое наблюдение нулевое.
    let drivers=s.ticks ? s.samples.finished.vehicleDelay : 0;
    for(const c of activeVehicles(s)) drivers+=c.delay;
    const peopleLoss=Math.round((s.score.delay+drivers+s.score.walkDelay)/6)/10;
    return {queued,waiting,counts,peopleLoss,loss:Math.round(s.score.delay/6)/10,passed:s.score.passengers};
  }

  // Завершённые поездки уже накоплены. Для снимка добавляем оставшихся
  // в пути в копию, поэтому повторная пауза ничего не прибавляет к итогу.
  function report(s) {
    const {interval,initial,finished,distribution}=s.samples;
    const snapshot=stats(s), {queued,waiting}=snapshot;
    const totals={...finished}, counts=new Map(distribution);
    let active=0;
    for(const c of activeVehicles(s)) {
      active+=c.passengers;
      addVehicle(totals,counts,c);
    }
    for(const w of s.walkers) if(w.inReport) addWalker(totals,counts,w);
    const times=[...counts.keys()].sort((a,b)=>a-b);
    // Первый порог, на котором накопилось не менее 95% соответствующей группы.
    function percentile(index) {
      const n=times.reduce((sum,k)=>sum+counts.get(k)[index],0);
      if(!n) return null;
      let left=Math.ceil(.95*n);
      for(const k of times) {
        left-=counts.get(k)[index];
        if(left<=0) return k/10;
      }
    }
    const rows=s.samples.rows.slice();
    if(s.ticks%Math.round(interval/dt)) rows.push(observation(s,snapshot));
    // Учитываем возраст сигналов на заставке и смену цвета точно на финише,
    // когда у нового интервала ещё нулевая длительность.
    const trends={peopleLoss:rows.map(r=>r.peopleLoss),
      waiting:rows.map(r=>r.waiting),loss:rows.map(r=>r.loss),passed:rows.map(r=>r.passed),
      approaches:s.lanes.map((_,i)=>rows.map(r=>r.counts[i])),
      initialAge:s.samples.initialAge.slice(),lastLights:s.lights.map(light=>light.color)};
    const metrics={initial,arrived:s.score.passengers+active-initial,waiting,
      vehicles:totals.vehicles,vehicleDelay:totals.vehicleDelay,servedDelay:finished.passengerDelay,
      busPeople:totals.busPeople,busDelay:totals.busDelay,walkers:totals.walkers,
      longest:times.length ? times.at(-1)/10 : null,p95:percentile(0),passengerP95:percentile(1),peopleP95:percentile(2),
      interval,queue:rows.map(r=>r.queued),trends};
    return {...s.score,queued,history:history(s),metrics};
  }

  function select(state, axis) {
    if (state.phase !== "green" || state.request!==null || (axis !== 0 && axis !== 1)) return;
    // У двухфазного светофора закрыть текущее направление и открыть
    // поперечное — один запрос. Сам переход выполняется в signal().
    state.request = axis===state.axis ? 1-axis : axis;
  }

  // Один критерий для прогноза и фактического решения при включении жёлтого.
  const finishesOnYellow=c=>c.turn===0 && c.speed>1 && -stop-c.front<c.speed*c.speed/(2*config.braking)+c.speed*0.35;

  // Через сколько секунд передний бампер подойдёт к стоп-линии без лидера.
  // Сначала учитываем реакцию и разгон, затем движение с постоянной скоростью.
  function detectorArrival(c,distance,speed) {
    const ramp=Math.max(0,(speed-c.speed)/c.acceleration);
    const travel=ramp*(speed+c.speed)/2;
    return c.wait+(distance>travel ? ramp+(distance-travel)/Math.max(speed,c.speed) :
      (Math.sqrt(c.speed*c.speed+2*c.acceleration*distance)-c.speed)/c.acceleration);
  }

  // Лёгкий уровень видит занятость подходов. Если спрос есть с обеих
  // сторон, ждёт обычной длительности фазы. Средний сравнивает текущий
  // спрос без прогноза разгона и без дополнительного веса автобуса.
  function simpleSwitch(s,id) {
    if(s.age<config.green) return false;
    const countPeople=id==="medium", range=config.detectorLevels[id];
    let active=0, waiting=0;
    s.lanes.forEach((lane,i)=>{
      for(const c of lane.cars) {
        if(c.pass) continue;
        if(-stop-c.front>range) break;
        const people=countPeople ? 1+c.passengers : 1;
        if(i%2===s.axis) active+=people;
        else waiting+=countPeople ? people*(1+Math.min(c.delay,60)/60) : 1;
        if(!countPeople) break;
      }
    });
    for(const w of s.walkers) if(w.stage==="wait" && w.side%2===s.axis)
      waiting+=countPeople ? Math.max(1,w.people)*(1+(w.delay??0)/15) : 1;
    if(!waiting) return false;
    if(s.age>=config.maxGreen) return true;
    // Короткий пробел в потоке не должен обрывать зелёный в начале фазы.
    // Для пустого подхода разрешаем небольшое сокращение фазы.
    if(!countPeople) return s.age>=config.cycle[s.axis]-(active ? 0 : config.easyEarlySwitch);
    // На среднем уровне избегаем частых смен с потерями на жёлтом.
    // Переключаем при заданном перевесе или сразу после разъезда.
    return waiting>=config.mediumRatio*active;
  }

  // На каждом шаге выбираем, стоит ли продлевать зелёный до проезда
  // очередной группы. Нет доступа к будущим прибытиям и результату игрока.
  function adaptiveSwitch(s) {
    if(s.age<config.green) return false;
    const service=[], change=config.yellow+(config.clearance+config.maxClearance)/2;
    let priority=0,waiting=0,queue=0,walk=0;
    s.lanes.forEach((lane,i)=>{
      const active=i%2===s.axis;
      let ready=0;
      for(const c of lane.cars){
        if(c.pass){
          // Перед встречным потоком левый поворот может задержать весь ряд.
          if(active && c.turn===-1 && !c.released) ready=change+3;
          continue;
        }
        const distance=Math.max(0,-stop-c.front);
        if(distance>config.detectorLevels.hard) break;
        const weight=1+c.passengers+(c.bus ? config.busPriority : 0);
        const speed=Math.min(c.cruise,c.turn===1 ? config.rightSpeed : c.turn ? config.turnSpeed : c.cruise);
        const eta=detectorArrival(c,distance,speed);
        // Въезды работают параллельно, но обогнать лидера на своём нельзя.
        // При старте в очереди часть реакции перекрывается с разгоном лидера.
        const time=Math.max(ready,eta);
        const gapTime=config.headway+(c.length+gap)/speed+(c.speed<1 ? c.reaction*.65 : 0);
        ready=time+gapTime;
        if(active) {
          // Тем, кто уже пройдёт на жёлтый, продление ничего не даст.
          if(!finishesOnYellow(c))
            service.push({time:Math.max(.35,time),weight});
        } else {
          // Автобус может подъехать, пока меняется фаза. По мере ожидания
          // растёт вес даже небольшой очереди на второстепенной дороге.
          if(eta<=change+1) priority=Math.max(priority,weight);
          waiting+=weight*(1+Math.min(c.delay,60)/60)*Math.min(1,(change+2)/Math.max(1,eta));
          queue=Math.max(queue,ready);
        }
      }
    });
    for(const w of s.walkers) if(w.stage==="wait" && w.side%2===s.axis)
      walk+=Math.max(1,w.people)*(1+(w.delay??0)/15);
    if(!waiting && !walk) return false;
    if(s.age>=config.maxGreen) return true;
    // При тройном перевесе одной машины (обычно автобуса) не держим
    // зелёный ради далёких машин. Близкой группе даём до 1,5 с на проезд.
    if(priority>3*service.reduce((total,c)=>total+c.weight,0) && !service.some(c=>c.time<=1.5)) return true;
    // Сравниваем дополнительные секунды ожидания поперечного потока
    // с экономией для тех, кто иначе пропустит целую фазу и две смены.
    // 0,35 — начальный вес пешехода, растущий с ожиданием. Коэффициент
    // 0,55 учитывает, что часть подъезжающих ещё не начала терять время.
    const cost=(waiting+walk*.35)*.55;
    const saved=2*change+Math.min(config.busyGreen,Math.max(config.green,queue));
    let riders=0;
    for(const point of service.sort((a,b)=>a.time-b.time)){
      if(point.time>config.maxGreen-s.age) break;
      riders+=point.weight;
      if(riders*saved>cost*point.time) return false;
    }
    return true;
  }

  // После раннего открытия зелёного завершающие проезд остаются старшими.
  // Не возвращаем их оси следующий зелёный, пока они ещё внутри.
  function previousTraffic(s) {
    return s.lanes.some((l,i)=>i%2!==s.axis && (l.cars.some(inside)||l.outgoing.some(inside)));
  }

  function signal(s, auto) {
    s.age = Math.round((s.age + dt) * 1000) / 1000;
    if (s.phase === "green") {
      if (auto && s.request===null && (auto==="hard" ? adaptiveSwitch(s) :
        auto==="medium" || auto==="easy" ? simpleSwitch(s,auto) : s.age>=config.cycle[s.axis]))
        select(s, 1 - s.axis);
      if (s.request === null || s.age < config.green || previousTraffic(s)) return;
      s.phase = "yellow";
      // Если плавно затормозить уже не успеваем, завершаем проезд.
      for (const [i, lane] of s.lanes.entries()) {
        if (i % 2 !== s.axis || held(lane)) continue;
        const c=lane.cars.find(v=>!v.pass);
        if (c && finishesOnYellow(c) && !walkConflict(s,i,c,true)) c.pass=true;
      }
    } else if (s.phase === "yellow") {
      if (s.age < config.yellow) return;
      s.phase = "clear";
    } else {
      if(s.age<config.clearance) return;
      // Общий красный можно закончить, как только участник прошёл
      // обе полосы с запасом даже для автобуса. Учёт перехода идёт до бордюра.
      if(s.age<config.maxClearance && (s.walkers.some(w=>w.crossing &&
        w.y*w.dir<=laneOffset+busWidth/2+config.walkMargin+walkerRear(w)) || s.lanes.some(l =>
        l.cars.some(inside) || l.outgoing.some(inside)))) return;
      s.axis = s.request;
      s.request = null;
      s.phase = "green";
    }
    s.age = 0;
    for (const [axis, light] of s.lights.entries()) {
      const color = axis === s.axis && s.phase !== "clear" ? s.phase : "red";
      if (color === light.color) continue;
      if (s.history) {
        const rows=s.history[axis];
        rows.push(interval(s,light));
        // В бессрочной партии ограничиваем только ленту, все итоги накопительные.
        if(rows.length>500) rows.shift();
      }
      light.color = color;
      light.since = s.ticks+1;
    }
  }

  // В ленту входит только часть сигнала внутри партии. Для подписи на графике
  // добавляем время до старта из initialAge.
  function interval(s,light,end=s.ticks+1) {
    const start = Math.max(0,light.since);
    return {color:light.color,start:start*dt,duration:(end-start)*dt};
  }
  function history(s) {
    return s.lights.map((light,i)=>[...s.history[i],interval(s,light,s.ticks)].filter(r=>r.duration>0));
  }

  // Поступившие машины ждут за границей участка, если въезд переполнен.
  function arrive(lane) {
    // Между волнами спрос равен нулю, но уже прибывшие машины ждут въезда.
    // При полном закрытии въезда внешняя очередь остаётся за границей модели.
    if (!lane.rate && !lane.period) return;
    if (lane.rate) lane.next -= dt;
    if (lane.rate && lane.next <= 0) {
      const bus = random(lane)<(lane.busShare ?? config.busShare), r = random(lane);
      const turn = bus ? 0 : route(lane,r);
      lane.pending.push(vehicle(lane, -vehicleEntry, 0, bus, turn));
      lane.next += lane.period ?? 1.6 + (3600 / lane.rate - 1.6) * (0.25 + 1.5 * random(lane));
    }
    const tail = lane.cars.at(-1);
    const space = tail ? tail.front - tail.length + vehicleEntry - gap : Infinity;
    if (lane.pending.length && space >= 0) {
      const c = lane.pending.shift();
      c.speed = Math.min(c.cruise, space / 1.6);
      lane.cars.push(c);
    }
  }

  // Номер зебры совпадает с номером примыкающей дороги. Координата y
  // задаёт положение вдоль перехода в его собственной системе координат.
  // Вне перехода пешеход идёт по тротуару. В локальных координатах
  // x растёт к перекрёстку, а положительное направление по y ведёт вниз.
  function walker(side,dir,kind,distance,pace,second=false) {
    const people=kind==="rover" ? 0 : ["couple","hand","pram"].includes(kind) ? 2 : 1;
    return {side,dir,kind,pace,people,second,x:-distance,y:-dir*10.35,
      stage:"approach",angle:-Math.PI/2,delay:0,crossing:false};
  }
  function randomWalker(f,distance) {
    const side=f.side ?? Math.floor(random(f)*4), dir=random(f)<.5 ? 1 : -1;
    const kinds=["man","woman","elder","child","couple","hand","pram","woman","man"];
    const kind=random(f)<config.roverShare ? "rover" : kinds[Math.floor(random(f)*kinds.length)];
    const pace=kind==="elder" ? 1.05 : kind==="rover" ? 1.65 : 1.24+random(f)*.4;
    // Один выбор на всю группу. В обоих вариантах расходуем одно случайное
    // число, чтобы смена маршрута не меняла состав следующих прибытий.
    const draw=random(f);
    if(!f.routes) return walker(side,dir,kind,distance,pace,draw<config.secondCrossing);
    const {straight,sideStreet,twoCrossings}=f.routes;
    const percent=draw*100;
    const w=walker(side,dir,kind,distance,pace);
    // Прямой путь сначала огибает ближний угол и пересекает боковую улицу.
    if(percent<straight) w.stage="bypass";
    w.second=percent>=straight+sideStreet && percent<straight+sideStreet+twoCrossings;
    w.turnOut=percent<straight+sideStreet+twoCrossings;
    return w;
  }
  function initialWalkers() {
    const group=[
      walker(0,1,"hand",18.5,1.35,config.secondCrossing>0),walker(2,-1,"couple",20,1.42),
      walker(2,1,"man",28,1.5),walker(1,1,"elder",24,1.12),
      // Пока на верхней зебре красный, к ней подходят ещё трое.
      // Первый совместный выход виден уже на заставке.
      walker(1,1,"man",28,1.47),walker(1,1,"hand",34,1.48),
      walker(3,-1,"pram",29,1.3),walker(1,-1,"woman",35,1.55)
    ];
    if(config.roverShare) group.push(walker(3,1,"rover",23,1.65));
    // Заполняем подходы до границы модели, чтобы первые прохожие не ждали
    // целую минуту появления следующих групп из-за края экрана.
    const f={seed:config.seed+904};
    for(let d=40;d<entry;d+=config.walkInterval*1.3) group.push(randomWalker(f,d));
    return group;
  }
  const exitSide=(i,c)=>(i+2+c.turn)%4;
  // За сколько секунд весь кузов выйдет за дальнюю кромку зебры.
  // Учитываем реальную длину дуги, разгон с текущей скорости и предел
  // скорости поворота. При занятом выезде не рассчитываем на разгон лидера.
  function exitTime(c,leader) {
    const clear=zebraEdge+crosswalkWidth+c.length;
    if(leader && leader.front-leader.length-gap<clear) return Infinity;
    const distance=pathPosition(c,clear)-pathPosition(c,c.front);
    const limit=c.turn===0 ? c.cruise : Math.min(c.cruise,c.turn===1 ? config.rightSpeed : config.turnSpeed);
    const v=Math.min(c.speed,limit), a=c.acceleration;
    const ramp=(limit-v)/a, travel=(limit+v)*ramp/2;
    const time=distance<=travel ? (Math.sqrt(v*v+2*a*distance)-v)/a : ramp+(distance-travel)/limit;
    return c.wait+time+dt;
  }

  // Расстояние от центра участника до его заднего края по ходу движения, м.
  const walkerRear=w=>w.kind==="rover" ? .7 : .45;
  // На каждой зебре положительная координата y соответствует въезду,
  // отрицательная — выезду. Знак расстояния по ходу пешехода отличает
  // удаляющегося человека от приближающегося в той же точке.
  function walkConflict(s,side,c,inbound=false,leader=null) {
    const lane=inbound ? laneOffset : -laneOffset;
    const half=c.width/2+config.walkMargin;
    let clearTime;
    return s.walkers.some(w=>{
      if(!w.crossing || w.side!==side) return false;
      const ahead=(lane-w.y)*w.dir;
      const rear=walkerRear(w);
      if(ahead < -half-rear) return false;
      const front=w.kind==="pram" ? 1.55 : rear;
      const remaining=ahead-half-front;
      // Перед въездом место за зеброй зависит ещё и от центра перекрёстка.
      // Здесь пропускаем приближающихся, трогаемся после ухода с нашей полосы.
      if(remaining<=0 || inbound) return true;
      // Для прогноза берём свободный шаг даже у того, кто пока идёт за группой.
      clearTime??=exitTime(c,leader);
      return remaining/w.pace<=clearTime+config.walkTimeGap;
    });
  }
  const inside=c=>c.pass && c.front-c.length<stop;
  const held=lane=>lane.cars.find(c=>inside(c) && c.turn===-1 && !c.released);

  // Переход к очередной точке без скачков на углах тротуара.
  function walkTo(w,x,y,pace=w.pace) {
    const dx=x-w.x,dy=y-w.y,dist=Math.hypot(dx,dy);
    if(dist<1e-8) return true;
    const part=Math.min(1,pace*dt/dist);
    w.x+=dx*part;
    w.y+=dy*part;
    w.angle=Math.atan2(dy,dx)-Math.PI/2;
    return part===1;
  }
  // Общая логика для световых полос и начала перехода. После запроса
  // смены фазы заканчивать переход можно, а выходить на дорогу уже нельзя.
  function walkGreen(s,side) {
    if(s.phase!=="green" || side%2===s.axis || s.request!==null) return false;
    // У старой фазы ещё может быть автомобиль на входной или выходной зебре.
    return !s.lanes.some((l,i)=>i%2!==s.axis && l.cars.concat(l.outgoing).some(c=>
      inside(c) && ((i===side && c.front-c.length < -zebraEdge) || exitSide(i,c)===side)));
  }
  function walkAllowed(s,w) {
    if(!walkGreen(s,w.side)) return false;
    return !s.lanes.some((l,i)=>l.outgoing.some(c=>inside(c) && exitSide(i,c)===w.side) ||
      l.cars.some(c=>c.turn && exitSide(i,c)===w.side &&
        ((inside(c) && (c.released || c.turn===1)) ||
         (!c.pass && c.front>-stop-12 && s.age>1))));
  }
  // Сначала расставляем ожидающих на обоих берегах всех четырёх переходов.
  // Решение о выходе принимается сразу для группы. Иначе первый вышедший
  // в этом же шаге перекрыл бы дорогу всем остальным.
  function walkingGroups(s) {
    const queues=Array.from({length:8},()=>[]);
    const crossings=Array.from({length:8},()=>[]);
    for(const w of s.walkers) {
      const bank=2*w.side+(w.dir>0 ? 1 : 0);
      if(w.crossing) crossings[bank].push(w);
      else if(w.stage==="wait" || !w.stage) {
        w.waitSince??=s.ticks;
        queues[bank].push(w);
      }
    }
    queues.forEach((queue,bank)=>{
      if(!queue.length) return;
      queue.sort((a,b)=>a.waitSince-b.waitSince);
      const first=queue[0], opposite=bank^1;
      const occupied=crossings[bank];
      // Встречным группам выделяем по половине зебры. Если предыдущая
      // группа уже заняла всю ширину, встречные ждут её прохода.
      const split=queues[opposite].length>0 || crossings[opposite].length>0;
      const columns=split ? 2 : 3;
      // Поворачивающий уже уступает первой группе. Пока она на зебре,
      // за ней может идти остаток той же очереди, если сигнал ещё зелёный.
      const following=first.inQueue && occupied.length && walkGreen(s,first.side) &&
        !s.lanes.some((l,i)=>l.cars.concat(l.outgoing).some(c=>inside(c) &&
          exitSide(i,c)===first.side && c.front>turnYield));
      const open=!crossings[opposite].some(v=>v.wide) &&
        !occupied.some(v=>v.y*v.dir<-6.2) && (following || walkAllowed(s,first));
      const size=w=>Math.max(1,w.people);
      const count=queue.reduce((n,w)=>n+size(w),0);
      // Не оставляем одного-двух человек на следующий выход, если можно
      // поделить очередь поровну. Семеро, например, могут пойти по 4 и 3.
      const limit=count>config.walkBatch && count<config.walkBatch+3 ?
        Math.max(3,count-3) : config.walkBatch;
      let places=0, row=0, col=0;
      for(const w of queue) {
        const width=size(w);
        if(col+width>columns) {row++;col=0;}
        const middle=col+(width-1)/2;
        const alone=queue.length===1 && width===1;
        const offset=alone ? w.dir*.55 : split ? w.dir*(middle+.5)*crosswalkWidth/4 :
          (middle-1)*crosswalkWidth/3;
        // Шеренги за первой парой рядов изгибаются вдоль тротуара.
        w.targetX=-crosswalk+offset-(crosswalkWidth+.15)*Math.floor(row/3);
        w.targetY=-w.dir*(7.9+row%3*1.1);
        places+=width;
        col+=width;
        w.go=open && places<=limit;
        if(open || !occupied.length) w.inQueue=open && !w.go;
        w.scale=alone ? 1 : split ? .73 : .97;
        if(w.go) {
          w.track=offset;
          w.wide=!split && !alone;
        }
      }
    });
    // Быстрый участник во втором ряду подстраивает шаг под идущего
    // перед ним на той же дорожке. Скорость на тротуаре не меняется.
    for(const group of crossings) {
      group.sort((a,b)=>(b.y-a.y)*a.dir);
      for(const [i,w] of group.entries()) {
        w.crossPace=w.pace;
        for(let j=i-1;j>=0;j--) {
          const ahead=group[j];
          if((ahead.y-w.y)*w.dir>1.1) break;
          const width=v=>Math.max(1,v.people)*(v.scale ?? 1);
          if(Math.abs(w.x-ahead.x)<(width(w)+width(ahead))/2)
            w.crossPace=Math.min(w.crossPace,ahead.crossPace);
        }
      }
    }
  }
  function pedestrians(s) {
    const f=s.foot;
    f.next-=dt;
    if(f.next<=0) {
      s.walkers.push(randomWalker(f,entry));
      f.next=(f.interval ?? config.walkInterval)*(.55+random(f)*.9);
    }
    walkingGroups(s);
    const remaining=[];
    for (const w of s.walkers) {
      const strip=-crosswalk+(w.track ?? w.dir*.55);
      const curb=-w.dir*7.9;
      if(w.x===undefined) {
        w.x=strip;
        if(!w.crossing) w.y=curb;
      }
      w.stage??=w.crossing?"cross":"wait";
      if(w.stage==="wait" || w.stage==="cross") w.inReport=true;
      w.delay??=0;
      w.moving=w.stage!=="wait";
      if(w.stage==="bypass") {
        // Доходим до угла по исходному тротуару. Меняем оси координат,
        // оставляя группу в том же месте перед соседней зеброй.
        if(walkTo(w,-10.35,-w.dir*10.35)) {
          w.side=(w.side+w.dir+4)%4;
          w.angle-=w.dir*Math.PI/2;
          w.y=-w.y;
          w.dir=-w.dir;
          w.stage="approach";
        }
      } else if(w.stage==="approach") {
        if(walkTo(w,strip,-w.dir*10.35)) w.stage="kerb";
      } else if(w.stage==="kerb") {
        if(walkTo(w,strip,curb)) w.stage="wait";
      } else if(w.stage==="wait") {
        // С дальнего края очереди сначала подходим к зебре по тротуару.
        // Иначе коляска может задеть машину, стоящую у стоп-линии.
        if(w.go && Math.abs(w.x+crosswalk)<=crosswalkWidth/2-.4) {
          w.crossing=true;
          w.stage="cross";
          delete w.waitSince;
          delete w.inQueue;
        } else {
          walkTo(w,w.targetX,w.targetY);
          w.angle=w.dir===1 ? 0 : Math.PI;
          w.delay+=dt;
          if(w.people) s.score.walkDelay+=dt*w.people;
          else s.score.roverDelay+=dt;
        }
      }
      if(w.stage==="cross" && walkTo(w,strip,-curb,w.crossPace)) {
        w.crossing=false;
        delete w.crossPace;
        const d=s.score.directions[(w.side+w.dir+4)%4];
        if(w.people) d.people+=w.people;
        else d.rovers++;
        // Человек может пройти две зебры. Его ожидание накапливается
        // до последней, а счётчик завершённых переходов растёт на каждой.
        if(!w.second && s.samples) {
          addWalker(s.samples.finished,s.samples.distribution,w);
          w.inReport=false;
        }
        w.stage="depart";
      } else if(w.stage==="depart" && walkTo(w,strip,w.dir*10.35)) {
        delete w.track;
        delete w.scale;
        delete w.wide;
        w.stage=w.second || w.turnOut ? "corner" : "leave";
      } else if(w.stage==="corner" && walkTo(w,-10.35,w.dir*10.35)) {
        // Поворот местной системы на 90° оставляет человека в той же
        // точке экрана. Ко второй зебре он идёт уже по соседнему тротуару.
        w.side=(w.side-w.dir+4)%4;
        [w.x,w.y]=[-w.dir*w.y,w.dir*w.x];
        w.angle+=w.dir*Math.PI/2;
        if(w.second) {
          w.second=false;
          w.stage="approach";
        } else {
          // После последнего перехода продолжаем путь по новому тротуару.
          w.dir=-w.dir;
          w.stage="leave";
        }
      } else if(w.stage==="leave" && walkTo(w,-entry,w.dir*10.35)) continue;
      remaining.push(w);
    }
    s.walkers=remaining;
  }

  // Границы пересечения траекторий для текущей геометрии, в метрах от центра.
  // Учитываем ширину поворачивающего кузова, вынос его углов и полосу автобуса.
  // Встречный едет в своей системе координат от отрицательных к положительным.
  const conflictEntry=-4.9, conflictExit=4, clearRear=5, laneEdge=6;

  // Самое раннее прибытие переднего бампера. Даже медленная машина может
  // ускориться до свободной скорости. Не рассчитываем на её торможение.
  function arrival(c) {
    const distance=conflictEntry-c.front;
    if(distance<=0) return 0;
    const v=c.speed, a=c.acceleration, max=Math.max(v,c.cruise);
    const ramp=(max-v)/a;
    const travel=(max+v)*ramp/2;
    if(distance<=travel) return (Math.sqrt(v*v+2*a*distance)-v)/a;
    return ramp+(distance-travel)/max;
  }

  // На копии машины проигрываем тот же разгон и торможение по дуге, что
  // в игре. Если у зебры надо уступить, проверяем, успеет ли уйти задний
  // бампер до прибытия встречного. Два шага оставляем на дискретность счёта.
  function fitsGap(c,other,blocked) {
    const available=arrival(other);
    if(available<c.leftGap) return false;
    const probe={...c,released:true,wait:0};
    for(let n=1;(n+2)*dt<=available;n++){
      drive(probe,null,true,blocked,leftHold);
      if(probe.front-probe.length>=clearRear) return true;
    }
    return false;
  }

  // Одна позиция у каждой зебры. Правый и левый с противоположных
  // подходов попадают на один выезд. Считаем место занятым уже с начала
  // манёвра, чтобы два водителя не выбрали его в одном шаге.
  function occupiedExit(lane,turn) {
    const uses=c=>c.turn===turn && inside(c) && (turn===1 || c.released);
    return lane.cars.some(uses) || lane.outgoing.some(uses);
  }

  // Когда встречная полоса свободна, за уже поворачивающим можно следовать
  // с обычной дистанцией. Если он ждёт у зебры, место за ним не занимаем.
  function freeLeftPath(s,i,follower) {
    const lane=s.lanes[i], opposite=s.lanes[(i+2)%4];
    if(opposite.cars.some(c=>c.front-c.length<conflictExit) || occupiedExit(opposite,1)) return false;
    return !lane.cars.concat(lane.outgoing).some(c=>c!==follower && inside(c) && c.turn===-1 &&
      (!c.released || c.speed<1 || (c.front<zebraEdge && walkConflict(s,exitSide(i,c),c))));
  }

  // Встречные левые проходят по очереди. Прямому потоку не закрываем
  // въезд принудительно, подходящее окно выбирает сам поворачивающий.
  function permits(s,centerBusy) {
    const active=[s.axis,s.axis+2];
    const head=i=>s.lanes[i].cars.find(c=>!c.pass);
    if(s.lock!==null && !s.lanes[s.lock].cars.some(c=>inside(c) && c.released)) s.lock=null;
    const allowed=[];
    // Сначала разрешаем закончить левый поворот предыдущему направлению.
    for (const i of [1-s.axis,3-s.axis,...active]) {
      const current=i%2===s.axis;
      if(current && centerBusy) continue;
      const lane=s.lanes[i], opposite=(i+2)%4, other=s.lanes[opposite];
      const c=held(lane);
      if(!c || (s.lock!==null && s.lock!==i)) continue;
      if(occupiedExit(other,1)) continue;
      const blocked=walkConflict(s,exitSide(i,c),c);
      // Тот же выезд могут использовать несколько следующих друг за другом
      // машин. При расчёте разрыва во встречном потоке по-прежнему ждём лидера.
      const clear=!blocked && freeLeftPath(s,i,c);
      if(occupiedExit(lane,-1) && !clear) continue;
      if(blocked && turnYield-c.length<laneEdge) continue;
      const waiting=held(other);
      // Если встречный уже продвинулся глубже, первым завершает поворот он.
      if(waiting && waiting.front>pairedHold) continue;
      // Первый встречный, ещё не прошедший зону конфликта. На жёлтый
      // и общий красный учитываем только тех, кто завершает проезд.
      const oncoming=other.cars.find(v=>v.front-v.length<conflictExit &&
        (v.pass || (current && s.phase==="green")));
      if(oncoming && oncoming.turn!==-1 && !fitsGap(c,oncoming,blocked)) continue;
      // До освобождения пути предыдущим автомобилем с этого же въезда
      // прогноз свободного разгона по дуге был бы слишком оптимистичен.
      if(!clear && lane.cars.some(v=>v!==c && v.front>c.front && v.front-v.length<turnYield+gap)) continue;
      c.released=true;
      // Водитель уже следит за разрывом. После разрешения манёвра сразу
      // начинает разгон. При трогании в очереди обычная реакция сохраняется.
      c.wait=0;
      s.lock=i;
    }
    for (const i of active) {
      const lane=s.lanes[i], c=head(i);
      const opposing=(i+2)%4;
      const behindLeft=lane.cars.some(v=>inside(v) && v.turn===-1 && (v.front<4 || c?.turn===-1));
      allowed[i]=s.phase==="green" && (!c || !walkConflict(s,i,c,true)) &&
        (!behindLeft || freeLeftPath(s,i)) &&
        !(c?.turn===1 && (occupiedExit(lane,1) || occupiedExit(s.lanes[opposing],-1)));
    }
    return allowed;
  }

  // Положение хранится по переднему бамперу. Лидер ограничивает скорость
  // и доступное место, красный сигнал действует как неподвижное препятствие.
  function drive(c, leader, green, blocked, hold, boundary=Infinity) {
    const old = c.front;
    c.previous = old;
    const free = leader ? leader.front - leader.length - gap - old : Infinity;
    // Уступаем только перед зеброй. Иначе при появлении следующего
    // пешехода отрицательное расстояние обнуляло скорость за переходом.
    const yieldAtZebra=blocked && c.pass && (c.released || c.turn!==-1) && old<zebraEdge;
    const line = Math.min(boundary-old,!green && !c.pass ? -stop-old :
      c.turn===-1 && !c.released ? hold-old :
      yieldAtZebra ? turnYield-old : Infinity);
    const position=pathPosition(c,old);
    const space = Math.max(0, pathPosition(c,old+Math.min(line,free))-position);
    const ahead = free < line ? leader.speed : 0;
    const turning = c.turn && old < stop+c.length;
    const desired = turning ? Math.min(c.cruise,Math.sqrt((c.turn===1 ? config.rightSpeed : config.turnSpeed)**2+
      2*config.braking*Math.max(0,-stop-old))) : c.cruise;
    const limit = Math.min(desired, Math.sqrt(ahead * ahead + 2*config.braking * space),
      space / config.headway + ahead * 0.32);
    // У зебры водитель следит за последним пешеходом или ровером.
    // При остановке за другой машиной или на красный нужна обычная реакция.
    if (c.speed < 0.1 && space < 0.22) c.wait = yieldAtZebra && line<=free ? 0 : c.reaction;
    c.wait = Math.max(0, c.wait - dt);
    const target = c.wait > 0 ? 0 : limit;
    const v = Math.max(0, Math.min(c.speed + c.acceleration * dt,
      Math.max(c.speed - config.maxBraking * dt, target), space / dt));
    c.brake = v < c.speed - 0.025 || v < 0.25;
    c.speed = v;
    if(v>0) c.front=pathPosition(c,position+v*dt,true);
    if (c.front > -stop) c.pass = true;
    return desired;
  }

  function move(c, leader, green, s, i, blocked, hold, boundary) {
    const score=s.score;
    const desired=drive(c,leader,green,blocked,hold,boundary);
    if (c.previous - c.length < stop) {
      // Потеря времени за шаг относительно той же дистанции на свободной скорости.
      const lost = dt * Math.max(0, 1 - c.speed / desired);
      c.delay += lost;
      score.delay += c.passengers * lost;
      if (c.front - c.length >= stop) {
        const row=score.directions[i];
        row[c.turn===0 ? "straight" : c.turn===1 ? "right" : "left"]++;
        if(c.bus) row.buses++;
        score.cars++;
        score.passengers += c.passengers;
        if(s.samples) addVehicle(s.samples.finished,s.samples.distribution,c);
      }
    }
  }

  function stats(s) {
    let queued = 0, waiting = 0;
    const counts = s.lanes.map(lane => {
      let count = lane.pending.length;
      for (const c of lane.pending) waiting += c.passengers;
      for (const c of lane.cars.concat(lane.outgoing)) {
        if (c.front < stop && c.speed < 0.6) {
          count++;
          waiting += c.passengers;
        }
      }
      queued += count;
      return count;
    });
    return {queued, waiting, counts};
  }

  function tick(s, auto = false) {
    updateParking(s.parking);
    signal(s, auto);
    pedestrians(s);
    const centerBusy=s.lanes.some((l,i)=>i%2!==s.axis &&
      l.cars.some(c=>c.pass && c.front-c.length<laneEdge));
    const allowed = permits(s,centerBusy);
    // После поворота возможен общий выезд у машин с разных подходов.
    // Учитываем и их дистанцию на новой прямой, сохраняя исходный порядок въезда.
    const exits = [[],[],[],[]];
    s.lanes.forEach((lane,i)=> {
      for (const c of lane.cars.concat(lane.outgoing)) {
        if (c.front>stop || (i%2!==s.axis && c.front-c.length>=laneEdge))
          exits[(i+c.turn+4)%4].push(c);
      }
    });
    s.lanes.forEach((lane, i) => {
      arrive(lane);
      for (const c of lane.pending) {
        c.delay += dt;
        s.score.delay += dt * c.passengers;
      }
      const green = allowed[i] && s.phase === "green";
      const opposing=s.lanes[(i+2)%4];
      const hold=opposing.cars.some(c=>inside(c) && c.turn===-1) ? pairedHold : leftHold;
      function advance(cars) {
        cars.forEach((car,j)=>{
          // После отделения от прямого хода в одном списке могут оказаться
          // левый и правый повороты. Лидер у них определяется по выезду.
          let leader=cars===lane.cars ? cars[j-1] : null;
          if (car.front>=0) {
            for (const other of exits[(i+car.turn+4)%4]) {
              if (other.front>car.front && (!leader || other.front-other.length<leader.front-leader.length)) leader=other;
            }
          }
          // На выходе может оставаться пешеход предыдущей фазы даже
          // перед прямым потоком. Уступаем независимо от цвета сигнала.
          const blocked=car.pass && car.front<zebraEdge && walkConflict(s,exitSide(i,car),car,false,leader);
          // На новом зелёном свободный въезд может продвинуться до границы
          // центра. На общем выезде сохраняем дистанцию до завершающей машины.
          const boundary=i%2===s.axis && centerBusy ? -laneEdge-1 : Infinity;
          move(car,leader,green,s,i,blocked,hold,boundary);
        });
        for(let j=cars.length-1;j>=0;j--) if(cars[j].front>entry+12) cars.splice(j,1);
      }
      advance(lane.outgoing);
      advance(lane.cars);
      // Оба поворота освобождают прямой ход, как только за его границу
      // вышел весь кузов. В статистику машина попадёт после проезда зебры.
      const k=lane.cars.findIndex(c=>c.turn!==0 && c.front-c.length>=laneEdge);
      if(k>=0) lane.outgoing.push(lane.cars.splice(k,1)[0]);
    });
    s.ticks++;
    const snapshot=stats(s);
    s.score.maxQueue = Math.max(s.score.maxQueue,snapshot.queued);
    const series=s.samples;
    if(series && s.ticks%Math.round(series.interval/dt)===0) {
      series.rows.push(observation(s,snapshot));
      if(series.rows.length>queueIntervals+1) {
        series.rows=series.rows.filter((_,index)=>index%2===0);
        series.interval*=2;
      }
    }
  }
  // Меняем при изменении логики детекторов, независимо от версии интерфейса.
  const detectorVersion="2.1";
  return {detectorVersion, detectorProfile, config, pose, crosswalk, crosswalkWidth, walkGreen, volumes, defaultTurns, distribute, create, startFrom, select, stats, tick, history, report};
})();
if (typeof module !== "undefined") module.exports = Traffic;
