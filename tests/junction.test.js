// Проверяем конфликтные манёвры на управляемых потоках. Запуск из корня: node --test.
const test=require("node:test");
const assert=require("node:assert/strict");
const T=require("./control_model");
const {step,stop}=T.config;

// Оставляем по паре машин на каждой встречной стороне, без внешнего спроса.
function pair(turnA,turnB) {
  const s=T.create();
  s.walkers=[];
  s.axis=0;
  s.lanes.forEach((lane,i)=>{
    lane.rate=0;
    lane.cars= i%2 ? [] : lane.cars.slice(0,2);
    if(lane.cars.length) lane.cars[0].turn=i===0 ? turnA : turnB;
  });
  return s;
}
test("Зелёная и красная кнопки запрашивают одну смену с полным переходным интервалом",()=>{
  for(const axis of [0,1]) for(const button of [0,1]){
    const s=T.create([0,0,0,0]);
    s.axis=axis;
    s.walkers=[];
    s.foot.next=100;
    T.select(s,button);
    assert.equal(s.request,1-axis);
    const {green,yellow,clearance}=T.config;
    for(let n=1;n<=(green+yellow+clearance)/step;n++){
      // Повторные касания не перезапускают таймер и не отменяют запрос.
      T.select(s,n%2);
      T.tick(s);
      const t=n*step;
      assert.equal(s.phase,t<green ? "green" : t<green+yellow ? "yellow" :
        t<green+yellow+clearance ? "clear" : "green");
      assert.equal(s.axis,t<green+yellow+clearance ? axis : 1-axis);
    }
    assert.equal(s.request,null);
  }
});

test("Оба поворота различают пешехода, уходящего с полосы и идущего к ней из той же точки",()=>{
  for(const turn of [-1,1]) for(const dir of [-1,1]){
    const s=pair(turn,0), car=s.lanes[0].cars[0];
    s.lanes[0].cars=[];
    s.lanes[2].cars=[];
    s.lanes[0].outgoing=[car];
    Object.assign(car,{pass:true,released:turn===-1,front:11.55,speed:0,wait:0});
    const walker={side:turn===1 ? 3 : 1,dir,kind:"man",people:1,y:0,pace:1.45,crossing:true};
    s.walkers=[walker];
    T.tick(s);
    assert.ok(walker.crossing);
    if(dir===1) assert.ok(car.speed>0);
    else assert.equal(car.speed,0);
  }
});

test("До подхода пешехода успевает короткая машина, длинный автобус остаётся у перехода",()=>{
  for(const bus of [true,false]){
    const s=pair(0,0), car=T.create().lanes[0].cars.find(c=>c.bus===bus);
    s.lanes[0].cars=[car];
    s.lanes[2].cars=[];
    Object.assign(car,{turn:0,pass:true,front:11.55,speed:0,wait:0});
    const walker={side:2,dir:-1,kind:"man",people:1,y:6,pace:1.5,crossing:true};
    s.walkers=[walker];
    for(let n=0;n<4.5/step;n++) T.tick(s);
    assert.ok(walker.crossing);
    if(bus) assert.ok(car.front<T.crosswalk-T.crosswalkWidth/2);
    else assert.ok(car.front-car.length>T.crosswalk+T.crosswalkWidth/2);
  }
});

test("При одинаковом шаге коляска раньше занимает путь машины. Второй участник тоже учитывается",()=>{
  for(const kind of ["man","pram"]){
    const s=pair(1,0), car=s.lanes[0].cars[0];
    s.lanes[0].cars=[];
    s.lanes[2].cars=[];
    s.lanes[0].outgoing=[car];
    Object.assign(car,{pass:true,front:11.55,speed:0,wait:0});
    s.walkers=[
      {side:3,dir:1,kind:"man",people:1,y:2,pace:1.35,crossing:true},
      {side:3,dir:-1,kind,people:kind==="pram" ? 2 : 1,y:4,pace:1.35,crossing:true}
    ];
    T.tick(s);
    assert.equal(car.speed>0,kind==="man");
  }
});

