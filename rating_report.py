"""Анализ выгрузок игры для 01_game_rating.ipynb.

Читаем JSON и необязательные сопоставления, проверяем попытки, строим
рейтинг и записываем новые отчёты. Исходные файлы не изменяются.
Все пользовательские параметры собраны в первой кодовой ячейке блокнота.
"""
import hashlib
import json
import math
import re
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pandas as pd

# Подписи столбцов совпадают в расчёте и в отчётах.
TOTAL = "Потери, чел·мин"
EFF = "Экономия, %"
NAME = "Игрок"
SOURCE = "ID браузера"
PERSON = "ID участника"
GAME = "ID партии"
TASK = "Задание"
LEVEL = "Уровень"
DIVISION = "Зачёт"
REFERENCE = "Эталон"
LEVELS = {"easy": "Лёгкий", "medium": "Средний", "hard": "Сложный", "archive": "Без уровня"}
WHY = "Причина"
DETECT = "Детекторы, чел·мин"
CYCLE = "Циклы, чел·мин"
METRICS = {"total_delay": TOTAL, "passenger_delay": "Пассажиры, пасс·мин",
           "bus_delay": "Задержка ОТ, с", "pedestrian_delay": "Ожидание пеш., с",
           "passengers": "Пассажиры", "vehicles": "ТС", "max_queue": "Пик, ТС"}


def code(value):
    """Стабильный код группы для связи листов, без раскрытия имени в имени файла."""
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:20]


def files(folder, recursive):
    """Выбираем только выгрузки игр. Служебный файл параметров не читаем."""
    if not folder.is_dir():
        raise FileNotFoundError(f"Нет папки {folder.resolve()}. Создайте её и положите туда истории JSON.")
    found = sorted(p for p in (folder.rglob("*") if recursive else folder.iterdir())
                   if p.is_file() and p.suffix.lower() == ".json" and p.name != "rating_settings.json")
    if not found:
        raise FileNotFoundError(f"В {folder.resolve()} нет историй JSON. Проверьте вложенные папки.")
    return found


def number(x):
    return type(x) in (float, int) and math.isfinite(x) and x >= 0


