/* Wukong Algo — renders the live design from data.json (built by build.js).
   Data contract: { generated, portfolio:{stats,equity}, strategies:[{...,trades}] } */
(function () {
  "use strict";

  var GREEN = "#34D399", RED = "#F87171";
  var PERF_VIEWS = [], PERF_ACTIVE = 0; // performance-section view switcher
  var TRADE_PAGE = 10, TRADE_PAGE_IDX = 0; // recent-trades table: rows per page + current page index
  var CAL_Y = null, CAL_M = null; // calendar: selected year + month (null = the view's latest)

  function abs(n) { return Math.abs(n); }
  function money0(n) { return "$" + Math.round(abs(n)).toLocaleString("en-US"); }
  function money2(n) { return "$" + abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function signMoney0(n) { return (n < 0 ? "-" : "+") + money0(n); }
  function signMoney2(n) { return (n < 0 ? "-" : "+") + money2(n); }
  function price(n) { return Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function pts(n) { return (n < 0 ? "-" : "+") + abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

  function pf(s) {
    if (s.profitFactor === null || s.profitFactor === undefined) return s.grossProfit > 0 ? "∞" : "—";
    return s.profitFactor.toFixed(2);
  }
  // The live record runs first fill -> NOW, so daysLive / monthsLive / profitPerMonth change every hour
  // with no new fill. data.json is only republished when the data really changes, so re-derive them here
  // at view time from firstFillAt (and clockEndAt, the fixed end of a paused book). Same formulas as
  // computeStats in build.js: 30.44-day months, divisor floored at 1 month so month one reads as net P&L.
  var MS_PER_DAY = 86400000, MS_PER_MONTH = 30.44 * MS_PER_DAY;
  function round2(n) { return Math.round(n * 100) / 100; }
  function liveClock(s) {
    if (!s || !s.trades || typeof s.firstFillAt !== "number") return; // older data.json: keep build values
    var end = typeof s.clockEndAt === "number" ? s.clockEndAt : Date.now();
    var ms = Math.max(0, end - s.firstFillAt);
    var months = ms / MS_PER_MONTH;
    s.daysLive = Math.floor(ms / MS_PER_DAY);
    s.monthsLive = round2(months);
    s.profitPerMonth = round2(s.totalPnl / Math.max(1, months));
  }
  // Profit/month over the live record. The divisor is floored at 1 month,
  // so inside month one this equals net P&L instead of extrapolating a rate.
  function perMonth(s) {
    if (!s.trades) return "—";
    return signMoney0(s.profitPerMonth);
  }
  // Inside month one the floored divisor makes this equal net P&L, which the
  // hero also headlines — the note says why the two numbers match.
  function perMonthNote(s, short) {
    if (!s.trades) return "";
    if (s.monthsLive < 1) return "net so far · " + s.daysLive + (short ? "d live" : " days live");
    return "since " + (s.firstDate || "");
  }
  function axisFmt(v) {
    var a = abs(v);
    if (a >= 1000) return "$" + (v / 1000).toFixed(a >= 10000 ? 0 : 1) + "k";
    return "$" + Math.round(v);
  }
  function relTime(iso) {
    var s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 90) return "just now";
    var m = Math.round(s / 60); if (m < 60) return m + " min ago";
    var h = Math.round(m / 60); if (h < 24) return h + "h ago";
    return Math.round(h / 24) + "d ago";
  }

  function set(id, text, color) {
    var el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    if (color) el.style.color = color;
  }

  // Build an SVG polyline path from equity cum values, mapped into a box.
  function linePath(cums, x0, x1, yTop, yBottom) {
    if (cums.length < 2) cums = cums.length ? [0, cums[0]] : [0, 0];
    var vmin = Math.min.apply(null, [0].concat(cums));
    var vmax = Math.max.apply(null, [0].concat(cums));
    var span = (vmax - vmin) || 1;
    var n = cums.length;
    var X = function (i) { return x0 + (n === 1 ? 0 : i / (n - 1)) * (x1 - x0); };
    var Y = function (v) { return yBottom - ((v - vmin) / span) * (yBottom - yTop); };
    var d = cums.map(function (v, i) { return (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(v).toFixed(1); }).join(" ");
    return { d: d, vmin: vmin, vmax: vmax, span: span, lastX: X(n - 1), lastY: Y(cums[n - 1]) };
  }

  function monthLabels(equity) {
    var dated = equity.filter(function (p) { return p.date; });
    var months = dated.map(function (p) { return String(p.date).split(" ")[1] || ""; });
    var dedup = months.filter(function (m, i) { return i === 0 || m !== months[i - 1]; });
    if (dedup.length > 6) {
      var out = [];
      for (var k = 0; k < 6; k++) out.push(dedup[Math.round(k * (dedup.length - 1) / 5)]);
      dedup = out;
    }
    return dedup;
  }

  function tradeRow(t, symbol, strategy) {
    var sideWord = t.side.charAt(0).toUpperCase() + t.side.slice(1).toLowerCase();
    var sideColor = /^s/i.test(t.side) ? RED : GREEN; // Short red, Long green
    var dt = String(t.date).split(" "); // "23 Jun 2026"
    var when = (dt[1] || "") + " " + (dt[0] || "") + " · " + String(t.time || "").slice(0, 5);
    var ptsColor = t.pnlPts < 0 ? RED : GREEN;
    var pnlColor = t.pnl < 0 ? RED : GREEN;
    return '' +
      '<tr class="wk-trow" style="border-top:1px solid #15171e;">' +
      '<td style="padding:13px 22px;color:#9aa0ad;">' + when + '</td>' +
      '<td style="padding:13px 12px;color:#E7E9EE;">' + (strategy || "—") + '</td>' +
      '<td style="padding:13px 12px;">' + symbol + '</td>' +
      '<td style="padding:13px 12px;"><span style="color:' + sideColor + ';">' + sideWord + '</span></td>' +
      '<td style="padding:13px 12px;text-align:right;">' + t.contracts + '</td>' +
      '<td style="padding:13px 12px;text-align:right;">' + price(t.entry) + '</td>' +
      '<td style="padding:13px 12px;text-align:right;">' + price(t.exit) + '</td>' +
      '<td style="padding:13px 12px;text-align:right;color:' + ptsColor + ';">' + pts(t.pnlPts) + '</td>' +
      '<td style="padding:13px 22px;text-align:right;color:' + pnlColor + ';font-weight:600;">' + signMoney2(t.pnl) + '</td>' +
      '</tr>';
  }

  // ---- Strategy lineup (backtest cards + accordion) ----------------------
  function statusBadge(status) {
    var map = {
      "live":         { t: "Live",         c: GREEN,     bg: "rgba(52,211,153,.12)" },
      "forward-test": { t: "Forward test", c: "#E8B23A", bg: "rgba(232,178,58,.12)" },
      "paused":       { t: "Paused · paper trading", c: "#8FB3E8", bg: "rgba(143,179,232,.12)" },
      "backtest":     { t: "Backtest",     c: "#9aa0ad", bg: "rgba(154,160,173,.12)" }
    };
    var v = map[status] || map["backtest"];
    var pulse = status === "live" ? "animation:wk-pulse 2.2s ease-in-out infinite;" : "";
    return '<span style="display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:8px;background:' + v.bg + ';color:' + v.c + ';font-family:\'JetBrains Mono\',monospace;font-weight:600;font-size:11px;letter-spacing:.04em;">' +
      '<span style="width:6px;height:6px;border-radius:50%;background:' + v.c + ';display:inline-block;' + pulse + '"></span>' + v.t + '</span>';
  }

  function miniStat(label, val) {
    return '<div style="border:1px solid #1b1e27;border-radius:11px;padding:11px 10px;">' +
      '<div style="font-size:10px;color:#6b7280;margin-bottom:5px;">' + label + '</div>' +
      '<div style="font-family:\'JetBrains Mono\',monospace;font-weight:600;font-size:15px;color:#E7E9EE;">' + val + '</div></div>';
  }

  function lineupCard(st) {
    var b = st.backtest || {};
    var pm = b.profitPerMonth;
    var rows = (b.detail || []).map(function (r) {
      return '<div style="display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-top:1px solid #15171e;font-size:12.5px;">' +
        '<span style="color:#6b7280;">' + r.label + '</span>' +
        '<span style="font-family:\'JetBrains Mono\',monospace;color:#c7ccd6;">' + r.value + '</span></div>';
    }).join("");
    if (b.period) {
      rows += '<div style="display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-top:1px solid #15171e;font-size:12.5px;">' +
        '<span style="color:#6b7280;">Backtest period</span>' +
        '<span style="font-family:\'JetBrains Mono\',monospace;color:#c7ccd6;">' + b.period + '</span></div>';
    }

    return '' +
    '<div style="border:1px solid #1b1e27;border-radius:16px;background:linear-gradient(180deg,#111319,#0c0d12);padding:22px;display:flex;flex-direction:column;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:15px;">' +
        statusBadge(st.status) +
        '<span style="font-family:\'JetBrains Mono\',monospace;font-size:11.5px;color:#6b7280;">' + (st.type || '') + ' · ' + (st.tf || '') + '</span>' +
      '</div>' +
      '<div style="font-family:\'Space Grotesk\',sans-serif;font-weight:700;font-size:21px;color:#fff;letter-spacing:-.01em;">' + (st.name || st.id) + '</div>' +
      '<div style="font-size:12.5px;color:#6b7280;margin:3px 0 18px;">' + (st.style || '') + '</div>' +

      '<div style="font-family:\'JetBrains Mono\',monospace;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:#6b7280;margin-bottom:6px;">Backtest · profit / month' + (b.period ? ' · ' + b.period : '') + '</div>' +
      '<div style="display:flex;align-items:baseline;gap:7px;margin-bottom:16px;">' +
        '<span style="font-family:\'Space Grotesk\',sans-serif;font-weight:700;font-size:34px;line-height:1;color:#E8B23A;">' + (pm == null ? '—' : signMoney0(pm)) + '</span>' +
        '<span style="font-size:12px;color:#6b7280;">/ mo · per contract</span>' +
      '</div>' +

      '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:18px;">' +
        miniStat("Profit factor", b.profitFactor == null ? '—' : b.profitFactor.toFixed(2)) +
        miniStat("Win rate", b.winRate == null ? '—' : b.winRate.toFixed(1) + '%') +
        miniStat("Avg DD", b.avgDrawdown == null ? '—' : '-' + money0(b.avgDrawdown)) +
      '</div>' +

      '<button type="button" class="wk-acc-btn" style="display:flex;align-items:center;justify-content:space-between;width:100%;padding:11px 14px;border:1px solid #23262f;border-radius:11px;background:rgba(255,255,255,.02);color:#c7ccd6;font-family:\'Manrope\',sans-serif;font-size:13px;font-weight:600;cursor:pointer;">' +
        '<span>View full backtest</span>' +
        '<svg class="wk-acc-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" style="transition:transform .2s;flex:none;"><path d="M6 9l6 6 6-6" stroke="#9aa0ad" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path></svg>' +
      '</button>' +
      '<div class="wk-acc-body" style="display:none;margin-top:2px;">' + rows + '</div>' +
    '</div>';
  }

  function renderLineup(d) {
    var host = document.getElementById("wk-lineup");
    if (!host || !d.lineup) return;
    host.innerHTML = d.lineup.map(lineupCard).join("");
    Array.prototype.forEach.call(host.querySelectorAll(".wk-acc-btn"), function (btn) {
      btn.addEventListener("click", function () {
        var body = btn.parentNode.querySelector(".wk-acc-body");
        var chev = btn.querySelector(".wk-acc-chev");
        var open = body.style.display !== "none";
        body.style.display = open ? "none" : "block";
        if (chev) chev.style.transform = open ? "" : "rotate(180deg)";
      });
    });
  }

  // Newest-first trade rows ({t, symbol}) across one or more strategies.
  function tradeRowsFor(strategies) {
    var flat = [];
    strategies.forEach(function (st) {
      (st.trades || []).forEach(function (t) {
        flat.push({ t: t, symbol: st.type || "", strategy: st.name || "", key: new Date(t.date + " " + (t.time || "00:00:00")).getTime() });
      });
    });
    return flat.sort(function (a, b) { return b.key - a.key; });
  }

  // ---- Daily P&L calendar -------------------------------------------------
  // Aggregated from the view's own equity series, so the calendar and the curve
  // above run over the same money population — every fill the account took. A
  // day's trade count therefore matches the rows in the log below, which can
  // exceed the "Total trades" tile by any NON-STRATEGY fill (build.js keeps
  // those out of the signal-quality stats but in the P&L, on purpose).
  var MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MONTH_FULL = ["January", "February", "March", "April", "May", "June",
                    "July", "August", "September", "October", "November", "December"];
  var MONTH_NUM = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
                    Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
  var MONO = "font-family:'JetBrains Mono',monospace;";
  var SG = "font-family:'Space Grotesk',sans-serif;";

  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function dayKey(y, m, d) { return y + "-" + pad2(m + 1) + "-" + pad2(d); }

  // "23 Jun 2026" -> { y, m, d }
  function parseDay(str) {
    var p = String(str || "").trim().split(/\s+/);
    if (p.length < 3) return null;
    var m = MONTH_NUM[p[1]];
    if (m === undefined) return null;
    return { y: +p[2], m: m, d: +p[0] };
  }

  function dailyFrom(view) {
    var map = {}, max = 0;
    (view.equity || []).forEach(function (p) {
      if (!p.date) return;
      var q = parseDay(p.date);
      if (!q) return;
      var k = dayKey(q.y, q.m, q.d);
      var e = map[k] || (map[k] = { pnl: 0, n: 0 });
      e.pnl += p.pnl; e.n++;
    });
    var keys = Object.keys(map).sort();
    keys.forEach(function (k) { max = Math.max(max, abs(map[k].pnl)); });
    return { map: map, keys: keys, max: max || 1 };
  }

  // Every month of a year from its first live month to its last — gaps
  // included, since a month the strategy sat out is a fact worth showing.
  function calMonths(daily, year) {
    var seen = {};
    daily.keys.forEach(function (k) {
      if (+k.slice(0, 4) === year) seen[+k.slice(5, 7) - 1] = 1;
    });
    var mm = Object.keys(seen).map(Number);
    if (!mm.length) return [];
    var out = [], lo = Math.min.apply(null, mm), hi = Math.max.apply(null, mm);
    for (var m = lo; m <= hi; m++) out.push(m);
    return out;
  }
  function calYears(daily) {
    var seen = {};
    daily.keys.forEach(function (k) { seen[+k.slice(0, 4)] = 1; });
    return Object.keys(seen).map(Number).sort(function (a, b) { return a - b; });
  }

  // Three chips at a time with the selected month in the middle, clamped at
  // both ends — so the earliest month sits first and the latest sits third.
  function monthWindow(list, active) {
    if (list.length <= 3) return list;
    var i = list.indexOf(active);
    var start = Math.max(0, Math.min(i - 1, list.length - 3));
    return list.slice(start, start + 3);
  }

  function monthStats(daily, y, m) {
    var net = 0, days = 0, trades = 0, best = null, worst = null;
    Object.keys(daily.map).forEach(function (k) {
      if (+k.slice(0, 4) !== y || +k.slice(5, 7) - 1 !== m) return;
      var e = daily.map[k];
      net += e.pnl; days++; trades += e.n;
      if (best === null || e.pnl > best) best = e.pnl;
      if (worst === null || e.pnl < worst) worst = e.pnl;
    });
    return { net: net, days: days, trades: trades, best: best, worst: worst };
  }

  // Tint depth ranks a day against the deepest day in the whole record, so
  // months stay comparable to each other.
  function calTint(pnl, max) {
    var a = 0.05 + 0.13 * Math.min(1, abs(pnl) / max);
    return (pnl >= 0 ? "rgba(52,211,153," : "rgba(248,113,113,") + a.toFixed(3) + ")";
  }
  function calEdge(pnl) { return pnl >= 0 ? "rgba(52,211,153,.24)" : "rgba(248,113,113,.24)"; }

  function calArrow(glyph, year, on) {
    var base = "width:26px;height:28px;border:none;background:none;" + MONO + "font-size:14px;line-height:1;";
    if (!on) return '<button type="button" disabled style="' + base + 'color:#2f343d;cursor:default;">' + glyph + '</button>';
    return '<button type="button" data-cal-y="' + year + '" style="' + base + 'color:#c7ccd6;cursor:pointer;">' + glyph + '</button>';
  }

  function calHead(daily, y, m) {
    var years = calYears(daily);
    var st = monthStats(daily, y, m);
    var lab = MONO + "font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:#6b7280;margin-bottom:5px;";

    var stepper = '<div style="display:flex;align-items:center;border:1px solid #1d2029;border-radius:10px;overflow:hidden;">' +
      calArrow("‹", y - 1, years.indexOf(y - 1) >= 0) +
      '<span style="' + SG + 'font-weight:700;font-size:13.5px;color:#E7E9EE;padding:0 4px;min-width:40px;text-align:center;">' + y + '</span>' +
      calArrow("›", y + 1, years.indexOf(y + 1) >= 0) + '</div>';

    var chips = '<div style="display:flex;align-items:center;gap:8px;">' +
      monthWindow(calMonths(daily, y), m).map(function (mm) {
        var ms = monthStats(daily, y, mm);
        var on = mm === m;
        var col = ms.days ? (ms.net < 0 ? RED : GREEN) : "#3a3f49";
        return '<button type="button" data-cal-m="' + mm + '" style="display:flex;flex-direction:column;gap:3px;align-items:flex-start;padding:7px 12px;border-radius:10px;cursor:pointer;border:1px solid ' + (on ? "#E8B23A" : "#1d2029") + ';background:' + (on ? "rgba(232,178,58,.08)" : "none") + ';">' +
          '<span style="' + MONO + 'font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:' + (on ? "#E8B23A" : "#6b7280") + ';">' + MONTH_ABBR[mm] + '</span>' +
          '<span style="' + SG + 'font-weight:700;font-size:13px;color:' + col + ';">' + (ms.days ? signMoney0(ms.net) : "—") + '</span>' +
        '</button>';
      }).join("") + '</div>';

    return '<div style="display:flex;align-items:flex-end;justify-content:space-between;gap:20px;flex-wrap:wrap;margin-bottom:18px;">' +
      '<div style="display:flex;align-items:center;gap:14px;">' + stepper + chips +
        '<div style="width:1px;height:34px;background:#1b1e27;"></div>' +
        '<div><div style="' + SG + 'font-weight:700;font-size:19px;letter-spacing:-.01em;color:#fff;line-height:1.1;">' + MONTH_FULL[m] + " " + y + '</div>' +
        '<div style="' + MONO + 'font-size:10.5px;color:#5a606b;margin-top:4px;">' + st.days + " trading day" + (st.days === 1 ? "" : "s") + " · " + st.trades + " trade" + (st.trades === 1 ? "" : "s") + '</div></div>' +
      '</div>' +
      '<div style="display:flex;align-items:flex-end;gap:26px;">' +
        '<div style="text-align:right;"><div style="' + lab + '">Best / worst day</div>' +
        '<div style="' + SG + 'font-weight:700;font-size:16px;color:#E7E9EE;">' +
          '<span style="color:' + GREEN + ';">' + (st.days ? signMoney0(st.best) : "—") + '</span> <span style="color:#3a3f49;">/</span> ' +
          '<span style="color:' + RED + ';">' + (st.days ? signMoney0(st.worst) : "—") + '</span></div></div>' +
        '<div style="text-align:right;padding-left:26px;border-left:1px solid #1b1e27;"><div style="' + lab + '">' + MONTH_ABBR[m] + ' net</div>' +
        '<div style="' + SG + 'font-weight:700;font-size:26px;line-height:1;color:' + (st.net < 0 ? RED : GREEN) + ';">' + signMoney0(st.net) + '</div></div>' +
      '</div></div>';
  }

  function calCell(y, m, d, daily, todayKey) {
    var k = dayKey(y, m, d);
    var e = daily.map[k];
    var box = "height:84px;border-radius:11px;padding:8px 10px;box-sizing:border-box;";
    var num = '<span style="' + MONO + 'font-size:10.5px;color:';

    if (e) {
      return '<div data-cal-day="' + k + '" style="' + box + 'border:1px solid ' + calEdge(e.pnl) + ';background:' + calTint(e.pnl, daily.max) + ';display:flex;flex-direction:column;">' +
        num + '#8b919d;">' + d + '</span>' +
        '<span style="margin-top:auto;' + SG + 'font-weight:700;font-size:15.5px;line-height:1;color:' + (e.pnl < 0 ? RED : GREEN) + ';">' + signMoney0(e.pnl) + '</span>' +
        '<span style="' + MONO + 'font-size:9.5px;color:#6b7280;margin-top:5px;">' + e.n + " trade" + (e.n === 1 ? "" : "s") + '</span></div>';
    }
    var wd = new Date(Date.UTC(y, m, d)).getUTCDay();
    if (wd === 0 || wd === 6) {
      return '<div style="' + box + 'border:1px solid #101218;background:rgba(255,255,255,.008);">' + num + '#2c313a;">' + d + '</span></div>';
    }
    // A session that has not happened yet says nothing at all.
    if (k > todayKey) {
      return '<div style="' + box + 'border:1px dashed #15171e;">' + num + '#3f444e;">' + d + '</span></div>';
    }
    return '<div style="' + box + 'border:1px solid #15171e;background:rgba(255,255,255,.012);display:flex;flex-direction:column;">' +
      num + '#3f444e;">' + d + '</span>' +
      '<span style="margin-top:auto;' + MONO + 'font-size:10px;color:#33383f;">no trade</span></div>';
  }

  function calGrid(daily, y, m) {
    var now = new Date();
    var todayKey = dayKey(now.getFullYear(), now.getMonth(), now.getDate());
    var cols = "grid-template-columns:repeat(7,minmax(0,1fr)) 108px;";

    var head = '<div style="display:grid;' + cols + 'gap:7px;margin-bottom:7px;">' +
      ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(function (l, i) {
        return '<div style="' + MONO + 'font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:' + (i > 4 ? "#2c313a" : "#5a606b") + ';padding-left:2px;">' + l + '</div>';
      }).join("") + '<div></div></div>';

    var total = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    var lead = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7; // 0 = Monday
    var slots = [], i, d;
    for (i = 0; i < lead; i++) slots.push(0);
    for (d = 1; d <= total; d++) slots.push(d);
    while (slots.length % 7) slots.push(0);

    var rows = "";
    for (var w = 0; w < slots.length; w += 7) {
      var week = slots.slice(w, w + 7);
      var wnet = 0, wdays = 0;
      week.forEach(function (dd) {
        var e = dd && daily.map[dayKey(y, m, dd)];
        if (e) { wnet += e.pnl; wdays++; }
      });
      rows += '<div style="display:grid;' + cols + 'gap:7px;">' +
        week.map(function (dd) {
          return dd ? calCell(y, m, dd, daily, todayKey)
                    : '<div style="height:84px;border-radius:11px;border:1px solid transparent;"></div>';
        }).join("") +
        '<div style="height:84px;border-radius:11px;border:1px solid #16181f;background:rgba(255,255,255,.014);padding:10px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;">' +
          '<div style="' + MONO + 'font-size:9.5px;letter-spacing:.12em;text-transform:uppercase;color:#5a606b;margin-bottom:6px;">Week</div>' +
          '<div style="' + SG + 'font-weight:700;font-size:15px;color:' + (wdays ? (wnet < 0 ? RED : GREEN) : "#3a3f49") + ';">' + (wdays ? signMoney0(wnet) : "—") + '</div>' +
        '</div></div>';
    }
    return head + '<div style="display:flex;flex-direction:column;gap:7px;">' + rows + '</div>';
  }

  // Hover breakout. On the portfolio view a single day can aggregate several
  // books at once, and this is where that stops being a mystery.
  function calTip(view, key) {
    var rows = (view.tradeRows || []).filter(function (r) {
      var q = parseDay(r.t.date);
      return q && dayKey(q.y, q.m, q.d) === key;
    }).reverse(); // tradeRows are newest-first; a day reads chronologically
    if (!rows.length) return "";
    var net = rows.reduce(function (s, r) { return s + r.t.pnl; }, 0);
    var when = new Date(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)));
    var label = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][when.getUTCDay()] + " " +
                when.getUTCDate() + " " + MONTH_ABBR[when.getUTCMonth()];
    return '<div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:10px;">' +
        '<span style="' + SG + 'font-weight:700;font-size:14px;color:#fff;">' + label + '</span>' +
        '<span style="' + SG + 'font-weight:700;font-size:15px;color:' + (net < 0 ? RED : GREEN) + ';">' + signMoney0(net) + '</span></div>' +
      '<div style="display:flex;flex-direction:column;gap:7px;' + MONO + 'font-size:11px;">' +
      rows.map(function (r) {
        var side = r.t.side.charAt(0).toUpperCase() + r.t.side.slice(1).toLowerCase();
        return '<div style="display:flex;justify-content:space-between;gap:12px;">' +
          '<span style="color:#8b919d;">' + r.strategy + " · " + side + '</span>' +
          '<span style="color:' + (r.t.pnl < 0 ? RED : GREEN) + ';">' + signMoney2(r.t.pnl) + '</span></div>';
      }).join("") + '</div>';
  }

  function renderCalendar(view) {
    var wrap = document.getElementById("wk-cal-wrap");
    var headEl = document.getElementById("wk-cal-head");
    var gridEl = document.getElementById("wk-cal-grid");
    var tipEl = document.getElementById("wk-cal-tip");
    if (!wrap || !headEl || !gridEl) return;

    var daily = dailyFrom(view);
    if (!daily.keys.length) { wrap.style.display = "none"; return; }
    wrap.style.display = "block";

    // Keep the month the visitor picked when the new view also has it; fall
    // back to that view's most recent month otherwise.
    var last = daily.keys[daily.keys.length - 1];
    var years = calYears(daily);
    if (CAL_Y === null || years.indexOf(CAL_Y) < 0) CAL_Y = +last.slice(0, 4);
    var months = calMonths(daily, CAL_Y);
    if (CAL_M === null || months.indexOf(CAL_M) < 0) {
      CAL_M = (CAL_Y === +last.slice(0, 4)) ? +last.slice(5, 7) - 1 : months[months.length - 1];
    }

    headEl.innerHTML = calHead(daily, CAL_Y, CAL_M);
    gridEl.innerHTML = calGrid(daily, CAL_Y, CAL_M);
    if (tipEl) tipEl.style.display = "none";

    Array.prototype.forEach.call(headEl.querySelectorAll("button[data-cal-m]"), function (b) {
      b.onclick = function () {
        var m = +b.getAttribute("data-cal-m");
        if (m === CAL_M) return;
        CAL_M = m;
        renderCalendar(view);
      };
    });
    Array.prototype.forEach.call(headEl.querySelectorAll("button[data-cal-y]"), function (b) {
      b.onclick = function () {
        CAL_Y = +b.getAttribute("data-cal-y");
        CAL_M = null; // the year we land on picks its own most recent month
        renderCalendar(view);
      };
    });

    if (!tipEl) return;
    Array.prototype.forEach.call(gridEl.querySelectorAll("div[data-cal-day]"), function (c) {
      c.onmouseenter = function () {
        var html = calTip(view, c.getAttribute("data-cal-day"));
        if (!html) return;
        tipEl.innerHTML = html;
        tipEl.style.display = "block";
        var cr = c.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
        var left = cr.right - wr.left + 8;
        if (left + tipEl.offsetWidth > wr.width - 4) left = cr.left - wr.left - tipEl.offsetWidth - 8;
        tipEl.style.left = Math.max(4, left) + "px";
        tipEl.style.top = Math.max(4, Math.min(cr.top - wr.top - 4, wr.height - tipEl.offsetHeight - 4)) + "px";
      };
      c.onmouseleave = function () { tipEl.style.display = "none"; };
    });
  }

  // Render the Performance section (stat cards, equity curve, side stats,
  // recent-trades log) for a single view: { name, stats, equity, tradeRows }.
  function renderPerf(view) {
    var s = view.stats;
    var eq = view.equity || [];
    var pnlColor = s.totalPnl < 0 ? RED : GREEN;

    set("s-netpnl", signMoney0(s.totalPnl), pnlColor);
    set("s-winrate", s.winRate + "%");
    set("s-pf", pf(s));
    set("s-trades", String(s.trades));

    set("ss-maxdd", "-" + money0(s.maxDrawdown));
    set("ss-permonth", perMonth(s), s.profitPerMonth < 0 ? RED : "#E7E9EE");
    set("ss-permonth-note", perMonthNote(s));
    set("ss-avg", signMoney2(s.avgTrade));
    set("ss-best", signMoney2(s.bestTrade));

    set("eq-range", (s.firstDate || "") + " — " + (s.lastDate || ""));
    set("strat-name", view.name);

    // Equity curve (line + fill), viewBox 0 0 1000 300, plot y 14..290
    var cums = eq.map(function (p) { return p.cum; });
    var lp = linePath(cums, 0, 1000, 14, 290);
    var eqLine = document.getElementById("eq-line");
    var eqArea = document.getElementById("eq-area");
    if (eqLine) eqLine.setAttribute("d", lp.d);
    if (eqArea) eqArea.setAttribute("d", lp.d + " L1000.0 300 L0.0 300 Z");
    set("eq-y0", axisFmt(lp.vmax));
    set("eq-y1", axisFmt(lp.vmin + (2 / 3) * lp.span));
    set("eq-y2", axisFmt(lp.vmin + (1 / 3) * lp.span));
    set("eq-y3", axisFmt(lp.vmin));
    var months = monthLabels(eq);
    var mEl = document.getElementById("eq-months");
    if (mEl) mEl.innerHTML = months.map(function (m) { return "<span>" + m + "</span>"; }).join("");

    renderCalendar(view);

    // Recent trades for this view, newest first, paged TRADE_PAGE rows per page.
    var rows = view.tradeRows || [];
    var pageCount = Math.max(1, Math.ceil(rows.length / TRADE_PAGE));
    if (TRADE_PAGE_IDX >= pageCount) TRADE_PAGE_IDX = pageCount - 1;
    if (TRADE_PAGE_IDX < 0) TRADE_PAGE_IDX = 0;
    var start = TRADE_PAGE_IDX * TRADE_PAGE;
    var shown = rows.slice(start, start + TRADE_PAGE);
    var tbody = document.getElementById("wk-trades");
    if (tbody) tbody.innerHTML = shown.map(function (r) { return tradeRow(r.t, r.symbol, r.strategy); }).join("");

    if (pageCount > 1) {
      set("trade-count", "Showing " + (start + 1) + "–" + (start + shown.length) + " of " + rows.length + " logged trades");
    } else {
      set("trade-count", "Showing " + shown.length + " of " + s.trades + " logged trade" + (s.trades === 1 ? "" : "s"));
    }
    renderPager(pageCount);
    // Read-only presentation hook. The original calculations, filters and table rendering
    // remain the source of truth; interactive readouts consume the already-computed record.
    document.dispatchEvent(new CustomEvent("wukong:record", { detail: {
      view: view, views: PERF_VIEWS, active: PERF_ACTIVE
    } }));
  }

  // ---- Recent-trades pagination -----------------------------------------
  function pagerBtn(label, page, disabled, active) {
    var base = "font-family:'JetBrains Mono',monospace;font-size:12px;border-radius:8px;padding:6px 11px;min-width:34px;text-align:center;";
    if (disabled) return '<button type="button" disabled style="' + base + 'color:#3a3f49;background:none;border:1px solid #1b1e27;cursor:default;">' + label + '</button>';
    if (active) return '<button type="button" data-pg="' + page + '" aria-current="page" style="' + base + 'color:#0c0d12;background:#E8B23A;border:1px solid #E8B23A;font-weight:600;cursor:pointer;">' + label + '</button>';
    return '<button type="button" data-pg="' + page + '" style="' + base + 'color:#c7ccd6;background:none;border:1px solid #2a2e39;cursor:pointer;">' + label + '</button>';
  }

  // Compact page window: first, last, current ±1, with … for gaps.
  function pageWindow(cur, total) {
    if (total <= 7) { var a = []; for (var i = 0; i < total; i++) a.push(i); return a; }
    var keep = {}; keep[0] = keep[total - 1] = keep[cur] = 1;
    if (cur - 1 > 0) keep[cur - 1] = 1;
    if (cur + 1 < total - 1) keep[cur + 1] = 1;
    var keys = Object.keys(keep).map(Number).sort(function (x, y) { return x - y; });
    var out = [], prev = -1;
    keys.forEach(function (k) { if (k - prev > 1) out.push("…"); out.push(k); prev = k; });
    return out;
  }

  function renderPager(pageCount) {
    var pager = document.getElementById("trade-pager");
    if (!pager) return;
    if (pageCount <= 1) { pager.style.display = "none"; pager.innerHTML = ""; return; }
    pager.style.display = "flex";
    var cur = TRADE_PAGE_IDX;
    var html = pagerBtn("‹ Prev", cur - 1, cur === 0, false);
    pageWindow(cur, pageCount).forEach(function (it) {
      html += it === "…"
        ? '<span style="color:#5a606b;padding:0 2px;">…</span>'
        : pagerBtn(String(it + 1), it, false, it === cur);
    });
    html += pagerBtn("Next ›", cur + 1, cur === pageCount - 1, false);
    pager.innerHTML = html;
    Array.prototype.forEach.call(pager.querySelectorAll("button[data-pg]"), function (b) {
      b.onclick = function () {
        var p = +b.getAttribute("data-pg");
        if (p === TRADE_PAGE_IDX) return;
        TRADE_PAGE_IDX = p;
        renderPerf(PERF_VIEWS[PERF_ACTIVE]);
      };
    });
  }

  // One compact card in the "By strategy" comparison strip.
  function bystratCard(view, idx, active) {
    var s = view.stats;
    var pnlColor = s.totalPnl < 0 ? RED : GREEN;
    var cums = (view.equity || []).map(function (p) { return p.cum; });
    var sp = linePath(cums, 1, 119, 4, 30);
    var border = active ? "#E8B23A" : "#1b1e27";
    var bg = active ? "linear-gradient(180deg,#16140d,#0c0d12)" : "linear-gradient(180deg,#111319,#0c0d12)";
    // The "All strategies" card spans several symbols, so it carries a count
    // where the per-strategy cards carry their instrument.
    var tag = view.isPortfolio
      ? '<span style="font-family:\'JetBrains Mono\',monospace;font-size:9.5px;letter-spacing:.12em;text-transform:uppercase;color:#6b7280;">' + view.count + ' live</span>'
      : '<span style="font-family:\'JetBrains Mono\',monospace;font-size:10px;color:#6b7280;">' + (view.type || '') + '</span>';
    return '<button type="button" class="wk-bystrat-card" data-idx="' + idx + '" style="text-align:left;border:1px solid ' + border + ';border-radius:14px;background:' + bg + ';padding:15px 16px;cursor:pointer;display:flex;flex-direction:column;gap:10px;min-width:0;transition:border-color .15s;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
        '<span style="font-family:\'Space Grotesk\',sans-serif;font-weight:700;font-size:14.5px;color:' + (active ? '#fff' : '#E7E9EE') + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + view.name + '</span>' + tag +
      '</div>' +
      '<div style="display:flex;align-items:flex-end;justify-content:space-between;gap:8px;">' +
        '<div><div style="font-family:\'Space Grotesk\',sans-serif;font-weight:700;font-size:20px;line-height:1;color:' + pnlColor + ';">' + signMoney0(s.totalPnl) + '</div>' +
        '<div style="font-size:11px;color:#6b7280;margin-top:5px;">' + s.winRate + '% · ' + s.trades + ' trade' + (s.trades === 1 ? '' : 's') + '</div></div>' +
        '<svg width="120" height="34" viewBox="0 0 120 34" preserveAspectRatio="none" style="flex:none;opacity:.9;"><path d="' + sp.d + '" fill="none" stroke="' + pnlColor + '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path></svg>' +
      '</div>' +
    '</button>';
  }

  // Render the comparison strip and wire click-to-filter. Hidden for a single
  // live strategy (the "All strategies" view would just duplicate it).
  function renderBystrat() {
    var wrap = document.getElementById("wk-bystrat-wrap");
    var host = document.getElementById("wk-bystrat");
    if (!wrap || !host) return;
    if (PERF_VIEWS.length <= 2) { wrap.style.display = "none"; return; }
    wrap.style.display = "block";
    host.innerHTML = PERF_VIEWS.map(function (v, i) { return bystratCard(v, i, i === PERF_ACTIVE); }).join("");
    Array.prototype.forEach.call(host.querySelectorAll(".wk-bystrat-card"), function (btn) {
      btn.addEventListener("click", function () {
        var idx = +btn.getAttribute("data-idx");
        if (idx === PERF_ACTIVE) return;
        PERF_ACTIVE = idx;
        TRADE_PAGE_IDX = 0; // new strategy view starts on page 1
        renderPerf(PERF_VIEWS[idx]);
        renderBystrat();
      });
    });
  }

  function render(d) {
    liveClock(d.portfolio.stats);
    d.strategies.forEach(function (st) { liveClock(st.stats); });
    var s = d.portfolio.stats;
    var eq = d.portfolio.equity || [];
    var pnlColor = s.totalPnl < 0 ? RED : GREEN;

    // Hero card (always the portfolio aggregate)
    set("h-netpnl", signMoney0(s.totalPnl), pnlColor);
    set("h-winbadge", (s.totalPnl < 0 ? "▼ " : "▲ ") + s.winRate + "% win");
    set("h-trades", s.trades + " trade" + (s.trades === 1 ? "" : "s"));
    set("h-pf", pf(s));
    set("h-maxdd", "-" + money0(s.maxDrawdown));
    set("h-permonth", perMonth(s), s.profitPerMonth < 0 ? RED : "#fff");
    set("h-permonth-note", perMonthNote(s, true));
    // generated = when the data last changed (a new fill or a backtest update), not every hourly check.
    set("last-sync", "Updated " + relTime(d.generated));
    // Presentation only: identify the immutable snapshot, not the last sync attempt.
    var snapshotAt = document.getElementById("snapshot-at");
    var snapshotStatus = document.querySelector(".snapshot-status");
    if (snapshotStatus) snapshotStatus.classList.add("is-loaded");
    if (snapshotAt && !isNaN(new Date(d.generated).getTime())) {
      snapshotAt.dateTime = d.generated;
      snapshotAt.textContent = "Last data change · " + new Intl.DateTimeFormat("en-US", {
        timeZone:"America/New_York", month:"short", day:"numeric", year:"numeric",
        hour:"numeric", minute:"2-digit", timeZoneName:"short"
      }).format(new Date(d.generated));
      snapshotAt.hidden = false;
    }

    // Hero sparkline, viewBox 0 0 320 84, plot y 8..70
    var cums = eq.map(function (p) { return p.cum; });
    var sp = linePath(cums, 0, 320, 8, 70);
    var spLine = document.getElementById("spark-line");
    var spArea = document.getElementById("spark-area");
    var spDot = document.getElementById("spark-dot");
    if (spLine) spLine.setAttribute("d", sp.d);
    if (spArea) spArea.setAttribute("d", sp.d + " L320.0 84 L0.0 84 Z");
    if (spDot) { spDot.setAttribute("cx", sp.lastX.toFixed(1)); spDot.setAttribute("cy", sp.lastY.toFixed(1)); }

    // Build performance views: [All strategies, ...each live strategy].
    var portfolioView = {
      name: d.strategies.length === 1 ? (d.strategies[0].name || d.strategies[0].id) : "All strategies",
      isPortfolio: true,
      count: d.strategies.length,
      stats: d.portfolio.stats,
      equity: d.portfolio.equity,
      tradeRows: tradeRowsFor(d.strategies),
    };
    var stratViews = d.strategies.map(function (st) {
      return {
        name: (st.name || st.id) + (st.status === "paused" ? " · paused" : ""), type: st.type,
        stats: st.stats, equity: st.equity,
        tradeRows: tradeRowsFor([st]),
      };
    });
    PERF_VIEWS = [portfolioView].concat(stratViews);
    PERF_ACTIVE = 0;
    renderPerf(PERF_VIEWS[0]);
    renderBystrat();

    renderLineup(d);
  }

  // Waitlist form (cosmetic — no backend, matches the original design behavior)
  function wireWaitlist() {
    var form = document.getElementById("wk-form");
    var done = document.getElementById("wk-joined");
    if (!form || !done) return;
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var email = document.getElementById("wk-email");
      if (email && email.value.trim()) {
        form.style.display = "none";
        done.style.display = "flex";
      }
    });
  }

  function boot() {
    wireWaitlist();
    fetch("data.json?_=" + Date.now())
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(render)
      .catch(function (err) {
        console.error("[wukong] failed to load data.json:", err);
        set("last-sync", "data unavailable");
        var badStatus = document.querySelector(".snapshot-status");
        if (badStatus) badStatus.classList.add("is-failed");
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