test("На зелёный левый доезжает до зебры и трогается сразу после освобождения его полосы",()=>{
  const s=pair(-1,0), car=s.lanes[0].cars[0];
  s.lanes[2].cars=[];
  s.lanes[0].cars=[car];
  s.foot.next=100;
  const person={side:1,dir:1,kind:"elder",people:1,y:-7.9,pace:.5,crossing:true};
  s.walkers=[person];
  for(let n=0;n<12/step;n++) T.tick(s);
  assert.ok(car.pass && car.released && car.front>11 && car.speed<.1 && car.wait===0);
  let speed;
  const edge=-3.05+car.width/2+T.config.walkMargin+.45;
  for(let n=0;n<6/step && person.y<=edge;n++){
    speed=car.speed;
    T.tick(s);
    if(person.y<=edge) assert.ok(car.front<T.crosswalk-T.crosswalkWidth/2);
  }
  assert.ok(person.crossing && person.y>edge);
  assert.ok(car.speed>speed && car.speed-speed<=car.acceleration*step+1e-8);
});

test("На свободном левом повороте скорость достигает 7 м/с",()=>{
  const s=pair(-1,0), car=s.lanes[0].cars[0];
  s.lanes[2].cars=[];
  s.foot.next=100;
  let peak=0;
  for(let n=0;n<8/step && car.front<stop;n++){
    T.tick(s);
    peak=Math.max(peak,car.speed);
  }
  assert.equal(peak,7);
});

test("Левый выезжает глубже и на общий красный ждёт перед выходной зеброй",()=>{
  const s=pair(-1,0), car=s.lanes[0].cars[0];
  s.lanes[0].cars=[car];
  // Чтобы машина действительно ждала до общего красного, путь должен
  // занимать встречный автомобиль. Пешеход сам по себе больше не мешает дуге.
  const other=s.lanes[2].cars[0];
  Object.assign(other,{pass:true,front:-8,speed:1.15,cruise:1.15});
  s.lanes[2].cars=[other];
  s.foot.next=100;
  const walker={side:1,dir:-1,kind:"elder",people:1,y:7.9,pace:.56,crossing:true};
  s.walkers=[walker];
  for(let n=0;n<10/step;n++) T.tick(s);
  assert.ok(car.front>-4 && car.front<0 && !car.released);
  T.select(s,1);
  const edge=-3.05-car.width/2-T.config.walkMargin-.45;
  for(let n=0;n<18/step && walker.y>=edge;n++){
    const before=car.front;
    T.tick(s);
    if(s.phase==="yellow") assert.ok(!car.released);
    if(walker.y>=edge) assert.ok(car.front<T.crosswalk-T.crosswalkWidth/2);
    else {
      assert.equal(s.phase,"green");
      assert.equal(s.axis,1);
      assert.ok(before>T.crosswalk-T.crosswalkWidth/2-.95 && car.front>before && car.speed>0);
    }
  }
  assert.ok(walker.crossing && walker.y<edge && car.released);
  for(let n=0;n<8/step;n++) T.tick(s);
  assert.equal(s.axis,1);
  assert.equal(s.score.cars,2);
  assert.equal(s.score.directions[0].left,1);
});

test("Общий красный не даёт левому повороту пересечь путь встречной машины",()=>{
  const s=pair(-1,0), car=s.lanes[0].cars[0], other=s.lanes[2].cars[0];
  s.foot.next=100;
  s.lanes[0].cars=[car];
  s.lanes[2].cars=[other];
  s.walkers=[{side:1,dir:1,kind:"elder",people:1,y:-7.9,pace:.7,crossing:true}];
  // Встречная успела въехать и медленно заканчивает прямой проезд.
  other.cruise=1.6;
  other.speed=1.6;
  other.pass=true;
  other.front=-8;
  T.select(s,1);
  let waited=false, approached=false;
  for(let n=0;n<28/step;n++){
    T.tick(s);
    if(s.phase==="clear" && other.front-other.length<4){
      assert.ok(!car.released && car.front<0);
      waited=true;
    }
    if(s.walkers[0].crossing && car.front>10) approached=true;
  }
  assert.ok(waited && approached && s.axis===1);
});

