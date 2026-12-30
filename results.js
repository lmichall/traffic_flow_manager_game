// Отчёт для паузы, финала и архива. Получает готовые снимки трёх моделей,
// строит таблицу, достижения и график в браузере. Саму партию не меняет.
"use strict";
const Results=(()=>{
  // Порядок серий совпадает с таблицей. Штрихи различают линии и без цвета.
  const series=[
    {label:"Вы",color:"#0069c0",dash:""},
    {label:"Циклы",color:"#b45624",dash:"7 4"},
    {label:"Детекторы",color:"#527344",dash:"2 4"}
  ];
  const format=n=>n===null ? "—" : n.toLocaleString("ru-RU",{maximumFractionDigits:1});
  const plural=new Intl.PluralRules("ru");
  const signed=n=>(n>0 ? "+" : "")+format(n);
  const mean=(sum,n)=>n ? sum/n : null;
  const demand=s=>s.metrics.initial+s.metrics.arrived;
  const busMean=s=>mean(s.metrics.busDelay,s.metrics.busPeople);
  const walkMean=s=>mean(s.walkDelay,s.metrics.walkers);
  const total=(s,key)=>s.directions.reduce((n,r)=>n+r[key],0);
  const round=n=>Math.round(n*10)/10;
  const better=(a,b,goal)=>Math.sign(round(a)-round(b))*goal;

  // Для награды нужны три сопоставимых результата. Равенство на экране
  // не приносит награды, как и отсутствие пассажиров в нужной категории.
  function awards(columns,extended) {
    const box=$("awards");
    box.replaceChildren();
    function award(title,get,goal) {
      const values=columns.map(get);
      if(values.includes(null) || !values.slice(1).every(v=>better(values[0],v,goal)>0)) return;
      const item=document.createElement("span");
      item.textContent="★ "+title;
      box.append(item);
    }
    if(columns.length===3) {
      award("Максимальная пропускная способность",s=>s.passengers,1);
      award("Разгрузил перекрёсток",s=>s.queued,-1);
      award("Эффективный регулировщик",s=>s.delay/60,-1);
      if(extended) {
        award("Приоритет общественного транспорта",busMean,-1);
        award("Комфортная пешеходная среда",walkMean,-1);
      }
    }
    box.hidden=!box.childElementCount;
  }

  // Кратко показываем, как соотносятся число проехавших и очередь
  // при том же спросе. Знак разницы всегда относится к игроку.
  function summary(id,user,other) {
    const box=$(id);
    box.replaceChildren();
    for(const [key,goal] of [["passengers",1],["queued",-1]]) {
      const delta=user[key]-other[key], el=document.createElement("span");
      const count=Math.abs(delta), change=delta>0 ? "больше" : "меньше";
      if(key==="passengers") {
        const form=plural.select(count);
        const unit=form==="many" ? "пассажиров" : "пассажира";
        el.textContent=delta ? "Вы пропустили на "+format(count)+" "+unit+" "+change :
          "Вы пропустили столько же пассажиров";
      } else {
        el.textContent=delta ? "В вашей очереди на "+format(count)+" ТС "+change :
          "Очереди одинаковой длины";
      }
      el.dataset.change=Math.sign(delta)*goal;
      box.append(el);
    }
    crossingSummary(box,user,other);
  }

  // Переходы считаем по зебрам, включая повторные. В старых записях
  // может не быть одного из показателей. Пропущенное не заменяем нулём.
  function crossingSummary(box,user,other) {
    const pair=[user,other];
    function line(text,change) {
      const row=document.createElement("span");
      row.className="crossing-summary";
      row.textContent=text;
      row.dataset.change=Math.sign(change);
      box.append(row);
    }
    if(pair.every(s=>s.directions)) {
      const crossings=s=>total(s,"people")+total(s,"rovers");
      const delta=crossings(user)-crossings(other), n=Math.abs(delta);
      const unit={one:"переход",few:"перехода",many:"переходов"}[plural.select(n)];
      line(delta ? "Ваши пешеходы сделали на "+format(n)+" "+unit+(delta>0 ? " больше" : " меньше")
        : "Ваши пешеходы сделали столько же переходов",delta);
    }
    if(pair.every(s=>Number.isFinite(s.walkDelay) && Number.isFinite(s.roverDelay))) {
      // Сравниваем с точностью до десятых минуты, как в отчёте.
      const minutes=s=>round((s.walkDelay+s.roverDelay)/60);
      const delta=round(minutes(user)-minutes(other));
      line(delta ? "У вас общее ожидание перехода на "+format(Math.abs(delta))+" мин "+(delta>0 ? "дольше" : "короче")
        : "У вас и у автомата общее ожидание перехода одинаковое",-delta);
    }
  }

  // goal=1 — лучше больше, -1 — лучше меньше, 0 — справочная строка.
  // В сравнении относительную разницу считаем от показателя соперника.
  function table(columns,names,extended,index) {
    const body=$("comparison");
    body.replaceChildren();
    const chosen=index ? [columns[0],columns[index]] : columns;
    put($("opponent-label"),names[index || 1]);
    $("detector-column").hidden=!index && columns.length<3;
    put($("detector-column"),index ? "Разница" : "Детекторы");
    put($("compare-help"),index ?
      "Разница = ваш результат минус результат автомата. В скобках — изменение относительно автомата. Разница долей — в процентных пунктах." :
      "Потери включают всех пассажиров, даже тех, кто ещё ждёт. Зелёным отмечены лучшие значения.");
    function section(name) {
      const cell=body.insertRow().insertCell();
      cell.className="metric-section";
      cell.colSpan=index ? 4 : columns.length+1;
      cell.textContent=name;
    }
    function metric(label,get,goal=-1,percent=false) {
      const row=body.insertRow(), values=chosen.map(get);
      row.insertCell().textContent=label;
      const numbers=values.filter(v=>v!==null).map(round);
      const best=goal>0 ? Math.max(...numbers) : Math.min(...numbers);
      for(const value of values) {
        const cell=row.insertCell();
        cell.textContent=format(value)+(percent && value!==null ? "%" : "");
        if(goal && value!==null && round(value)===best && numbers.some(n=>n!==best)) cell.className="best";
      }
      if(!index) return;
      const cell=row.insertCell(), [user,other]=values;
      if(values.includes(null)) { cell.textContent="—"; return; }
      const delta=round(user-other);
      cell.textContent=signed(delta)+(percent ? " п. п." : "");
      cell.dataset.change=Math.sign(delta)*goal;
      if(!percent && other && delta) {
        const share=document.createElement("small");
        share.textContent="("+signed(round(100*(user-other)/other))+"%)";
        cell.append(share);
      }
    }
    metric("Проехало пассажиров",s=>s.passengers,1);
    metric("Потери, пасс·мин",s=>s.delay/60);
    metric("Проехало ТС",s=>s.cars,1);
    const flows=columns.every(s=>s.directions);
    if(flows) metric("В том числе ОТ",s=>total(s,"buses"),1);
    metric("Пик очереди, ТС",s=>s.maxQueue);
    metric("Осталось в очереди, ТС",s=>s.queued);
    if(extended) {
      metric("В очереди, пассажиров",s=>s.metrics.waiting);
      section("Пассажирский спрос");
      metric("Было на старте",s=>s.metrics.initial,0);
      metric("Прибыло за партию",s=>s.metrics.arrived,0);
      metric("Всего пассажиров",demand,0);
      metric("Обслужено",s=>mean(100*s.passengers,demand(s)),1,true);
      metric("Ещё в пути и в очереди",s=>demand(s)-s.passengers);
      section("Средняя задержка, с");
      metric("Все пассажиры",s=>mean(s.delay,demand(s)));
      metric("Уже проехавшие пассажиры",s=>mean(s.metrics.servedDelay,s.passengers));
      metric("Пассажиры ОТ",busMean);
      metric("Все ТС",s=>mean(s.metrics.vehicleDelay,s.metrics.vehicles));
      metric("Пешеходы",walkMean);
      section("Длительные задержки, с");
      metric("Максимум среди всех участников",s=>s.metrics.longest);
      metric("95-й процентиль по всем участникам",s=>s.metrics.p95);
      metric("95-й процентиль по пассажирам",s=>s.metrics.passengerP95);
      section("Переходы и суммарные потери");
    }
    if(flows) {
      metric("Переходы людей",s=>total(s,"people"),1);
      metric("Переходы роверов",s=>total(s,"rovers"),1);
    }
    if(columns.every(s=>s.walkDelay!==undefined)) {
      metric("Ожидание пешеходов, чел·мин",s=>s.walkDelay/60);
      metric("Пассажиры и пешеходы, чел·мин",s=>(s.delay+s.walkDelay)/60);
      if(extended) {
        metric("Водители, чел·мин",s=>s.metrics.vehicleDelay/60);
        metric("Потери людей, чел·мин",s=>(s.delay+s.metrics.vehicleDelay+s.walkDelay)/60);
      }
      metric("Ожидание роверов, мин",s=>s.roverDelay/60);
    }
  }

  // Полосы строятся по точным моментам переключений, независимо от того,
  // как часто записывали очередь. Штриховка остаётся там, где лента обрезана.
  function signals(columns,duration,styles,from,to) {
    const names={green:"Зелёный",yellow:"Жёлтый",red:"Красный"};
    const seconds=n=>n.toLocaleString("ru-RU",{maximumFractionDigits:3});
    const tracks=$("signal-tracks");
    tracks.replaceChildren();
    const update=[];
    columns.forEach((side,j)=>{
      const group=document.createElement("div"), header=document.createElement("div");
      group.className="signal-group";
      header.className="signal-info";
      const title=document.createElement("b");
      title.style.color=styles[j].color;
      title.textContent=styles[j].label;
      header.append(title);
      group.append(header);
      const trends=side.metrics.trends;
      side.history.forEach((rows,axis)=>{
        const strip=document.createElement("div"), label=document.createElement("span");
        const direction=axis ? "Вверх и вниз" : "Влево и вправо";
        strip.className="signal-track";
        strip.setAttribute("aria-label",styles[j].label+" · "+direction);
        label.className="signal-status";
        header.append(label);
        group.append(strip);
        for(const row of rows) {
          if(row.start>=to || row.start+row.duration<=from) continue;
          const segment=document.createElement("i");
          segment.dataset.light=row.color;
          const begin=Math.max(from,row.start), end=Math.min(to,row.start+row.duration);
          segment.style.left=100*(begin-from)/(to-from)+"%";
          segment.style.width=100*(end-begin)/(to-from)+"%";
          const value=seconds(row.duration);
          segment.title=names[row.color]+" · "+value+" с";
          // У коротких интервалов оставляем точное число в заголовке при
          // выборе времени. Жёлтые разделители рисуем без надписи.
          if(row.color!=="yellow") {
            const text=document.createElement("span");
            text.textContent=value;
            text.dataset.short=String(Math.round(row.duration));
            text.className=value.length>5 ? "long" : value.length>3 ? "decimal" : "";
            segment.append(text);
          }
          strip.append(segment);
        }
        update.push(t=>{
          const row=rows.findLast(r=>r.start<=t+1e-8);
          const last=t===duration && trends ? trends.lastLights[axis] : null;
          const color=last || row?.color;
          label.dataset.light=color || "";
          if(!color) { put(label,"Нет данных"); return; }
          // Время до старта известно только для новых записей. Цвет может
          // поменяться ровно на финише, когда нового отрезка ещё нет в ленте.
          const same=row?.color===color;
          const first=same && row.start===0;
          const age=!duration && trends ? trends.initialAge[axis] :
            same ? t-row.start+(first && trends ? trends.initialAge[axis] : 0) : 0;
          const elapsed=(first && !trends ? "≥ " : "")+seconds(Math.max(0,age));
          const span=seconds(same ? row.duration : 0);
          const description=direction+" · "+names[color]+" · "+elapsed+" с. В партии "+span+" с";
          label.title=description;
          label.setAttribute("aria-label",description);
          put(label,elapsed+" с · "+span+" с");
        });
      });
      tracks.append(group);
    });
    return t=>{
      tracks.style.setProperty("--cursor",(to>from ? (t-from)/(to-from)*100 : 0)+"%");
      for(const draw of update) draw(t);
    };
  }

  // Для всех линий одна шкала времени. Последняя точка может приходиться
  // на неполную секунду, поэтому её положение определяет время снимка.
  function plot(columns,duration,styles) {
    const graph=$("queue-lines"), range=$("plot-range"), legend=$("plot-legend");
    graph.replaceChildren();
    legend.replaceChildren();
    const {queue,interval}=columns[0].metrics, end=queue.length-1;
    const metric=$("plot-metric");
    metric.value="queue";
    metric.disabled=!columns.every(s=>s.metrics.trends);
    // В старых историях есть итог, но восстановить динамику по нему нельзя.
    const peopleOption=metric.querySelector('[value="peopleLoss"]');
    peopleOption.hidden=peopleOption.disabled=!columns.every(s=>s.metrics.trends?.peopleLoss);
    const zoom=$("plot-zoom");
    // Увеличиваем сразу график и все полосы. Ползунок охватывает всю партию.
    const windowSize=Math.max(1,Math.floor(120/interval));
    let first=0,last=end,updateLights;
    const time=i=>i===end ? duration : i*interval;
    const x=i=>last>first ? 600*(time(i)-time(first))/(time(last)-time(first)) : 0;
    let top,values,unit;
    const y=n=>170*(1-n/top);
    function svg(tag,attrs) {
      const node=document.createElementNS("http://www.w3.org/2000/svg",tag);
      for(const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
      graph.append(node);
      return node;
    }
    function labels(id,values) {
      $(id).replaceChildren(...values.map(value=>{
        const item=document.createElement("span");
        item.textContent=value;
        return item;
      }));
    }
    const ticks=[0,1,2,3,4];
    for(const i of ticks) svg("line",{x1:0,x2:600,y1:i*42.5,y2:i*42.5,stroke:"#dce4df"});
    const lines=[],dots=[],readouts=[];
    for(const [j,s] of columns.entries()) {
      const style=styles[j];
      lines.push(svg("polyline",{
        fill:"none",stroke:style.color,"stroke-width":j ? 2 : 2.5,"stroke-dasharray":style.dash,
        "stroke-linejoin":"round","stroke-linecap":"round","vector-effect":"non-scaling-stroke"}));
      const button=document.createElement("button"), value=document.createElement("b");
      button.type="button";
      button.style.setProperty("--series",style.color);
      button.setAttribute("aria-pressed","true");
      button.append(style.label,value);
      readouts.push(value);
      legend.append(button);
      button.onclick=()=>{
        const visible=button.getAttribute("aria-pressed")==="true";
        if(visible && lines.filter(l=>!l.style.display).length===1) return;
        button.setAttribute("aria-pressed",String(!visible));
        dots[j].style.display=lines[j].style.display=visible ? "none" : "";
      };
    }
    const cursor=svg("line",{y1:0,y2:170,stroke:"#536676","stroke-dasharray":"4 3"});
    for(const style of styles) dots.push(svg("circle",{r:4.5,fill:style.color,stroke:"white","stroke-width":1.5}));
    function inspect(i) {
      range.value=i;
      const seconds=time(i);
      const t=timeText(seconds)+(seconds%1 ? ","+String(Math.round(seconds%1*1000)).padStart(3,"0").replace(/0+$/,"") : "");
      put($("plot-time"),t);
      updateLights(seconds);
      cursor.setAttribute("x1",x(i));
      cursor.setAttribute("x2",x(i));
      const labels=[];
      columns.forEach((s,j)=>{
        const n=values[j][i];
        put(readouts[j],format(n));
        dots[j].setAttribute("cx",x(i));
        dots[j].setAttribute("cy",y(n));
        labels.push(styles[j].label+" "+format(n));
      });
      range.setAttribute("aria-valuetext",t+", "+labels.join(", ")+", "+unit);
    }
    range.max=end;
    range.disabled=!end;
    range.oninput=()=>{
      const i=+range.value;
      if(i<first || i>last) scale(true);
      else inspect(i);
    };
    for(const surface of [graph,$("signal-tracks")]) {
      surface.onpointerdown=e=>{
        surface.setPointerCapture(e.pointerId);
        locate(e);
      };
      surface.onpointermove=e=>{if(e.pointerType==="mouse" || surface.hasPointerCapture(e.pointerId)) locate(e);};
    }
    function locate(e) {
      const bounds=graph.getBoundingClientRect();
      const part=Math.max(0,Math.min(1,(e.clientX-bounds.left)/bounds.width));
      const t=time(first)+part*(time(last)-time(first));
      inspect(t>=(time(end-1)+duration)/2 ? end : Math.round(t/interval));
    }
    // При смене показателя сохраняем время, выбранные сигналы и скрытые линии.
    function draw() {
      const key=metric.value;
      unit=key==="peopleLoss" ? "чел·мин" : key==="loss" ? "пасс·мин" : ["waiting","passed"].includes(key) ? "пасс." : "ТС";
      graph.setAttribute("aria-label",metric.selectedOptions[0].textContent);
      values=columns.map(({metrics:m})=>key==="queue" ? m.queue :
        m.trends[key] ?? m.trends.approaches[Number(key)]);
      const peak=key==="queue" ? Math.max(...columns.map(s=>s.maxQueue)) :
        Math.max(...values.map(row=>Math.max(...row)));
      const step=(key==="loss" || key==="peopleLoss") && peak<4 ? .4 : 4;
      top=step*Math.max(1,Math.ceil(peak/step));
      labels("y-ticks",ticks.map(i=>format(top*(4-i)/4)));
      lines.forEach((line,j)=>line.setAttribute("points",values[j].slice(first,last+1).map((n,i)=>x(first+i)+","+y(n)).join(" ")));
      inspect(+range.value);
    }
    function scale(detail) {
      first=detail ? Math.max(0,Math.min(end-windowSize,+range.value-Math.floor(windowSize/2))) : 0;
      last=detail ? first+windowSize : end;
      const start=time(first), span=time(last)-start;
      labels("x-ticks",(span<4 ? [0,4] : time(last)>=3600 ? [0,2,4] : ticks).map(i=>timeText(start+span*i/4)));
      updateLights=signals(columns,duration,styles,start,time(last));
      put(zoom,detail ? "Показать всю партию" : "Увеличить до 2 минут");
      zoom.onclick=()=>scale(!detail);
      draw();
    }
    range.value=end;
    zoom.hidden=end<=windowSize || interval>120;
    metric.onchange=draw;
    scale(false);
    const shortened=columns.some(s=>s.history.some(rows=>rows[0]?.start>0));
    put($("plot-help"),"↔ Влево и вправо, ↕ вверх и вниз. На полосах — длительность сигнала в партии, с. Короткие подписи округлены. Коснитесь полосы, чтобы увидеть время с включения и точную длительность отрезка. Шаг графика "+interval+" с."+
      (shortened ? " Штриховка обозначает время без данных о сигналах." : "")+
      (metric.disabled ? " В старой записи есть только общая очередь. Возраст первого сигнала известен с начала партии." : ""));
  }

  function render(columns,duration,oldDetector) {
    const extended=columns.every(s=>s.metrics);
    const styles=oldDetector ? [series[0],series[2]] : series.slice(0,columns.length);
    const names=styles.map(s=>s.label);
    summary("cycle-extra",columns[0],columns[1]);
    if(columns[2]) summary("detector-extra",columns[0],columns[2]);
    awards(columns,extended);
    $("queue-plot").hidden=!extended;
    if(extended) plot(columns,duration,styles);
    const tabs=[$("absolute"),$("vs-cycle"),$("vs-detector")];
    tabs[2].hidden=columns.length<3;
    put(tabs[1],oldDetector ? "С детекторами" : "С циклами");
    function choose(index) {
      tabs.forEach((tab,i)=>tab.setAttribute("aria-pressed",String(i===index)));
      table(columns,names,extended,index);
    }
    tabs.forEach((tab,i)=>tab.onclick=()=>choose(i));
    choose(0);
    $("definitions").open=false;
  }
  return {render};
})();
