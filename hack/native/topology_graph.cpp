#include "topology_graph.hpp"

namespace hhr_hack {

const std::string& topology_graph_css() {
  static const std::string css = R"CSS(
  .topo-wrap { display: grid; grid-template-columns: 1.2fr 0.8fr; gap: 10px; flex: 1; min-height: 0; }
  .topo-canvas {
    background: var(--code-bg); border: 1px solid var(--border); border-radius: 7px;
    display: flex; flex-direction: column; min-height: 0; position: relative; overflow: hidden;
  }
  .topo-canvas svg { width: 100%; height: 100%; }
  .topo-metrics {
    display: flex; flex-direction: column; justify-content: space-between; gap: 6px; overflow: hidden;
  }
  .metric-table { font-family: var(--mono); font-size: 11px; display: flex; flex-direction: column; gap: 3px; }
  .metric-row { display: flex; justify-content: space-between; color: var(--fg-soft); }
  .metric-val { font-weight: 600; color: var(--fg); }
  .spark-box {
    background: var(--code-bg); border: 1px solid var(--border); border-radius: 7px; padding: 6px 8px;
  }
  .spark-head { display: flex; justify-content: space-between; font-size: 10.5px; color: var(--muted); margin-bottom: 3px; }
)CSS";
  return css;
}

const std::string& topology_graph_html() {
  static const std::string html = R"HTML(
        <section class="panel">
          <div class="panel-head">
            <div class="panel-title">Workspace Surface Topology</div>
            <div class="panel-acts">
              <span class="pill amber" id="topoRiskBadge">Risk: 0/100</span>
            </div>
          </div>
          <div class="panel-body">
            <div class="topo-wrap">
              <div class="topo-canvas">
                <svg id="topoSvg" viewBox="0 0 360 220" preserveAspectRatio="xMidYMid meet"></svg>
              </div>
              <div class="topo-metrics">
                <div class="metric-table">
                  <div class="metric-row"><span>Files scanned</span><span class="metric-val" id="mFiles">0</span></div>
                  <div class="metric-row"><span>Security findings</span><span class="metric-val" id="mFindings" style="color:var(--crimson)">0</span></div>
                  <div class="metric-row"><span>Listening ports</span><span class="metric-val" id="mPorts" style="color:var(--sky)">0</span></div>
                  <div class="metric-row"><span>Dep cycles</span><span class="metric-val" id="mCycles">0</span></div>
                  <div class="metric-row"><span>Undeclared pkgs</span><span class="metric-val" id="mUndec">0</span></div>
                </div>
                <div class="spark-box">
                  <div class="spark-head"><span>Risk &amp; Findings Pulse</span><span style="color:var(--emerald)">Live</span></div>
                  <svg id="sparkSvg" viewBox="0 0 180 42" style="width:100%;height:42px"></svg>
                </div>
              </div>
            </div>
          </div>
        </section>
)HTML";
  return html;
}

const std::string& topology_graph_js() {
  static const std::string js = R"JS(
  const sparkHistory = [12, 18, 14, 24, 19, 10];

  function renderSparkline() {
    const svg = $('sparkSvg');
    if (!svg) return;
    const vals = sparkHistory.slice(-16);
    const maxV = Math.max(10, ...vals);
    const pts = vals.map((v, i) => {
      const x = (i / Math.max(1, vals.length - 1)) * 176 + 2;
      const y = 38 - (v / maxV) * 32;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    svg.innerHTML = `
      <polyline fill="none" stroke="var(--emerald)" stroke-width="1.8" points="${pts}" />
      <polyline fill="none" stroke="var(--sky)" stroke-width="1.2" opacity="0.65" points="${vals.map((v, i) => {
        const x = (i / Math.max(1, vals.length - 1)) * 176 + 2;
        const y = 38 - ((v * 0.6) / maxV) * 32;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ')}" />`;
  }

  function renderTopology(data) {
    if (!data || !data.stats) return;
    const st = data.stats;
    $('mFiles').textContent = st.filesScanned;
    $('mFindings').textContent = st.totalFindings;
    $('mPorts').textContent = st.openPorts;
    $('mCycles').textContent = st.depCycles;
    $('mUndec').textContent = st.undeclaredDeps;
    $('topoRiskBadge').textContent = `Risk: ${st.riskScore}/100`;
    $('topoRiskBadge').className = st.riskScore >= 40 ? 'pill red' : st.riskScore > 0 ? 'pill amber' : 'pill green';

    sparkHistory.push(Math.max(4, st.riskScore || st.totalFindings * 8));
    renderSparkline();

    const svg = $('topoSvg');
    const nodes = Array.isArray(data.nodes) ? data.nodes : [];
    if (!nodes.length) return;
    const cx = 180;
    const cy = 110;
    const sat = nodes.slice(1);
    const radius = 78;
    let edgesHtml = '';
    let nodesHtml = '';

    sat.forEach((n, idx) => {
      const angle = (idx / Math.max(1, sat.length)) * Math.PI * 2 - Math.PI / 2;
      const nx = cx + Math.cos(angle) * (radius + (idx % 2) * 14);
      const ny = cy + Math.sin(angle) * (radius - 10);
      const stroke = n.kind === 'alert' ? 'var(--crimson)' : n.kind === 'port' ? 'var(--sky)' : 'var(--border-strong)';
      const fill = n.kind === 'alert' ? 'var(--crimson)' : n.kind === 'port' ? 'var(--sky)' : 'var(--muted)';
      edgesHtml += `<line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="${stroke}" stroke-width="${n.kind === 'alert' ? '1.6' : '1'}" opacity="0.72" />`;
      nodesHtml += `
        <g transform="translate(${nx.toFixed(1)},${ny.toFixed(1)})">
          <circle r="${n.kind === 'alert' ? 6 : 4.5}" fill="${fill}" />
          <text y="14" text-anchor="middle" fill="var(--fg-soft)" font-size="9.5" font-family="var(--mono)">${escHtml(String(n.label || '').slice(0, 18))}</text>
        </g>`;
    });

    const rootNode = nodes[0];
    nodesHtml += `
      <g transform="translate(${cx},${cy})">
        <circle r="11" fill="var(--crimson-soft)" stroke="var(--crimson)" stroke-width="1.8" />
        <circle r="4.5" fill="var(--crimson)" />
        <text y="22" text-anchor="middle" fill="var(--fg)" font-weight="600" font-size="10.5" font-family="var(--mono)">${escHtml(rootNode.label || 'workspace')}</text>
      </g>`;

    svg.innerHTML = edgesHtml + nodesHtml;
  }

  renderSparkline();
)JS";
  return js;
}

} // namespace hhr_hack