test("Оба поворота трогаются в тот же шаг, когда их полосу освобождает последний участник",()=>{
  for(const turn of [-1,1]){
    const s=pair(turn,0), car=s.lanes[0].cars[0];
    s.lanes[0].cars=[car];
    s.lanes[2].cars=[];
    s.foot.next=100;
    const side=turn===1 ? 3 : 1;
    const first={side,dir:1,kind:"man",people:1,y:-7.9,pace:.65,crossing:true};
    const last={side,dir:-1,kind:"rover",people:0,y:7.9,pace:.68,crossing:true};
    s.walkers=[first,last];
    T.select(s,1);
    let waited=false, started=false;
    const edge=-3.05-car.width/2-T.config.walkMargin-.7;
    for(let n=0;n<26/step && last.y>=edge;n++){
      const {front,speed}=car;
      T.tick(s);
      if(last.y>=edge){
        assert.ok(car.front<T.crosswalk-T.crosswalkWidth/2);
        assert.equal(s.axis,s.ticks*step<12 ? 0 : 1);
        if(first.y>0 && car.front>T.crosswalk-T.crosswalkWidth/2-.95 && car.speed<.1) waited=true;
      } else {
        assert.ok(last.crossing && first.crossing);
        started=car.front>front && car.speed>speed && car.speed-speed<=car.acceleration*step+1e-8;
      }
    }
    assert.ok(waited && started,"Остановка и немедленный разгон у зебры, поворот "+turn);
  }
});

test("Встречные левые занимают узел, следующие ждут, повороты завершаются по очереди",()=>{
  const s=pair(-1,-1);
  const [a,c]=s.lanes[0].cars,[b,d]=s.lanes[2].cars;
  let entered=false;
  for(let n=0;n<16/step;n++) {
    T.tick(s);
    if(a.pass && b.pass && !a.released && !b.released) {
      entered=true;
      assert.ok(c.front<=-stop && d.front<=-stop);
    }
    assert.ok(!(a.released && b.released && a.front-a.length<6 && b.front-b.length<6));
  }
  assert.ok(entered && a.front>stop && b.front>stop);
});
test("Левый ждёт внутри, пока встречный едет прямо, и заканчивает после жёлтого",()=>{
  const s=pair(-1,0), a=s.lanes[0].cars[0];
  let waited=false;
  for(let n=0;n<20/step;n++) {
    if(n===4/step) T.select(s,1);
    T.tick(s);
    if (a.front>-stop && !a.released && a.speed<0.6) waited=true;
  }
  assert.ok(waited && a.front>stop && s.axis===1);
});
test("Правый поворот без помех быстрее левого",()=>{
  function time(turn) {
    const s=pair(turn,0);
    s.lanes[2].cars=[];
    for(let n=0;n<400;n++) {T.tick(s);if(s.score.cars) return n;}
    assert.fail("Машина не проехала");
  }
  assert.ok(time(1)<time(-1));
});

