/* global d3 */
const BREAK_EVEN = 1.5;

const fmtPct = d3.format(".1%");
const fmtPct0 = d3.format(".0%");
const fmt2 = d3.format(".2f");

let league;
let league2014;
let teams;
try {
  [league, league2014, teams] = await Promise.all(
    ["league", "league_2014", "teams"].map((n) => d3.json(`data/${n}.json`)),
  );
} catch (err) {
  // Without data every chart would render blank; say so instead.
  d3.select("main").insert("p", ":first-child").attr("class", "load-error")
    .text("The chart data could not be loaded. Check your connection and reload the page.");
  throw err;
}
const last = league.at(-1);
const teamsBySeason = d3.group(teams, (d) => d.season);
const teamsById = d3.group(teams, (d) => d.id);

// ---------------------------------------------------------------- helpers --

const tooltip = d3.select("#tooltip");
function showTip(event, html) {
  tooltip.html(html).classed("show", true);
  const { innerWidth: w } = window;
  const box = tooltip.node().getBoundingClientRect();
  const x = Math.min(event.clientX + 14, w - box.width - 8);
  const y = event.clientY - box.height - 12 < 0 ? event.clientY + 16 : event.clientY - box.height - 12;
  tooltip.style("left", `${x}px`).style("top", `${y}px`);
}
// A tap shows the tooltip (pointerdown) and keeps it until the next tap elsewhere
// or a scroll, because touch fires pointerleave as soon as the finger lifts.
const hideTip = (event) => {
  if (event?.pointerType !== "touch") tooltip.classed("show", false);
};
document.addEventListener("pointerdown", (event) => {
  if (!event.target.closest?.(".chart")) tooltip.classed("show", false);
});
window.addEventListener("scroll", () => tooltip.classed("show", false), { passive: true });
const tipRow = (label, value, cls = "") => `<div class="t-row"><span class="${cls}">${label}</span><b>${value}</b></div>`;

// Calls draw(el, width) now and again whenever the container's width changes.
function responsive(selector, draw) {
  const el = document.querySelector(selector);
  let width = 0;
  const redrawIfResized = () => {
    if (el.clientWidth && el.clientWidth !== width) {
      width = el.clientWidth;
      draw(el, width);
    }
  };
  // Draw right away; ResizeObserver callbacks wait for the next paint, which
  // can be delayed indefinitely in a background tab.
  redrawIfResized();
  new ResizeObserver(redrawIfResized).observe(el);
  return () => width && draw(el, width);
}