def validate(r):
    """Проверяем данные, нужные для сравнения. Старые истории могут быть неполными."""
    if not isinstance(r, dict) or type(r.get("id")) is not int or r["id"] <= 0:
        raise ValueError("Нет корректного ID партии")
    if "sourceId" in r and not re.fullmatch("[0-9a-f]{32}", r["sourceId"]):
        raise ValueError("Некорректный ID браузера")
    if not isinstance(r.get("playerName", ""), str):
        raise ValueError("Некорректное имя игрока")
    if "busShares" in r and (not isinstance(r["busShares"], list) or len(r["busShares"]) != 4 or
                             not all(number(v) and v <= 1 for v in r["busShares"])):
        raise ValueError("Нужны четыре доли автобусов от 0 до 1 в busShares")
    if not number(r.get("duration")) or not all(number(r.get(k, 0)) for k in ("planned", "assisted")):
        raise ValueError("Некорректная длительность")
    for key in ["player", "auto"] + (["detectors"] if "detectors" in r else []):
        s = r[key]
        for field in ("cars", "passengers", "delay", "maxQueue", "queued", "walkDelay", "roverDelay"):
            if field in ("walkDelay", "roverDelay") and field not in s:
                continue
            if not number(s[field]):
                raise ValueError(f"Неверное значение {key}.{field}")
        m = s.get("metrics", {})
        if not isinstance(m, dict) or not all(number(m.get(k, 0)) for k in
                ("vehicleDelay", "busDelay", "busPeople", "walkers", "waiting")):
            raise ValueError(f"Неверные измерения в {key}")
        if m.get("peopleP95") is not None and not number(m["peopleP95"]):
            raise ValueError("Неверное значение P95")
        for row in s.get("directions", []):
            if not all(number(row[k]) for k in ("left", "right", "straight", "buses", "people", "rovers")):
                raise ValueError(f"Проверьте направления {key}")
        for axis in s.get("history", []):
            for interval in axis:
                if interval["color"] not in ("red", "green", "yellow") or not all(
                        number(interval[k]) for k in ("start", "duration")):
                    raise ValueError(f"Проверьте сигналы {key}")
    datetime.fromtimestamp(r["id"]/1000, timezone.utc)
    if not isinstance(r.get("scenario", {}), dict):
        raise ValueError("Неверное описание сценария")
    if not isinstance(r.get("scenario", {}).get("title", ""), str):
        raise ValueError("Неверное название сценария")
    if "commands" in r and not isinstance(r["commands"], list):
        raise ValueError("Неверный список команд")
    profile = r.get("detectorProfile")
    if "detectorProfile" in r:
        if not isinstance(profile, dict) or profile.get("id") not in ("easy", "medium", "hard") or (
                LEVELS[profile["id"]] != profile.get("title") or not number(profile.get("range"))
                or profile["range"] <= 0 or not number(profile.get("busPriority"))
                or not number(profile.get("maxGreen")) or profile["maxGreen"] <= 0):
            raise ValueError("Проверьте уровень и параметры детекторов в detectorProfile")
        if not number(profile.get("minGreen")) or not 0 < profile["minGreen"] <= profile["maxGreen"]:
            raise ValueError("Проверьте минимальное время зелёного сигнала")
        if profile["id"] == "easy" and (not number(profile.get("earlySwitch")) or
                not isinstance(profile.get("cycle"), list) or len(profile["cycle"]) != 2 or
                not all(number(t) and t > 0 for t in profile["cycle"])):
            raise ValueError("Проверьте параметры лёгкого уровня")
        if profile["id"] == "medium" and (not number(profile.get("ratio")) or profile["ratio"] <= 0):
            raise ValueError("Проверьте порог переключения среднего уровня")
        if profile["id"] == "hard":
            if not number(profile.get("busyGreen")) or not 0 < profile["busyGreen"] <= profile["maxGreen"]:
                raise ValueError("Неверное время прогноза детекторов")
        elif profile.get("busyGreen") is not None or profile["busPriority"] != 0:
            raise ValueError("Указан дополнительный приоритет для неподходящего уровня")
    elif r.get("detectorVersion") == "2.1":
        raise ValueError("Не записан уровень детекторов")
    if r.get("gameMode") == "competition":
        sig = json.loads(r["competitionKey"])
        sc = r["scenario"]
        if not isinstance(sig, list) or len(sig) != 10 or sig[:9] != [
                r["gameVersion"], r["detectorVersion"], sc["id"], sc["version"],
                r["planned"], r["rates"], r["turns"], sc["warmupSeconds"], sc["seed"]]:
            raise ValueError("Условия расходятся с кодом задания")
        if not isinstance(sig[-1], dict) or not r.get("sourceId"):
            raise ValueError("Нет модели или кода браузера")
        if sig[-1].get("busShares") != r.get("busShares"):
            raise ValueError("Доли автобусов расходятся с кодом задания")
        if sig[-1].get("detectorProfile") != profile:
            raise ValueError("Уровень детекторов расходится с кодом задания")
        if not isinstance(r.get("startedAt"), str) or not isinstance(r.get("completed"), bool):
            raise ValueError("Нет времени старта или признака завершения")
        if datetime.fromisoformat(r["startedAt"]).tzinfo is None:
            raise ValueError("У времени старта отсутствует часовой пояс")


def read_games(paths):
    """При повторных выгрузках оставляем самый длинный отрезок, затем более свежий файл."""
    games, duplicates, errors = {}, [], []
    for path in sorted(paths, key=lambda p: (p.stat().st_mtime_ns, str(p))):
        try:
            data = json.loads(path.read_text(encoding="utf-8-sig"))
            if not isinstance(data, list) or not data:
                raise ValueError("Ожидается непустая история из игры")
        except (ValueError, OSError) as exc:
            errors.append({"Файл": str(path), "Ошибка": str(exc)})
            continue
        for i, r in enumerate(data, 1):
            try:
                validate(r)
                key = (r.get("sourceId", ""), r["id"])
                if key in games:
                    old = games[key]
                    newer = r["duration"] >= old["duration"]
                    duplicates.append({SOURCE: key[0], GAME: str(key[1]), "Файл": old["_file"] if newer else str(path),
                                       "Оставлен": str(path) if newer else old["_file"]})
                    if not newer:
                        continue
                games[key] = dict(r, _file=str(path))
            except (TypeError, KeyError, ValueError, AttributeError, OverflowError, OSError) as exc:
                errors.append({"Файл": str(path), "Запись": i, "Ошибка": str(exc)})
    if not games:
        raise ValueError(f"Не найдено пригодных партий. Проверьте выгрузки. {errors[:5]}")
    return list(games.values()), pd.DataFrame(duplicates), pd.DataFrame(errors)


