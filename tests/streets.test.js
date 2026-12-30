// Проверяем геометрию, распределение по улицам, пешеходов и стоянку.
// Из корня проекта запустите node --test. Никаких внешних данных не требуется.
const test=require("node:test");
const assert=require("node:assert/strict");
const T=require("./control_model");
const {step,stop}=T.config;
function run(s,seconds) {
  for(let i=0;i<Math.round(seconds/step);i++) T.tick(s);
}

test("Нулевые потоки на скриншоте и отсутствие поперечных поворотов",()=>{
  const rates=[0,420,510,390];
  const demo=T.create(rates,[[7,6],[23,0],[14,38],[0,16]]);
  assert.deepEqual(demo.roads.map(r=>r.inbound),[false,true,true,true]);
  assert.deepEqual(demo.roads.map(r=>r.outbound),[true,true,false,true]);
  // Даже малого потока с любого из двух боковых въездов достаточно для открытия выезда.
  for(const [topLeft,bottomRight] of [[6,0],[0,1]]){
    const partial=T.create(rates,[[7,6],[23,topLeft],[14,38],[bottomRight,16]]);
    assert.ok(partial.roads.every(r=>r.outbound));
    assert.ok(!partial.roads[0].inbound);
  }
  const one=T.create([0,0,510,0],Array(4).fill([0,0]));
  assert.deepEqual(one.roads.map(r=>r.outbound),[true,false,false,false]);
  assert.deepEqual(T.volumes(1000,[20,10],.1),{straight:630,right:180,left:90,buses:100});
  assert.deepEqual(T.volumes(0,[100,0],.1),{straight:0,right:0,left:0,buses:0});
});

test("Доля автобусов определяет состав въезда и доступные выезды даже при 100% поворотов",()=>{
  const rates=[900,0,0,0],turns=Array(4).fill([100,0]);
  for(const invalid of [[0,0,0],[0,0,0,1.1],[0,0,0,-1],[0,null,0,0]])
    assert.throws(()=>T.create(rates,turns,invalid),/долю автобусов/);
  for(const share of [0,1]){
    const s=T.create(rates,turns,[share,0,0,0]);
    assert.deepEqual(s.roads.map(r=>r.outbound),[false,false,!!share,!share]);
    const valid=c=>c.bus===Boolean(share) && c.turn===(share ? 0 : 1);
    assert.ok(s.lanes[0].cars.every(valid));
    run(s,30);
    assert.ok(s.lanes[0].cars.length>0 && s.lanes[0].cars.every(valid));
  }
});

test("На свободной правой дуге центр машины движется со скоростью 10 м/с",()=>{
  const s=T.create([0,420,0,0]);
  const lane=s.lanes[1], car=lane.cars.find(c=>c.turn===1);
  lane.cars=[car];
  lane.rate=0;
  s.walkers=[];
  s.foot.next=100;
  car.speed=10;
  car.cruise=12;
  car.front=-stop;
  let samples=0;
  for(let n=0;n<4/step;n++){
    const [x,y,a]=T.pose(car,car.front);
    T.tick(s);
    const [nextX,nextY,b]=T.pose(car,car.front);
    if(a>0 && b<Math.PI/2){
      // Хорда между двумя соседними кадрами чуть короче участка дуги.
      assert.ok(Math.abs(Math.hypot(nextX-x,nextY-y)/step-10)<.03);
      samples++;
    }
  }
  assert.ok(samples>5);
});

test("Общий красный продлевается до четырёх секунд, левый поворот успевает завершиться на новом зелёном",()=>{
  const s=T.create();
  run(s,4);
  T.select(s,0);
  run(s,5);
  assert.ok(s.lanes[1].cars.some(c=>c.pass && c.front-c.length<stop));
  assert.equal(s.phase,"clear");
  // При 7 м/с с нижнего въезда успевает выехать ещё одна машина налево.
  const occupied=()=>[1,3].some(i=>s.lanes[i].cars.concat(s.lanes[i].outgoing).some(c=>c.pass && c.front-c.length<stop));
  // Встречный уже прошёл место пересечения, но ещё не вышел из узла.
  assert.ok(s.lanes[3].cars.some(c=>c.pass && c.turn===-1 && c.released));
  while(s.ticks*step<12-step){
    T.tick(s);
    assert.equal(s.phase,"clear");
  }
  T.tick(s);
  assert.ok(occupied());
  assert.equal(s.axis,0);
  assert.equal(s.phase,"green");
  run(s,3);
  assert.ok(!occupied());
});