// Season line chart with optional reference line, shaded band and hover readout.
// data: one row per season (league.json by default).
// limited: last season with thin coverage; seasons up to it are shaded.
function lineChart(el, width, { series, yFormat, height = 280, ref, band, compact = false, data = league, limited }) {
  const m = { t: 14, r: 12, b: 28, l: compact ? 40 : 46 };
  const svg = d3.select(el).html("").append("svg").attr("width", width).attr("height", height);
  const x = d3.scaleLinear().domain(d3.extent(data, (d) => d.season)).range([m.l, width - m.r]);
  const values = series.flatMap((s) => data.map((d) => d[s.key]));
  if (band) values.push(...data.map((d) => d[band.lo]), ...data.map((d) => d[band.hi]));
  if (ref) values.push(ref.value);
  const y = d3.scaleLinear().domain(d3.extent(values)).nice().range([height - m.b, m.t]);

  svg.append("g").attr("class", "grid").attr("transform", `translate(${m.l},0)`)
    .call(d3.axisLeft(y).ticks(compact ? 4 : 5).tickSize(-(width - m.l - m.r)).tickFormat(yFormat));
  const tickEvery = width < 420 ? 4 : width < 640 ? 2 : 1;
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - m.b})`)
    .call(d3.axisBottom(x).tickValues(data.map((d) => d.season).filter((s, i) => i % tickEvery === 0)).tickFormat(d3.format("d")));

  if (limited && data[0].season <= limited) {
    const x1 = x(limited + 0.5);
    svg.append("rect").attr("class", "limited").attr("x", m.l).attr("y", m.t)
      .attr("width", x1 - m.l).attr("height", height - m.t - m.b);
    if (!compact) {
      svg.append("text").attr("class", "limited-label").attr("x", (m.l + x1) / 2).attr("y", height - m.b - 8)
        .attr("text-anchor", "middle").text("~66 teams a season");
    }
  }
  if (band) {
    svg.append("path").datum(data).attr("fill", band.color).attr("opacity", 0.14)
      .attr("d", d3.area().x((d) => x(d.season)).y0((d) => y(d[band.lo])).y1((d) => y(d[band.hi])));
  }
  if (ref) {
    svg.append("line").attr("class", "ref-line").attr("x1", m.l).attr("x2", width - m.r).attr("y1", y(ref.value)).attr("y2", y(ref.value));
    svg.append("text").attr("class", "ref-label").attr("x", width - m.r).attr("y", y(ref.value) - 6).attr("text-anchor", "end").text(ref.label);
  }
  for (const s of series) {
    svg.append("path").datum(data).attr("fill", "none").style("stroke", s.color).attr("stroke-width", 2.5)
      .attr("stroke-dasharray", s.dash ?? null)
      .attr("d", d3.line().x((d) => x(d.season)).y((d) => y(d[s.key])));
    svg.append("g").selectAll("circle").data(data).join("circle")
      .attr("cx", (d) => x(d.season)).attr("cy", (d) => y(d[s.key])).attr("r", compact ? 2.5 : 3.5).style("fill", s.color);
  }

  const rule = svg.append("line").attr("class", "hover-rule").attr("y1", m.t).attr("y2", height - m.b).style("opacity", 0);
  svg.append("rect").attr("x", m.l).attr("y", m.t).attr("width", width - m.l - m.r).attr("height", height - m.t - m.b)
    .attr("fill", "transparent")
    .on("pointermove pointerdown", (event) => {
      const season = Math.round(x.invert(d3.pointer(event)[0]));
      const d = data.find((r) => r.season === season);
      if (!d) return;
      rule.attr("x1", x(season)).attr("x2", x(season)).style("opacity", 1);
      showTip(event, `<div class="t-title">${season} · ${d.teams} teams</div>` +
        series.map((s) => tipRow(s.label, (s.tipFormat ?? yFormat)(d[s.key]))).join(""));
    })
    .on("pointerleave", (event) => { rule.style("opacity", 0); hideTip(event); });
}

// -------------------------------------------------------------- explainer --

const p2Input = document.getElementById("p2");
const p3Input = document.getElementById("p3");
p2Input.value = last.p2;
p3Input.value = last.p3;

// Points per shot against 3-pt accuracy: the three line rises (3 × 3P%), the two
// line is flat (2 × 2P%), and they cross at the break-even 3P% = 2P% ÷ 1.5.
const P3_RANGE = [+p3Input.min, +p3Input.max];
const PPS_RANGE = [0.6, 1.35];
let explainer = null;
function drawExplainerChart(el, width) {
  // Beside the court the chart matches its height; stacked on phones it stays short.
  const height = Math.round(Math.max(220, Math.min(340, width * 0.75)));
  const m = { t: 18, r: 16, b: 40, l: 44 };
  const svg = d3.select(el).html("").append("svg").attr("width", width).attr("height", height);
  const x = d3.scaleLinear().domain(P3_RANGE).range([m.l, width - m.r]);
  const y = d3.scaleLinear().domain(PPS_RANGE).range([height - m.b, m.t]);

  svg.append("g").attr("class", "grid").attr("transform", `translate(${m.l},0)`)
    .call(d3.axisLeft(y).ticks(5).tickSize(-(width - m.l - m.r)).tickFormat(fmt2));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - m.b})`)
    .call(d3.axisBottom(x).ticks(width < 500 ? 5 : 6).tickFormat(fmtPct0));
  svg.append("text").attr("x", (m.l + width - m.r) / 2).attr("y", height - 6).attr("text-anchor", "middle")
    .text("3-point accuracy");
  svg.append("text").attr("x", m.l).attr("y", m.t - 2).attr("dy", "-0.2em").text("Points per shot");

  const gap = svg.append("line").attr("stroke-width", 6).attr("stroke-linecap", "round").style("opacity", 0.35);
  // Dotted neutral line for the value of a three; orange marks the current 3-pt accuracy.
  svg.append("line").style("stroke", "var(--ink)").attr("stroke-width", 3.5)
    .attr("stroke-dasharray", "0.1 7").attr("stroke-linecap", "round")
    .attr("x1", x(P3_RANGE[0])).attr("y1", y(3 * P3_RANGE[0])).attr("x2", x(P3_RANGE[1])).attr("y2", y(3 * P3_RANGE[1]));
  svg.append("text").attr("class", "region-label").style("fill", "var(--ink)")
    .attr("text-anchor", "end").attr("x", x(P3_RANGE[1]) - 2).attr("y", y(3 * P3_RANGE[1]) + 26).text("Per 3-pt shot");
  const two = svg.append("line").style("stroke", "var(--two)").attr("stroke-width", 2.5)
    .attr("x1", x(P3_RANGE[0])).attr("x2", x(P3_RANGE[1]));
  const twoLabel = svg.append("text").attr("class", "region-label").style("fill", "var(--two-ink)").attr("x", m.l + 6);
  const breakRule = svg.append("line").attr("class", "ref-line");
  const breakDot = svg.append("circle").attr("r", 5).style("fill", "var(--surface)").style("stroke", "var(--ink)").attr("stroke-width", 2);
  const breakLabel = svg.append("text").attr("class", "ref-label").attr("text-anchor", "middle");
  const current = svg.append("line").style("stroke", "var(--three)").attr("stroke-width", 2);
  const dot2 = svg.append("circle").attr("r", 5).style("fill", "var(--two)");
  const dot3 = svg.append("circle").attr("r", 5).style("fill", "var(--three)");
  explainer = { x, y, m, height, gap, two, twoLabel, breakRule, breakDot, breakLabel, current, dot2, dot3 };
  updateExplainer();
}

function updateExplainerChart(p2, p3) {
  if (!explainer) return;
  const { x, y, m, height, gap, two, twoLabel, breakRule, breakDot, breakLabel, current, dot2, dot3 } = explainer;
  const pps2 = 2 * p2;
  const even = p2 / BREAK_EVEN;
  two.attr("y1", y(pps2)).attr("y2", y(pps2));
  twoLabel.attr("y", y(pps2) - 8).text("Per 2-pt shot");
  const evenIn = even >= P3_RANGE[0] && even <= P3_RANGE[1];
  breakRule.style("display", evenIn ? null : "none")
    .attr("x1", x(even)).attr("x2", x(even)).attr("y1", y(pps2)).attr("y2", height - m.b);
  breakDot.style("display", evenIn ? null : "none").attr("cx", x(even)).attr("cy", y(pps2));
  breakLabel.style("display", evenIn ? null : "none").attr("x", x(even)).attr("y", y(pps2) - 12)
    .text(`break-even ${fmtPct(even)}`);
  current.attr("x1", x(p3)).attr("x2", x(p3)).attr("y1", m.t).attr("y2", height - m.b);
  gap.attr("x1", x(p3)).attr("x2", x(p3)).attr("y1", y(pps2)).attr("y2", y(3 * p3))
    .style("stroke", 3 * p3 > pps2 ? "var(--three)" : "var(--two)");
  dot2.attr("cx", x(p3)).attr("cy", y(pps2));
  dot3.attr("cx", x(p3)).attr("cy", y(3 * p3));
}

