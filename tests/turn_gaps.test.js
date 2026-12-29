// Сценарии левого поворота на зелёный. Запуск из корня проекта через node --test.
// Задаём положение и скорость машин, чтобы сравнить решения на одной дороге.
const test=require("node:test");
const assert=require("node:assert/strict");
const T=require("./control_model");
const {step,stop}=T.config;

function scene(){
  const s=T.create([600,0,600,0]);
  s.axis=0;
  s.walkers=[];
  s.foot.next=200;
  for(const lane of s.lanes) lane.rate=0;
  const [left,following]=s.lanes[0].cars;
  const [oncoming]=s.lanes[2].cars;
  s.lanes[0].cars=[left,following];
  s.lanes[2].cars=[oncoming];
  Object.assign(left,{turn:-1,pass:true,front:-3.15,speed:6,acceleration:2,leftGap:3});
  Object.assign(following,{front:-stop,turn:0});
  Object.assign(oncoming,{turn:0,front:-37,speed:10,cruise:10});
  return {s,left,oncoming,following};
}

test("На свободном одностороннем въезде следующие машины не останавливаются за поворачивающей",()=>{
  for(const turn of [-1,0]) {
    const {s,left,following}=scene();
    s.lanes[2].cars=[];
    Object.assign(left,{pass:false,front:-stop,speed:7});
    Object.assign(following,{front:-stop-14,turn,speed:7});
    for(let n=0;n<10/step && following.front<stop;n++){
      T.tick(s);
      assert.ok(following.speed>5,"Свободный путь не должен требовать остановки");
      if(following.front<0) assert.ok(left.front-left.length-following.front>=T.config.gap-1e-6);
    }
    assert.ok(following.front>=stop);
  }
});

test("Интервал индивидуален, повторяем, а все пять типов имеют разные размеры",()=>{
  assert.deepEqual(T.config.leftGap,[2.7,3.7]);
  const s=T.create([1000,1000,1000,1000]);
  const cars=s.lanes.flatMap(l=>l.cars).filter(c=>!c.bus);
  const bodies=new Map();
  for(let n=0;n<120/step;n++){
    T.tick(s,true);
    for(const lane of s.lanes) for(const c of lane.cars) if(!c.bus) bodies.set(c.body,c.length);
  }
  assert.ok(cars.every(c=>c.leftGap>=2.7 && c.leftGap<=3.7));
  assert.ok(new Set(cars.map(c=>c.leftGap)).size>5);
  assert.deepEqual([...bodies.keys()].sort(),["crossover","hatchback","pickup","sedan","wagon"]);
  assert.ok(bodies.get("hatchback")<bodies.get("pickup"));
  assert.deepEqual(T.startFrom(s).lanes.map(l=>l.cars.map(c=>c.leftGap)),s.lanes.map(l=>l.cars.map(c=>c.leftGap)));
});

test("Настройка интервала принимает пару положительных чисел по возрастанию",()=>{
  const saved=T.config.leftGap;
  try {
    for(const v of [[3,2],[0,2],[2,NaN],[3],null]){
      T.config.leftGap=v;
      assert.throws(()=>T.create(),/leftGap/);
    }
    T.config.leftGap=[3,3];
    assert.equal(T.create().lanes[0].cars[0].leftGap,3);
  } finally {T.config.leftGap=saved;}
});

test("Один разрыв принимается или отклоняется в зависимости от водителя и разгона",()=>{
  for(const [seconds,speed,accepted] of [[2.7,6,true],[3.7,6,false],[2.7,0,false]]){
    const {s,left}=scene();
    Object.assign(left,{leftGap:seconds,speed});
    T.tick(s);
    assert.equal(left.released,accepted);
  }
});

test("Длина кузова и торможение перед зеброй влияют на время освобождения встречной полосы",()=>{
  const fleet=T.create().lanes.flatMap(l=>l.cars);
  for(const body of ["hatchback","pickup"]) for(const blocked of [true,false]){
    const {s,left,oncoming}=scene();
    const {length,width}=fleet.find(c=>c.body===body);
    Object.assign(left,{body,length,width,speed:1,leftGap:2.7});
    oncoming.front=-46;
    if(blocked) s.walkers=[{side:1,dir:1,kind:"elder",people:1,y:-7.9,pace:.8,crossing:true}];
    T.tick(s);
    assert.equal(left.released,body==="hatchback" || !blocked);
    if(left.released){
      for(let n=0;n<5/step && oncoming.front<-4.9;n++) T.tick(s);
      assert.ok(oncoming.front>=-4.9 && left.front-left.length>=5);
    }
  }
});

test("Встречная машина покинула конфликтную зону, но ещё не проехала выходную зебру",()=>{
  const {s,left,oncoming}=scene();
  Object.assign(oncoming,{front:11,pass:true});
  T.tick(s);
  assert.ok(left.released && oncoming.front<stop);
});

test("Левый ждёт перед зеброй, прямые проходят с обеих сторон без торможения встречного",()=>{
  const {s,left,oncoming,following}=scene();
  // В контрольный момент на 15-й секунде занята ещё именно выходная полоса.
  s.walkers=[{side:1,dir:1,kind:"elder",people:1,y:-4.8,pace:.2,crossing:true}];
  oncoming.front=-65;
  left.length=5.05;
  for(let n=0;n<15/step;n++){
    T.tick(s);
    assert.ok(left.front<T.crosswalk-T.crosswalkWidth/2);
    assert.ok(oncoming.speed>=9.99);
  }
  assert.ok(left.front-left.length>=6 && left.speed<.1);
  assert.ok(oncoming.front>stop && following.front>stop && s.score.cars===2);
  for(let n=0;n<12/step;n++) T.tick(s);
  assert.equal(s.score.cars,3);
  assert.equal(s.score.directions[0].left,1);
});

test("Правый поворот и левый не могут одновременно занять место у одной зебры",()=>{
  for(const rightFirst of [true,false]){
    const {s,left,oncoming}=scene();
    s.walkers=[{side:1,dir:1,kind:"elder",people:1,y:-4.8,pace:.2,crossing:true}];
    Object.assign(oncoming,{turn:1,front:rightFirst ? -17 : -70,speed:rightFirst ? 2 : 10});
    for(let n=0;n<15/step;n++) T.tick(s);
    const [first,second]=rightFirst?[oncoming,left]:[left,oncoming];
    assert.ok(first.front>11 && first.front<T.crosswalk-T.crosswalkWidth/2 && second.front<0);
    for(let n=0;n<23/step;n++) T.tick(s);
    assert.equal(s.score.cars,3);
  }
});
