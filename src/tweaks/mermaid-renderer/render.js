// Runs in a hidden extension frame on github.com. Mermaid draws here so that
// GitHub's CSS can't skew its text measuring, its scratch elements stay out
// of GitHub's page, and the several-megabyte library only loads on pages
// that show a diagram. The content script sends a diagram and gets SVG back.
(() => {
  const PAGE_ORIGIN = "https://github.com";
  const mermaid = globalThis.mermaid;
  let count = 0;

  // Mermaid only knows its diagram types once initialized, and draw() needs
  // the type before it can settle the config.
  mermaid.initialize({ startOnLoad: false });

  function kindOf(source) {
    try {
      return mermaid.detectType(source);
    } catch {
      return "";
    }
  }

  // Diagram types leave different amounts of empty space around themselves.
  // Crop to what was drawn, plus a little room for strokes and arrowheads.
  const MARGIN = 8;
  function trimmed(svgText) {
    const host = document.createElement("div");
    host.style.cssText = "position:absolute;left:0;top:0;visibility:hidden";
    host.innerHTML = svgText;
    document.body.append(host);
    try {
      const svg = host.querySelector("svg");
      const view = (svg.getAttribute("viewBox") || "").split(/[\s,]+/).map(Number);
      // A Gantt "today" marker outside the chart's dates is never seen, but
      // would still stretch the measured box.
      for (const line of svg.querySelectorAll("line.today")) {
        const x = Number(line.getAttribute("x1"));
        if (x < view[0] || x > view[0] + view[2]) line.remove();
      }
      // Journey and timeline baselines run well past the last item. Measure
      // without them, then cut them to what was measured.
      const baselines = [...svg.querySelectorAll('line[marker-end][stroke-width="4"]')];
      baselines.forEach((line) => (line.style.display = "none"));
      const box = svg.getBBox();
      for (const line of baselines) {
        line.style.display = "";
        const end = box.x + box.width;
        if (Number(line.getAttribute("x2")) > end) line.setAttribute("x2", end);
      }
      if (view.length !== 4 || !(box.width > 0 && box.height > 0)) return svgText;
      // Only ever crop: some diagrams park invisible shapes outside the view.
      const left = Math.max(view[0], box.x - MARGIN);
      const top = Math.max(view[1], box.y - MARGIN);
      const right = Math.min(view[0] + view[2], box.x + box.width + MARGIN);
      const bottom = Math.min(view[1] + view[3], box.y + box.height + MARGIN);
      if (!(right > left && bottom > top)) return svgText;
      svg.setAttribute("viewBox", [left, top, right - left, bottom - top].join(" "));
      return svg.outerHTML;
    } catch {
      return svgText;
    } finally {
      host.remove();
    }
  }

  // Mermaid's config is global and kept between draws, so it is reset before
  // each one, and draws run one at a time.
  async function draw({ source, config, flowchartLayout, trim, width }) {
    mermaid.mermaidAPI.globalReset();
    const kind = kindOf(source);
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      ...config,
      // A Gantt chart has no natural width; it is drawn to the width given.
      gantt: { ...config.gantt, useWidth: width },
      // Dagre packs flowchart subgraphs far tighter than the default layout,
      // but mishandles edges into composite states and breaks mind maps, so
      // it is only used for flowcharts. A diagram's own config still wins.
      ...(flowchartLayout && /^(flowchart|er)/.test(kind) ? { layout: flowchartLayout } : {}),
    });
    const id = `ght-mermaid-${++count}`;
    try {
      const { svg } = await mermaid.render(id, source);
      return { svg: trim ? trimmed(svg) : svg, kind };
    } finally {
      document.getElementById(id)?.remove();
      document.getElementById(`d${id}`)?.remove();
    }
  }

  let queue = Promise.resolve();
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.origin !== PAGE_ORIGIN) return;
    const { type, id, job } = event.data ?? {};
    if (type !== "ght-mermaid-draw") return;
    queue = queue
      .then(() => draw(job))
      .then(
        (result) => ({ type: "ght-mermaid-drawn", id, ...result }),
        (error) => ({ type: "ght-mermaid-drawn", id, error: String(error?.message ?? error) })
      )
      .then((reply) => window.parent.postMessage(reply, PAGE_ORIGIN));
  });

  window.parent.postMessage({ type: "ght-mermaid-ready" }, PAGE_ORIGIN);
})();
