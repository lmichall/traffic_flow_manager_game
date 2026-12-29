// Запуск из корня: node --test. Вместо браузера подставляем хранилище в памяти.
// Читаем только код своего проекта и проверяем отказы и перенос записей.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const T = require("./control_model");
const code = fs.readFileSync(path.join(__dirname,"..","records.js"),"utf8");

function load(storage) {
  return vm.runInNewContext(code+"\nRecords",{localStorage:storage});
}

test("30 минут, сохранение, повторное открытие, перенос и объединение истории",()=>{
  const s=T.startFrom(T.create());
  for (let i=0;i<1800/T.config.step;i++) T.tick(s,true);
  const side={...s.score,queued:T.stats(s).queued,history:T.history(s)};
  for(const rows of side.history) {
    assert.ok(Math.abs(rows.reduce((sum,r)=>sum+r.duration,0)-1800)<1e-5);
    assert.ok(rows.at(-1).start>1700);
  }
  const sample={duration:1800,rates:T.config.rates,player:side,auto:side};
  let saved=null;
  const store={getItem:()=>saved,setItem:(key,value)=>{saved=value;}};
  const first=load(store);
  first.merge(Array.from({length:51},(_,i)=>({...sample,id:i+1})));
  const next=load(store);
  assert.equal(next.list[0].player.walkDelay,s.score.walkDelay);
  assert.ok(next.list[0].player.walkDelay>0);
  assert.equal(next.list.length,50);
  assert.equal(next.list[0].id,51);
  assert.equal(next.list.at(-1).id,2);
  assert.equal(next.list[0].player.passengers,s.score.passengers);
  assert.equal(JSON.stringify(next.list[0].player.directions),JSON.stringify(s.score.directions));
  assert.ok(side.directions.some(row=>row.buses && row.people && row.left && row.right));
  const legacy=JSON.parse(saved);
  for(const entry of legacy) {
    delete entry.player.directions;
    delete entry.auto.directions;
    for (const side of [entry.player,entry.auto]) {
      delete side.walkDelay;
      delete side.roverDelay;
    }
  }
  assert.equal(next.parse(JSON.stringify(legacy)).length,50);
  const damaged=JSON.parse(saved);
  damaged[0].player.directions[0].straight++;
  assert.throws(()=>next.parse(JSON.stringify(damaged)));
  next.merge(next.parse(saved));
  assert.equal(next.list.length,50);
  assert.throws(()=>next.parse('[{"id":123}]'));
  assert.throws(()=>next.parse("ошибка"));
  assert.equal(next.list[0].id,51);
});

test("Паузы обновляют одну запись, импорт более ранней копии не откатывает результат",()=>{
  let saved;
  const store={getItem:()=>saved,setItem:(key,value)=>{saved=value;}};
  const db=load(store);
  const s=T.startFrom(T.create());
  const side={...s.score,queued:0,history:T.history(s)};
  const r={id:1,duration:300,planned:600,assisted:0,difficulty:"hard",rates:T.config.rates,player:side,auto:side};
  db.merge([r]);
  const early=saved;
  db.merge([{...r,duration:600,assisted:300}]);
  db.merge(db.parse(early));
  assert.equal(load(store).list.length,1);
  assert.equal(load(store).list[0].duration,600);
  assert.equal(load(store).list[0].assisted,300);
  db.merge([{...r,id:2,duration:7200,planned:0}]);
  assert.equal(load(store).list[0].duration,7200);
  for(const bad of [{planned:1},{assisted:301},{difficulty:"?"}]){
    assert.throws(()=>db.parse(JSON.stringify([{...r,...bad}])));
  }
});

test("Выход без сохранения возвращает все 50 прежних партий даже после нескольких автосохранений",()=>{
  let saved;
  const store={getItem:()=>saved,setItem:(key,value)=>{saved=value;}};
  const db=load(store);
  const s=T.startFrom(T.create());
  const side={...s.score,queued:0,history:T.history(s)};
  const r={duration:15,planned:120,assisted:0,rates:T.config.rates,player:side,auto:side,detectors:side};
  db.merge(Array.from({length:50},(_,n)=>({...r,id:n+1})));
  const before=db.list;
  db.merge([{...r,id:51}]);
  db.merge([{...r,id:51,duration:40}]);
  assert.equal(load(store).list[0].id,51);
  db.discard(51,before);
  assert.deepEqual(Array.from(load(store).list,x=>x.id),Array.from(before,x=>x.id));
  assert.throws(()=>db.parse(JSON.stringify([{...r,id:51,detectors:{}}])));
});

