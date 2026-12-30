// Проверяем сценарии без браузера. Из корня проекта запустите
// node --test tests/scenarios.test.js. Файлы игрока не используются.
const test=require("node:test");
const assert=require("node:assert/strict");
const T=require("./control_model");
const S=require("../scenarios");
const plan=id=>S.list.find(p=>p.id===id);
const at=(id,t,seed=1)=>S.demand(plan(id),t,seed);
const turns=T.defaultTurns();
function scene(id){
  return T.startFrom(T.create(plan(id).frames[0].slice(1),turns));
}

test("На девяти фиксированных стартах лёгкий не уступает циклам, затем потери снижаются",()=>{
  // Настройки выпуска 0.6.1 зафиксированы отдельно. Изменение личных
  // параметров в settings.js не должно менять контрольные условия.
  const model=T.controlModel({leftGap:[2.7,3.6],green:8,maxClearance:3,
    detectorLevels:{easy:25,medium:50,hard:100},vehicleEntry:116});
  const c=model.config, turns=model.defaultTurns();
  for(const item of S.list) {
    const rates=item.frames ? item.frames[0].slice(1) : c.rates;
    const start=model.create(item.initialRates || rates,turns);
    for(let n=0;n<(item.warmupSeconds || 0)/c.step;n++) model.tick(start,"normal");
    if(item.initialRates) S.apply(start,{rates},turns,c);
    let previous;
    for(const mode of ["normal","easy","medium","hard"]) {
      const state=model.startFrom(start);
      let before=-1;
      while(state.ticks<item.seconds/c.step) {
        const second=Math.floor(state.ticks*c.step);
        if(item.frames && second!==before) {
          S.apply(state,S.demand(item,second,0),turns,c);
          before=second;
        }
        model.tick(state,mode);
      }
      const r=model.report(state);
      const loss=[r.delay,r.delay+r.walkDelay+r.metrics.vehicleDelay];
      if(previous) assert.ok(loss.every((value,i)=>value<=previous[i]),
        item.title+" · "+mode+" · потери в секундах "+loss+" против "+previous);
      previous=loss;
    }
  }
});

test("У каждого события есть подпись и источник на карте",()=>{
  for(const item of S.list) for(let t=0;t<item.seconds;t++){
    const flow=S.demand(item,t,123);
    if(!flow?.message) continue;
    assert.ok(flow.label && flow.sources.length && flow.sources.every(i=>[0,1,2,3].includes(i)));
  }
  assert.deepEqual(at("train",60).sources,[1]);
  assert.deepEqual(at("evening",60).sources,[1,3]);
  assert.deepEqual(at("wave",0).sources,[0]);
});

test("Пассажиры станции расходятся по трём улицам без скачков на углах",()=>{
  const s=scene("train");
  s.walkers=[];
  for(const lane of s.lanes) lane.cars=[];
  const sides=new Set(),positions=new Map();
  // Переводим координаты пешехода из локальных осей в общую плоскость.
  const point=w=>[[w.x,w.y],[-w.y,w.x],[-w.x,-w.y],[w.y,-w.x]][w.side];
  for(let i=0;i<240/T.config.step;i++){
    const t=i*T.config.step;
    if(t<30) S.apply(s,at("train",60+Math.floor(t)),turns,T.config);
    else s.foot.next=1e6;
    for(const lane of s.lanes) lane.rate=0;
    T.tick(s,"normal");
    for(const w of s.walkers){
      const p=point(w),prev=positions.get(w);
      if(prev) assert.ok(Math.hypot(p[0]-prev[0],p[1]-prev[1])<=w.pace*T.config.step+.0001);
      positions.set(w,p);
      if(w.stage==="leave") sides.add(w.side);
    }
  }
  for(const side of [0,2,3]) assert.ok(sides.has(side));
});

test("Утренний пик растёт плавно, вечером меняется основное направление",()=>{
  assert.equal(at("morning",30).rates[0],650);
  assert.equal(at("morning",180).rates[0],1450);
  assert.ok(at("evening",0).rates[0]>at("evening",0).rates[1]);
  assert.ok(at("evening",299).rates[0]<at("evening",299).rates[1]);
});
test("Временные изменения завершаются, маршрут уже прибывшей машины сохраняется",()=>{
  const s=scene("left");
  const change=(id,t)=>S.apply(s,at(id,t),turns,T.config);
  const c=s.lanes[0].cars[0],turn=c.turn;
  change("left",25);
  assert.equal(s.lanes[0].left,.55);
  assert.equal(c.turn,turn);
  change("left",130);
  assert.equal(s.lanes[0].left,turns[0][1]/100);
  change("bus",15);
  assert.equal(s.lanes[1].busShare,.4);
  change("bus",60);
  assert.equal(s.lanes[1].busShare,T.config.busShare);
  change("train",60);
  assert.equal(s.foot.interval,.65);
  assert.equal(s.foot.side,1);
  change("train",90);
  assert.equal(s.foot.interval,T.config.walkInterval);
  assert.equal(s.foot.side,undefined);
});
test("В городе повторяется выбранная серия, соседние события различаются",()=>{
  const series=seed=>Array.from({length:20},(_,i)=>at("city",45*(i+1),seed).message);
  assert.deepEqual(series(5),series(5));
  assert.notDeepEqual(series(5),series(42));
  assert.ok(series(42).every((m,i,a)=>m && m!==a[i-1]));
});
test("За три минуты три группы по десять машин, спрос одинаков при разном управлении",()=>{
  const a=scene("wave"),b=scene("wave");
  const arrivals=[0,0,0];
  let prev=-1;
  for(let i=0;i<180/T.config.step;i++){
    const t=Math.floor(i*T.config.step);
    if(t!==prev){
      const flow=at("wave",t);
      for(const s of [a,b]) S.apply(s,flow,turns,T.config);
      prev=t;
    }
    const before=a.lanes[0].seed;
    T.tick(a,false);
    T.tick(b,"hard");
    if(before!==a.lanes[0].seed){
      assert.ok(t%60<25);
      arrivals[Math.floor(t/60)]++;
    }
  }
  assert.deepEqual(arrivals,[10,10,10]);
  assert.deepEqual(a.lanes.map(l=>l.seed),b.lanes.map(l=>l.seed));
  assert.equal(a.foot.seed,b.foot.seed);
  assert.equal(T.report(a).metrics.arrived,T.report(b).metrics.arrived);
});