test("Левый манёвр поворачивает только в одну сторону и приходит на ось полосы",()=>{
  let last=0;
  for(let j=-200;j<=200;j++){
    const [x,y,a]=T.pose({turn:-1,length:5},j/10+2.5);
    assert.ok(a<=last+1e-8 && a>=-Math.PI/2);
    if(j>=100) assert.ok(x===3.05 && Math.abs(y+j/10)<1e-8 && a===-Math.PI/2);
    last=a;
  }
});
test("В ожидании пешехода правый освобождает путь следующей прямой машине",()=>{
  const s=T.create([600,0,0,0]);
  s.axis=0;
  const lane=s.lanes[0], [turn,straight]=lane.cars;
  lane.rate=0;
  lane.cars=[turn,straight];
  turn.turn=1;straight.turn=0;
  // Медленный шаг оставляет пешехода на выходной полосе до проезда следующей машины.
  s.walkers=[{side:3,dir:1,kind:"elder",people:1,y:-4.8,pace:.2,crossing:true}];
  s.foot.next=100;
  run(s,15);
  assert.ok(turn.front>0 && turn.front<T.crosswalk-T.crosswalkWidth/2 && turn.speed<.1);
  assert.ok(straight.front>stop && s.score.cars===1);
  run(s,17);
  assert.equal(s.score.cars,2);
});
test("Две зебры, ожидание на тротуаре и раздельный учёт людей и ровера",()=>{
  const s=T.create([0,0,0,0]);
  s.foot.next=100;
  s.walkers=[{side:1,dir:1,kind:"hand",people:2,y:-7.35,pace:1.55,crossing:false,second:true},
    {side:3,dir:1,kind:"rover",people:0,y:-7.35,pace:1.55,crossing:false}];
  run(s,5);
  assert.ok(Math.abs(s.score.walkDelay-10)<.01 && Math.abs(s.score.roverDelay-5)<.01);
  const a=T.startFrom(s);
  assert.equal(a.score.walkDelay,0);
  assert.equal(a.walkers[0].delay,0);
  T.select(s,0);
  run(s,30);
  assert.equal(s.score.directions[2].people,2);
  assert.equal(s.score.directions[0].rovers,1);
  assert.ok(s.walkers.some(w=>w.side===0 && w.kind==="hand" && !w.crossing));
  T.select(s,1);
  run(s,28);
  assert.equal(s.score.directions[1].people,2);
});
test("Сигнал у зебры разрешает начать переход только до запроса смены фазы",()=>{
  const s=T.create([0,0,0,0]);
  const signals=()=>[0,1,2,3].map(i=>T.walkGreen(s,i));
  assert.deepEqual(signals(),[true,false,true,false]);
  const first={side:0,dir:1,kind:"man",people:1,y:-7.9,pace:1.55,crossing:false};
  const next={...first,side:2};
  s.walkers=[first];
  run(s,1);
  assert.ok(first.crossing);
  s.walkers.push(next);
  T.select(s,0);
  assert.deepEqual(signals(),[false,false,false,false]);
  run(s,8-step);
  assert.equal(s.phase,"clear");
  assert.ok(first.crossing && !next.crossing);
  assert.deepEqual(signals(),[false,false,false,false]);
  // Минимальный общий красный соблюдён. Обе полосы свободны, хотя
  // первый пешеход пока на зебре и в число перешедших ещё не попал.
  T.tick(s);
  assert.equal(s.phase,"green");
  assert.ok(first.crossing && !next.crossing);
  assert.equal(s.score.directions[1].people,0);
  run(s,3);
  assert.deepEqual(signals(),[false,true,false,true]);
  assert.equal(s.score.directions[1].people,1);
});