def players(games, mapping_file):
    """Имена можно исправлять по одной партии. Объединение задаётся общим ID."""
    entries = []
    for r in games:
        source, name = r.get("sourceId", ""), r.get("playerName", "").strip()
        ident = code([source, name.casefold()] if name and source else [source, r["id"]])
        entries.append({SOURCE: source, GAME: str(r["id"]), "Имя в игре": name,
                        PERSON: ident, NAME: name or "Без имени"})
    people = pd.DataFrame(entries).set_index([SOURCE, GAME])
    if mapping_file.exists():
        given = pd.read_excel(mapping_file, dtype=str, keep_default_na=False)
        if not set(entries[0]).issubset(given.columns):
            raise ValueError(f"В {mapping_file} нужны столбцы из шаблона player_mapping.xlsx.")
        given = given.set_index([SOURCE, GAME])
        if not given.index.is_unique or given[[NAME, PERSON]].apply(lambda col: col.str.strip().eq("")).any().any():
            raise ValueError("Повторные ключи или пустые имена и коды в таблице сопоставления.")
        people.update(given[[PERSON, NAME]])
    for person, group in people.groupby(PERSON):
        if group[NAME].str.casefold().nunique() > 1:
            raise ValueError(f"У участника {person} разные имена. Исправьте таблицу сопоставления.")
        people.loc[group.index, NAME] = group.iloc[0][NAME]
    return people.reset_index()


def losses(side):
    """Потери пассажиров, одного водителя каждого ТС и пешеходов, без роверов."""
    driver = side.get("metrics", {}).get("vehicleDelay")
    if driver is not None and "walkDelay" in side:
        return (side["delay"] + driver + side["walkDelay"]) / 60


