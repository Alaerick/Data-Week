# How NCAA teams improved over time

A Love Data Week 2026 data viz entry about how NCAA Division I women's basketball has
converged on the break-even point between twos and threes (2P% ÷ 3P% = 1.5).

## Layout

- `scripts/export_data.py` reads `basketball.db` and writes small JSON files to `data/`.
- The static site (`index.html`, `main.js`, `style.css`, `data/`) sits at the repo root and is served by GitHub Pages from the root of `main`.
- `plot_2pt_3pt_relation.py` is the earlier exploratory matplotlib chart.

## Rebuild the data

```bash
python scripts/export_data.py
```

## Preview locally

```bash
python -m http.server 8000
```

Then open http://localhost:8000.