test("Коляска из дальней части очереди выходит к зебре до начала перехода",()=>{
  const s=T.create([0,0,0,0]);
  const w={side:0,dir:-1,kind:"pram",people:2,pace:1.5,stage:"wait",crossing:false,x:-15.7,y:7.9};
  s.walkers=[w];
  for(let i=0;i<3/step && !w.crossing;i++) T.tick(s);
  assert.ok(w.crossing && -w.x+.55<T.config.stop);
});

test("Из очереди выходят по несколько человек, затем следующая группа. Встречные расходятся",()=>{
  assert.equal(T.crosswalkWidth,2.5*1.35);
  assert.equal(T.crosswalk-T.crosswalkWidth/2,12.25);
  assert.ok(T.crosswalk+T.crosswalkWidth/2<T.config.stop);
  const s=T.create([0,0,0,0]);
  s.foot.next=100;
  const line=dir=>Array.from({length:9},()=>({side:1,dir,kind:"man",people:1,pace:1.4,crossing:false}));
  const a=line(1), b=line(-1);
  s.walkers=a.concat(b);
  run(s,6);
  T.select(s,0);
  run(s,5);
  for(const queue of [a,b]){
    const first=queue.filter(w=>w.crossing);
    assert.ok(first.length>=3 && first.length<=5);
    assert.ok(new Set(first.map(w=>w.x)).size>=2);
    assert.ok(first.every(w=>w.scale>=.72 && Math.abs(w.x+T.crosswalk)<T.crosswalkWidth/2));
  }
  run(s,4);
  assert.ok(a.filter(w=>w.crossing).length>=6);
  for(const w of a.concat(b).filter(w=>w.crossing)) assert.ok((w.x+T.crosswalk)*w.dir>0);
  run(s,20);
  assert.equal(s.score.directions[2].people,9);
  assert.equal(s.score.directions[0].people,9);
});

test("Ожидающий правый поворот пропускает обе группы из очереди, пары остаются вместе",()=>{
  const s=T.create([0,0,0,0]);
  s.foot.next=100;
  const car=T.create().lanes[0].cars[0];
  Object.assign(car,{pass:false,front:-stop,speed:0,turn:1});
  s.lanes[1].cars=[car];
  const single={side:0,dir:1,kind:"man",people:1,pace:1.35,crossing:false};
  s.walkers=Array.from({length:6},()=>({...single}));
  s.walkers.splice(4,0,{...single,kind:"hand",people:2});
  run(s,1);
  assert.equal(s.walkers.filter(w=>w.crossing).length,4);
  run(s,4);
  assert.ok(s.walkers.every(w=>w.crossing));
  assert.ok(car.pass && car.front<T.crosswalk-T.crosswalkWidth/2);
  run(s,21);
  assert.equal(s.score.directions[1].people,8);
  assert.equal(s.score.directions[1].right,1);
});

test("Первая новая группа появляется через 3 секунды у границы модели и идёт к зебре",()=>{
  const s=T.create([0,0,0,0]);
  s.walkers=[];
  run(s,3-step);
  assert.equal(s.walkers.length,0);
  run(s,2*step);
  const [w]=s.walkers;
  assert.equal(s.walkers.length,1);
  assert.ok(Math.abs(w.x+T.config.entry)<.2 && Math.abs(w.y)>7.9);
  const before=w.x;
  run(s,1);
  assert.ok(w.x>before && !w.crossing && w.delay===0);
});

test("Пустое название отклоняется с подсказкой о параметре",()=>{
  const original=T.config.title;
  try {
    T.config.title="   ";
    assert.throws(()=>T.create(),/title .*settings.js/);
  } finally { T.config.title=original; }
});

test("Автомобили на стоянке занимают и освобождают места без добавления ТС на узле",()=>{
  const s=T.create([0,0,0,0]);
  let count=s.parking.slots.filter(Boolean).length;
  let entered=false,left=false;
  for(let j=0;j<600/step;j++){
    T.tick(s,true);
    const total=s.parking.slots.filter(Boolean).length;
    if(total<count) left=true;
    if(total>count) entered=true;
    count=total;
  }
  assert.ok(left&&entered);
  assert.equal(s.score.cars,0);
});
