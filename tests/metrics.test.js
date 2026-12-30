// Проверяем отчёт модели на небольших очередях с известным числом людей.
// Из корня проекта запустите node --test tests/metrics.test.js.
const test=require("node:test");
const assert=require("node:assert/strict");
const T=require("./control_model");
const {step,stop}=T.config;
function run(s,seconds){
  for(let n=0;n<Math.round(seconds/step);n++) T.tick(s);
}
function scene(){
  const s=T.create();
  s.lanes.forEach(l=>{l.cars=[];l.rate=0;});
  s.walkers=[];
  s.foot.next=1e6;
  return s;
}
function vehicle(passengers,bus,front){
  const c=T.create().lanes[0].cars.find(c=>c.bus===bus);
  return {...c,passengers,turn:0,front,speed:0,pass:front>-stop};
}

test("Очередь за экраном, стартовый спрос, проехавшие и новые прибытия не смешиваются",()=>{
  const base=scene();
  const lane=base.lanes[0];
  lane.cars=[vehicle(40,true,-stop)];
  // В неподвижной очереди за границей модели есть и пустая машина.
  lane.pending=[vehicle(0,false,-T.config.entry),vehicle(2,false,-T.config.entry)];
  base.lanes[1].cars=[vehicle(5,false,stop+4),vehicle(7,false,stop+12)];
  const s=T.startFrom(base);
  run(s,5);
  const a=T.report(s),m=a.metrics;
  assert.equal(m.initial,47);
  assert.equal(m.arrived,0);
  assert.equal(m.waiting,42);
  assert.equal(m.vehicles,4);
  assert.equal(m.busPeople,40);
  assert.equal(a.passengers,5);
  assert.ok(m.servedDelay<5*5 && m.servedDelay>0);
  assert.ok(Math.abs(m.busDelay-200)<1e-6);
  assert.ok(Math.abs(m.vehicleDelay-(15+m.servedDelay/5))<1e-6);
  assert.equal(m.longest,5);
  assert.equal(m.p95,5);
  assert.deepEqual(m.queue,[3,3,3,3,3,3]);
  s.lanes[0].rate=500;
  s.lanes[0].next=step;
  run(s,step);
  const b=T.report(s);
  assert.equal(b.metrics.arrived,s.lanes[0].pending.at(-1).passengers);
  assert.equal(b.metrics.vehicles,5);
  assert.equal(b.metrics.queue.at(-1),b.queued);
  assert.equal(a.metrics.queue.length,6);
  assert.deepEqual(b,T.report(s));
});

test("При двух зебрах считаем каждого человека один раз, ожидание суммируем",()=>{
  const base=scene();
  base.walkers=[{side:1,dir:1,kind:"hand",people:2,pace:1.55,stage:"wait",second:true},
    {side:3,dir:1,kind:"rover",people:0,pace:1.5,stage:"wait"}];
  const s=T.startFrom(base);
  run(s,5);
  const a=T.report(s);
  assert.equal(a.metrics.walkers,2);
  assert.ok(Math.abs(a.walkDelay/2-5)<1e-6);
  T.select(s,0);
  run(s,32);
  T.select(s,1);
  run(s,38);
  const b=T.report(s);
  assert.equal(b.metrics.walkers,2);
  assert.equal(b.directions.reduce((n,r)=>n+r.people,0),4);
  assert.equal(b.metrics.vehicles,0);
  assert.ok(b.walkDelay>a.walkDelay);
  assert.equal(b.metrics.longest,Math.round(b.walkDelay/2*10)/10);
});

test("95-й процентиль учитывает людей, в том числе пассажиров одного автобуса",()=>{
  const base=scene();
  base.lanes[0].cars=[vehicle(1,false,-stop)];
  base.lanes[1].cars=[vehicle(60,true,stop+9.9)];
  const s=T.startFrom(base);
  run(s,8);
  const m=T.report(s).metrics;
  assert.equal(m.longest,8);
  assert.ok(m.p95<1);
  assert.ok(m.passengerP95<1);
});

test("Повтор начинает график с исходной очереди, задержки заставки не учитываются",()=>{
  const base=T.create();
  run(base,20);
  const s=T.startFrom(base);
  const a=T.report(s);
  assert.equal(a.metrics.longest,0);
  assert.deepEqual(a.metrics.queue,[a.queued]);
  assert.equal(a.metrics.arrived,0);
  run(s,2.25);
  const b=T.report(s);
  assert.equal(b.metrics.queue.length,4);
  assert.equal(b.metrics.queue.at(-1),b.queued);
});

test("Одинаковый спрос учитывается полностью при разных длинах очереди",()=>{
  const base=T.create([1400,600,860,450]);
  run(base,8);
  const reports=[false,"normal","hard"].map(mode=>{
    const s=T.startFrom(base);
    for(let i=0;i<180/step;i++) T.tick(s,mode);
    return T.report(s);
  });
  assert.ok(reports[0].queued>reports[1].queued);
  for(const s of reports){
    const m=s.metrics;
    assert.equal(m.arrived,reports[0].metrics.arrived);
    assert.ok(m.initial+m.arrived>=s.passengers+m.waiting);
    assert.ok(s.delay>=m.servedDelay && s.delay>=m.busDelay);
    assert.ok(m.p95<=m.longest && m.passengerP95<=m.longest);
    assert.equal(m.queue.length,181);
    assert.ok(Math.max(...m.queue)<=s.maxQueue);
  }
});

test("Измерения графика совпадают со счётчиками на старте, целой секунде и между отсчётами",()=>{
  const base=T.create();
  run(base,3);
  const s=T.startFrom(base);
  for(const time of [0,1,1.25,4,10.5,26]){
    run(s,time-s.ticks*step);
    const {queue,trends,vehicleDelay}=T.report(s).metrics;
    assert.equal(trends.peopleLoss.at(-1),Math.round((s.score.delay+vehicleDelay+s.score.walkDelay)/6)/10);
    const {waiting,counts}=T.stats(s);
    assert.deepEqual(trends.initialAge,[3,3]);
    assert.deepEqual(trends.lastLights,s.lights.map(l=>l.color));
    assert.equal(trends.waiting.at(-1),waiting);
    assert.equal(trends.loss.at(-1),Math.round(s.score.delay/6)/10);
    assert.equal(trends.passed.at(-1),s.score.passengers);
    assert.deepEqual(trends.approaches.map(row=>row.at(-1)),counts);
    assert.equal(queue.length,Math.ceil(time)+1);
    assert.ok(queue.every((n,i)=>n===trends.approaches.reduce((sum,row)=>sum+row[i],0)));
  }
});
