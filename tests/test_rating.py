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

