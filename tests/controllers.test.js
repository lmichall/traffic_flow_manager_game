// Управляемые сценарии сигналов. Из корня проекта запустите node --test.
// Убираем случайные прибытия и меняем только то, что видит детектор.
const test=require("node:test");
const assert=require("node:assert/strict");
const T=require("./control_model");
const {step,stop}=T.config;
function run(s,seconds,auto=false){
  for(let n=0;n<Math.round(seconds/step);n++) T.tick(s,auto);
}
function scene(){
  const s=T.create();
  s.lanes.forEach(l=>{ l.rate=0; l.cars=[]; });
  s.walkers=[];
  s.foot.next=100;
  return s;
}
function add(s,i,front,passengers=1,bus=false){
  const c=T.create().lanes[0].cars.find(c=>c.bus===bus);
  Object.assign(c,{front,pass:front>-stop,turn:0,passengers,wait:0,speed:0});
  s.lanes[i].cars.push(c);
  return c;
}

test("Нормальный цикл постоянный, сложный реагирует на приближающийся ОТ и число людей",()=>{
  function phase(mode,people,bus=false){
    const s=scene();
    s.age=T.config.green;
    add(s,1,-22,4);
    const c=add(s,0,-52,people,bus);
    c.speed=9;
    T.tick(s,mode);
    return s.phase;
  }
  assert.equal(phase("normal",60,true),"green");
  assert.equal(phase("hard",1),"green");
  assert.equal(phase("hard",60,true),"yellow");
  assert.equal(phase("hard",4,true),"yellow");
  assert.equal(phase("hard",20),"yellow");
});
test("Автомат пересматривает решение после появления полного автобуса на боковой дороге",()=>{
  for(const axis of [0,1]){
    const s=scene();
    s.axis=axis;
    s.age=T.config.green;
    // На зелёном видна разреженная группа. Ближайшая машина ещё далеко.
    for(const distance of [38,52,66,79]) add(s,axis,-stop-distance,1).speed=8;
    add(s,1-axis,-stop,1);
    T.tick(s,"hard");
    assert.equal(s.phase,"green");
    add(s,1-axis,-stop-22,50,true).speed=8;
    T.tick(s,"hard");
    assert.equal(s.phase,"yellow");
  }
});

test("Продление на зелёном пропускает близкий автобус, но не ждёт дальний",()=>{
  for(const distance of [9,78]){
    const s=scene();
    s.age=T.config.maxGreen-3;
    add(s,1,-stop-distance,45,true).speed=5;
    add(s,0,-stop,1);
    T.tick(s,"hard");
    assert.equal(s.phase,distance===9 ? "green" : "yellow");
  }
});

test("При пустой поперечной дороге зелёный держится до запроса пешехода",()=>{
  const s=scene();
  s.age=T.config.maxGreen;
  T.tick(s,"hard");
  assert.equal(s.phase,"green");
  s.walkers.push({side:1,dir:1,stage:"wait",kind:"man",people:1,pace:1.4,y:-7.9});
  T.tick(s,"hard");
  assert.equal(s.phase,"yellow");
});

test("После смены основного потока автомат отдаёт больше зелёного другой оси",()=>{
  const s=T.startFrom(T.create([1250,100,1250,100]));
  run(s,180,"hard");
  s.lanes.forEach((lane,i)=>{lane.rate=i%2 ? 1250 : 100;});
  run(s,240,"hard");
  // Оставляем минуту на смену фазы и разъезд прежней очереди.
  function seconds(axis,start,end){
    return T.history(s)[axis].filter(r=>r.color==="green").reduce((n,r)=>
      n+Math.max(0,Math.min(end,r.start+r.duration)-Math.max(start,r.start)),0);
  }
  assert.ok(seconds(0,0,180)>seconds(1,0,180));
  assert.ok(seconds(1,240,420)>seconds(0,240,420));
});

