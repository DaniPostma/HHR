#include "trade_chart_script.hpp"

namespace hhr_trade {

void append_trade_chart_script(std::string& out) {
  out += R"TRD(<script>
(() => {
  function fmtUsd(p) {
    const n = Number(p || 0);
    if (!(n > 0)) return '$0.00';
    if (n >= 1) return '$' + n.toFixed(2);
    if (n >= 0.01) return '$' + n.toFixed(4);
    if (n >= 0.0001) return '$' + n.toFixed(6);
    return '$' + n.toFixed(8);
  }

  function buildSyntheticCurveFromToken(tok, count = 64) {
    const cur = Number((tok && tok.priceUsd) || 0.0005);
    const chg1h = Math.max(-80, Math.min(400, Number((tok && tok.change1h) || 24)));
    const startP = cur / Math.max(0.25, 1 + chg1h / 100);
    const candles = [];
    let p = startP;
    const now = Date.now();
    for (let i = 0; i < count; i += 1) {
      const frac = i / Math.max(1, count - 1);
      const target = startP + (cur - startP) * Math.pow(frac, 1.15);
      const jitter = Math.sin(i * 0.55) * 0.028 * cur;
      const o = p;
      const c = Math.max(cur * 0.08, target + jitter);
      const h = Math.max(o, c) * (1.012 + ((i * 7) % 5) * 0.004);
      const l = Math.max(cur * 0.05, Math.min(o, c) * (0.988 - ((i * 5) % 4) * 0.003));
      const v = Math.max(100, ((tok && tok.vol5mUsd) || 2500) * (0.35 + Math.abs(Math.sin(i * 0.4))));
      candles.push({ t: now - (count - 1 - i) * 300000, o, h, l, c, v });
      p = c;
    }
    if (candles.length) {
      candles[candles.length - 1].c = cur;
      candles[candles.length - 1].h = Math.max(candles[candles.length - 1].h, cur);
      candles[candles.length - 1].l = Math.min(candles[candles.length - 1].l, cur);
    }
    return candles;
  }

  function computeEma(candles, period) {
    const out = [];
    const k = 2 / (period + 1);
    let ema = candles.length ? candles[0].c : 0;
    for (let i = 0; i < candles.length; i += 1) {
      ema = i === 0 ? candles[0].c : candles[i].c * k + ema * (1 - k);
      out.push(ema);
    }
    return out;
  }

  function drawTradeChart(state) {
    const canvas = document.getElementById('trade-canvas');
    const stage = document.getElementById('canvas-stage');
    if (!canvas || !stage) return;
    const rect = stage.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width));
    const h = Math.max(240, Math.floor(rect.height));
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);

    const padL = 16;
    const padR = 86;
    const padT = 18;
    const padB = 26;
    const plotW = Math.max(120, w - padL - padR);
    const volH = Math.max(44, Math.floor((h - padT - padB) * 0.17));
    const plotH = Math.max(120, h - padT - padB - volH - 10);

    const candles = state.activeCandles || [];
    if (!candles.length) return;

    let minP = Infinity;
    let maxP = -Infinity;
    let maxV = 1;
    for (const c of candles) {
      if (c.l < minP) minP = c.l;
      if (c.h > maxP) maxP = c.h;
      if (c.v > maxV) maxV = c.v;
    }
    const lastC = candles[candles.length - 1];
    const padSpan = (maxP - minP) * 0.14 || (lastC.c * 0.1) || 1e-6;
    minP = Math.max(0, minP - padSpan * 0.6);
    maxP = maxP + padSpan;
    const span = maxP - minP || 1e-8;
    const priceToY = (p) => padT + ((maxP - p) / span) * plotH;

    // Light TradingView gridlines + right axis
    ctx.lineWidth = 1;
    ctx.font = '600 10px ui-monospace, Menlo, monospace';
    for (let i = 0; i <= 6; i += 1) {
      const y = Math.round(padT + (plotH * i) / 6) + 0.5;
      ctx.strokeStyle = '#F1F3F5';
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();

      const priceVal = maxP - (span * i) / 6;
      ctx.fillStyle = '#6C757D';
      ctx.textAlign = 'left';
      ctx.fillText(fmtUsd(priceVal), padL + plotW + 7, y + 3.5);
    }

    const stepX = plotW / candles.length;
    const candleW = Math.max(3, Math.min(12, stepX * 0.66));
    const tickInterval = Math.max(6, Math.floor(candles.length / 7));
    for (let i = 0; i < candles.length; i += tickInterval) {
      const x = Math.round(padL + i * stepX + stepX / 2) + 0.5;
      ctx.strokeStyle = '#F1F3F5';
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH + volH + 10);
      ctx.stroke();

      const d = new Date(candles[i].t);
      const lbl = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      ctx.fillStyle = '#868E96';
      ctx.textAlign = 'center';
      ctx.fillText(lbl, x, h - 8);
    }

    // Bottom Volume Profile
    const volTop = padT + plotH + 10;
    for (let i = 0; i < candles.length; i += 1) {
      const c = candles[i];
      const bull = c.c >= c.o;
      const x = padL + i * stepX + (stepX - candleW) / 2;
      const bh = Math.max(2, (c.v / maxV) * volH);
      ctx.fillStyle = bull ? 'rgba(18, 184, 134, 0.25)' : 'rgba(250, 82, 82, 0.25)';
      ctx.fillRect(x, volTop + volH - bh, candleW, bh);
    }

