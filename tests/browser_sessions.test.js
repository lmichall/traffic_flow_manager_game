// Проверка в Chrome. Используем временный профиль Playwright.
// Время задаём кадрами вручную, чтобы за секунды проверить игру дольше часа.
// Запуск и подготовка описаны в docs/testing.md. Файлы игрока не затрагиваются.
const test=require("node:test");
const assert=require("node:assert/strict");
const {pathToFileURL}=require("node:url");
const path=require("node:path");
const browserTest=process.env.TEST_CHROME==="1";

test("Пауза, сохранение, помощь автомата и час без ограничения в браузере",{
  skip:browserTest ? false : "Для запуска с Chrome задайте TEST_CHROME=1"
},async t=>{
  const {chromium}=require("playwright");
  const browser=await chromium.launch({channel:"chrome",headless:true});
  t.after(()=>browser.close());
  const p=await browser.newPage({hasTouch:true,viewport:{width:768,height:1024}});
  const errors=[];
  p.on("pageerror",err=>errors.push(err.message));
  // Подменяем только запрос следующего кадра. Шаги модели, таймер,
  // переключения, статистика и сохранение выполняются самой игрой.
  await p.addInitScript(()=>{window.requestAnimationFrame=fn=>{window.nextFrame=fn;};});
  // В изолированной вкладке подменяем только файл настроек. При повторном
  // открытии страницы и проверке истории используется тот же набор.
  await p.route(/\/settings\.js(?:\?.*)?$/,route=>route.fulfill({
    path:path.join(__dirname,"control_settings.js"),contentType:"application/javascript"
  }));
  await p.goto(pathToFileURL(path.resolve(__dirname,"../index.html")).href);
  assert.deepEqual(await p.evaluate(()=>config),require("./control_settings"));
  // Название можно менять в настройках. Проверяем пример, у которого
  // последняя буква первого слова раньше переносилась на вторую строку.
  for(const [width,height] of [[1920,1080],[1889,851],[1366,768],[568,320],[667,375],[740,360],[844,390],[932,430],[320,568],[390,844],[768,1024]]){
    await p.setViewportSize({width,height});
    await p.evaluate(()=>resize());
    assert.equal(await p.innerText("#play"),"Попробовать");
    assert.ok(await p.evaluate(()=>{
      previewControls(previewStart+3000);
      const [a,b]=directions.map(button=>button.getBoundingClientRect());
      const fits=[a,b].every(r=>r.width>0 && r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight);
      previewControls(previewStart+13000);
      return fits && (a.right<=b.left || b.bottom<=a.top);
    }),"Обе учебные кнопки доступны при ширине "+width);
    if(width>height && height<500) {
      assert.ok(await p.evaluate(()=>$("play").scrollWidth<=$("play").clientWidth && $("play").offsetHeight>=44));
      await p.evaluate(()=>start(false));
      assert.ok(await p.evaluate(()=>{
        const boxes=["horizontal","vertical","pause","speed","pilot","clock"].map(id=>$(id).getBoundingClientRect());
        const [h,v]=boxes;
        return h.right>innerWidth*.36 && v.left<innerWidth*.71 &&
          boxes.every((r,i)=>r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth &&
            boxes.slice(i+1).every(q=>r.right<=q.left || q.right<=r.left || r.bottom<=q.top || q.bottom<=r.top));
      }),"Светофоры рядом с перекрёстком, все кнопки доступны при ширине "+width);
      await p.evaluate(()=>home());
    }
    if(width===1889) assert.ok(await p.evaluate(()=>{
      const card=$("intro").getBoundingClientRect();
      return card.bottom<innerHeight*.43 && card.width<360 &&
        $("play").offsetHeight>=44 && $("play").offsetHeight<=52;
    }),"Карточка не перекрывает левый въезд на широком экране");
    assert.equal(await p.locator("#auto").count(),0);
    assert.ok(await p.isHidden("#pilot"));
    assert.ok(await p.isVisible("#speed"));
    assert.ok(await p.evaluate(()=>{
      const box=id=>$(id).getBoundingClientRect();
      return box("speed").left>=box("game-title").right && box("speed").right<=box("archive").left;
    }),"Скорость и история не закрывают заголовок при ширине "+width);
    assert.ok(await p.evaluate(()=>{
      const a=$("archive").getBoundingClientRect(), title=$("game-title").getBoundingClientRect();
      return a.right<=innerWidth && a.top<innerHeight/4 && a.left>=title.right;
    }),"История вверху справа при ширине "+width);
    assert.ok(await p.evaluate(()=>{
      const title=$("game-title"), old=title.textContent;
      title.textContent="(Про)движение города";
      const word=new Range();
      word.setStart(title.firstChild,0);
      word.setEnd(title.firstChild,title.textContent.indexOf(" "));
      const fits=word.getClientRects().length===1 && title.scrollWidth<=title.clientWidth+1;
      title.textContent=old;
      return fits;
    }),"Название в карточке при ширине "+width);
  }
  const click=id=>p.locator("#"+id).dispatchEvent("click");
  const text=id=>p.locator("#"+id).innerText();
  const records=()=>p.evaluate(()=>JSON.parse(localStorage.getItem("regulator.results.v1")));
  async function advance(seconds) {
    await p.evaluate(n=>{
      const end=state.ticks+Math.round(n/config.step);
      // Для длинного прогона пропускаем только рисование промежуточных кадров.
      const draw=city.draw;
      city.draw=()=>{};
      for(let j=0;state.ticks<end && mode==="play" && !modal.open && j<n*5+5;j++){
        window.nextFrame(last+Math.min(250,((end-state.ticks)*config.step-elapsed+.00001)*1000/speed));
      }
      city.draw=draw;
      city.draw(state);
    },seconds);
  }
  async function startGame(duration) {
    await click("choose");
    await click("settings");
    await p.selectOption("#duration",duration);
    assert.equal(await p.locator("#difficulty").count(),0);
    await click("apply");
    assert.equal(await text("challenge"),"Сам настроил. Справишься?");
    await click("play");
    await click("speed");
    await click("speed");
  }
  // При смене выпуска все файлы должны получить новый адрес одновременно.
  const version=await p.evaluate(()=>gameVersion);
  assert.match(version,/^\d+\.\d+\.\d+$/);
  assert.ok((await text("version")).includes(version));
  assert.ok(await p.evaluate(()=>[...document.querySelectorAll("script[src],link[rel=stylesheet]")]
    .every(el=>new URL(el.src || el.href).searchParams.get("v")===gameVersion)));
  assert.equal(await p.evaluate(()=>duration),180);
  assert.match(await text("version"),/Средний$/);
  assert.ok(await p.isVisible("#vehicles"));
  // Реальные секунды подсказок не меняются при ускорении заставки.
  assert.ok(await p.evaluate(()=>{
    for(const [ms,visible] of [[2999,false],[3000,true],[12999,true],[13000,false],
        [22999,false],[23000,true],[33000,false],[43000,true]]) {
      previewControls(previewStart+ms);
      if($("controls").hidden===visible) return false;
    }
    return directions.every(button=>getComputedStyle(button,"::after").content.includes("Нажми для пробы"));
  }));
  // Останавливаем переход на середине, чтобы проверить прозрачность
  // без привязки к скорости компьютера и частоте кадров.
  assert.ok(await p.evaluate(()=>{
    home();
    const controls=$("controls");
    controls.getBoundingClientRect();
    for(const ms of [3000,12500]) {
      previewControls(previewStart+ms);
      const transition=controls.getAnimations().find(a=>a.transitionProperty==="opacity");
      if(!transition || transition.effect.getTiming().duration!==500) return false;
      transition.pause();
      transition.currentTime=250;
      if(Math.abs(Number(getComputedStyle(controls).opacity)-0.5)>0.01) return false;
      transition.finish();
      if(Number(getComputedStyle(controls).opacity)!==(ms===3000 ? 1 : 0)) return false;
    }
    return true;
  }),"Кнопки и подсказки плавно появляются и исчезают за полсекунды");
  // Нажатие перед самым исчезновением. Ждём фактической смены сигнала,
  // затем две секунды видим результат и только потом отсчитываем перерыв.
  assert.ok(await p.evaluate(()=>{
    home();
    let now=previewStart+12900;
    previewControls(now);
    $("horizontal").click();
    for(let i=0;i<80 && state.axis!==0;i++) {
      for(let j=0;j<5;j++) tick(state,"normal");
      now+=250;
      previewControls(now);
      refresh();
      if($("controls").hidden || $("controls").classList.contains("fading")) return false;
    }
    if(state.phase!=="green" || $("horizontal").dataset.state!=="open") return false;
    return [[1999,true],[2000,false],[11999,false],[12000,true]].every(([ms,visible])=>{
      previewControls(now+ms);
      return $("controls").hidden!==visible;
    });
  }),"Подсказки остаются до нового зелёного и ещё две секунды");
  await p.evaluate(()=>{home();previewControls(previewStart+3000);});
  await click("horizontal");
  assert.ok(await p.evaluate(()=>mode==="demo" && state.request===0 && !Records.list.length));
  await p.evaluate(()=>{for(let n=0;n<24;n++)window.nextFrame(last+250);});
  assert.ok(await p.evaluate(()=>state.phase==="yellow" && !$("controls").hidden &&
    directions.every(button=>getComputedStyle(button,"::after").display!=="none" &&
      getComputedStyle(button,"::after").content.includes("Нажми для пробы"))));
  await p.evaluate(()=>{for(let n=0;n<36;n++)window.nextFrame(last+250);});
  assert.equal(await p.evaluate(()=>state.axis),0);
  assert.equal(await text("passed-cars"),String(await p.evaluate(()=>state.score.cars)));
  assert.equal(await text("chosen"),"Обычный день · 3 мин");
  assert.equal(await text("intro p"),"Сможешь управлять движением?");
  for(const [id,question] of Object.entries({
    "day": "Сможешь управлять движением?",
    "morning": "Все успеют на работу?",
    "evening": "Поможешь городу добраться домой?",
    "left": "Кому уступить дорогу?",
    "bus": "Кому дать зелёный?",
    "wave": "Сможешь поймать волну?",
    "train": "Все успеют на пересадку?",
    "city": "Сколько продержишься?"
})) {
    await click("choose");
    await p.locator('[data-scenario="'+id+'"]').dispatchEvent("click");
    assert.equal(await text("challenge"),question);
  }
  await click("choose");
  await p.locator('[data-scenario="day"]').dispatchEvent("click");
  await click("choose");
  await click("settings");
  await p.selectOption("#duration","120");
  await click("defaults");
  assert.equal(await p.inputValue("#duration"),"180");
  await click("close");
  assert.ok(await p.isVisible("#scenarios"));
  assert.equal(await text("close"),"Закрыть");
  assert.ok(await p.locator("#close").evaluate(el=>el.classList.contains("secondary")));
  assert.ok(await p.evaluate(()=>["settings"].every(id=>{
    const button=$(id);
    return getComputedStyle(button).backgroundColor==="rgb(255, 255, 255)" &&
      button.offsetWidth===$("scenarios").clientWidth && !!button.querySelector("strong");
  })));
  await click("close");
  // Авторство и полные условия должны читаться и при запуске без сервера.
  await click("info");
  assert.equal(await text("heading"),"Как играть");
  assert.match(await text("about"),/двумя автоматическими программами управления светофорами/);
  assert.equal(await p.locator(".guide-signals div").count(),2);
  assert.deepEqual(await p.locator("#about > p").allTextContents(),["Автор - Zheblienok Mikhail"]);
  await p.locator("#terms summary").dispatchEvent("click");
  const license=require("node:fs").readFileSync(path.resolve(__dirname,"../LICENSE"),"utf8");
  assert.equal(await text("terms div"),license.trim().replaceAll("\r\n","\n"));
  await click("close");
  assert.ok(await p.isVisible("#play"));
  await startGame("600");
  assert.equal(await text("pilot"),"Автоуправление");
  await advance(300);
  assert.equal((await records())[0].duration,300);
  await click("pause");
  assert.match(await text("heading"),/05:00 из 10:00/);
  assert.equal(await p.locator("#flows table").count(),7);
  assert.equal(await p.locator(".band").count(),6);
  assert.equal(await p.locator("#comparison tr:first-child td").count(),4);
  assert.equal(await p.locator("#queue-lines polyline").count(),3);
  assert.match(await text("comparison"),/95-й процентиль/);
  await p.locator("#plot-range").fill("60");
  assert.equal(await text("plot-time"),"01:00");
  const saved=(await records())[0];
  assert.deepEqual(await p.locator("#plot-legend b").allTextContents(),
    [saved.player,saved.auto,saved.detectors].map(s=>String(s.metrics.queue[60])));
  assert.equal(await p.locator(".signal-track").count(),6);
  assert.ok(await p.locator('.signal-track i[data-light="green"] span').count());
  assert.ok(await p.locator('.signal-track i[data-light="red"] span').count());
  assert.equal(await p.locator('.signal-track i[data-light="yellow"] span').count(),0);
  const columns=[saved.player,saved.auto,saved.detectors];
  for(const key of ["waiting","loss","peopleLoss","passed","0","1","2","3","queue"]){
    await p.selectOption("#plot-metric",key);
    assert.equal(await text("plot-time"),"01:00");
    const expected=columns.map(({metrics:m})=>{
      const data=key==="queue" ? m.queue : m.trends[key] || m.trends.approaches[Number(key)];
      return data[60].toLocaleString("ru-RU");
    });
    assert.deepEqual(await p.locator("#plot-legend b").allTextContents(),expected);
  }
  for(const [j,side] of columns.entries()){
    assert.equal(await text("plot-time"),"01:00");
    const expected=side.history.map(rows=>rows.findLast(r=>r.start<=60).color);
    const group=p.locator(".signal-group").nth(j);
    assert.deepEqual(await group.locator(".signal-status").evaluateAll(nodes=>nodes.map(n=>n.dataset.light)),expected);
    const lengths=side.history.flat().filter(r=>r.color!=="yellow").map(r=>r.duration.toLocaleString("ru-RU"));
    assert.deepEqual(await group.locator("i span").allTextContents(),lengths);
  }
  await click("plot-zoom");
  assert.equal(await text("plot-time"),"01:00");
  assert.equal(await p.locator("#x-ticks span").last().innerText(),"02:00");
  await p.locator("#plot-range").fill("280");
  assert.equal(await p.locator("#x-ticks span").last().innerText(),"05:00");
  assert.equal(await p.locator(".signal-track").count(),6);
  await click("plot-zoom");
  assert.equal(await p.locator("#x-ticks span").first().innerText(),"00:00");
  await p.locator("#plot-legend button").first().dispatchEvent("click");
  assert.equal(await p.locator("#queue-lines polyline:visible").count(),2);
  await p.locator("#plot-legend button").first().dispatchEvent("click");
  await click("vs-detector");
  assert.match(await text("comparison"),/%/);
  assert.equal(await text("opponent-label"),"Детекторы");
  await click("absolute");
  assert.equal(await text("again"),"Начать заново эту игровую сессию");
  // На паузе все действия должны быть перед отчётом и в порядке касания.
  const actions=await p.evaluate(()=>{
    const box=id=>$(id).getBoundingClientRect();
    const style=id=>getComputedStyle($(id));
    return {
      same:style("discard").backgroundColor===style("save-exit").backgroundColor &&
        style("discard").textDecorationLine==="none",
      above:box("discard").top>=box("save-exit").bottom &&
        box("again").top>=box("discard").bottom && box("again").bottom<=box("results").top,
      visible:box("again").height>=44 && box("again").bottom<=box("modal").bottom
    };
  });
  assert.deepEqual(actions,{same:true,above:true,visible:true});
  assert.match(await text("results"),/Автомат по детекторам потока/);
  assert.match(await text("results"),/Автомат по заданным светофорным циклам/);
  assert.equal(await p.getAttribute("#verdict","data-result"),"loss");
  await p.evaluate(()=>window.nextFrame(last+250));
  assert.equal(await text("time"),"05:00");
  await click("resume");
  await click("pilot");
  await advance(60);
  await click("horizontal");
  assert.equal(await p.getAttribute("#pilot","aria-pressed"),"false");
  await click("pause");
  await click("save-exit");
  const list=await records();
  assert.equal(list.length,1);
  assert.equal(list[0].duration,360);
  assert.equal(list[0].assisted,60);
  assert.notDeepEqual(list[0].auto,list[0].detectors);
  await p.reload();
  await click("archive");
  assert.match(await text("records"),/06:00 из 10:00/);
  await p.locator("#records button").first().dispatchEvent("click");
  assert.equal(await p.locator("#queue-lines polyline").count(),3);
  assert.equal(await text("plot-time"),"06:00");
  assert.equal(await text("close"),"К истории");
  assert.ok(await p.evaluate(()=>["replay","close"].every(id=>
    $(id).getBoundingClientRect().bottom<=$("results").getBoundingClientRect().top &&
    $(id).classList.contains("secondary"))));
  await p.fill("#record-name","Утро у парка");
  await p.evaluate(()=>$("record-form").requestSubmit());
  list[0].name="Утро у парка";
  await click("close");
  assert.match(await text("records"),/Утро у парка/);
  await p.locator("#records button").first().dispatchEvent("click");
  await p.evaluate(()=>{rates=[0,0,0,0]; turns=Array(4).fill([25,75]); duration=0;});
  await click("replay");
  assert.deepEqual(await p.evaluate(()=>[mode,duration,rates,turns,state.ticks,pilot]),
    ["play",600,list[0].rates,list[0].turns,0,false]);
  await advance(2);
  await click("pause");
  assert.equal((await records()).length,2);
  await click("discard");
  assert.deepEqual(await records(),list);
  await click("archive");
  await click("close");
  await startGame("300");
  await advance(35);
  await click("pause");
  assert.equal((await records()).length,2);
  await click("discard");
  assert.ok(await p.isVisible("#choose"));
  await p.reload();
  assert.deepEqual(await records(),list);
  await startGame("0");
  await click("pilot");
  await advance(3661);
  assert.equal(await text("time"),"01:01:01");
  await click("pause");
  assert.match(await text("heading"),/Без ограничения/);
  assert.equal(await p.getAttribute("#detector-verdict","data-result"),"tie");
  assert.equal(await p.locator("#awards span").count(),0);
  await click("save-exit");
  assert.equal((await records())[0].planned,0);
  const long=(await records())[0].player.metrics;
  assert.ok(long.queue.length<=1802 && long.interval>1);
  for(const row of [long.trends.loss,long.trends.peopleLoss,long.trends.passed,long.trends.waiting,...long.trends.approaches])
    assert.equal(row.length,long.queue.length);
  assert.ok(long.queue.every((n,i)=>long.trends.approaches.reduce((sum,r)=>sum+r[i],0)===n));
  await startGame("120");
  await click("pilot");
  await click("pause");
  await click("resume");
  await advance(120);
  assert.match(await text("heading"),/Итоги партии.*Обычная игра/);
  assert.ok(await p.isVisible("#again"));
  assert.equal(await text("close"),"На стартовый экран");
  assert.ok(await p.evaluate(()=>["again","close"].every(id=>
    $(id).getBoundingClientRect().bottom<=$("results").getBoundingClientRect().top &&
    $(id).classList.contains("secondary"))));
  const final=await records();
  assert.equal(final.length,3);
  assert.equal(final[0].assisted,120);
  assert.equal(await text("detector-verdict"),"Потери времени одинаковы");
  assert.match(await text("detector-extra"),/Вы пропустили столько же пассажиров/);
  assert.match(await text("detector-extra"),/Очереди одинаковой длины/);
  assert.equal(final[0].gameVersion,version);
  assert.equal(final[0].detectorVersion,await p.evaluate(()=>Traffic.detectorVersion));
  assert.ok(Number.isInteger(final[0].demoTicks));
  assert.ok((await text("summary")).includes(version));
  assert.deepEqual(final[0].detectors,final[0].player);
  assert.deepEqual(await p.locator('#detector-extra .crossing-summary[data-change="0"]').allTextContents(),
    ["Ваши пешеходы сделали столько же переходов","У вас и у автомата общее ожидание перехода одинаковое"]);
  // Пешеходы и роверы учитываются вместе, знак ожидания обратен знаку переходов.
  await p.evaluate(()=>{
    const r=structuredClone(Records.list[0]);
    [r.player,r.auto,r.detectors].forEach((side,i)=>{
      for(const row of side.directions) row.people=row.rovers=0;
      side.directions[1].people=[7,5,9][i];
      side.directions[2].rovers=[3,2,4][i];
      side.walkDelay=[90,120,60][i];
      side.roverDelay=[30,60,15][i];
    });
    displayResult(r);
  });
  const compare=async id=>p.locator("#"+id+"-extra .crossing-summary").evaluateAll(rows=>
    rows.map(r=>[r.textContent,r.dataset.change]));
  assert.equal(await p.locator(".verdicts table").count(),0);
  assert.deepEqual(await compare("cycle"),[
    ["Ваши пешеходы сделали на 3 перехода больше","1"],["У вас общее ожидание перехода на 1 мин короче","1"]]);
  assert.deepEqual(await compare("detector"),[
    ["Ваши пешеходы сделали на 3 перехода меньше","-1"],["У вас общее ожидание перехода на 0,7 мин дольше","-1"]]);
  await p.evaluate(()=>{
    const r=structuredClone(Records.list[0]);
    for(const side of [r.player,r.auto,r.detectors]){
      delete side.directions;
      delete side.walkDelay;
      delete side.roverDelay;
      delete side.metrics;
    }
    displayResult(r);
  });
  assert.equal(await p.locator(".crossing-summary").count(),0);
  // Разница в 108 пассажиро-секунд выводится крупным зелёным текстом.
  const win=await p.evaluate(()=>{
    const r=structuredClone(Records.list[0]);
    r.auto.delay=r.player.delay+108;
    displayResult(r);
    return [$("verdict").firstChild.textContent,$("verdict").lastChild.textContent,getComputedStyle($("verdict")).color];
  });
  assert.deepEqual(win,["Вы выиграли по времени","Экономия — 1,8 пасс·мин.","rgb(33, 100, 65)"]);
  // Отдельно проверяем достижения и одновременный выигрыш по числу
  // пассажиров и проигрыш по потерям времени.
  await p.evaluate(()=>{
    const r=structuredClone(Records.list[0]);
    for(const s of [r.auto,r.detectors]) {
      s.passengers=r.player.passengers-10;
      s.queued=r.player.queued+2;
      s.delay=r.player.delay-60;
      s.metrics.busDelay=r.player.metrics.busDelay+100;
      s.walkDelay=r.player.walkDelay+100;
    }
    displayResult(r);
  });
  assert.match(await text("awards"),/Максимальная пропускная способность/);
  assert.match(await text("awards"),/Разгрузил перекрёсток/);
  assert.doesNotMatch(await text("awards"),/Эффективный регулировщик/);
  assert.equal(await p.getAttribute("#verdict","data-result"),"loss");
  assert.match(await text("verdict"),/Автомат выиграл по времени/);
  assert.match(await text("cycle-extra"),/Вы пропустили на 10 пассажиров больше/);
  assert.match(await text("cycle-extra"),/В вашей очереди на 2 ТС меньше/);
  assert.equal(await p.locator("#awards span").first().evaluate(el=>getComputedStyle(el).color),"rgb(33, 100, 65)");
  await p.evaluate(()=>{
    const empty=Traffic.report(Traffic.startFrom(Traffic.create([0,0,0,0])));
    displayResult({id:1,duration:0,rates:[0,0,0,0],player:empty,auto:empty,detectors:empty});
  });
  assert.doesNotMatch(await text("results"),/NaN|Infinity|∞/);
  assert.match(await text("comparison"),/—/);
  assert.ok(await p.isDisabled("#plot-range"));
  assert.equal(await p.locator("#awards span").count(),0);
  // На старте уже прошло три секунды зелёного. При смене точно на финише
  // длительность нового сигнала равна нулю, в обычной ленте его ещё нет.
  await p.evaluate(()=>{
    const base=Traffic.create();
    for(let i=0;i<3/config.step;i++) Traffic.tick(base);
    const s=Traffic.startFrom(base);
    const start=Traffic.report(s);
    displayResult({id:1,duration:0,rates:config.rates,player:start,auto:start,detectors:start});
  });
  assert.match(await p.locator(".signal-status").last().getAttribute("aria-label"),/Зелёный · 3 с/);
  await p.evaluate(()=>{
    const base=Traffic.create();
    for(let i=0;i<3/config.step;i++) Traffic.tick(base);
    const s=Traffic.startFrom(base);
    Traffic.select(s,0);
    for(let i=0;i<2/config.step;i++) Traffic.tick(s);
    const side=Traffic.report(s);
    displayResult({id:1,duration:2,rates:config.rates,player:side,auto:side,detectors:side});
  });
  assert.match(await p.locator(".signal-status").last().getAttribute("aria-label"),/Жёлтый · 0 с/);
  await p.locator("#plot-range").fill("0");
  assert.match(await p.locator(".signal-status").last().getAttribute("aria-label"),/Зелёный · 3 с/);
  // Ранее итог можно было рассчитать, а динамика ещё не сохранялась.
  await p.evaluate(()=>{
    const old=structuredClone(Records.list[0]);
    for(const side of [old.player,old.auto,old.detectors]) delete side.metrics.trends.peopleLoss;
    displayResult(Records.parse(JSON.stringify([old]))[0]);
  });
  assert.ok(await p.isDisabled('#plot-metric option[value="peopleLoss"]'));
  assert.match(await text("comparison"),/Потери людей, чел·мин/);
  // Запись прошлого выпуска не содержит второго сравнения.
  await p.evaluate(()=>{
    const old=structuredClone(Records.list[0]);
    for(const side of [old.player,old.auto,old.detectors]) delete side.metrics.trends;
    displayResult(Records.parse(JSON.stringify([old]))[0]);
  });
  assert.equal(await p.locator("#queue-lines polyline").count(),3);
  assert.ok(await p.isDisabled("#plot-metric"));
  await p.evaluate(()=>{
    const old=structuredClone(Records.list[0]);
    old.auto=old.detectors;
    delete old.detectors;
    delete old.auto.metrics;
    delete old.player.metrics;
    old.difficulty="hard";
    displayResult(Records.parse(JSON.stringify([old]))[0]);
  });
  assert.ok(await p.isHidden("#detector-result"));
  assert.ok(await p.isHidden("#queue-plot"));
  assert.doesNotMatch(await text("comparison"),/95-й процентиль/);
  assert.equal(await text("opponent-label"),"Детекторы");
  assert.equal(await p.locator("#flows table").count(),5);
  assert.equal(await p.locator(".band").count(),4);
  await click("close");
  assert.ok(await p.isVisible("#play"));
  await click("choose");
  await click("settings");
  assert.equal(await text("heading"),"Настроить свой сценарий");
  assert.equal(await text("apply"),"Сохранить настройки движения");
  assert.equal(await text("close"),"Отмена");
  assert.equal(await text("defaults"),"Восстановить по умолчанию");
  assert.ok(await p.evaluate(()=>["apply","defaults","close"].every(id=>
    $(id).getBoundingClientRect().bottom<=$("duration").getBoundingClientRect().top)));
  await p.mouse.click(2,2);
  assert.ok(await p.isHidden("#modal"));
  await click("play");
  await advance(120);
  await p.keyboard.press("Escape");
  assert.ok(await p.isVisible("#play"));
  await p.evaluate(()=>window.nextFrame(last+200));
  assert.ok(await p.evaluate(()=>mode==="demo" && state.ticks>0));
  await click("play");
  await click("pause");
  await p.tap("#dismiss");
  await advance(1);
  assert.ok(await p.evaluate(()=>mode==="play" && state.ticks>0));
  await p.evaluate(()=>{finish(); modal.close();});
  await p.waitForSelector("#play",{timeout:3000});
  await click("choose");
  assert.equal(await p.locator("[data-scenario]").count(),9);
  assert.deepEqual(await p.locator("#choices button").evaluateAll(nodes=>nodes.slice(-4).map(n=>n.dataset.scenario || n.id)),
    ["train","legacy","city","endless"]);
  assert.ok(await p.evaluate(()=>{
    const box=id=>(document.querySelector('[data-scenario="'+id+'"]') || $(id)).getBoundingClientRect();
    return box("train").top===box("legacy").top && box("city").top===box("endless").top &&
      box("train").left<box("legacy").left && box("city").left<box("endless").left;
  }));
  await p.locator('[data-scenario="wave"]').dispatchEvent("click");
  await click("speed");
  await click("speed");
  assert.equal(await text("speed"),"×5");
  // Оставляем заставку дольше всей партии. Первую волну пользователь
  // должен встретить только после нажатия кнопки запуска.
  assert.ok(await p.evaluate(()=>{
    const draw=city.draw;
    city.draw=()=>{};
    for(let i=0;i<150;i++) window.nextFrame(last+250);
    city.draw=draw;
    return state.ticks*config.step>180 && $("event").hidden && !state.lanes[0].period;
  }));
  await click("play");
  assert.equal(await text("speed"),"×1");
  assert.equal(await text("time"),"03:00");
  assert.equal(await p.evaluate(()=>state.ticks),0);
  assert.ok(await p.evaluate(()=>{
    const {counts}=stats(state);
    return directions.every((button,i)=>button.querySelector("small").textContent===
      "Очередь "+(counts[i]+counts[i+2])+" ТС");
  }));
  await advance(2);
  assert.match(await text("event"),/Соседний светофор/);
  assert.match(await text("horizontal"),/Нажми/);
  await p.locator("#horizontal em").dispatchEvent("click",{bubbles:true});
  assert.equal(await p.evaluate(()=>state.request),0);
  await click("pause");
  await click("save-exit");
  assert.equal((await records())[0].scenario.id,"wave");
  await click("archive");
  await p.locator("#records button").first().dispatchEvent("click");
  await click("replay");
  assert.equal(await p.evaluate(()=>plan.id),"wave");
  await advance(2);
  assert.match(await text("event"),/Соседний светофор/);
  assert.equal(await p.evaluate(()=>eventSeconds),5);
  assert.match(await text("sources"),/Выпуск машин/);
  assert.ok(await p.isVisible('#sources [data-side="0"]'));
  await advance(24);
  assert.match(await text("sources"),/Пауза потока/);
  await click("pause");
  await click("save-exit");
  await click("archive");
  assert.equal(await text("close"),"Назад");
  assert.ok(await p.locator("#close").evaluate(el=>el.classList.contains("secondary")));
  const before=await records();
  p.once("dialog",d=>d.dismiss());
  await click("clear-history");
  assert.deepEqual(await records(),before);
  await p.evaluate(()=>localStorage.setItem("other","ok"));
  p.once("dialog",d=>d.accept());
  await click("clear-history");
  await p.reload();
  await click("archive");
  assert.equal(await records(),null);
  assert.equal(await p.evaluate(()=>localStorage.getItem("other")),"ok");
  assert.ok(await p.isDisabled("#clear-history"));
  await click("close");
  await click("choose");
  await click("endless");
  assert.equal(await text("chosen"),"Город не спит · ∞");
  // Безымянная партия и несколько разных подписей одного браузера.
  await click("play");
  await advance(3);
  await click("pause");
  const source=(await records())[0].sourceId;
  assert.match(source,/^[a-f0-9]{32}$/);
  assert.ok(await p.isChecked("#remember-player"));
  await click("save-exit");
  await click("play");
  await advance(2);
  await click("pause");
  await p.fill("#player-name"," Лис ");
  await p.evaluate(()=>$("record-form").requestSubmit());
  await click("resume");
  await advance(31);
  await click("pause");
  await click("save-exit");
  assert.equal((await records())[0].playerName,"Лис");
  assert.ok(!(await records())[1].playerName);
  await p.reload();
  await click("archive");
  await p.locator("#records button").last().dispatchEvent("click");
  assert.ok(await p.isHidden("#remember-player"));
  assert.ok((await text("record-source")).includes(source));
  await p.fill("#player-name","Гость");
  await p.evaluate(()=>$("record-form").requestSubmit());
  await click("close");
  assert.match(await text("records"),/Гость/);
  await click("close");
  await click("play");
  await advance(3);
  await p.evaluate(()=>finish());
  assert.equal(await p.inputValue("#player-name"),"Лис");
  assert.ok((await records()).every(r=>r.sourceId===source));
  await p.uncheck("#remember-player");
  await click("close");
  await p.reload();
  await click("play");
  await advance(3);
  await click("pause");
  assert.equal(await p.inputValue("#player-name"),"");
  assert.ok(!await p.isChecked("#remember-player"));
  assert.equal((await records())[1].playerName,"Лис");
  await click("discard");
  await click("choose");
  assert.ok(!await p.isChecked("#competition"));
  await p.check("#competition");
  assert.ok(await p.isDisabled("#endless"));
  await p.reload();
  assert.ok(await p.isVisible("#scenario-cup"));
  await click("choose");
  await click("settings");
  assert.equal(await p.locator("#warmup").count(),0);
  const buses=p.locator("#rates .bus-share input");
  assert.equal(await buses.count(),4);
  const busValues=()=>buses.evaluateAll(inputs=>inputs.map(el=>Number(el.value)));
  assert.deepEqual(await busValues(),[3,4,6,7]);
  await buses.first().fill("100");
  await click("defaults");
  assert.deepEqual(await busValues(),[3,4,6,7]);
  for(const [i,value] of ["0","100","10","25"].entries()) await buses.nth(i).fill(value);
  assert.match(await p.locator("#rates summary small").nth(1).textContent(),/Автобусы ≈420 ТС.*Легковые ≈0 ТС/);
  await p.selectOption("#duration","120");
  await click("apply");
  const snapshot=()=>p.evaluate(()=>JSON.stringify([state.lanes,state.walkers,state.lights,state.foot]));
  await click("play");
  const firstFrame=await snapshot();
  assert.ok(await p.isVisible("#time-cup"));
  assert.ok(await p.isHidden("#pilot"));
  await click("pilot");
  assert.ok(!await p.evaluate(()=>pilot));
  await click("speed");
  await advance(7);
  await click("pause");
  const interim=(await records())[0];
  assert.equal(interim.gameMode,"competition");
  assert.equal(interim.completed,false);
  assert.equal(interim.scenario.warmupSeconds,0);
  assert.deepEqual(interim.busShares,[0,1,.1,.25]);
  assert.deepEqual(JSON.parse(interim.competitionKey).at(-1).busShares,interim.busShares);
  assert.ok(await p.evaluate(()=>[state,cyclic,adaptive].every(s=>
    s.lanes[1].cars.length && s.lanes[1].cars.every(v=>v.bus && v.turn===0) &&
    s.lanes[0].cars.every(v=>!v.bus))));
  await click("resume");
  await advance(113);
  const completed=(await records())[0];
  assert.equal(await text("heading"),"Итоги партии · 02:00 · Соревнование");
  assert.equal(await p.locator("#round-status").count(),0);
  const totals=[completed.player,completed.auto,completed.detectors].map(s=>
    ((s.delay+s.metrics.vehicleDelay+s.walkDelay)/60).toLocaleString("ru-RU",{maximumFractionDigits:1}));
  await p.selectOption("#plot-metric","peopleLoss");
  assert.deepEqual(await p.locator("#plot-legend b").allTextContents(),totals);
  assert.deepEqual(await p.locator("#comparison tr").filter({hasText:"Потери людей, чел·мин"})
    .locator("td").allTextContents(),["Потери людей, чел·мин",...totals]);
  assert.equal(completed.id,interim.id);
  assert.ok(completed.completed && completed.competitionKey);
  assert.equal(completed.assisted,0);
  assert.equal(completed.pauseCount,1);
  assert.ok(completed.maxSpeed>=2);
  await click("close");
  await p.evaluate(()=>{for(let i=0;i<60;i++)window.nextFrame(last+250);});
  await click("play");
  assert.equal(await snapshot(),firstFrame);
  await advance(5);
  await click("pause");
  await click("save-exit");
  assert.equal((await records())[0].competitionKey,completed.competitionKey);
  assert.ok((await records())[0].demoSimulationSeconds>=14);
  await click("choose");
  await p.locator('[data-scenario="legacy"]').dispatchEvent("click");
  await click("play");
  assert.ok(await p.evaluate(()=>stats(state).queued>=20));
  await advance(180);
  const jam=(await records())[0];
  assert.equal(jam.scenario.warmupSeconds,90);
  assert.deepEqual(jam.busShares,[.052,.052,.052,.052]);
  assert.ok(jam.detectors.queued<jam.player.metrics.queue[0]);
  assert.notEqual(jam.competitionKey,completed.competitionKey);
  await click("close");
  await click("choose");
  await p.uncheck("#competition");
  await click("close");
  await p.reload();
  assert.ok(await p.isHidden("#scenario-cup"));
  await click("play");
  assert.ok(await p.isVisible("#pilot"));
  await click("pause");
  await click("discard");
  await click("choose");
  const level=id=>p.locator('input[name="detector-level"][value="'+id+'"]');
  assert.ok(await level("medium").isChecked());
  assert.equal(await text("detector-levels legend"),"Уровень сложности Автомата по детекторам");
  assert.deepEqual(await p.locator("#level-options label").allTextContents(),["Лёгкий","Средний","Сложный"]);
  for(const id of ["hard","easy","medium"]) {
    await level(id).check();
    const range=await p.evaluate(id=>Traffic.detectorProfile(id).range,id);
    assert.ok((await text("level-help")).includes(range+" м."));
  }
  await p.reload();
  assert.match(await text("version"),/· Средний$/);
  await click("choose");
  assert.ok(await level("medium").isChecked());
  await p.check("#competition");
  await click("close");
  await click("play");
  await advance(10);
  await click("pause");
  const savedLevel=(await records())[0];
  assert.equal(await text("detector-label"),"Автомат по детекторам потока · уровень сложности Средний");
  assert.match(await text("summary"),/Дальность детекторов — 50 м/);
  assert.deepEqual(JSON.parse(savedLevel.competitionKey).at(-1).detectorProfile,savedLevel.detectorProfile);
  await click("save-exit");
  await click("choose");
  await level("easy").check();
  await p.uncheck("#competition");
  await click("close");
  await click("archive");
  const historyTitle=await p.locator("#records button").first().textContent();
  assert.match(historyTitle,/Уровень сложности Средний/);
  assert.doesNotMatch(historyTitle,/50 м/);
  await p.locator("#records button").first().dispatchEvent("click");
  assert.match(await text("summary"),/Дальность детекторов — 50 м/);
  assert.doesNotMatch(await text("replay-info"),/50 м/);
  await click("replay");
  assert.deepEqual(await p.evaluate(()=>state.lanes.map(l=>l.busShare)),savedLevel.busShares);
  await advance(10);
  await click("pause");
  assert.equal((await records())[0].competitionKey,savedLevel.competitionKey);
  await click("discard");
  await p.reload();
  assert.match(await text("version"),/· Лёгкий$/);
  await click("play");
  await click("pilot");
  await advance(60);
  await click("pause");
  const easy=(await records())[0];
  assert.equal(easy.detectorProfile.id,"easy");
  assert.deepEqual(easy.player,easy.detectors);
  assert.deepEqual(errors,[]);
});