test("Оба поворота пропускают пешехода. Машины и люди учтены ровно по одному разу",()=>{
  for(const turn of [-1,1]) {
    const s=pair(turn,0);
    s.lanes[2].cars=[];
    const c=s.lanes[0].cars[0];
    s.lanes[0].cars=[c];
    const side=turn===1 ? 3 : 1;
    s.walkers=[{side,dir:1,kind:"hand",people:2,pace:1,y:-7.35,crossing:false}];
    s.foot.next=100;
    let passedEarly=false;
    for(let i=0;i<26/step;i++) {
      T.tick(s);
      if(s.walkers[0].crossing) {
        if(s.walkers[0].y<=-3.05+c.width/2+T.config.walkMargin+.45) assert.ok(c.front<T.crosswalk-T.crosswalkWidth/2);
        else if(c.front>T.crosswalk) passedEarly=true;
      }
    }
    assert.ok(passedEarly);
    assert.equal(s.score.directions[0][turn===1?"right":"left"],1);
    assert.equal(s.score.directions[(side+1)%4].people,2);
  }
});

test("Второй пешеход не останавливает машину, уже покинувшую зебру",()=>{
  for(const turn of [1,-1]){
    const s=pair(turn,0);
    const car=s.lanes[0].cars[0], side=turn===1 ? 3 : 1;
    s.lanes[0].cars=[car];
    s.lanes[2].cars=[];
    s.foot.next=100;
    const first={side,dir:1,kind:"man",people:1,y:-7.9,pace:1.2,crossing:false};
    const second={...first,dir:-1,y:7.9};
    s.walkers=[first];
    let sawWait=false, continued=false;
    for(let i=0;i<35/step;i++){
      // При левом повороте до начала манёвра оба пешехода могут пойти
      // одновременно. Для проверки второго подхода ждём начала поворота.
      if(sawWait && !first.crossing && car.speed>0 && !s.walkers.includes(second)) s.walkers.push(second);
      T.tick(s);
      if(first.crossing && car.pass && car.speed<.2) sawWait=true;
      if(second.crossing){
        assert.ok(car.front-car.length>=stop);
        assert.ok(car.speed>0,"Машина остановилась за зеброй при повороте "+turn);
        continued=true;
      }
    }
    assert.ok(sawWait && continued);
    assert.equal(s.score.cars,1);
  }
});

test("На новом зелёном машина ждёт ровера. Он не добавляется к пешеходам",()=>{
  const s=pair(0,0);
  const car=T.create().lanes[0].cars[0];
  Object.assign(car,{pass:false,front:-stop,speed:0,turn:0});
  s.lanes[1].cars=[car];
  const rover={side:1,dir:-1,kind:"rover",people:0,pace:.44,y:7.35,crossing:false};
  s.walkers=[rover];
  s.foot.next=100;
  for(let i=0;i<20/step;i++) {
    if(i===2/step) T.select(s,1);
    T.tick(s);
    if (rover.y>=3.05-car.width/2-T.config.walkMargin-.7) assert.ok(car.front<=-stop);
  }
  assert.equal(s.axis,1);
  assert.ok(car.front>-stop && rover.crossing);
  for(let i=0;i<20/step;i++) T.tick(s);
  assert.equal(s.score.directions[0].rovers,1);
  assert.equal(s.score.directions[0].people,0);
});
test("Доли поворотов ограничены и изменяются независимо для каждого въезда",()=>{
  assert.deepEqual(T.distribute(85,15),{adjacent:15,straight:0});
  assert.deepEqual(T.distribute(93,15),{adjacent:7,straight:0});
  assert.deepEqual(T.distribute(100,15),{adjacent:0,straight:0});
  for(let active=0;active<=100;active++) for(let other=0;other<=100;other++) {
    const {adjacent,straight}=T.distribute(active,other);
    assert.equal(active+adjacent+straight,100);
    assert.ok(straight>=0 && adjacent>=0 && adjacent<=other);
  }
  assert.throws(()=>T.create(undefined,[[80,30],[0,0],[0,0],[0,0]]));
  const s=T.create(undefined,[[100,0],[0,100],[0,0],[40,60]]);
  for(let n=0;n<60/step;n++) T.tick(s,true);
  s.lanes.forEach((l,i)=>l.cars.filter(c=>!c.bus).forEach(c=>
    assert.ok([[1],[-1],[0],[1,-1]][i].includes(c.turn))));
});
