// Рисуем квартал сверху по координатам модели. Статичную часть сохраняем
// в отдельном холсте, чтобы деревья и дома не пересчитывались каждый кадр.
"use strict";
function createCity(canvas) {
  const maxDensity = 2; // Ограничение детализации для планшетов с плотным экраном.
  const colors = ["#de6954","#EDEFE7","#89A2B4","#f8b936","#0069C0","#EDEFE7","#8684A1","#c74d46"];
  // Общая палитра не зависит от ширины экрана и его ориентации.
  const moodColors=["#ffd163","#ff9642","#ff5841"];
  const lamps=["#ff5243","#ffbf30","#4def86"];
  const signFont="bold 1.85px Segoe UI, sans-serif";
  const logo=new Image();
  let latest;
  logo.onload=()=>{if(latest){resize();draw(latest);}};
  logo.src="img/labgrad_mark.svg";
  const ctx = canvas.getContext("2d");
  const map = document.createElement("canvas");
  let g, scale, x, y, seed, mapKey;
  const {crosswalk,crosswalkWidth}=Traffic;
  const outerEdge=crosswalk+crosswalkWidth/2;
  const {stop}=Traffic.config;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function box(a,b,w,h,r,fill) {
    g.fillStyle=fill;
    g.beginPath();
    g.roundRect(a,b,w,h,r);
    g.fill();
  }
  function disk(a,b,r,fill) {
    g.fillStyle=fill;
    g.beginPath();
    g.arc(a,b,r,0,Math.PI*2);
    g.fill();
  }
  function line(a,b,c,d,w,color) {
    g.strokeStyle=color;
    g.lineWidth=w;
    g.beginPath();
    g.moveTo(a,b);
    g.lineTo(c,d);
    g.stroke();
  }
  function polygon(points, color) {
    g.fillStyle=color;
    g.beginPath();
    points.forEach(([a,b])=>g.lineTo(a,b));
    g.closePath();
    g.fill();
  }
  function local(a,b,rot,paint) {
    g.save();
    g.translate(a,b);
    g.rotate(rot);
    paint();
    g.restore();
  }

  // Крона состоит из теневой части, нескольких ветвей и светлых листьев.
  function tree(a,b,r) {
    const palette = [
      ["#286451","#397f57","#61a460","#8dbd62"],
      ["#386d48","#60964d","#8fb955","#bcd465"],
      ["#35654b","#448462","#5ba977","#94c776"],
      ["#806b36","#b58c34","#dfa739","#f9cb51"]
    ][rand()<0.1?3:Math.floor(rand()*3)];
    disk(a+r*.47,b+r*.64,r*1.03,"#213a4136");
    disk(a+.25,b+.37,r,palette[0]);
    for (let k=0;k<11;k++) {
      const t=k*2.4;
      const dx=a+Math.cos(t)*r*.58,dy=b+Math.sin(t)*r*.58;
      disk(dx,dy,r*.49,palette[1]);
    }
    for (let k=0;k<16;k++) {
      const t=k*2.4, m=rand()*.65;
      const dx=a+(Math.cos(t)*m-.13)*r,dy=b+(Math.sin(t)*m-.17)*r;
      disk(dx,dy,r*.35,palette[2]);
      disk(dx-.12*r,dy-.14*r,r*.18,palette[3]);
    }
  }

  function roof(a,b,w,h,paint) {
    box(a+1.6,b+2.6,w+.6,h+.4,.45,"#25363842");
    box(a,b+.85,w,h,.32,"#846f60");
    box(a,b,w,h,.32,"#fff1d2");
    box(a+.48,b+.48,w-.96,h-.96,.16,"#987e68");
    box(a+.55,b+.72,w-1.25,h-1.27,.1,paint);
    for(let i=2;i<w-3;i+=4) line(a+i,b+.8,a+i,b+h-.6,.08,"#543d3530");
    for(let i=0;i<2;i++) {
      const u=a+2+i*3.2,v=b+2.5;
      box(u+.45,v+.55,2.4,2.45,.16,"#3d474950");
      box(u,v,2.4,2.4,.15,"#f1e8d1");
      disk(u+1.2,v+1.2,.9,"#7f9093");
      disk(u+1.2,v+1.2,.56,"#535e64");
      disk(u+1.2,v+1.2,.21,"#d4d7c8");
    }
    for(let i=0;i<12;i++)
      box(a+1+i*.86,b+h-.25,.88,2.05,.15,i%2?"#fbeac4":"#d55d40");
  }

  function bench(a,b,angle) {
    local(a,b,angle,()=>{
      box(-1.85,-.54,4,1.56,.14,"#55433440");
      for (const i of [-1.4,1.4]) box(i,-.8,.22,1.55,.05,"#344647");
      for(let i=0;i<3;i++) box(-1.85,-.72+i*.46,3.7,.38,.07,"#b97949");
    });
  }

  function umbrella(a,b) {
    disk(a+.66,b+.95,1.74,"#3f493e40");
    for(let i=0;i<8;i++) {
      const t=i*Math.PI/4;
      polygon([[a,b],[a+1.8*Math.cos(t),b+1.8*Math.sin(t)],
        [a+1.8*Math.cos(t+.79),b+1.8*Math.sin(t+.79)]],i%2?"#fff0c8":"#df6644");
    }
    disk(a,b,.2,"#ffdf95");
  }

  function block() {
    box(6.25,6.25,130,130,3.7,"#91948b");
    box(6.53,6.53,130,130,3.45,"#f8ebcd");
    box(6.96,6.96,130,130,3.1,"#e0d4b8");
    for(let j=10;j<110;j+=2.2) {
      line(j,6.6,j,14,.065,"#bfb69e");
      line(6.6,j,14,j,.065,"#bfb69e");
    }
    box(11.45,11.45,120,120,3.4,"#f4e3ba");
    box(11.8,11.8,120,120,3.1,"#aac77b");
    for(let j=0;j<1100;j++) {
      disk(13+rand()*74,13+rand()*45,rand()*.18,rand()>.5?"#92b467":"#c3d88c");
    }
    box(12,21,75,3.3,.3,"#dfd2ac");
    box(19,12,3,68,.4,"#dfd2ac");
    for(let j=0;j<60;j++) {
      const a=rand()*65+15,b=rand()*30+15;
      disk(a,b,.18,"#fff4c0");
      disk(a+.36,b+.28,.14,"#faf5d8");
    }
    bench(16,12.5,0);
    bench(12.5,16,Math.PI/2);
    for(let j=28;j<96;j+=18) {
      bench(j,12.4,0);
      bench(12.4,j,Math.PI/2);
    }
    roof(26,26,27,17,"#d3926f");
    roof(58,18,24,20,"#95abae");
    roof(18,50,24,16,"#bcb2a5");
    for(let i=0;i<5;i++) {
      tree(16+i*7,17,1.5+rand()*1.25);
      tree(16,27+i*7,2.1+rand()*1.05);
    }
    for(let j=51;j<90;j+=6) tree(j,14,2+rand());
    tree(13.5,13.4,1.5);
    tree(24.8,25.9,2.6);
    tree(52,26,2.9);
  }
  // Штриховка только на той половине дороги, куда нет потока.
  function hatch(offset) {
    g.save();
    g.beginPath();
    g.rect(-122,offset,122-stop,5.55);
    g.clip();
    for(let n=stop;n<132;n+=2.45) line(-n,offset,-n+5.6,offset+5.6,.34,"#ffffffcc");
    g.restore();
  }

  function roads(use) {
    box(-130,-130,260,260,0,"#465363");
    for(let i=0;i<17000;i++) {
      disk(rand()*160-80,rand()*112-56,rand()*.07,rand()<.5?"#9db0b83b":"#10233933");
    }
    for (let i=0;i<4;i++) local(0,0,i*Math.PI/2,()=>{
      block();
      // Двойная осевая, краевая разметка, стоп-линия и переход.
      for(const sign of [-1,1]) {
        box(-123,sign*.15,123-stop,.115,0,"#ffd581");
        box(-123,sign*5.8,123-stop,.14,0,"#e7e5d7");
        box(-outerEdge-.075,sign*7.26-.43,crosswalkWidth+.15,.86,.12,"#f3bf52");
        for(let j=0;j<10;j++) disk(-outerEdge+(j+.5)*crosswalkWidth/10,sign*7.26,.086,"#c59840");
      }
      if(use[i].inbound) box(-stop-.42,.41,.42,5.38,0,"#fff7e2");
      else hatch(.26);
      if(!use[i].outbound) hatch(-5.75);
      for(let n=0;n<12;n++) box(-outerEdge,-5.75+n,crosswalkWidth,.55,.04,"#f4efdc");
      const j=[x,y,canvas.clientWidth-x,canvas.clientHeight-y][i]/scale-4.2;
      if(use[i].inbound && j>stop+5) {
        box(-j-2.3,2.89,3.4,.34,.05,"#e2e2d9");
        polygon([[-j,2.2],[-j+1.66,3.06],[-j,3.92]],"#e2e2d9");
      }
      for(let j=12;j<89;j+=14) {
        box(-j,5.85,1.25,.35,.08,"#25353c");
        for(let k=0;k<4;k++) line(-j+.2+k*.26,5.85,-j+.2+k*.26,6.2,.06,"#899694");
      }
    });
    // Терраса автокафе слева вверху. Вывеска на фасаде над зонтиками.
    box(-50,-24,37,11.4,.5,"#dbcbac");
    for(let j=0;j<6;j++) umbrella(-16-j*5.7,-18.45);
    roof(-50,-41,36,18,"#7eaaa7");
    // На северо-востоке магазин и стоянка с отдельным проездом.
    box(13,-26,43,13.8,1.3,"#a2a5a2");
    box(21,-16.6,110,4.4,.15,"#a2a5a2");
    roof(14,-42,33,18,"#89A2B4");
    g.font=signFont;g.textAlign="center";
    // У знака парковки оставляем место для выезда задним ходом из первого кармана.
    for(let n=0;n<=9;n++) line(19+n*4,-23,19+n*4,-17.5,.14,"#fff");
    box(14,-15.6,2.5,2.5,.25,"#0069C0");
    g.fillStyle="white";g.fillText("P",15.25,-13.6);
    // В портретной ориентации сокращаем число окон. Весь фасад остаётся
    // в кадре, а размер самого перекрёстка и зебр не меняется.
    const facade=Math.min(32,x/scale-14);
    const left=-13-facade;
    box(left+.5,14,facade,15,.62,"#586573");
    box(left,13,facade,15,.42,"#89A2B4");
    const glass=facade-5.2, panes=Math.round(glass/2.5);
    for(let j=0;j<panes;j++) box(left+.5+j*glass/panes,13.55,glass/panes-.25,13.9,.12,"#476378");
    for(let j=0;j<7;j++) line(left+.5,14.4+j*2,-17.95,14.4+j*2,.13,"#C3D6E4");
  }

  // Парковка по дуге. При выезде автомобиль проходит тот же путь задним ходом
  // до проезда, затем уходит вправо по служебной дороге.
  function parking(p) {
    function parked(a,b,angle,color) {
      local(a,b,angle,()=>{
        g.globalAlpha=.52;
        box(-2.2,-1,4.75,2.4,.46,"#26374770");
        box(-2.35,-1.16,4.7,2.32,.46,colors[color-1]);
        box(-1.78,-.95,3.2,1.9,.27,"#354657");
        box(-1.1,-.8,1.7,1.6,.18,colors[color-1]);
        for(const v of [-.9,.5]) box(-2.32,v,.18,.4,.06,"#e75c43");
      });
    }
    const a=p.action;
    p.slots.forEach((v,n)=>{if(v && n!==a?.slot) parked(21+n*4,-20.3,Math.PI*1.5,v);});
    if(!a) return;
    const target=21+a.slot*4, radius=3.35, arc=radius*Math.PI/2;
    // Сдаём назад до проезда, затем меняем направление движения на передний ход.
    const reverse=2.55+arc;
    const dist=a.arriving ? (1-a.time/a.duration)**1.65*(111-target) :
      a.time<3 ? reverse*(1-Math.cos(a.time*Math.PI/3))/2 :
      reverse+(111-target)*((a.time-3)/(a.duration-3))**1.5;
    const side=a.arriving ? 1 : -1;
    if(dist<2.55) parked(target,-20.3+dist,1.5*Math.PI,a.color);
    else if(dist<2.55+arc) {
      const angle=(dist-2.55)/radius;
      parked(target+side*radius*(1-Math.cos(angle)),-17.75+radius*Math.sin(angle),1.5*Math.PI-side*angle,a.color);
    } else parked(target+side*radius+dist-reverse,-14.4,a.arriving ? Math.PI : 0,a.color);
  }

  // Вид сверху. Передний бампер справа. Размеры берём из расчётной модели,
  // чтобы задний край рисунка совпадал с концом машины в очереди.
  function passengerBody(type,w,h,paint) {
    const pickup=type==="pickup", wagon=type==="wagon";
    const hatch=type==="hatchback", suv=type==="crossover";
    const radius=pickup || wagon ? .30 : hatch ? .79 : .56;
    box(0,0,w,h,radius,paint);
    const rear=pickup ? 2 : wagon ? .21 : suv ? .28 : hatch ? .34 : .78;
    const hood=pickup ? .94 : suv ? 1 : hatch ? .65 : .89;
    const roofStart=rear+(pickup ? .18 : wagon ? .3 : hatch ? .47 : .52);
    const roofEnd=w-hood-(pickup ? .41 : .57);
    // Заднее стекло и наклонное лобовое выделяются даже при малом масштабе.
    box(rear,.16,w-hood-rear,h-.32,hatch ? .55 : .32,"#203644");
    polygon([[roofEnd-.04,.32],[w-hood-.09,.52],[w-hood-.09,h-.52],
      [roofEnd-.04,h-.32]],"#658695");
    box(roofStart,.39,roofEnd-roofStart,h-.78,hatch ? .36 : .18,paint);
    box(roofStart+.12,.44,roofEnd-roofStart-.24,.13,.06,"#ffffff65");
    if(pickup){
      // Открытая платформа и продольные рёбра за короткой кабиной.
      box(.19,.2,1.66,h-.4,.13,"#192c36");
      for(const y of [.57,h/2,h-.57]) line(.34,y,1.66,y,.11,"#54707e");
      box(1.73,.14,.17,h-.28,.06,paint);
    } else if(wagon || suv){
      // У универсала вытянутая крыша с рейлингами. У кроссовера
      // короткая панорамная секция и более широкие колёсные арки.
      if(suv){
        box(roofStart+.48,.53,roofEnd-roofStart-.62,h-1.06,.16,"#304955");
        for(const x of [.55,w-1.27]) for(const y of [0,h-.17])
          box(x,y,.76,.17,.08,"#23333f");
      }
      for(const y of [.4,h-.52]) box(roofStart+.1,y,roofEnd-roofStart-.2,.12,.06,"#d4dfe2");
    } else if(hatch){
      box(.22,.39,.2,h-.78,.09,"#2b424e");
      box(.27,h/2-.28,.1,.56,.05,"#ee6451");
    } else {
      line(.53,.32,.53,h-.32,.09,"#16273365");
      box(roofStart+.55,.16,.13,h-.32,.05,paint);
    }
  }

  function car(c, front, blink) {
    const w=c.length,h=c.width, paint=c.bus?"#ffc040":colors[c.color];
    local(...Traffic.pose(c,front),()=>{
      g.translate(-w/2,-h/2);
      box(.25,.32,w,h,.6,"#15243280");
      if (c.bus) {
        box(0,0,w,h,.55,paint);
        box(.35,.2,w-.72,h-.4,.38,"#243c4c");
        box(.45,.4,w-1.16,h-.8,.2,"#ffe5a0");
        for(let j=1.5;j<w-2;j+=1.38) box(j,.17,.13,h-.34,.01,paint);
        box(2,.61,2.45,h-1.22,.18,"#babeae");
        disk(2.78,h/2,.48,"#657a7a");
        disk(3.82,h/2,.41,"#657a7a");
        box(w-3,.6,1.55,h-1.2,.15,"#e9bf73");
      } else {
        passengerBody(c.body,w,h,paint);
      }
      for (const b of [.25,h-.84]) {
        box(w-.19,b,.18,.48,.06,"#fffae5");
        box(.02,b,.21,.56,.05,c.brake?"#ff3e1a":"#a93128");
        if(c.brake) disk(.03,b+.25,.45,"#ff483345");
      }
      box(.28,.05,w-.65,.1,.05,"#ffffff73");
      if (c.turn && blink && front>-35 && front<9) {
        for (const end of [0.18,w-.18]) disk(end,c.turn===1?h-.23:.23,.27,"#ff9e00");
      }
    });
  }

  // Значки отражают накопленную задержку одного пассажира. Все находящиеся
  // в салоне с момента въезда люди здесь едут вместе, без посадки по пути.
  function angryFace(level) {
    disk(0,0,1.04,"#fff8df");
    disk(0,0,.91,moodColors[Math.min(level,2)]);
    for (const sign of [-1,1]) {
      line(.54*sign,-.43,.14*sign,-.22,.13,"#3b2220");
      disk(.31*sign,-.08,.12,"#3b2220");
    }
    g.beginPath();
    g.arc(0,.71,.42,3.68,5.74);
    g.stroke();
  }
  function faces(c, front) {
    const {angryAfter,angryStep,maxFaces}=Traffic.config;
    if (!angryAfter || !c.passengers || c.delay<angryAfter || front>-10 || c.speed>1) return;
    const level=Math.floor((c.delay-angryAfter)/angryStep);
    const count=c.bus ? Math.min(c.passengers,maxFaces,1+level) : 1;
    const r=Math.max(.87,7/scale);
    for(let n=0;n<count;n++) {
      local(front-c.length/2+(n-(count-1)/2)*2.1*r,5.25,-rotation,()=>{
        g.scale(r,r);
        angryFace(level);
      });
    }
  }

  // Вид сверху. Ноги и руки движутся попеременно. В группе все участники
  // пересекают дорогу с одной скоростью, ребёнок держится рядом со взрослым.
  function drawWalker(w, seconds) {
    const gait=w.moving ? Math.sin(seconds*w.pace*6.2) : 0;
    local(w.x,w.y,w.angle,()=>{
      // На зебре несколько человек идут рядом. Размер условного значка
      // зависит от ширины, оставленной для встречной группы.
      if(w.scale) g.scale(w.scale,w.scale);
      if (w.kind==="rover") {
        box(-.48,-.58,1.08,1.38,.22,"#16273355");
        for(const x of [-.54,.35]) for(const y of [-.54,-.14,.26]) box(x,y,.19,.32,.05,"#172530");
        box(-.44,-.64,.88,1.28,.2,"#fff");
        box(-.43,-.29,.86,.27,.03,"#0069C0");
        box(-.28,.31,.56,.18,.04,"#162733");
        line(.29,-.5,.71,-1.15,.075,"#273545");
        disk(.71,-1.15,.15,"#ff733e");
        return;
      }
      function person(dx,kind,shirt) {
        local(dx,0,0,()=>{
          const small=kind==="child";
          const size=small ? .82 : 1.15;
          g.scale(size,size);
          disk(.12,.21,.53,"#26322c45");
          for(const d of [-1,1]) {
            box(.15*d-.095,d*gait*.32-.2,.19,.42,.09,"#182c41");
            disk(d*.39,-d*gait*.23,.13,"#af6848");
          }
          box(-.44,-.28,.88,.56,.22,shirt);
          if(kind==="woman") disk(0,-.3,.24,"#704130");
          disk(0,.15,.29,"#f1bb89");
          disk(0,0,.29,kind==="elder"?"#faffff":small?"#ffd249":kind==="woman"?"#864633":"#382d29");
          if(kind==="elder") line(.38,0,.52,.52,.09,"#543e36");
        });
      }
      if (w.kind==="pram") {
        line(0,0,0,.97,.15,"#222f36");
        box(-.46,.57,.92,.99,.3,"#263744");
        box(-.38,.63,.76,.81,.26,"#e79878");
        disk(0,.91,.21,"#fff1c7");
      }
      if (w.kind==="couple" || w.kind==="hand") {
        line(-.46,0,.46,0,.13,"#b87852");
        person(-.5,"woman","#de603d");
        person(.48,w.kind==="hand"?"child":"man","#0069C0");
      } else person(0,w.kind,({woman:"#db5747",man:"#0069C0",pram:"#4d735e",elder:"#625882",child:"#d95e42"})[w.kind]);
    });
  }

  // Подпись и значки остаются вертикальными при любом направлении движения.
  function walkMood(w) {
    const {angryAfter,angryStep}=Traffic.config;
    if(!angryAfter || w.stage!=="wait" || w.delay<angryAfter) return;
    const level=Math.floor((w.delay-angryAfter)/angryStep);
    local(w.x,w.y-w.dir*1.6,-rotation,()=>{
      const size=Math.max(1.25,11/scale);
      if(w.kind==="rover") {
        g.font="bold "+size+"px monospace";
        const bits=["0101","01011001","0101100010010"][Math.min(2,level)];
        const width=g.measureText(bits).width+size;
        box(-width/2,-size*.72,width,size*1.44,.35,"#122a39");
        g.fillStyle=moodColors[Math.min(2,level)];
        g.textBaseline="middle";
        g.textAlign="center";
        g.fillText(bits,0,0);
      } else {
        g.scale(size*.68,size*.68);
        angryFace(level);
      }
    });
  }

  let rotation=0;
  // Две световые полосы на бордюрах. Цвет показывает разрешение начать
  // переход, даже если на этом рукаве нет автомобильного въезда.
  function walkLight(s,i) {
    const color=Traffic.walkGreen(s,i) ? lamps[2] : lamps[0];
    for (const sign of [-1,1]) {
      const curb=sign*6.37;
      box(-outerEdge-.17,curb-.39,crosswalkWidth+.34,.78,.18,"#20313a");
      box(-outerEdge,curb-.26,crosswalkWidth,.52,.09,color);
    }
  }
  function light(s, i) {
    const active = s.axis === i%2 && s.phase !== "clear";
    const on = active ? (s.phase === "green"?2:1) : 0;
    local(-stop-2.6,7.85,0,()=>{
      box(-2.2,-.68,5.2,2.27,.64,"#17233744");
      box(-2.58,-1.13,5.16,2.26,.6,"#ffd267");
      box(-2.43,-.98,4.86,1.96,.5,"#172733");
      for(let j=0;j<3;j++) {
        const a=(j-1)*1.51;
        disk(a,0,.62,on===j?lamps[j]:"#394958");
        if(on===j) {
          disk(a,0,.84,lamps[j]+"45");
          disk(a-.12,-.14,.28,"#ffffff5e");
        }
      }
    });
    const timer=s.lights[i%2];
    const age=Math.floor((s.ticks-timer.since)*Traffic.config.step);
    local(-stop-8.3,7.85,-rotation,()=>{
      const size=Math.max(1.38,12/scale);
      g.font="bold "+size+"px Segoe UI, sans-serif";
      const label=age+" с", width=g.measureText(label).width+size*.98;
      box(-width/2,-size*.82,width,size*1.6,.6,"#162a35");
      g.textAlign="center";
      g.textBaseline="middle";
      g.fillStyle=["#ff9286","#ffe17f","#8cffb7"][on];
      g.fillText(label,0,-.05*size);
    });
  }

  // Белые буквы рисуем после приглушения фона кварталов. На телефонах
  // длинные названия сжимаем только по ширине, сохраняя высоту букв.
  function sign(text,left,top,width) {
    g.save();
    box(left,top,width,3.5,.28,"#80968b");
    g.font=signFont;
    g.fillStyle="#fff";
    g.textAlign="center";
    g.textBaseline="middle";
    g.fillText(text,left+width/2,top+1.75,width-1.1);
    g.restore();
  }

  function resize() {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    const d=Math.min(maxDensity,window.devicePixelRatio || 1);
    canvas.width=map.width=Math.round(w*d);
    canvas.height=map.height=Math.round(h*d);
    const portrait=h>=w;
    scale=Math.min(w/(portrait?58:96),h/(portrait?90:68));
    x=w*(portrait ? .5 : .54);
    y=h*(portrait ? .53 : .54);
    const root=document.documentElement.style;
    root.setProperty("--cx",x+"px");
    root.setProperty("--cy",y+"px");
    const narrow=portrait && w<=640;
    root.setProperty("--edge",scale*(narrow ? 16.3 : 11.45)+"px");
    root.setProperty("--facade",scale*16.9+"px");
    // Ширина до вывески в альбомной ориентации. Карточку вписываем слева.
    const cafeLeft=-28;
    root.setProperty("--cafe-left",x+cafeLeft*scale+"px");
    g=map.getContext("2d");
    seed=1763;
    g.setTransform(d*scale,0,0,d*scale,d*x,d*y);
    if (!latest) return;
    mapKey=latest.roads;
    roads(mapKey);
    // Уменьшаем контраст только за внешним краем тротуаров.
    for (let i=0;i<4;i++) local(0,0,i*Math.PI/2,()=>{
      box(11.45,11.45,120,120,3.4,"#EDEFE7ac");
    });
    // На узком экране кнопка направления занимает часть фасада.
    sign("МАГАЗИН",15,narrow ? (h<=700 ? -26.65 : scale<8 ? -33.5 : -29) : -27.5,13);
    sign("АВТОКАФЕ",cafeLeft,-26.65,13);
    const labelWidth=Math.min(16.6,x/scale-17.8);
    sign("БИЗНЕС-ЦЕНТР",-16.3-labelWidth,13.1,labelWidth);
    if (logo.naturalWidth) {
      const height=narrow ? 1.95 : 2.45;
      const top=14.85-height/2;
      const width=height*logo.naturalWidth/logo.naturalHeight;
      // Крепления и тень небольшой фасадной вывески без белой плашки.
      const left=-14.65-width/2;
      for(const a of [left+.35,left+width-.35]) line(a,top-.24,a,top+height+.25,.11,"#809398");
      g.save();
      g.globalAlpha=.76;
      g.shadowColor="#263c4b70";
      g.shadowOffsetY=scale*.14;
      g.shadowBlur=scale*.11;
      g.drawImage(logo,left,top,width,height);
      g.restore();
    }
    g=ctx;
  }
  // Между шагами модели плавно перемещаем машину к новой позиции.
  function draw(s, fraction = 1) {
    latest=s;
    if(mapKey!==s.roads) resize();
    g.resetTransform();
    g.drawImage(map,0,0);
    const d=canvas.width/canvas.clientWidth;
    g.setTransform(d*scale,0,0,d*scale,d*x,d*y);
    parking(s.parking);
    s.lanes.forEach((lane,i)=>local(0,0,i*Math.PI/2,()=>{
      rotation=i*Math.PI/2;
      walkLight(s,i);
      for(const c of lane.cars.concat(lane.outgoing)) {
        const from = c.previous ?? c.front;
        const front = from + (c.front-from) * fraction;
        if (Math.abs(front) < Math.max(x,y) / scale + c.length) {
          car(c,front,(s.ticks*Traffic.config.step)%0.8<0.4);
          faces(c,front);
        }
      }
      if(s.roads[i].inbound) light(s,i);
      for(const w of s.walkers) {
        if(w.side!==i || Math.abs(w.x)>Math.max(x,y)/scale+3) continue;
        drawWalker(w,s.ticks*Traffic.config.step);
        walkMood(w);
      }
    }));
  }
  return {resize,draw};
}
