"""Проверка локального рейтинга на временных вымышленных историях."""
import json
import tempfile
import unittest
from pathlib import Path

import rating_report as rr


def attempt(i, player, delay, task="day", completed=True):
    """Два автомата и игрок, одинаковая длительность и начальное состояние."""
    def side(seconds):
        return dict(delay=seconds, cars=8, passengers=10, queued=1, maxQueue=3,
                    walkDelay=6, roverDelay=60, metrics=dict(vehicleDelay=12, waiting=2, peopleP95=7))

    key = ["0.6.0", "2.0", task, 1, 180, [500]*4, [[0, 0]]*4, 0, 0, {}]
    return dict(id=i, sourceId=player*32, playerName=player, gameMode="competition",
                gameVersion=key[0], detectorVersion=key[1], competitionKey=json.dumps(key),
                rates=key[5], turns=key[6], startedAt=f"2026-12-29T00:00:0{i}Z",
                scenario=dict(id=task, title=task, version=1, seed=0, warmupSeconds=0),
                duration=180 if completed else 90, completed=completed, planned=180, assisted=0,
                player=side(delay), auto=side(162), detectors=side(102))


class TestRating(unittest.TestCase):
    def setUp(self):
        area = tempfile.TemporaryDirectory()
        self.addCleanup(area.cleanup)
        self.root = Path(area.name)

    def test_levels_and_filters(self):
        """Смешанные выгрузки дают независимые места или единый зачёт по циклам."""
        rows = [attempt(1, "a", 42), attempt(2, "a", 72), attempt(3, "b", 42),
                attempt(4, "a", 90, "train"), attempt(5, "b", 45)]
        for row, level in zip(rows, ["easy", "hard", "hard", "easy"]):
            profile = dict(id=level, title=rr.LEVELS[level], range=25 if level == "easy" else 100,
                           busPriority=0 if level == "easy" else 25, maxGreen=45,
                           busyGreen=None if level == "easy" else 24)
            profile["minGreen"] = 8
            if level == "easy":
                profile.update(earlySwitch=2, cycle=[18, 15])
            sig = json.loads(row["competitionKey"])
            sig[:2] = ["0.6.1", "2.1"]
            sig[-1]["detectorProfile"] = profile
            row.update(detectorProfile=profile, gameVersion="0.6.1", detectorVersion="2.1",
                       competitionKey=json.dumps(sig))
            if level == "easy":
                row["detectors"]["delay"] += 50
        (self.root / "games.json").write_text(json.dumps(rows))
        games, _, errors = rr.read_games(rr.files(self.root, False))
        self.assertTrue(errors.empty)
        users = rr.players(games, self.root / "missing.xlsx")
        data, _, _ = rr.summarize(games, users)
        board, overall, _ = rr.ranking(data)
        self.assertEqual(len(board), 5)
        self.assertEqual(overall.groupby(rr.DIVISION)["Всего заданий"].first().to_dict(),
                         {"Без уровня": 1, "Лёгкий": 2, "Сложный": 1})
        self.assertEqual(overall["Место"].eq(1).sum(), 3)
        data, _, _ = rr.summarize(games, users, split_by_level=False, game_version="0.6.1",
                                   scenarios=["day"], date_from="2026-12-28",
                                   date_to="2026-12-28", utc_offset=-1)
        for mode in ("first", "last", "best", "mean", "median"):
            board, overall, _ = rr.ranking(data, attempt=mode)
            self.assertEqual(len(overall), 2)
            self.assertEqual(board[rr.TASK].nunique(), 1)
            self.assertEqual(board["Попыток"].sum(), 3)
            self.assertTrue(board[rr.REFERENCE].eq("Циклы").all())
        board, _, _ = rr.ranking(data)
        self.assertEqual(board["Место"].tolist(), [1, 1])
        self.assertAlmostEqual(board.iloc[0][rr.EFF], 2/3)
        selected, _, _ = rr.summarize(games, users, detector_level="hard")
        self.assertEqual(len(rr.ranking(selected)[0]), 2)
        for settings in [dict(split_by_level="False"), dict(date_from="31.12.2026"),
                         dict(scenarios="day"), dict(detector_level="unknown")]:
            with self.assertRaises(ValueError):
                rr.summarize(games, users, **settings)
        games[0]["detectorProfile"]["range"] = 26
        with self.assertRaisesRegex(ValueError, "Уровень"):
            rr.validate(games[0])

    def test_bus_shares(self):
        """Разные доли ОТ не объединяются даже при общем зачёте сложности."""
        rows = [attempt(1, "a", 30), attempt(2, "a", 30)]
        for row, share in zip(rows, [0, 1]):
            row["busShares"] = [share, .052, .1, .2]
            key = json.loads(row["competitionKey"])
            key[-1]["busShares"] = row["busShares"]
            row["competitionKey"] = json.dumps(key)
            rr.validate(row)
            row["_file"] = "games.json"
        users = rr.players(rows, self.root / "missing.xlsx")
        data, _, _ = rr.summarize(rows, users, split_by_level=False)
        self.assertEqual(data[rr.TASK].nunique(), 2)
        self.assertEqual(json.loads(data.iloc[0]["Автобусы, %"]), [0, 5.2, 10, 20])
        for invalid in [[0, 0, 0], [1, 0, 0, 2], [0, 0, 0, 0]]:
            with self.assertRaisesRegex(ValueError, "автобусов"):
                rr.validate(dict(rows[0], busShares=invalid))

    def test_histories(self):
        """Сохраняем финиш вместо паузы и исключаем прерванные и старые игры."""
        data = [attempt(1,"a",90,completed=False), attempt(1,"a",42), attempt(2,"a",72),
                attempt(3,"b",60), attempt(4,"b",20,completed=False),
                attempt(5,"a",60,"train"), attempt(6,"c",10)]
        del data[-1]["gameMode"]
        (self.root / "a.json").write_text(json.dumps(data))
        (self.root / "bad.json").write_text("!")
        games, dup, errors = rr.read_games(rr.files(self.root, False))
        self.assertEqual((len(games), len(dup), len(errors)), (6, 1, 1))
        users = rr.players(games, self.root / "missing.xlsx")
        values, _, _ = rr.summarize(games, users)
        board, overall, _ = rr.ranking(values)
        self.assertEqual(len(board), 3)
        self.assertEqual(overall["Место"].count(), 1)
        best = board.loc[board["Попыток"].eq(2)].iloc[0]
        self.assertEqual(best[rr.TOTAL], 1)
        self.assertEqual(best[rr.EFF], .5)
        for choice in ["mean", "median", "first", "last"]:
            self.assertEqual(len(rr.ranking(values, attempt=choice)[0]), 3)
        mapping = self.root / "mapping.xlsx"
        users[rr.PERSON] = "one"
        users[rr.NAME] = "Общий"
        rr.workbook(mapping, {"Участники": users})
        self.assertEqual(rr.players(games, mapping)[rr.PERSON].nunique(), 1)
        self.assertNotEqual(rr.new_folder(self.root), rr.new_folder(self.root))

    def test_mismatch_and_tie(self):
        (self.root / "a.json").write_text(json.dumps([attempt(1,"a",60), attempt(2,"b",60)]))
        games, _, _ = rr.read_games(rr.files(self.root, False))
        users = rr.players(games, self.root / "missing.xlsx")
        values, _, _ = rr.summarize(games, users)
        self.assertEqual(rr.ranking(values)[0]["Место"].tolist(), [1, 1])
        games[0]["auto"]["delay"] += 1
        values, _, _ = rr.summarize(games, users)
        self.assertTrue(rr.ranking(values)[0].empty)
        self.assertTrue(values[rr.WHY].str.contains("Разные").all())
        games[0]["rates"][0] = 1500
        with self.assertRaises(ValueError):
            rr.validate(games[0])