def summarize(games, people, *, split_by_level=True, date_from=None, date_to=None,
              utc_offset=0, scenarios=None, game_version=None, detector_level=None, tasks=None):
    """Одна строка на попытку. Фильтры исключают из зачёта, но сохраняют исходные строки."""
    if type(split_by_level) is not bool:
        raise ValueError("SPLIT_BY_LEVEL должен быть True или False.")
    if detector_level is not None and (not isinstance(detector_level, str) or detector_level not in LEVELS):
        raise ValueError("DETECTOR_LEVEL должен быть easy, medium, hard, archive или None.")
    for name, values in [("SCENARIOS", scenarios), ("TASKS", tasks)]:
        if values is not None and (not isinstance(values, list) or not values or
                                   not all(isinstance(v, str) and v.strip() for v in values)):
            raise ValueError(f"{name} задайте непустым списком строк или None.")
    if game_version is not None and (not isinstance(game_version, str) or not game_version.strip()):
        raise ValueError("GAME_VERSION задайте строкой, например '0.6.1', или None.")
    if type(utc_offset) not in (int, float) or not -12 <= utc_offset <= 14:
        raise ValueError("UTC_OFFSET задайте в часах от −12 до +14.")
    zone = timezone(timedelta(hours=utc_offset))
    try:
        start, end = [date.fromisoformat(d) if d is not None else None for d in (date_from, date_to)]
    except (TypeError, ValueError) as exc:
        raise ValueError("DATE_FROM и DATE_TO задайте в формате ГГГГ-ММ-ДД или None.") from exc
    if start and end and start > end:
        raise ValueError("DATE_FROM не может быть позже DATE_TO.")
    rows, flows, lights = [], [], []
    for r, who in zip(games, people.to_dict("records"), strict=True):
        s = r["player"]
        sc, m = r.get("scenario", {}), s.get("metrics", {})
        total, baseline = losses(s), losses(r.get("detectors", {}))
        mode = r.get("gameMode", "archive")
        duration = r.get("planned", r["duration"])
        profile = r.get("detectorProfile", {})
        level = profile.get("id", "archive")
        division = LEVELS[level] if split_by_level else "Все уровни"
        if mode == "competition":
            signature = json.loads(r["competitionKey"])
            original = code(signature)
            if not split_by_level:
                # Только соперник меняется. Остальные условия должны совпасть.
                signature[-1].pop("detectorProfile", None)
            key = code(signature)
        else:
            original = key = code([mode, sc, r.get("rates"), r.get("turns"), duration,
                                   r.get("gameVersion"), r.get("demoTicks"), profile, r.get("busShares")])
        began = datetime.fromtimestamp(r["id"]/1000, timezone.utc)
        if mode == "competition":
            began = datetime.fromisoformat(r["startedAt"]).astimezone(timezone.utc)
        day = began.astimezone(zone).date()
        task = f"{sc.get('title', 'Архив')} · {duration/60:g} мин"
        reasons = []
        if mode != "competition":
            reasons.append("Обычная игра" if mode == "normal" else "Архив без режима")
        if not duration or r["duration"] != duration or r.get("completed") is not True:
            reasons.append("Нет полного финиша")
        if r.get("assisted", None) != 0:
            reasons.append("Помощь автомата или нет данных")
        if total is None or baseline is None or losses(r["auto"]) is None:
            reasons.append("Неполные измерения")
        if (start and day < start) or (end and day > end):
            reasons.append("Вне периода")
        if scenarios is not None and sc.get("id") not in scenarios and sc.get("title") not in scenarios:
            reasons.append("Другой сценарий")
        if game_version is not None and r.get("gameVersion") != game_version:
            reasons.append("Другая версия игры")
        if detector_level is not None and level != detector_level:
            reasons.append("Другой уровень")
        if tasks is not None and key not in tasks:
            reasons.append("Вне программы TASKS")
        reference = baseline if split_by_level else losses(r["auto"])
        score = (reference-total)/reference if reference and total is not None else math.nan
        row = {**who, TASK: key, "Сценарий": task, "Режим": mode, WHY: ", ".join(reasons),
               DIVISION: division, LEVEL: LEVELS[level], "Код уровня": level,
               "Радиус, м": profile.get("range"), "Приоритет ОТ": profile.get("busPriority"),
               "Сокращение, с": profile.get("earlySwitch"), "Порог спроса": profile.get("ratio"),
               "Мин. зелёный, с": profile.get("minGreen"),
               "Прогноз зелёного, с": profile.get("busyGreen"), "Макс. зелёный, с": profile.get("maxGreen"),
               "Исходное задание": original, REFERENCE: "Детекторы" if split_by_level else "Циклы",
               "Дата турнира": day.isoformat(),
               TOTAL: total, EFF: score, DETECT: baseline, CYCLE: losses(r["auto"]),
               "Пассажиры": s["passengers"], "ТС": s["cars"], "Пик, ТС": s["maxQueue"],
               "Очередь, ТС": s["queued"], "Ждут, пасс.": m.get("waiting"),
               "Пассажиры, пасс·мин": s["delay"]/60,
               "Водители, чел·мин": m.get("vehicleDelay", math.nan)/60,
               "Пешеходы, чел·мин": s.get("walkDelay", math.nan)/60,
               "Роверы, мин": s.get("roverDelay", math.nan)/60,
               "Пассажиры ОТ": m.get("busPeople"),
               "Задержка ОТ, с": m["busDelay"]/m["busPeople"] if m.get("busPeople") and "busDelay" in m else None,
               "Ожидание пеш., с": s["walkDelay"]/m["walkers"] if m.get("walkers") and "walkDelay" in s else None,
               "P95, с": m.get("peopleP95"), "P95 с роверами, с": m.get("p95"), "Максимум, с": m.get("longest"),
               "План, с": duration, "Сыграно, с": r["duration"], "Автомат, с": r.get("assisted"),
               "Начало UTC": began.isoformat(),
               "Версия игры": r.get("gameVersion"), "Версия автомата": r.get("detectorVersion"),
               "Источник": sc.get("source"), "Вариант": sc.get("seed"), "Подготовка, с": sc.get("warmupSeconds"),
               "Заставка, с": r.get("demoRealSeconds"), "Заставка в модели, с": r.get("demoSimulationSeconds"),
               "Пауз": r.get("pauseCount"), "На паузе, с": r.get("pauseSeconds"), "Скорость": r.get("maxSpeed"),
               "Команд": len(r.get("commands", [])), "Файл": r["_file"], "Название партии": r.get("name")}
        row["Код сценария"] = sc.get("id")
        row["Версия сценария"] = sc.get("version")
        row["Исходные потоки, ТС/ч"] = json.dumps(r.get("rates"))
        row["Повороты, %"] = json.dumps(r.get("turns"))
        row["Автобусы, %"] = (json.dumps([round(100*v, 3) for v in r["busShares"]])
                              if "busShares" in r else None)
        common = {k: row[k] for k in (TASK, DIVISION, LEVEL, NAME, PERSON, SOURCE, GAME)}
        for k, label in [("people", "Переходы"), ("rovers", "Переходы роверов"), ("buses", "Автобусы")]:
            row[label] = sum(v[k] for v in s["directions"]) if s.get("directions") else None
        for side, label in [("player", "Игрок"), ("auto", "Циклы"), ("detectors", "Детекторы")]:
            if side not in r:
                continue
            if side == "auto" and "detectors" not in r:
                label = "Архивный автомат"
            for direction, d in zip(["Слева", "Сверху", "Справа", "Снизу"], r[side].get("directions", [])):
                flows.append({**common, "Управление": label, "Въезд": direction, "Прямо": d["straight"],
                              "Налево": d["left"], "Направо": d["right"], "ОТ": d["buses"],
                              "Люди": d["people"], "Роверы": d["rovers"]})
            for axis, history in zip(["Горизонталь", "Вертикаль"], r[side].get("history", [])):
                for h in history:
                    lights.append({**common, "Управление": label, "Ось": axis, "Цвет": h["color"],
                                   "Начало, с": h["start"], "Длина, с": h["duration"]})
        rows.append(row)
    data = pd.DataFrame(rows)
    for field in [*METRICS.values(), "P95, с", "Ждут, пасс.", EFF]:
        data[field] = pd.to_numeric(data[field])
    # Циклы должны совпадать для всего задания. Разные детекторы
    # сравниваем только в пределах исходной группы с одним профилем.
    complete = data.loc[data[WHY].eq("")]
    for group_key, field in [(TASK, CYCLE), ("Исходное задание", DETECT)]:
        for _, group in complete.groupby(group_key):
            if group[field].round(6).nunique() > 1:
                data.loc[group.index, WHY] = "Разные результаты автоматов. Проверьте условия"
    return data, pd.DataFrame(flows), pd.DataFrame(lights)

