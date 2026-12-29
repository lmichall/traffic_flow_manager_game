// Проверяем реальный settings.js без предположений о выбранных числах.
const test=require("node:test");
const assert=require("node:assert/strict");
const T=require("../traffic");

test("Текущие параметры игры загружаются и задают длительность сигналов",()=>{
  const s=T.startFrom(T.create());
  const {step,green,yellow,clearance,maxClearance,leftGap}=T.config;
  const axis=s.axis;
  T.select(s,1-axis);
  const ticks=seconds=>Math.ceil(seconds/step-1e-8);
  const limit=ticks(green)+ticks(yellow)+ticks(maxClearance)+3;
  while(s.axis===axis && s.ticks<limit) T.tick(s);
  assert.notEqual(s.axis,axis);
  const [g,y,r]=T.history(s)[axis];
  assert.deepEqual([g.color,y.color,r.color],["green","yellow","red"]);
  assert.ok(Math.abs(g.duration-green)<step+1e-8);
  assert.ok(Math.abs(y.duration-yellow)<step+1e-8);
  assert.ok(r.duration>=clearance-1e-8 && r.duration<=maxClearance+step);
  for(const lane of s.lanes) for(const c of lane.cars)
    assert.ok(c.leftGap>=leftGap[0] && c.leftGap<=leftGap[1]);
  assert.ok(Number.isFinite(T.report(s).delay));
});