function updateExplainer() {
  const p2 = +p2Input.value;
  const p3 = +p3Input.value;
  const pps2 = 2 * p2;
  const pps3 = 3 * p3;
  d3.select("#p2-out").text(fmtPct(p2));
  d3.select("#p3-out").text(fmtPct(p3));
  const per100 = Math.abs(pps3 - pps2) * 100;
  const ratio = p2 / p3;
  let verdict;
  if (per100 < 1) verdict = "Close to even: the two shots are roughly even in efficiency.";
  else if (pps3 > pps2) verdict = `Threes are better by ${per100.toFixed(0)} points per 100 shots.`;
  else verdict = `Twos are better by ${per100.toFixed(0)} points per 100 shots.`;
  d3.select("#verdict").html(
    `Accuracy ratio ${fmt2(ratio)}. ${verdict} <span style="font-weight:400;color:var(--ink-2)">At this 2-point accuracy, threes break even at ${fmtPct(p2 / BREAK_EVEN)}.</span>`,
  );
  updateExplainerChart(p2, p3);
  updateCourt(p2, p3);
}

// Half court: each zone glows with what one shot from there is worth, and 100
// dots per zone show how many of 100 shots go in. The better zone gets an outline.
// Adapted from Huanyu/docs/main.js.
const courtEl = document.getElementById("court-explainer");
const CV = { w: 500, h: 384, bx: 250, by: 52.5, r: 221.5, c: 216.6 };
CV.yi = CV.by + Math.sqrt(CV.r * CV.r - CV.c * CV.c);
CV.arc = `M${CV.bx - CV.c},0 V${CV.yi} A${CV.r},${CV.r} 0 0 0 ${CV.bx + CV.c},${CV.yi} V0`;
const cv = d3.select(courtEl).append("svg").attr("viewBox", `0 0 ${CV.w} ${CV.h}`).attr("class", "court-view")
  .attr("role", "img").attr("aria-label", "Half court showing points per shot and makes out of 100 for twos and threes at the slider values");
const cvThree = cv.append("rect").attr("class", "cv-three").attr("width", CV.w).attr("height", CV.h).attr("rx", 8);
const cvTwo = cv.append("path").attr("class", "cv-two").attr("d", `${CV.arc} Z`);
const cvThreeRing = cv.append("rect").attr("class", "cv-ring three").attr("x", 2).attr("y", 2).attr("width", CV.w - 4).attr("height", CV.h - 4).attr("rx", 7);
const cvTwoRing = cv.append("path").attr("class", "cv-ring two").attr("d", `${CV.arc} Z`);
cv.append("path").attr("class", "cv-line").attr("d", CV.arc);
cv.append("rect").attr("class", "cv-line").attr("x", 190).attr("y", 0).attr("width", 120).attr("height", 190);
cv.append("path").attr("class", "cv-line").attr("d", "M190,190 A60,60 0 0 0 310,190");
cv.append("line").attr("class", "cv-line").attr("x1", 220).attr("x2", 280).attr("y1", 40).attr("y2", 40);
cv.append("circle").attr("class", "cv-line").attr("cx", CV.bx).attr("cy", CV.by).attr("r", 7.5);
const dotGrid = (n, cols, x0, y0, step) => d3.range(n).map((i) => ({ x: x0 + (i % cols) * step, y: y0 + Math.floor(i / cols) * step }));
const twoDots = cv.append("g").selectAll("circle").data(dotGrid(100, 10, CV.bx - 49.5, 96, 11)).join("circle")
  .attr("class", "cv-dot two").attr("cx", (d) => d.x).attr("cy", (d) => d.y).attr("r", 3.6);
const threeDots = cv.append("g").selectAll("circle").data(dotGrid(100, 20, CV.bx - 104.5, 306, 11)).join("circle")
  .attr("class", "cv-dot three").attr("cx", (d) => d.x).attr("cy", (d) => d.y).attr("r", 3.6);
const cvText = (x, y, cls) => cv.append("text").attr("class", cls).attr("x", x).attr("y", y).attr("text-anchor", "middle");
const cvPps2 = cvText(112, 146, "cv-num");
cvText(112, 166, "cv-cap").text("points per 2-pt shot");
const cvIn2 = cvText(388, 140, "cv-in");
cvText(388, 158, "cv-cap").text("twos go in");
const cvBest2 = cvText(112, 188, "cv-best").text("★ better shot");
const cvPps3 = cvText(72, 336, "cv-num small");
cvText(72, 354, "cv-cap").text("points per 3-pt shot");
const cvIn3 = cvText(428, 330, "cv-in");
cvText(428, 348, "cv-cap").text("threes go in");
const cvBest3 = cvText(72, 374, "cv-best").text("★ better shot");
const courtGlow = d3.scaleLinear().domain([0.6, 1.35]).range([0.1, 0.92]).clamp(true);
function updateCourt(p2, p3) {
  const pps2 = 2 * p2;
  const pps3 = 3 * p3;
  const even = Math.abs(pps3 - pps2) * 100 < 1;
  cvTwo.style("fill-opacity", courtGlow(pps2));
  cvThree.style("fill-opacity", courtGlow(pps3));
  cvTwoRing.classed("on", !even && pps2 > pps3);
  cvThreeRing.classed("on", !even && pps3 > pps2);
  cvBest2.style("opacity", even || pps2 > pps3 ? 1 : 0).text(even ? "≈ about even" : "★ better shot");
  cvBest3.style("opacity", even || pps3 > pps2 ? 1 : 0).text(even ? "≈ about even" : "★ better shot");
  twoDots.classed("on", (d, i) => i < Math.round(p2 * 100));
  threeDots.classed("on", (d, i) => i < Math.round(p3 * 100));
  cvPps2.text(fmt2(pps2));
  cvPps3.text(fmt2(pps3));
  cvIn2.text(`${Math.round(p2 * 100)} of 100`);
  cvIn3.text(`${Math.round(p3 * 100)} of 100`);
}