test("Сложный автомат обслужит малый поток при длительном ожидании",()=>{
  const s=scene();
  add(s,0,-stop);
  for(let n=0;n<60/step && s.axis===1;n++){
    if(!s.lanes[1].cars.some(c=>c.front<-stop)) add(s,1,-40,60,true);
    T.tick(s,"hard");
  }
  assert.equal(s.axis,0);
});
test("Детектор не даёт приоритет автобусу за границей видимости",()=>{
  const s=scene();
  s.age=T.config.green;
  const bus=add(s,0,-stop-T.config.detectorLevels.hard-1,70,true);
  T.tick(s,"hard");
  assert.equal(s.phase,"green");
  bus.front+=2;
  T.tick(s,"hard");
  assert.equal(s.phase,"yellow");
});
test("На каждом уровне видимость ограничена, пустая дорога не вызывает смену",()=>{
  for(const id of ["easy","medium","hard"]){
    const s=scene();
    s.age=T.config.maxGreen;
    const bus=add(s,0,-stop-T.config.detectorLevels[id]-1,70,true);
    T.tick(s,id);
    assert.equal(s.phase,"green");
    bus.front+=2;
    T.tick(s,id);
    assert.equal(s.phase,"yellow");
    const levels=T.config.detectorLevels;
    const saved=levels[id];
    try {
      levels[id]=0;
      assert.throws(()=>T.create(),new RegExp("detectorLevels."+id));
    } finally { levels[id]=saved; }
  }
});
test("При одинаковой видимости средний считает людей, сложный даёт дополнительный приоритет ОТ",()=>{
  function phase(id,people){
    const s=scene();
    s.age=T.config.green;
    add(s,1,-stop-15,4);
    add(s,0,-stop,people,true);
    T.tick(s,id);
    return s.phase;
  }
  assert.equal(phase("easy",60),"green");
  assert.equal(phase("medium",60),"yellow");
  assert.equal(phase("medium",4),"green");
  assert.equal(phase("hard",4),"yellow");
});
test("Ошибочные ограничения сигналов и детекторов объясняют, что исправить",()=>{
  for(const [key,value] of Object.entries({easyEarlySwitch:-1,mediumRatio:0,maxClearance:.5,busyGreen:2,maxGreen:3,defaultDetectorLevel:"missing",
    busPriority:-1,walkMargin:-1,walkTimeGap:-1,walkBatch:6})){
    const saved=T.config[key];
    try {
      T.config[key]=value;
      assert.throws(()=>T.create(),new RegExp(key));
    } finally {T.config[key]=saved;}
  }
});
test("В длинной партии старые интервалы уходят из ленты, счётчики продолжают расти",()=>{
  const s=T.startFrom(T.create([0,0,0,0]));
  // Даём пешеходам минимальный зелёный, затем запрашиваем смену.
  run(s,60,true);
  const initial=s.score.walkDelay;
  for(let n=0;n<4600/step;n++){
    if(s.age>=T.config.green) T.select(s,1-s.axis);
    T.tick(s);
  }
  for(const rows of T.history(s)){
    assert.ok(rows.length<=501 && rows[0].start>0);
    assert.ok(Math.abs(rows.at(-1).start+rows.at(-1).duration-4660)<1e-6);
  }
  assert.ok(s.score.walkDelay>initial);
});
test("Через 4 секунды общего красного свободный въезд открывается, занятый ждёт ровера",()=>{
  const s=scene();
  const blocked=add(s,0,-stop), free=add(s,2,-stop);
  const rover={side:0,dir:1,kind:"rover",people:0,y:-7.9,pace:.8,crossing:true};
  s.walkers=[rover];
  T.select(s,0);
  run(s,11.95);
  assert.equal(s.phase,"clear");
  T.tick(s);
  assert.equal(s.phase,"green");
  assert.equal(s.axis,0);
  run(s,4);
  assert.ok(rover.crossing && blocked.front<=-stop);
  assert.ok(free.front>-stop);
  run(s,3);
  assert.ok(rover.crossing && blocked.front>-stop && free.front>T.crosswalk);
  run(s,12);
  assert.ok(blocked.front>-stop && free.front>stop);
});
test("Зелёный после четырёх секунд не разрешает занять чужую траекторию",()=>{
  const s=scene();
  const old=add(s,1,-10);
  old.speed=old.cruise=1;
  const next=add(s,2,-stop);
  T.select(s,0);
  run(s,15);
  assert.ok(s.axis===0 && next.front>-stop && next.front<=-6);
  while(old.front-old.length<6 && s.ticks*step<25){
    T.tick(s);
    assert.ok(next.front<=-6);
  }
  run(s,9);
  assert.ok(next.front>stop);
});