def ranking(data, metric="total_delay", attempt="best", tasks=None):
    """Рейтинг по отдельным заданиям и равновесный зачёт по выбранной программе."""
    if metric not in METRICS or attempt not in ("best", "first", "last", "mean", "median"):
        raise ValueError("Проверьте параметры RATING_METRIC и ATTEMPT_MODE в блокноте.")
    target = METRICS[metric]
    low = metric not in ("passengers", "vehicles")
    eligible = data[data[WHY].eq("")].copy()
    program = sorted(eligible[TASK].unique()) if tasks is None else list(dict.fromkeys(tasks))
    if tasks is not None and (not program or set(program) - set(data[TASK])):
        raise ValueError("В списке заданий есть неизвестные коды. Сверьте его с таблицей заданий.")
    # При явном списке учитываем и задания, по которым пока нет финиша.
    required = data[data[TASK].isin(program)].groupby(DIVISION)[TASK].nunique()
    board, prizes = [], []
    for key, group in eligible.groupby(TASK):
        if key not in program:
            continue
        # Один балл на человека. Прочие признаки разрешают равенство основного показателя.
        fields = list(dict.fromkeys([target, "P95, с", "Пассажиры", "Ждут, пасс."]))
        asc = [low if k == target else k != "Пассажиры" for k in fields]
        group = group.sort_values("Начало UTC")
        valid = group.dropna(subset=[target])
        counts = valid.groupby(PERSON).size()
        if valid.empty:
            continue
        if attempt in ("mean", "median"):
            stats = valid.groupby(PERSON)[valid.select_dtypes("number").columns].agg(attempt)
            winners = stats.join(valid.groupby(PERSON)[[NAME, TASK, "Сценарий", DIVISION, REFERENCE]].first()).reset_index()
            for field in [LEVEL, "Код уровня", "Радиус, м", "Версия игры", "Версия автомата",
                          "Прогноз зелёного, с", "Приоритет ОТ", "Сокращение, с", "Порог спроса"]:
                winners[field] = winners[PERSON].map(valid.groupby(PERSON)[field].agg(
                    lambda values: ", ".join(sorted(set(values.dropna().map(str))))))
            winners[SOURCE] = winners[PERSON].map(valid.groupby(PERSON)[SOURCE].agg(
                lambda values: ", ".join(sorted(set(values)))))
        else:
            if attempt == "best":
                valid = valid.sort_values(fields, ascending=asc, kind="stable")
            winners = valid.drop_duplicates(PERSON, keep="last" if attempt == "last" else "first").copy()
        winners["Попыток"] = winners[PERSON].map(counts)
        winners = winners.sort_values(fields, ascending=asc).reset_index(drop=True)
        winners["Место"] = winners.index.to_series().add(1).mask(winners.duplicated(fields)).ffill().astype(int)
        board.append(winners)
        for label, field, minimize in [
                ("Время людей", TOTAL, True), ("Автобусы", "Задержка ОТ, с", True),
                ("Пешеходы", "Ожидание пеш., с", True), ("Пик очереди", "Пик, ТС", True),
                ("Длительные задержки", "P95, с", True), ("Пассажиры", "Пассажиры", False),
                ("Пропускная способность", "ТС", False)]:
            candidates = group.dropna(subset=[field])
            if not candidates.empty:
                value = candidates[field].min() if minimize else candidates[field].max()
                for _, winner in candidates[candidates[field].eq(value)].drop_duplicates(PERSON).iterrows():
                    prizes.append({DIVISION: winner[DIVISION], LEVEL: winner[LEVEL], TASK: key, "Сценарий": winner["Сценарий"], "Номинация": label,
                                   NAME: winner[NAME], PERSON: winner[PERSON], "Показатель": field, "Значение": value})
    if not board:
        return pd.DataFrame(), pd.DataFrame(), pd.DataFrame()
    table = pd.concat(board, ignore_index=True)
    table["Папка"] = table[TASK].map({k: f"task_{i:02}" for i, k in enumerate(sorted(table[TASK].unique()), 1)})
    first = [DIVISION, "Сценарий", "Место", NAME, PERSON, target, EFF, REFERENCE, LEVEL, "Радиус, м", "Попыток", SOURCE, TASK]
    table = table[first + [k for k in table if k not in first]]
    overall = table.groupby([DIVISION, PERSON]).agg(**{REFERENCE: (REFERENCE, "first"), NAME: (NAME, "first"), EFF: (EFF, "mean"),
                "Пройдено": (EFF, "count"), "Побед над эталоном": (EFF, lambda s: (s > 0).sum()),
                "Среднее место": ("Место", "mean"), "Медиана, %": (EFF, "median")}).reset_index()
    overall["Всего заданий"] = overall[DIVISION].map(required)
    full = overall["Пройдено"].eq(overall["Всего заданий"])
    places = overall[EFF].where(full).groupby(overall[DIVISION]).rank(method="min", ascending=False)
    overall.insert(1, "Место", places.astype("Int64"))
    overall["Статус"] = full.map({True: "Зачёт", False: "Предварительно"})
    return (table.sort_values([DIVISION, TASK, "Место"]),
            overall.sort_values([DIVISION, "Место", EFF], ascending=[True, True, False]),
            pd.DataFrame(prizes).sort_values([DIVISION, TASK]))