// Presets glide the sliders to a real team's numbers.
const PURDUE_ID = 2509;
const lastTeams = teams.filter((d) => d.season === last.season);
const purdueNow = lastTeams.find((d) => d.id === PURDUE_ID);
const topNow = lastTeams.filter((d) => d.top10);
const presets = [
  { label: `Division I, ${league[0].season}`, p2: league[0].p2, p3: league[0].p3 },
  { label: `Division I, ${last.season}`, p2: last.p2, p3: last.p3 },
  purdueNow && { label: `Purdue, ${last.season}`, p2: purdueNow.p2, p3: purdueNow.p3 },
  topNow.length && { label: `Top 10 teams, ${last.season}`, p2: d3.mean(topNow, (d) => d.p2), p3: d3.mean(topNow, (d) => d.p3) },
].filter(Boolean);
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
function glideTo(p2, p3) {
  const a2 = +p2Input.value;
  const a3 = +p3Input.value;
  d3.select(courtEl).interrupt().transition().duration(reduceMotion ? 0 : 900).ease(d3.easeCubicInOut)
    .tween("glide", () => (t) => {
      p2Input.value = a2 + (p2 - a2) * t;
      p3Input.value = a3 + (p3 - a3) * t;
      updateExplainer();
    });
}
d3.select("#presets").selectAll("button").data(presets).join("button").attr("type", "button")
  .text((d) => d.label).on("click", (event, d) => glideTo(d.p2, d.p3));
p2Input.addEventListener("input", updateExplainer);
p3Input.addEventListener("input", updateExplainer);
updateExplainer();
responsive("#explainer-chart", drawExplainerChart);

// ----------------------------------------------------------- convergence --

// The long-run section uses every team with 20+ games in each season since 2014.
responsive("#ratio-chart", (el, w) => lineChart(el, w, {
  data: league2014,
  limited: 2016,
  series: [
    { key: "ratio", label: "All teams", color: "var(--league)" },
    { key: "top10_ratio", label: "Top 10", color: "var(--top)", dash: "6 4" },
  ],
  band: { lo: "q1_ratio", hi: "q3_ratio", color: "var(--league)" },
  ref: { value: BREAK_EVEN, label: "1.5 = break-even" },
  yFormat: fmt2,
}));
responsive("#pps-chart", (el, w) => lineChart(el, w, {
  data: league2014,
  limited: 2016,
  series: [
    { key: "pps2", label: "Per 2-pt shot", color: "var(--two)" },
    { key: "pps3", label: "Per 3-pt shot", color: "var(--three)" },
  ],
  height: 240,
  yFormat: fmt2,
}));

// ------------------------------------------------------------- mechanism --

responsive("#share-chart", (el, w) => lineChart(el, w, {
  data: league2014,
  limited: 2016,
  series: [{ key: "share3", label: "Threes", color: "var(--three)" }], yFormat: fmtPct0, height: 200, compact: true,
}));
responsive("#p3-chart", (el, w) => lineChart(el, w, {
  data: league2014,
  limited: 2016,
  series: [{ key: "p3", label: "3-pt accuracy", color: "var(--three)" }], yFormat: d3.format(".1~%"), height: 200, compact: true,
  tipFormat: fmtPct,
}));
responsive("#p2-chart", (el, w) => lineChart(el, w, {
  data: league2014,
  limited: 2016,
  series: [{ key: "p2", label: "2-pt accuracy", color: "var(--two)" }], yFormat: d3.format(".1~%"), height: 200, compact: true,
}));

// ------------------------------------------------------------------- wins --