test("Имя партии переживает автосохранение, перенос и удаление названия",()=>{
  let saved;
  const store={getItem:()=>saved,setItem:(key,value)=>{saved=value;}};
  const db=load(store);
  const s=T.startFrom(T.create());
  const side={...s.score,queued:T.stats(s).queued,history:T.history(s)};
  const r={id:1,duration:0,rates:T.config.rates,player:side,auto:side};
  db.merge([r]);
  db.rename(1,"  Час пик  ");
  assert.equal(load(store).list[0].name,"Час пик");
  const named=saved;
  db.merge([{...r,duration:30}]);
  assert.equal(load(store).list[0].name,"Час пик");
  db.rename(1,"");
  assert.ok(!db.list[0].name);
  const other=load({getItem:()=>null,setItem:()=>{}});
  other.merge(other.parse(named));
  assert.equal(other.list[0].name,"Час пик");
  for(const name of [23,"а".repeat(81)]) assert.throws(()=>db.parse(JSON.stringify([{...r,name}])));
});

test("История переносит показатели и три графика, повреждённые точки не принимаются",()=>{
  const db=load({getItem:()=>null});
  const s=T.startFrom(T.create());
  for(let n=0;n<45;n++) T.tick(s);
  const side=T.report(s);
  const r={id:1,duration:s.ticks*T.config.step,planned:120,assisted:0,rates:T.config.rates,
    player:side,auto:side,detectors:side};
  const read=()=>db.parse(JSON.stringify([r]))[0];
  assert.deepEqual([...read().detectors.metrics.queue],side.metrics.queue);
  assert.deepEqual([...read().player.metrics.trends.passed],side.metrics.trends.passed);
  const trends=side.metrics.trends;
  for(const data of [{loss:[]},{waiting:[1]},{passed:[0,0,0,-1]},{approaches:[]},
    {initialAge:[1]},{lastLights:["red","unknown"]}]){
    r.player={...side,metrics:{...side.metrics,trends:{...trends,...data}}};
    assert.throws(read);
  }
  for(const bad of [{queue:[0]},{queue:[0,-1,0,0]},{interval:0},{arrived:-1},{vehicleDelay:"?"}]){
    r.player={...side,metrics:{...side.metrics,...bad}};
    assert.throws(read);
  }
});

test("При нехватке места компактная запись восстанавливает все измерения без потерь",()=>{
  const s=T.startFrom(T.create());
  for(let n=0;n<120/T.config.step;n++) T.tick(s,true);
  const side=T.report(s);
  const r={id:1,duration:120,planned:120,assisted:0,rates:T.config.rates,
    player:side,auto:side,detectors:side};
  const plain=JSON.stringify([r]);
  let saved=null;
  const store={getItem:()=>saved,setItem:(key,value)=>{
    if(value.length>plain.length*.85) throw new Error("нет места");
    saved=value;
  }};
  const db=load(store);
  db.merge([r]);
  assert.equal(db.warning,"");
  assert.ok(saved && saved.length<plain.length*.85);
  assert.deepEqual(JSON.parse(JSON.stringify(load(store).list)),JSON.parse(plain));
  saved=saved.replace(/"waiting":"[^"]+"/,'"waiting":"!"');
  assert.ok(load(store).warning);
});

test("Ошибка браузера не уничтожает текущие результаты",()=>{
  const broken=load({getItem:()=>null,setItem:()=>{throw new Error("нет места");}});
  broken.merge([{id:1}]);
  assert.ok(broken.warning);
  assert.equal(broken.list.length,1);
  assert.equal(broken.clear(),false);
  assert.equal(broken.list.length,1);
  assert.match(broken.warning,/очистить/);
  const damaged=load({getItem:()=>"{"});
  assert.ok(damaged.warning);
});