def new_folder(root):
    """Каждый запуск получает собственный каталог, даже в одну минуту."""
    name = datetime.now().strftime("%Y_%m_%d_%H_%M")
    for n in range(1, 1000):
        dest = root / (name if n == 1 else f"{name}_{n:02}")
        try:
            dest.mkdir(parents=True)
            return dest
        except FileExistsError:
            continue
    raise FileExistsError("Слишком много запусков за минуту. Проверьте папку результатов.")


def workbook(path, sheets):
    """Пишем готовые расчёты. Имена из JSON всегда текст, даже если начинаются со знака =."""
    with pd.ExcelWriter(path, engine="xlsxwriter", engine_kwargs={"options": {
            "strings_to_formulas": False, "strings_to_urls": False}}) as writer:
        book = writer.book
        header = book.add_format({"bold": True, "bg_color": "#153950", "font_color": "#ffffff",
                                  "valign": "vcenter", "font_size": 11})
        pct = book.add_format({"num_format": "+0.0%;-0.0%;0.0%"})
        decimal = book.add_format({"num_format": "#,##0.00"})
        for tab, frame in sheets.items():
            if frame.empty:
                frame = pd.DataFrame({"Состояние": ["Нет записей по заданным условиям"]})
            frame.to_excel(writer, sheet_name=tab, index=False, header=False, startrow=1)
            sheet = writer.sheets[tab]
            sheet.freeze_panes(1, min(2, len(frame.columns)-1))
            sheet.set_row(0, 27)
            sheet.autofilter(0, 0, len(frame), len(frame.columns)-1)
            sheet.set_tab_color("#126946" if "рейтинг" in tab.lower() else "#0969af")
            for j, field in enumerate(frame):
                sheet.write(0, j, field, header)
                width = max(len(field)+5, int(frame[field].map(str).str.len().max())+3)
                fmt = pct if field in (EFF, "Медиана, %") else (
                    decimal if pd.api.types.is_float_dtype(frame[field]) else None)
                sheet.set_column(j, j, min(max(12, width), 80), fmt)
                if field == EFF:
                    for sign, color in [(">", "#18633f"), ("<", "#ac3026")]:
                        sheet.conditional_format(1, j, len(frame), j, {"type": "cell", "criteria": sign,
                            "value": 0, "format": book.add_format({"font_color": color, "bold": True})})


def export(folder, settings, data, flows, lights, people, errors, duplicates, table, overall, prizes):
    """Создаём таблицы и журнал расчёта. Названия файлов не зависят от имён участников."""
    summary = pd.DataFrame({"Показатель": ["Уникальные партии", "Повторные записи", "Ошибки",
                 "Участники в зачёте и вне его", "Зачётные попытки", "Строки рейтинга"],
               "Количество": [len(data), len(duplicates), len(errors), people[PERSON].nunique(),
                              data[WHY].eq("").sum(), len(table)]})
    group = [DIVISION, LEVEL, "Сценарий", NAME, PERSON, SOURCE, GAME, TASK]
    tabs = {"Сводка": summary, "Общий рейтинг": overall, "Рейтинг по сценариям": table,
            "Номинации": prizes, "Все партии": data, "Участники": people,
            "Задания": data[[DIVISION, LEVEL, "Радиус, м", "Сценарий", TASK, "Исходное задание", "Режим", "Версия игры", "Версия автомата",
                          "План, с", "Подготовка, с", "Вариант", "Код сценария", "Версия сценария",
                          "Исходные потоки, ТС/ч", "Повороты, %", "Автобусы, %"]].drop_duplicates(),
            "Общественный транспорт": data[group+["Автобусы", "Пассажиры ОТ", "Задержка ОТ, с"]],
            "Пешеходы": data[group+["Переходы", "Ожидание пеш., с", "Пешеходы, чел·мин"]],
            "Роверы": data[group+["Переходы роверов", "Роверы, мин"]], "Направления": flows,
            "Светофорные фазы": lights, "Дубликаты": duplicates,
            "Вне зачёта": data.loc[data[WHY].ne("")], "Ошибки": errors,
            "Методика": pd.DataFrame({"Параметр": list(settings)+["Потери людей", "Эффективность"],
                    "Значение": [str(v) for v in settings.values()]+[
                        "Сумма задержек пассажиров, водителей и пешеходов в минутах",
                        "Доля времени, сэкономленного относительно автомата из колонки «Эталон»"]})}
    workbook(folder / "game_rating.xlsx", tabs)
    workbook(folder / "player_mapping.xlsx", {"Участники": people})
    (folder / "rating_settings.json").write_text(json.dumps(settings, indent=2, ensure_ascii=False,
                                                           default=str), encoding="utf-8")
    return summary