    // Candlesticks
    for (let i = 0; i < candles.length; i += 1) {
      const c = candles[i];
      const bull = c.c >= c.o;
      const color = bull ? '#12B886' : '#FA5252';
      const cx = Math.round(padL + i * stepX + stepX / 2) + 0.5;
      const yH = priceToY(c.h);
      const yL = priceToY(c.l);
      const yO = priceToY(c.o);
      const yC = priceToY(c.c);
      const top = Math.min(yO, yC);
      const bodyH = Math.max(2, Math.abs(yC - yO));

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(cx, yH);
      ctx.lineTo(cx, yL);
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.fillRect(cx - candleW / 2, top, candleW, bodyH);
    }

    // EMA 9 (#4C6EF5) and EMA 21 (#FF922B)
    if (state.showIndicators) {
      const ema9 = computeEma(candles, 9);
      const ema21 = computeEma(candles, 21);
      const drawCurve = (arr, color) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        for (let i = 0; i < arr.length; i += 1) {
          const x = padL + i * stepX + stepX / 2;
          const y = priceToY(arr[i]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };
      drawCurve(ema21, '#FF922B');
      drawCurve(ema9, '#4C6EF5');
    }

    // Right price axis separator & live price pill
    ctx.strokeStyle = '#E9ECEF';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL + plotW + 0.5, 0);
    ctx.lineTo(padL + plotW + 0.5, h);
    ctx.stroke();

    const lastY = Math.max(padT + 10, Math.min(padT + plotH - 10, priceToY(lastC.c)));
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = '#12B886';
    ctx.beginPath();
    ctx.moveTo(padL, lastY);
    ctx.lineTo(padL + plotW, lastY);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#12B886';
    ctx.fillRect(padL + plotW + 2, lastY - 9, padR - 4, 18);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 10px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(fmtUsd(lastC.c), padL + plotW + 6, lastY + 3.5);

    // Markers (Backtest signals + live user/AI executions)
    const markers = state.activeMarkers || [];
    for (let mIdx = 0; mIdx < markers.length; mIdx += 1) {
      const mk = markers[mIdx];
      const ci = Math.max(1, Math.min(candles.length - 1, mk.index));
      const c = candles[ci];
      const x = padL + ci * stepX + stepX / 2;
      const isBuy = mk.side === 'buy';
      const yAnchor = isBuy ? Math.min(padT + plotH - 8, priceToY(c.l) + 10) : Math.max(padT + 8, priceToY(c.h) - 10);
      const badgeColor = isBuy ? '#12B886' : (mk.kind === 'profit' ? '#FF922B' : '#FA5252');

      ctx.fillStyle = badgeColor;
      ctx.beginPath();
      ctx.arc(x, yAnchor, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 8.5px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(isBuy ? 'B' : 'S', x, yAnchor + 3);

      ctx.font = '600 10px Inter, sans-serif';
      const tw = Math.min(220, ctx.measureText(mk.label).width + 12);
      const boxY = isBuy ? Math.min(padT + plotH - 22, yAnchor + 10 + (mIdx % 2) * 20) : Math.max(padT + 6, yAnchor - 28);
      const boxX = Math.max(padL + 6, Math.min(padL + plotW - tw - 6, x - tw / 2));

      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.strokeStyle = badgeColor;
      ctx.lineWidth = 1;
      ctx.fillRect(boxX, boxY, tw, 19);
      ctx.strokeRect(boxX, boxY, tw, 19);
      ctx.fillStyle = '#0F172A';
      ctx.textAlign = 'left';
      ctx.fillText(mk.label, boxX + 6, boxY + 13);
    }

    // Interactive crosshair + live Y/X price tag & OHLC readout
    if (state.hoverX >= padL && state.hoverX <= padL + plotW && state.hoverY >= padT && state.hoverY <= padT + plotH) {
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(state.hoverX, padT);
      ctx.lineTo(state.hoverX, padT + plotH);
      ctx.moveTo(padL, state.hoverY);
      ctx.lineTo(padL + plotW, state.hoverY);
      ctx.stroke();
      ctx.restore();

      const hoverPrice = maxP - ((state.hoverY - padT) / plotH) * span;
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(padL + plotW + 2, state.hoverY - 9, padR - 4, 18);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 10px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(fmtUsd(hoverPrice), padL + plotW + 6, state.hoverY + 3.5);

      const hIdx = Math.max(0, Math.min(candles.length - 1, Math.floor((state.hoverX - padL) / stepX)));
      const hc = candles[hIdx];
      if (hc) {
        const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
        set('ohlc-o', fmtUsd(hc.o));
        set('ohlc-h', fmtUsd(hc.h));
        set('ohlc-l', fmtUsd(hc.l));
        set('ohlc-c', fmtUsd(hc.c));
      }
    }
  }

  window.__hhrTradeChart = { fmtUsd, buildSyntheticCurveFromToken, computeEma, drawTradeChart };
})();
</script>
)TRD";
}

} // namespace hhr_trade
