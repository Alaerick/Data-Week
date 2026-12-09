"""Export small JSON files for the "Finding 1.5" site from basketball.db.

Run from the project root:  python scripts/export_data.py
Writes to data/, which GitHub Pages serves alongside index.html at the repo root.
"""
import json
import pathlib
import sqlite3

import pandas as pd

ROOT = pathlib.Path(__file__).resolve().parent.parent
DB = ROOT / "basketball.db"
OUT = ROOT / "data"

# Before 2016-17 the data covers only ~66 teams a season (and before 2013-14 as few
# as 10 games), so most charts start at 2017. The long-run convergence charts go
# back to 2014 using every team with 20+ games in each season.
MIN_SEASON = 2017
EARLIEST_SEASON = 2014
# Teams need at least this many games in a season to count, so a handful of
# games can't produce an extreme ratio.
MIN_GAMES = 20
TOP_N = 10


def round_floats(obj, digits=4):
    if isinstance(obj, float):
        return round(obj, digits)
    if isinstance(obj, dict):
        return {k: round_floats(v, digits) for k, v in obj.items()}
    if isinstance(obj, list):
        return [round_floats(v, digits) for v in obj]
    return obj


def write(name, payload):
    path = OUT / name
    path.write_text(json.dumps(round_floats(payload), separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {path.relative_to(ROOT)} ({path.stat().st_size / 1024:.1f} KB)")


def season_series(teams, fixed=True):
    """Pooled accuracy per season. With fixed, only the teams present in every
    season given; otherwise every team with enough games that season."""
    per_team = teams.groupby("team_id").season.nunique()
    keep = per_team[per_team == teams.season.nunique()].index if fixed else per_team.index
    panel = teams[teams.team_id.isin(keep)].copy()
    panel["panel_top10"] = False
    for season, group in panel.groupby("season"):
        top = group.sort_values(["win_pct", "games"], ascending=False).head(TOP_N).index
        panel.loc[top, "panel_top10"] = True
    league = []
    for season, g in panel.groupby("season"):
        top = g[g.panel_top10]
        p2, p3 = g.m2.sum() / g.a2.sum(), g.m3.sum() / g.a3.sum()
        tp2, tp3 = top.m2.sum() / top.a2.sum(), top.m3.sum() / top.a3.sum()
        league.append({
            "season": int(season),
            "teams": int(len(g)),
            "p2": p2,
            "p3": p3,
            "ratio": p2 / p3,
            "median_ratio": float(g.ratio.median()),
            "pps2": 2 * p2,
            "pps3": 3 * p3,
            "share3": g.a3.sum() / (g.a2.sum() + g.a3.sum()),
            "pct_threes_better": float((g.ratio < 1.5).mean()),
            "top10_ratio": tp2 / tp3,
            "q1_ratio": float(g.ratio.quantile(0.25)),
            "q3_ratio": float(g.ratio.quantile(0.75)),
        })
    return league



def main():
    OUT.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB)

    teams = pd.read_sql(
        """
        SELECT season, team_id,
               MAX(team_display_name) AS name,
               MAX(team_abbreviation) AS abbr,
               MAX(team_color) AS color,
               COUNT(*) AS games,
               AVG(team_winner) AS win_pct,
               SUM(field_goals_made - three_point_field_goals_made) AS m2,
               SUM(field_goals_attempted - three_point_field_goals_attempted) AS a2,
               SUM(three_point_field_goals_made) AS m3,
               SUM(three_point_field_goals_attempted) AS a3
        FROM team_box
        WHERE season >= ?
        GROUP BY season, team_id
        HAVING COUNT(*) >= ?
        """,
        db,
        params=(EARLIEST_SEASON, MIN_GAMES),
    )
    db.close()

    teams["p2"] = teams.m2 / teams.a2
    teams["p3"] = teams.m3 / teams.a3
    teams["ratio"] = teams.p2 / teams.p3
    teams["share3"] = teams.a3 / (teams.a2 + teams.a3)
    # Top 10 by win% each season (ties broken by more games played).
    teams["top10"] = False
    for season, group in teams.groupby("season"):
        top = group.sort_values(["win_pct", "games"], ascending=False).head(TOP_N).index
        teams.loc[top, "top10"] = True

    all_seasons = teams
    teams = teams[teams.season >= MIN_SEASON]

    # --- league.json / league_2014.json: one row per season -----------------
    # Season-to-season lines use a fixed group: the teams with 20+ games in every
    # season of the range. Otherwise teams entering or leaving the data (the
    # 2020-21 COVID season, for one) show up as changes in play.
    write("league.json", season_series(teams))
    write("league_2014.json", season_series(all_seasons, fixed=False))

    # --- teams.json: one row per team-season, for the scatter --------------

    rows = teams.sort_values(["season", "name"])
    write("teams.json", [
        {
            "season": int(r.season),
            "id": int(r.team_id),
            "name": r.name,
            "abbr": r.abbr,
            "color": f"#{r.color}" if isinstance(r.color, str) and r.color else None,
            "games": int(r.games),
            "win_pct": float(r.win_pct),
            "p2": float(r.p2),
            "p3": float(r.p3),
            "share3": float(r.share3),
            "top10": bool(r.top10),
        }
        for r in rows.itertuples()
    ])

    # --- shot_map_2026.json: 2025-26 attempts and makes by court location --
    # Located field goals only (no free throws), one cell per square foot. The
    # hoop sits at raw position (25, 0.25): that matches the distances written
    # in the play text best. 2-pointers are split by distance from the hoop.
    db = sqlite3.connect(DB)
    shots = pd.read_sql(
        """
        SELECT CAST(coordinate_x_raw AS INTEGER) AS x,
               CAST(coordinate_y_raw AS INTEGER) AS y,
               score_value AS points,
               COUNT(*) AS attempts,
               SUM(CASE WHEN scoring_play IN (1, 'TRUE', 'true') THEN 1 ELSE 0 END) AS makes
        FROM play_by_play
        WHERE season = 2026
          AND shooting_play IN (1, 'TRUE', 'true')
          AND type_text <> 'MadeFreeThrow'
          AND score_value IN (2, 3)
          AND coordinate_x_raw BETWEEN 0 AND 50
          AND coordinate_y_raw BETWEEN -5 AND 42
        GROUP BY x, y, points
        """,
        db,
    )
    db.close()
    dist = ((shots.x - 25) ** 2 + (shots.y - 0.25) ** 2) ** 0.5
    shots["zone"] = "mid"
    shots.loc[dist <= 10, "zone"] = "short"
    shots.loc[dist <= 4, "zone"] = "rim"
    shots.loc[shots.points == 3, "zone"] = "three"
    totals = shots.groupby("zone")[["attempts", "makes"]].sum()
    write("shot_map_2026.json", {
        "zones": {
            z: {"attempts": int(totals.attempts[z]), "makes": int(totals.makes[z])}
            for z in ("rim", "short", "mid", "three")
        },
        # [x, y, zone, attempts, makes]
        "cells": [[int(r.x), int(r.y), r.zone, int(r.attempts), int(r.makes)] for r in shots.itertuples()],
    })


if __name__ == "__main__":
    main()