// One dot per team-season, in rows by accuracy ratio, placed by win rate; each
// row's average is marked. Adapted from Huanyu/docs/main.js.
const BAND_LABELS = ["< 1.3", "1.3–1.4", "1.4–1.5", "1.5–1.6", "1.6–1.7", "> 1.7"];
const bandIndex = (r) => (r < 1.3 ? 0 : r < 1.4 ? 1 : r < 1.5 ? 2 : r < 1.6 ? 3 : r < 1.7 ? 4 : 5);
const stripData = teams.map((d) => ({ ...d, ratio: d.p2 / d.p3, band: bandIndex(d.p2 / d.p3) }));
const stripMeans = d3.rollup(stripData, (v) => ({ win: d3.mean(v, (d) => d.win_pct), n: v.length }), (d) => d.band);
// Stable vertical jitter per team-season, so dots don't jump on redraw.
const jitter = (d) => { const h = Math.sin(d.id * 12.9898 + d.season * 78.233) * 43758.5453; return h - Math.floor(h); };
let stripRevealed = false;
function drawStrip(el, width) {
  const narrow = width < 560;
  const m = { t: 30, r: 64, b: 34, l: narrow ? 62 : 176 };
  const rowH = narrow ? 44 : 54;
  const height = m.t + 6 * rowH + m.b;
  const svg = d3.select(el).html("").append("svg").attr("width", width).attr("height", height);
  const x = d3.scaleLinear().domain([0, 1]).range([m.l, width - m.r]);
  const rowTop = (b) => m.t + (5 - b) * rowH; // highest ratio on top
  svg.append("rect").attr("class", "strip-focus").attr("x", m.l - 8).attr("y", rowTop(3) + 2)
    .attr("width", width - m.l - m.r + 16).attr("height", 2 * rowH - 4).attr("rx", 8);
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - m.b})`)
    .call(d3.axisBottom(x).tickValues([0, 0.25, 0.5, 0.75, 1]).tickFormat(fmtPct0));
  svg.append("text").attr("x", (m.l + width - m.r) / 2).attr("y", height - 2).attr("text-anchor", "middle").text("Season win rate");
  svg.append("line").attr("class", "ref-line").attr("x1", x(0.5)).attr("x2", x(0.5)).attr("y1", m.t - 6).attr("y2", height - m.b);
  svg.append("text").attr("class", "ref-label").attr("x", width - m.r + 8).attr("y", m.t - 12).text("avg.");
  BAND_LABELS.forEach((label, b) => {
    const t = svg.append("text").attr("x", m.l - 16).attr("y", rowTop(b) + rowH / 2).attr("dy", "0.35em").attr("text-anchor", "end");
    t.append("tspan").style("font-weight", 600).text(narrow ? label : `Ratio ${label}`);
    if (!narrow) t.append("tspan").attr("class", "strip-n").text(`  ${stripMeans.get(b)?.n ?? 0} teams`);
  });
  // Break-even line between the 1.4–1.5 and 1.5–1.6 rows.
  const by = rowTop(2);
  svg.append("line").attr("class", "ref-line").attr("x1", narrow ? 0 : 8).attr("x2", width - m.r).attr("y1", by).attr("y2", by);

  const dots = svg.append("g").selectAll("circle").data(stripData).join("circle")
    .attr("class", (d) => `strip-dot ${d.band >= 3 ? "two" : "three"}`).attr("r", narrow ? 1.8 : 2.4)
    .attr("cx", (d) => x(d.win_pct)).attr("cy", (d) => rowTop(d.band) + 8 + jitter(d) * (rowH - 16))
    .on("pointermove pointerdown", (event, d) => showTip(event,
      `<div class="t-title">${d.name} · ${d.season}</div>` +
      tipRow("Accuracy ratio", fmt2(d.ratio)) + tipRow("Win %", `${fmtPct0(d.win_pct)} (${d.games} g)`)))
    .on("pointerleave", hideTip);
  const means = svg.append("g").selectAll("g").data([...stripMeans]).join("g");
  means.append("line").attr("class", "strip-mean").attr("x1", ([, v]) => x(v.win)).attr("x2", ([, v]) => x(v.win))
    .attr("y1", ([b]) => rowTop(b) + 5).attr("y2", ([b]) => rowTop(b) + rowH - 5);
  means.append("text").attr("class", "strip-mean-label").attr("x", width - m.r + 8)
    .attr("y", ([b]) => rowTop(b) + rowH / 2).attr("dy", "0.35em").text(([, v]) => fmtPct0(v.win));

  // The first time the chart scrolls into view, the dots spread out from 50%.
  if (!reduceMotion && !stripRevealed) {
    dots.attr("cx", x(0.5)).style("opacity", 0);
    means.style("opacity", 0);
    const io = new IntersectionObserver((entries) => {
      if (!entries[0].isIntersecting) return;
      io.disconnect();
      stripRevealed = true;
      dots.transition().delay((d) => jitter(d) * 500).duration(900).ease(d3.easeCubicOut)
        .attr("cx", (d) => x(d.win_pct)).style("opacity", null);
      means.transition().delay(1100).duration(500).style("opacity", 1);
    }, { threshold: 0.3 });
    io.observe(el);
  }
}
responsive("#wins-strip", drawStrip);
d3.select("#strip-caption").text(
  `Each dot is one team's season, ${teams[0] ? d3.min(teams, (d) => d.season) : ""}–${last.season} ` +
  `(${d3.format(",")(stripData.length)} team-seasons). Gold dots got more from threes, gray from twos. ` +
  "The dark mark is each row's average win rate; the shaded rows are the two closest to 1.5.");

// -------------------------------------------------------------- shot map --

