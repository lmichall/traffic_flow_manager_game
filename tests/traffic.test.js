// Запуск из корня: node --test. Проверяем модель на заданных потоках без браузера.
const test = require("node:test");
const assert = require("node:assert/strict");
const T = require("./control_model");
const {step, stop, gap} = T.config;
function run(s, seconds, auto = false) {
  for (let i = 0; i < Math.round(seconds / step); i++) T.tick(s, auto);
}

test("Неверный спрос отклонён, нулевой не создаёт машин", () => {
  for (const bad of [[1], [1,2,-1,3], [NaN,0,0,1], [1501,0,0,0]]) assert.throws(() => T.create(bad));
  const s = T.create([0,0,0,0]);
  run(s, 100, true);
  assert.equal(s.score.cars, 0);
  assert.equal(T.stats(s).queued, 0);
});

test("Очередь растёт. Повторный запрос не сбрасывает фазу. Машины трогаются по очереди", () => {
  const s = T.create();
  // Изолируем минимальный цикл от времени доезда по удлинённым подходам.
  // Иначе на жёлтом может остаться ещё один автомобиль, продлевающий красный всем.
  for (const i of [1,3]) {
    s.lanes[i].cars=s.lanes[i].cars.slice(0,2);
    s.lanes[i].rate=0;
  }
  const [a,b] = s.lanes[0].cars;
  const before = T.stats(s).counts[0];
  run(s, 4);
  assert.ok(T.stats(s).counts[0] > before);
  T.select(s, 0);
  run(s, 0.9);
  assert.equal(s.phase, "green");
  run(s, 0.1);
  assert.equal(s.phase, "yellow");
  T.select(s, 0);
  run(s, 3);
  assert.equal(s.phase, "clear");
  run(s, 1);
  assert.equal(s.axis, 0);
  assert.equal(a.speed, 0);
  run(s, 1.3);
  assert.ok(a.speed > 0 && b.speed === 0);
});

test("Автомат не замирает. Партия наследует кадр без старых очков. Повтор идентичен", () => {
  const demo = T.create();
  run(demo, 93, true);
  const a = T.startFrom(demo), b = T.startFrom(demo);
  const expected = structuredClone(demo.lanes);
  // В новой партии личные задержки тоже обнуляются. Движение сохраняется.
  for (const l of expected) for(const c of [...l.cars,...l.pending,...l.outgoing]) c.delay = 0;
  assert.deepEqual(a.lanes, expected);
  assert.equal(a.score.passengers, 0);
  assert.equal(a.ticks, 0);
  run(a, 120, true);
  run(b, 120, true);
  assert.deepEqual(a,b);
  assert.ok(a.score.cars > 50 && demo.score.cars > 30);
});

test("Возраст сигнала переходит из заставки, в историю входит только партия",()=>{
  const demo = T.create();
  run(demo,3,true);
  const s=T.startFrom(demo);
  assert.equal((s.ticks-s.lights[1].since)*step,3);
  run(s,180,true);
  for(const rows of T.history(s)) {
    assert.ok(Math.abs(rows.reduce((sum,r)=>sum+r.duration,0)-180)<1e-6);
    assert.ok(rows.some(r=>r.color==="red") && rows.some(r=>r.color==="green"));
  }
  assert.equal(T.history(s)[1][0].duration,12);
});

test("На заставке есть оба поворота, левый ждёт свободного встречного пути",()=>{
  const s=T.create();
  const turns=new Set();
  for(let i=0;i<120/step;i++) {
    T.tick(s,true);
    s.lanes.forEach((lane,k)=>{
      for (const c of lane.cars) {
        if(!c.pass || c.front-c.length>=stop) continue;
        turns.add(c.turn);
        // Оба автомобиля могут быть внутри перекрёстка одновременно.
        // Важно, чтобы их кузова не заняли одну и ту же часть встречной полосы.
        if(c.turn===-1 && c.released && c.front>=1.5 && c.front-c.length<4.5)
          assert.ok(!s.lanes[(k+2)%4].cars.some(o=>o.pass && (o.turn===0
            ? o.front>=-4.9 && o.front-o.length<4 : o.turn===1 || o.released)));
      }
    });
  }
  assert.ok(turns.has(1) && turns.has(-1));
});

test("Секунда ожидания 70 пассажиров даёт 70 пассажиро-секунд",()=>{
  const s=T.create([100,0,0,0]);
  const lane=s.lanes[0], c=lane.cars[0];
  lane.cars=[c];
  lane.rate=0;
  c.passengers=70;
  run(s,1);
  assert.ok(Math.abs(c.delay-1)<1e-6);
  assert.ok(Math.abs(s.score.delay-70)<1e-6);
});

test("Счётчик учитывает всех пассажиров один раз после выхода последнего бампера", () => {
  const s = T.create([0,1,0,0]);
  const lane = s.lanes[1], c = lane.cars[0];
  lane.cars = [c];
  lane.rate = 0;
  c.passengers = 70;
  c.front = stop + c.length - 1;
  T.tick(s);
  assert.equal(s.score.passengers, 0);
  run(s, 5);
  assert.equal(s.score.passengers, 70);
  assert.equal(s.score.cars, 1);
});

test("При перегрузке сохраняются дистанция, очередь за границей и разделение потоков", () => {
  const s = T.create([1500,1500,1500,1500]);
  for (let t = 0; t < 300 / step; t++) {
    if (t % 37 === 0) T.select(s, 1 - s.axis);
    T.tick(s);
    const occupied = new Set();
    s.lanes.forEach(({cars}, i) => cars.forEach((c,j) => {
      assert.ok(c.speed >= 0);
      if (j) assert.ok(cars[j-1].front - cars[j-1].length - c.front >= gap - 1e-6);
      // Противоположные фазы могут занимать разные зебры, но не общий центр.
      if (c.front > -6 && c.front - c.length < 6) occupied.add(i % 2);
    }));
    assert.ok(occupied.size <= 1);
  }
  assert.ok(s.lanes.some(l=>l.pending.length));
  assert.ok(s.score.delay > 0 && s.score.cars > 50);
});