def charts(folder, data, table, overall, lights, top=15, dpi=150, show_auto=True):
    """На графиках только имена. Совпадающие имена различаем порядковым номером."""
    if table.empty:
        print("Нет подходящих попыток для графиков. Посмотрите вкладки «Вне зачёта» и «Ошибки».")
        return
    if top is not None and (not isinstance(top, int) or top < 1):
        raise ValueError("TOP_N должен быть положительным целым числом или None.")
    for division, group in overall.groupby(DIVISION, sort=False):
        selected = table[table[DIVISION].eq(division)]
        key = next((k for k, v in LEVELS.items() if v == division), "combined")
        _division_charts(folder, data, selected, group, lights, top, dpi, show_auto, key, division)


def _division_charts(folder, data, table, overall, lights, top, dpi, show_auto, key, division):
    """Каждый зачёт получает отдельную тепловую карту и собственный список лидеров."""
    import matplotlib.pyplot as plt
    from matplotlib.colors import TwoSlopeNorm
    from matplotlib.ticker import PercentFormatter

    reference_name = overall.iloc[0][REFERENCE]
    names, counts = {}, Counter()
    for person, name in overall[[PERSON, NAME]].itertuples(index=False, name=None):
        counts[name] += 1
        names[person] = name if counts[name] == 1 else f"{name} ({counts[name]})"

    def save(fig, target, name):
        target.mkdir(exist_ok=True, parents=True)
        fig.savefig(target / (name+".png"), dpi=dpi, bbox_inches="tight", facecolor="white")
        plt.close(fig)

    def bars(frame, field, title, target, name, reference=False):
        sample = frame.dropna(subset=[field]).iloc[:top].iloc[::-1]
        if sample.empty:
            return
        fig, ax = plt.subplots(figsize=(10, max(3, 1.8+len(sample)*.4)))
        y = range(len(sample))
        b = ax.barh(y, sample[field], color=["#b33c32" if v < 0 else "#23745a" for v in sample[field]])
        ax.set_yticks(y, sample[PERSON].map(names))
        labels = [f"{v:+.1%}" if field == EFF else f"{v:.1f}" for v in sample[field]]
        ax.bar_label(b, labels, padding=4)
        ax.axvline(0, color="#314759", lw=.9)
        if field == EFF:
            ax.xaxis.set_major_formatter(PercentFormatter(1))
        if reference and show_auto:
            lines = [(CYCLE, "#b07030")]
            if key != "combined":
                lines.insert(0, (DETECT, "#0069c0"))
            for field2, color in lines:
                ax.axvline(sample[field2].iloc[0], color=color, linestyle="--", label=field2)
            ax.legend(loc="upper center", bbox_to_anchor=(.5, -.18), ncol=2)
        ax.margins(x=.18)
        ax.set_title(title, loc="left", pad=14, fontweight="bold")
        ax.spines[:].set_visible(False)
        save(fig, target, name)

    charts_dir = folder / "charts" / key
    bars(overall.dropna(subset=["Место"]), EFF, f"{division} · экономия времени · эталон «{reference_name}»", charts_dir, "overall")
    matrix = table.pivot(index=PERSON, columns=TASK, values=EFF).reindex(overall[PERSON].iloc[:top])
    if matrix.notna().any().any():
        fig, ax = plt.subplots(figsize=(max(8, matrix.shape[1]*1.3), max(3, len(matrix)*.45+2)))
        scale = max(.01, matrix.abs().max().max())
        ax.imshow(matrix.to_numpy(dtype=float), aspect="auto", cmap="RdYlGn", norm=TwoSlopeNorm(0,-scale,scale))
        titles = (table["Папка"].str[-2:]+" · "+table["Сценарий"]).set_axis(table[TASK]).to_dict()
        ax.set_xticks(range(len(matrix.columns)), [titles[t] for t in matrix.columns], rotation=30, ha="right")
        ax.set_yticks(range(len(matrix)), matrix.index.map(names))
        for i, row in enumerate(matrix.values):
            for j, v in enumerate(row):
                if pd.notna(v):
                    ax.text(j, i, f"{v:+.1%}", ha="center", va="center",
                            color="white" if abs(v) > scale*.74 else "#142b3f")
        ax.set_title(f"{division} · экономия к эталону «{reference_name}» · пустые клетки без результата", pad=14)
        save(fig, charts_dir, "scenario_heatmap")

    for task, frame in table.groupby(TASK):
        subfolder = frame.iloc[0]["Папка"]
        target = folder / "scenarios" / subfolder
        title = subfolder.split("_")[-1]+" · "+frame.iloc[0]["Сценарий"]+" · "+division
        for field, file in [(EFF,"efficiency"),(TOTAL,"time_loss"),("Ожидание пеш., с","pedestrians"),
                            ("Задержка ОТ, с","public_transport"),("Очередь, ТС","queue")]:
            bars(frame, field, title+"\n"+field, target, file, field == TOTAL)
        selected = frame.iloc[:top]
        fig, ax = plt.subplots(figsize=(10, max(3, 2+.4*len(selected))))
        parts = ["Пассажиры, пасс·мин", "Водители, чел·мин", "Пешеходы, чел·мин"]
        selected.set_index(selected[PERSON].map(names))[parts].iloc[::-1].plot.barh(
            stacked=True, ax=ax, color=["#0069b8","#70acd4","#398266"])
        ax.set_ylabel("")
        ax.set_title(title+" · структура потерь")
        ax.legend(loc="upper center", bbox_to_anchor=(.5,-.15), ncol=3, fontsize=9)
        save(fig, target, "structure")
        fig, ax = plt.subplots(figsize=(10,5))
        for _, w in selected.iterrows():
            ax.scatter(w["Пассажиры"], w[TOTAL], s=30+w["Очередь, ТС"]*5, alpha=.7)
            ax.annotate(names[w[PERSON]], (w["Пассажиры"],w[TOTAL]), xytext=(6,4), textcoords="offset points")
        ax.set(xlabel="Проехало пассажиров", ylabel=TOTAL, title=title+" · размер точки отражает очередь")
        save(fig, target, "passengers")
        attempts = data[data[TASK].eq(task) & data[WHY].eq("")].sort_values("Начало UTC")
        fig, ax = plt.subplots(figsize=(10,5))
        for person in selected[PERSON]:
            vals = attempts[attempts[PERSON].eq(person)][TOTAL]
            ax.plot(range(1, len(vals)+1), vals, "o-", label=names[person])
        ax.set(xlabel="Номер попытки среди полученных выгрузок", ylabel=TOTAL, title=title)
        ax.legend(bbox_to_anchor=(1,1))
        save(fig, target, "attempts")
        # Для среднего результата конкретной программы сигналов не существует.
        if GAME not in selected or lights.empty:
            continue
        phases = lights[lights[TASK].eq(task) & lights["Ось"].eq("Горизонталь")]
        fig, ax = plt.subplots(figsize=(11,4))
        labels = []
        for _, w in selected.head(5).iterrows():
            controllers = ["Игрок", "Циклы"] if key == "combined" else ["Игрок", "Циклы", "Детекторы"]
            for side in (controllers if not labels and show_auto else ["Игрок"]):
                rows = phases[phases[SOURCE].eq(w[SOURCE]) & phases[GAME].eq(w[GAME]) & phases["Управление"].eq(side)]
                for color, shade in [("green","#267255"),("yellow","#ffce4d"),("red","#c1493c")]:
                    seg = rows[rows["Цвет"].eq(color)][["Начало, с","Длина, с"]].to_numpy()
                    if len(seg):
                        ax.broken_barh(seg, (len(labels)-.33,.66), facecolors=shade)
                labels.append(names[w[PERSON]] if side=="Игрок" else side)
                for _, segment in rows.iterrows():
                    width = segment["Длина, с"]
                    if width >= max(6, w["План, с"]*.033) and segment["Цвет"] != "yellow":
                        ax.text(segment["Начало, с"]+width/2, len(labels)-1, f"{width:g}",
                                color="white", ha="center", va="center", fontsize=8)
        ax.set_yticks(range(len(labels)), labels)
        ax.set(xlabel="С начала игры, с", title=title+" · сигналы по горизонтали")
        ax.invert_yaxis()
        save(fig, target, "signals")