// 2025-26 half court: one square per square foot, sized by attempts and colored by
// zone, so rim, short-range and mid-range twos read apart. Design after the shot map
// in xkyang/NCAA-V2. Loaded separately so a failure leaves the other charts alone.
const SM_ZONES = [
  { id: "rim", name: "At the rim", range: "within 4 ft", points: 2 },
  { id: "short", name: "Short range", range: "4–10 ft", points: 2 },
  { id: "mid", name: "Mid-range", range: "beyond 10 ft", points: 2 },
  { id: "three", name: "Threes", range: "beyond the arc", points: 3 },
];
function drawShotMap(data) {
  const zones = SM_ZONES.map((z) => {
    const { attempts, makes } = data.zones[z.id];
    return { ...z, attempts, acc: makes / attempts, pps: (z.points * makes) / attempts };
  });
  const byId = new Map(zones.map((z) => [z.id, z]));
  const total = d3.sum(zones, (z) => z.attempts);
  // The three kinds of two pooled together: the average two the 1.5 rule works with.
  const twoZones = zones.filter((z) => z.points === 2);
  const twoAttempts = d3.sum(twoZones, (z) => z.attempts);
  const twoMakes = d3.sum(twoZones, (z) => data.zones[z.id].makes);
  const allTwos = {
    id: "twos", name: "All twos", range: "all three zones", points: 2, members: twoZones.map((z) => z.id),
    attempts: twoAttempts, acc: twoMakes / twoAttempts, pps: (2 * twoMakes) / twoAttempts,
  };
  for (const z of zones) z.members = [z.id];
  const listed = [...twoZones, allTwos, byId.get("three")];

  // 10 px per foot, hoop at (0, 0), baseline 5.25 ft behind it, drawn out to 30 ft.
  const FT = 10;
  const BASE = -5.25;
  const X = (ft) => (ft + 25) * FT;
  const Y = (ft) => (ft - BASE) * FT;
  const W = 50 * FT;
  const H = Y(30);
  const courtEl = d3.select("#sm-court").attr("role", "img")
    .attr("aria-label", `Shot map of 2025–26. Points per shot: ${[...zones, allTwos].map((z) => `${z.name.toLowerCase()} ${fmt2(z.pps)}`).join(", ")}.`);
  // Flat map first; it stays if the 3D version below cannot start.
  const svg = courtEl.append("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("aria-hidden", "true");

  const cells = data.cells.map(([x, y, zone, n, makes]) => ({ x: x - 25, y: y - 0.25, zone: byId.get(zone), n, makes }))
    .filter((c) => c.y <= 30);
  const full = d3.quantile(cells.map((c) => c.n).sort(d3.ascending), 0.96);
  const side = (c) => FT * 0.94 * Math.max(0.16, Math.min(1, Math.sqrt(c.n / full)));
  const squares = svg.append("g").selectAll("rect").data(cells).join("rect")
    .attr("class", (c) => `sm-cell ${c.zone.id}`)
    .attr("x", (c) => X(c.x) - side(c) / 2).attr("y", (c) => Y(c.y) - side(c) / 2)
    .attr("width", side).attr("height", side)
    .on("pointermove pointerdown", (event, c) => showTip(event,
      `<div class="t-title">${c.zone.name}, ${Math.round(Math.hypot(c.x, c.y))} ft out</div>` +
      tipRow("Attempts", d3.format(",")(c.n)) + tipRow("Go in", fmtPct0(c.makes / c.n))))
    .on("pointerleave", hideTip);

  const R3 = 22.146;
  const C3 = 21.656;
  const corner = Math.sqrt(R3 * R3 - C3 * C3);
  svg.append("g").selectAll("path").data([
    `M${X(-6)},0V${Y(BASE + 19)}H${X(6)}V0`,
    `M${X(-6)},${Y(BASE + 19)}A${6 * FT},${6 * FT} 0 0 0 ${X(6)},${Y(BASE + 19)}`,
    `M${X(-C3)},0V${Y(corner)}A${R3 * FT},${R3 * FT} 0 0 0 ${X(C3)},${Y(corner)}V0`,
  ]).join("path").attr("class", "sm-line").attr("d", (d) => d);
  svg.append("circle").attr("class", "sm-line").attr("cx", X(0)).attr("cy", Y(0)).attr("r", 0.75 * FT);
  for (const r of [4, 10]) {
    svg.append("circle").attr("class", "sm-ring").attr("cx", X(0)).attr("cy", Y(0)).attr("r", r * FT);
    svg.append("text").attr("class", "sm-ring-label").attr("x", X(0)).attr("y", Y(r) + 5).attr("text-anchor", "middle").text(`${r} ft`);
  }

  // Zone rows double as buttons: hover or focus previews a zone, a click keeps it lit.
  let pinned = null;
  let preview = null;
  let map3d = null;
  const highlight = () => {
    const on = listed.find((z) => z.id === (preview ?? pinned));
    const lit = new Set(on?.members ?? []);
    squares.classed("dim", (c) => on && !lit.has(c.zone.id));
    map3d?.highlight(on ? lit : null);
    rows.classed("dim", (z) => on && z !== on && !(z.members.length === 1 && lit.has(z.id)))
      .attr("aria-pressed", (z) => String(z.id === pinned));
  };
  const best = d3.max(listed, (z) => z.pps);
  const rows = d3.select("#sm-zones").selectAll("button").data(listed).join("button")
    .attr("type", "button").attr("class", (z) => `sm-zone ${z.id}`).attr("aria-pressed", "false")
    .html((z) => `<span class="sm-name">${z.name}<small>${z.range}</small></span>` +
      `<span class="sm-pps">${fmt2(z.pps)}</span>` +
      `<span class="sm-bar"><i style="width:${(z.pps / best) * 100}%"></i></span>` +
      `<span class="sm-meta">${fmtPct0(z.acc)} go in, ${fmtPct0(z.attempts / total)} of all shots</span>`)
    .on("pointerenter", (event, z) => { if (event.pointerType === "mouse") { preview = z.id; highlight(); } })
    .on("pointerleave", () => { preview = null; highlight(); })
    .on("focus", (event, z) => { if (event.target.matches(":focus-visible")) { preview = z.id; highlight(); } })
    .on("blur", () => { preview = null; highlight(); })
    .on("click", (event, z) => { pinned = pinned === z.id ? null : z.id; preview = null; highlight(); });
  d3.select("#sm-zones").insert("p", ":first-child").attr("class", "sm-head").text("Points per shot");

  const caption = (how) => d3.select("#sm-caption").text(
    `${d3.format(",")(total)} shots from 2025–26, the only season with a location for almost every shot. ` +
    `${how} Select a zone to pick it out on the map.`,
  );
  const drag = window.matchMedia("(pointer: coarse)").matches ? "" : " Drag to turn the court.";
  const metricCaption = {
    attempts: "Each bar is one square foot of the court, and its height is the number of attempts from there, to scale.",
    accuracy: "Bar height is the share of shots from that spot that went in, from 0%. Spots with fewer than 100 attempts take the rate of their 2×2 ft area; where that area also has fewer than 100, they are flat and gray.",
    pps: "Bar height is points per shot from that spot (accuracy × 2 or 3), from 0. Spots with fewer than 100 attempts take the rate of their 2×2 ft area; where that area also has fewer than 100, they are flat and gray.",
  };
  caption("Each square is one square foot of the court; bigger squares mean more attempts.");

  // 3D bars: height is attempts, to scale. Same colors as the flat map.
  const zoneColors = { rim: "#ffffff", short: "#a9a49e", mid: "#6f6b67", three: "#cfb991" };
  import("./shot-map-3d.js")
    .then((mod) => {
      map3d = mod.mountShotMap3D(courtEl.node(), cells, zoneColors, (c, event) => {
        if (!c) return hideTip(event);
        showTip(event, `<div class="t-title">${c.zone.name}, ${Math.round(Math.hypot(c.x, c.y))} ft out</div>` +
          tipRow("Attempts", d3.format(",")(c.n)) + tipRow("Go in", fmtPct0(c.makes / c.n)) +
          (c.rate?.pooled ? tipRow("Go in, 2×2 ft area", `${fmtPct0(c.rate.makes / c.rate.n)} of ${d3.format(",")(c.rate.n)}`) : ""));
      });
      svg.style("display", "none");
      courtEl.classed("is-3d", true);
      caption(metricCaption.attempts + drag);
      // Bar height switch: attempts, accuracy or points per shot.
      const metricButtons = d3.selectAll("#sm-metric button").on("click", function () {
        const next = this.dataset.metric;
        metricButtons.attr("aria-pressed", function () { return String(this.dataset.metric === next); });
        map3d.setMetric(next);
        caption(metricCaption[next] + drag);
      });
      d3.select("#sm-metric").attr("hidden", null);
      highlight();
    })
    .catch((err) => console.warn("3D shot map unavailable; showing the flat map.", err));
}
d3.json("data/shot_map_2026.json").then(drawShotMap).catch((err) => {
  console.error(err);
  d3.select(".shot-map").remove();
  d3.select("#sm-caption").text("The shot map could not be loaded. Reload the page to try again.");
});

// --------------------------------------------------------------- scatter --

const seasons = league.map((d) => d.season);
const seasonInput = document.getElementById("season");
seasonInput.min = seasons[0];
seasonInput.max = last.season;
seasonInput.step = 1;
seasonInput.value = last.season;
const state = { season: last.season, query: "", rings: true };

d3.select("#team-names").selectAll("option")
  .data(Array.from(new Set(teams.map((d) => d.name))).sort())
  .join("option").attr("value", (d) => d);

const pad = (lo, hi, f = 0.04) => [lo - (hi - lo) * f, hi + (hi - lo) * f];
const xDomain = pad(d3.quantile(teams, 0.002, (d) => d.p3), d3.quantile(teams, 0.998, (d) => d.p3));
const yDomain = pad(d3.quantile(teams, 0.002, (d) => d.p2), d3.quantile(teams, 0.998, (d) => d.p2));
let sx;
let sy;
let scatterSvg;

function drawScatter(el, width) {
  const height = Math.max(360, Math.min(560, width * 0.62));
  const m = { t: 16, r: 16, b: 44, l: 52 };
  scatterSvg = d3.select(el).html("").append("svg").attr("width", width).attr("height", height);
  sx = d3.scaleLinear().domain(xDomain).range([m.l, width - m.r]).clamp(true);
  sy = d3.scaleLinear().domain(yDomain).range([height - m.b, m.t]).clamp(true);
  const svg = scatterSvg;

  // Regions split by the break-even line: 2-pt accuracy = 1.5 × 3-pt accuracy.
  const [x0, x1] = xDomain;
  const [y0, y1] = yDomain;
  const linePts = [[x0, BREAK_EVEN * x0], [x1, BREAK_EVEN * x1]];
  const poly = (pts) => pts.map(([a, b]) => [sx(a), sy(Math.max(y0, Math.min(y1, b)))]);
  svg.append("path").attr("class", "region-two").attr("d", d3.line()(poly([...linePts, [x1, y1], [x0, y1]])));
  svg.append("path").attr("class", "region-three").attr("d", d3.line()(poly([...linePts, [x1, y0], [x0, y0]])));

  svg.append("text").attr("class", "year-label").attr("x", width - m.r - 8).attr("y", height - m.b - 12).attr("text-anchor", "end");

  svg.append("g").attr("class", "grid").attr("transform", `translate(${m.l},0)`)
    .call(d3.axisLeft(sy).ticks(6).tickSize(-(width - m.l - m.r)).tickFormat(fmtPct0));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - m.b})`)
    .call(d3.axisBottom(sx).ticks(width < 500 ? 5 : 8).tickFormat(fmtPct0));
  svg.append("text").attr("x", (m.l + width - m.r) / 2).attr("y", height - 6).attr("text-anchor", "middle").text("3-point accuracy (how often threes go in)");
  svg.append("text").attr("x", m.l).attr("y", m.t - 4).text("2-point accuracy");

  svg.append("line").attr("class", "ref-line")
    .attr("x1", sx(x0)).attr("y1", sy(BREAK_EVEN * x0)).attr("x2", sx(x1)).attr("y2", sy(BREAK_EVEN * x1));
  svg.append("text").attr("class", "region-label").style("fill", "var(--two-ink)")
    .attr("x", m.l + 10).attr("y", m.t + 16).text("Twos returned more per shot");
  svg.append("text").attr("class", "region-label").style("fill", "var(--three-ink)")
    .attr("x", width - m.r - 10).attr("y", width < 500 ? height - m.b - 10 : height - m.b - 96).attr("text-anchor", "end").text("Threes returned more per shot");

  svg.append("g").attr("class", "trail-layer");
  svg.append("g").attr("class", "dots");
  svg.append("path").attr("class", "league-mark");
  // Direct label so the diamond reads as the average without the caption.
  svg.append("text").attr("class", "league-label").attr("dx", 14).attr("dy", "0.35em").text("Average of all teams");
  updateScatter(false);
}

function updateScatter(animate = true) {
  if (!scatterSvg) return;
  const svg = scatterSvg;
  const data = teamsBySeason.get(state.season) ?? [];
  const q = state.query.trim().toLowerCase();
  const isMatch = (d) => q && d.name.toLowerCase().includes(q);
  const anyMatch = q && data.some(isMatch);
  const t = svg.transition().duration(animate ? 700 : 0).ease(d3.easeCubicInOut);

  svg.select(".year-label").text(state.season);
  svg.select(".dots").selectAll("circle")
    .data(data, (d) => d.id)
    .join(
      (enter) => enter.append("circle").attr("r", 0).attr("cx", (d) => sx(d.p3)).attr("cy", (d) => sy(d.p2)),
      (update) => update,
      (exit) => exit.transition(t).attr("r", 0).remove(),
    )
    .attr("class", (d) => `dot${state.rings && d.top10 ? " top" : ""}${isMatch(d) ? " match" : anyMatch ? " dim" : ""}`)
    .on("pointermove pointerdown", (event, d) => showTip(event,
      `<div class="t-title">${d.name}${d.top10 ? " ★" : ""}</div>` +
      tipRow("Season", d.season) +
      tipRow("2-pt accuracy", fmtPct(d.p2), "two") +
      tipRow("3-pt accuracy", fmtPct(d.p3), "three") +
      tipRow("Accuracy ratio", fmt2(d.p2 / d.p3)) +
      tipRow("Threes share", fmtPct0(d.share3)) +
      tipRow("Win %", `${fmtPct0(d.win_pct)} (${d.games} g)`)))
    .on("pointerleave", hideTip)
    .transition(t)
    .attr("cx", (d) => sx(d.p3)).attr("cy", (d) => sy(d.p2))
    .attr("r", (d) => (isMatch(d) ? 6.5 : state.rings && d.top10 ? 6 : 4.5));
  svg.select(".dots").selectAll("circle.top").raise();
  svg.select(".dots").selectAll("circle.match").raise();

  // The diamond is the mean of every team shown this season.
  const avg = { p2: d3.mean(data, (d) => d.p2), p3: d3.mean(data, (d) => d.p3) };
  const sym = d3.symbol(d3.symbolDiamond, 180);
  svg.select(".league-mark").transition(t).attr("transform", `translate(${sx(avg.p3)},${sy(avg.p2)})`).attr("d", sym());
  svg.select(".league-label").raise().transition(t).attr("transform", `translate(${sx(avg.p3)},${sy(avg.p2)})`);

  // Trail across all seasons when the search matches exactly one team.
  const matchedIds = new Set(teams.filter(isMatch).map((d) => d.id));
  const trail = matchedIds.size === 1 ? teamsById.get([...matchedIds][0]) : [];
  const layer = svg.select(".trail-layer");
  layer.selectAll("path").data(trail.length > 1 ? [trail] : []).join("path").attr("class", "trail")
    .attr("d", d3.line().x((d) => sx(d.p3)).y((d) => sy(d.p2)));
  layer.selectAll("text").data(trail).join("text").attr("class", "trail-label")
    .attr("x", (d) => sx(d.p3) + 6).attr("y", (d) => sy(d.p2) - 6)
    .text((d) => `'${String(d.season).slice(2)}`);

  const below = data.filter((d) => d.p2 / d.p3 < BREAK_EVEN).length;
  d3.select("#season-out").text(state.season);
  d3.select("#scatter-caption").html(
    `${state.season}: <b>${data.length}</b> teams, <b>${fmtPct0(below / data.length)}</b> below the line, so their threes returned more per attempt on average. ` +
    `<span style="color:var(--league)">◆</span> marks the average of all ${data.length} teams (accuracy ratio ${fmt2(avg.p2 / avg.p3)}).`,
  );
}

responsive("#scatter", drawScatter);

let timer = null;
const playBtn = document.getElementById("play");
function stop() {
  clearInterval(timer);
  timer = null;
  playBtn.textContent = "▶ Play";
}
playBtn.addEventListener("click", () => {
  if (timer) return stop();
  if (state.season >= last.season) state.season = seasons[0] - 1;
  playBtn.textContent = "❚❚ Pause";
  const step = () => {
    state.season += 1;
    seasonInput.value = state.season;
    updateScatter();
    if (state.season >= last.season) stop();
  };
  step();
  timer = setInterval(step, 1100);
});
seasonInput.addEventListener("input", () => {
  stop();
  state.season = +seasonInput.value;
  updateScatter();
});
document.getElementById("team-search").addEventListener("input", (e) => {
  state.query = e.target.value;
  updateScatter(false);
});
document.getElementById("top10").addEventListener("change", (e) => {
  state.rings = e.target.checked;
  updateScatter(false);
});

// ---------------------------------------------------------- accessibility --

// Each chart is drawn as SVG; give screen readers a one-sentence summary of what it shows.
const first = league[0];
const long0 = league2014[0];
const longN = league2014.at(-1);
const chartSummaries = {
  "share-chart": `Share of shots that are threes, ${long0.season} to ${longN.season}: rose from ${fmtPct(long0.share3)} to ${fmtPct(longN.share3)}.`,
  "p3-chart": `3-point accuracy, ${long0.season} to ${longN.season}: fell from ${fmtPct(long0.p3)} to ${fmtPct(longN.p3)}.`,
  "p2-chart": `2-point accuracy, ${long0.season} to ${longN.season}: went from ${fmtPct(long0.p2)} to ${fmtPct(longN.p2)}.`,
  "explainer-chart": "Points per shot against 3-point accuracy. The flat 2-point line and the rising 3-point line cross at the break-even 3-point accuracy, which equals 2-point accuracy divided by 1.5.",
  "wins-strip": `Win rate of every team-season from ${first.season} to ${last.season}, in rows by accuracy ratio. Average win rate by row: ${BAND_LABELS.map((l, i) => `${l} ${fmtPct0(stripMeans.get(i)?.win ?? 0)}`).join(", ")}.`,
  "ratio-chart": `Accuracy ratio of all teams each season, ${long0.season} to ${longN.season}: rose from ${fmt2(long0.ratio)} to ${fmt2(longN.ratio)}. The top 10 reached ${fmt2(longN.top10_ratio)}.`,
  "pps-chart": `Points per shot for all teams each season, ${long0.season} to ${longN.season}: 2-point attempts went from ${fmt2(long0.pps2)} to ${fmt2(longN.pps2)}, 3-point attempts from ${fmt2(long0.pps3)} to ${fmt2(longN.pps3)}.`,
  scatter: "Scatter plot of every team's 2-point and 3-point accuracy for the selected season, with the 1.5 break-even line. The summary below the chart updates with the season.",
};
for (const [id, label] of Object.entries(chartSummaries)) {
  d3.select(`#${id}`).attr("role", "img").attr("aria-label", label);
}
d3.select("#verdict").attr("aria-live", "polite");
d3.select("#scatter-caption").attr("aria-live", "polite");

// ------------------------------------------------------------------- hero --

// Every made shot of 2025-26 flying to the basket, with that season's 2-point and
// 3-point points per shot pinned to the floor. If WebGL, three.js or the shot data
// is unavailable, the flat court drawing simply stays.
const heroEl = document.querySelector(".hero");
import("./hero-shots.js")
  .then((m) => m.mountHeroShots(heroEl.querySelector(".hero-stage"), "data/made_shots_2026.json", "data/shot_map_2026.json"))
  .then(() => heroEl.classList.add("has-shots"))
  .catch(() => {});
