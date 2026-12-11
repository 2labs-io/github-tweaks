// Mermaid renderer: draws Mermaid diagrams in the page with a current Mermaid
// build and GitHub's colors, in place of GitHub's small embedded frame.
(() => {
  const GT = globalThis.GitHubTweaks;
  const icon = GT.octicon;
  const TWEAK_ID = "mermaidRenderer";
  const ENABLED_CLASS = "ght-mermaid-enabled";
  const FULL_CLASS = "ght-mermaid-full-open";
  const SECTION = 'section[data-type="mermaid"]';

  const MAX_ZOOM = 4;
  const MIN_ZOOM = 0.2;
  const ZOOM_STEP = 1.25;
  // A diagram wider than its column is only shrunk this far before it pans
  // instead, so the text stays readable.
  const READABLE_SCALE = 0.8;
  const FULL_PADDING = 32;
  // Padding and border around an inline drawing; keep in step with the CSS.
  const FRAME_INSET = 2 * (20 + 1);
  const FONT_FAMILY =
    '-apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif';

  // ---------------------------------------------------------------------------
  // Palette: the page's Primer colors, or a fixed light/dark set

  // Primer's default light and dark values, used when a variable is missing
  // and when a diagram is switched to a mode whose theme CSS isn't loaded.
  const PALETTES = {
    light: {
      bg: "#ffffff",
      fg: "#1f2328",
      muted: "#59636e",
      subtle: "#f6f8fa",
      border: "#d1d9e0",
      accent: "#0969da",
      attention: "#9a6700",
      note: "#fff8c5",
      noteBorder: "#e3c770",
      series: ["#0969da", "#1a7f37", "#8250df", "#bc4c00", "#bf3989", "#179b9b", "#9a6700", "#d1242f"],
      // Fills that carry white text (pie slices, branch labels, mind map nodes).
      solid: ["#0969da", "#1a7f37", "#8250df", "#bc4c00", "#bf3989", "#1b7c83", "#9a6700", "#cf222e"],
    },
    dark: {
      bg: "#0d1117",
      fg: "#f0f6fc",
      muted: "#9198a1",
      subtle: "#151b23",
      border: "#3d444d",
      accent: "#4493f8",
      attention: "#d29922",
      note: "#272115",
      noteBorder: "#6c5417",
      series: ["#4493f8", "#3fb950", "#ab7df8", "#db6d28", "#db61a2", "#39c5cf", "#d29922", "#f85149"],
      solid: ["#1f6feb", "#238636", "#7d4fd6", "#b4501a", "#b8437f", "#1b7c83", "#9e6a03", "#da3633"],
    },
  };
  const SERIES_VARIABLES = [
    "--fgColor-accent",
    "--fgColor-success",
    "--fgColor-done",
    "--fgColor-severe",
    "--fgColor-sponsors",
    null,
    "--fgColor-attention",
    "--fgColor-danger",
  ];

  const scope = document.createElement("span");
  const probe = document.createElement("span");
  scope.style.display = "none";
  scope.append(probe);
  const pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true });

  const toHex = (rgb) => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
  const toRgb = (color) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const isDark = (color) => {
    const [r, g, b] = toRgb(color);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
  };
  // `amount` of `color` laid over `base`.
  function mix(color, base, amount) {
    const [a, b] = [toRgb(color), toRgb(base)];
    return toHex(a.map((c, i) => c * amount + b[i] * (1 - amount)));
  }

  // Mermaid only takes hex colors, so resolve the variable and flatten any
  // transparency onto `over`.
  function resolve(variable, fallback, over) {
    probe.style.color = "";
    probe.style.color = `var(${variable}, ${fallback})`;
    pixel.clearRect(0, 0, 1, 1);
    if (over) {
      pixel.fillStyle = over;
      pixel.fillRect(0, 0, 1, 1);
    }
    pixel.fillStyle = fallback;
    pixel.fillStyle = getComputedStyle(probe).color;
    pixel.fillRect(0, 0, 1, 1);
    return toHex([...pixel.getImageData(0, 0, 1, 1).data.slice(0, 3)]);
  }

  // `mode` is "light" or "dark" to force one, or null to follow the page.
  function readPalette(mode) {
    const html = document.documentElement;
    for (const name of ["data-color-mode", "data-light-theme", "data-dark-theme"]) scope.removeAttribute(name);
    if (mode) {
      // GitHub scopes its theme variables to these attributes, so a nested
      // element can ask for the user's own light or dark theme.
      scope.setAttribute("data-color-mode", mode);
      scope.setAttribute("data-light-theme", html.getAttribute("data-light-theme") || "light");
      scope.setAttribute("data-dark-theme", html.getAttribute("data-dark-theme") || "dark");
    }
    if (!scope.isConnected) html.append(scope);
    {
      const guess = PALETTES[mode ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")];
      const bg = resolve("--bgColor-default", guess.bg);
      const dark = isDark(bg);
      // That theme's stylesheet isn't on the page: use the fixed set.
      if (mode && dark !== (mode === "dark")) return { ...PALETTES[mode], dark: mode === "dark" };
      const base = PALETTES[dark ? "dark" : "light"];
      const on = (variable, fallback) => resolve(variable, fallback, bg);
      return {
        dark,
        bg,
        fg: on("--fgColor-default", base.fg),
        muted: on("--fgColor-muted", base.muted),
        subtle: on("--bgColor-muted", base.subtle),
        border: on("--borderColor-default", base.border),
        accent: on("--fgColor-accent", base.accent),
        attention: on("--fgColor-attention", base.attention),
        note: on("--bgColor-attention-muted", base.note),
        noteBorder: on("--borderColor-attention-muted", base.noteBorder),
        series: base.series.map((color, i) => (SERIES_VARIABLES[i] ? on(SERIES_VARIABLES[i], color) : color)),
        solid: base.solid,
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Styles: how a palette becomes Mermaid config and finishing touches

  // "github": Mermaid's base theme fed with the palette, then polished.
  function githubConfig(p) {
    const tint = (color, amount) => mix(color, p.bg, amount);
    // On dark, a touch lighter than Primer's subtle background, so nodes sit
    // on top of a tinted subgraph instead of reading as holes in it.
    const node = p.dark ? mix(p.muted, p.bg, 0.11) : p.bg;
    // Primer's default border is too pale to carry a shape on white.
    const outline = p.dark ? p.border : mix(p.muted, p.bg, 0.55);
    const variables = {
      darkMode: p.dark,
      fontFamily: FONT_FAMILY,
      fontSize: "14px",
      background: p.bg,
      textColor: p.fg,
      titleColor: p.fg,
      lineColor: p.muted,
      primaryColor: node,
      primaryTextColor: p.fg,
      primaryBorderColor: outline,
      secondaryColor: tint(p.accent, 0.12),
      secondaryTextColor: p.fg,
      secondaryBorderColor: p.border,
      tertiaryColor: p.subtle,
      tertiaryTextColor: p.fg,
      tertiaryBorderColor: p.border,
      mainBkg: node,
      nodeBorder: outline,
      clusterBkg: p.subtle,
      clusterBorder: p.border,
      edgeLabelBackground: p.bg,
      // Sequence
      actorBkg: node,
      actorBorder: outline,
      actorTextColor: p.fg,
      actorLineColor: p.border,
      signalColor: p.muted,
      signalTextColor: p.fg,
      labelBoxBkgColor: p.subtle,
      labelBoxBorderColor: p.border,
      labelTextColor: p.fg,
      loopTextColor: p.fg,
      noteBkgColor: p.note,
      noteTextColor: p.fg,
      noteBorderColor: p.noteBorder,
      activationBkgColor: tint(p.accent, 0.2),
      activationBorderColor: tint(p.accent, p.dark ? 0.55 : 0.8),
      sequenceNumberColor: p.bg,
      // Gantt
      sectionBkgColor: p.subtle,
      altSectionBkgColor: p.bg,
      sectionBkgColor2: p.subtle,
      gridColor: p.border,
      taskBkgColor: tint(p.accent, 0.2),
      taskBorderColor: tint(p.accent, 0.6),
      taskTextColor: p.fg,
      taskTextLightColor: p.fg,
      taskTextDarkColor: p.fg,
      taskTextOutsideColor: p.fg,
      activeTaskBkgColor: tint(p.accent, 0.45),
      activeTaskBorderColor: p.accent,
      doneTaskBkgColor: tint(p.muted, 0.25),
      doneTaskBorderColor: tint(p.muted, 0.6),
      critBkgColor: tint(p.series[7], 0.3),
      critBorderColor: p.series[7],
      todayLineColor: p.series[7],
      // State, class, ER
      labelBackgroundColor: p.bg,
      compositeBackground: p.bg,
      compositeTitleBackground: p.subtle,
      altBackground: p.subtle,
      classText: p.fg,
      rowOdd: node,
      rowEven: p.dark ? tint(p.muted, 0.26) : p.subtle,
      // Pie
      pieTitleTextColor: p.fg,
      pieTitleTextSize: "16px",
      pieSectionTextSize: "14px",
      pieLegendTextSize: "14px",
      pieSectionTextColor: "#ffffff",
      pieLegendTextColor: p.fg,
      pieStrokeColor: p.bg,
      pieStrokeWidth: "2px",
      pieOuterStrokeColor: p.border,
      pieOuterStrokeWidth: "1px",
      pieOpacity: "1",
      // Git graph
      commitLabelColor: p.fg,
      commitLabelBackground: p.subtle,
      tagLabelColor: p.fg,
      tagLabelBackground: p.subtle,
      tagLabelBorder: p.border,
      // Quadrant chart
      quadrant1Fill: tint(p.series[0], 0.1),
      quadrant2Fill: tint(p.series[1], 0.1),
      quadrant3Fill: p.subtle,
      quadrant4Fill: tint(p.dark ? p.attention : "#d4a72c", p.dark ? 0.12 : 0.14),
      quadrant1TextFill: p.fg,
      quadrant2TextFill: p.fg,
      quadrant3TextFill: p.fg,
      quadrant4TextFill: p.fg,
      quadrantPointFill: p.accent,
      quadrantPointTextFill: p.fg,
      quadrantXAxisTextFill: p.muted,
      quadrantYAxisTextFill: p.muted,
      quadrantTitleFill: p.fg,
      quadrantInternalBorderStrokeFill: p.border,
      quadrantExternalBorderStrokeFill: p.border,
      // XY chart
      xyChart: {
        backgroundColor: p.bg,
        titleColor: p.fg,
        xAxisLabelColor: p.muted,
        xAxisTitleColor: p.muted,
        xAxisTickColor: p.border,
        xAxisLineColor: p.border,
        yAxisLabelColor: p.muted,
        yAxisTitleColor: p.muted,
        yAxisTickColor: p.border,
        yAxisLineColor: p.border,
        plotColorPalette: [p.solid[0], p.series[3], p.solid[1], p.solid[2], p.solid[4], p.solid[5]].join(","),
      },
    };
    p.solid.forEach((color, i) => {
      variables[`pie${i + 1}`] = color;
      variables[`git${i}`] = color;
      variables[`gitBranchLabel${i}`] = "#ffffff";
      variables[`gitInv${i}`] = "#ffffff";
      variables[`cScale${i}`] = color;
      variables[`cScaleLabel${i}`] = "#ffffff";
      variables[`cScaleInv${i}`] = p.fg;
      variables[`fillType${i}`] = tint(p.series[i], 0.16);
    });
    return {
      theme: "base",
      themeVariables: variables,
      // Sequence diagrams size their text from this, not from their own keys.
      fontSize: 14,
      // Part of Mermaid's own stylesheet, so it is measured before layout.
      themeCSS: [
        ".cluster-label{font-weight:600}",
        ".cluster-label p{padding:0 10px}",
        ".edgeLabel p{padding:0 5px;font-size:13px}",
        ".edgeTerminals p{font-size:13px!important;padding:0}",
        ".commit-label,.tag-label{font-size:12px!important}",
        ".titleText,.pieTitleText{font-size:16px!important;font-weight:600}",
        ".label.name .nodeLabel{font-weight:600}",
        ".grid .tick text{font-size:11px}",
      ].join(""),
      // The flat look matches GitHub's UI.
      look: "classic",
      flowchart: {
        wrappingWidth: 220,
        nodeSpacing: 40,
        rankSpacing: 48,
        padding: 14,
        subGraphTitleMargin: { top: 8, bottom: 4 },
      },
      sequence: { messageFontSize: 14, actorFontSize: 14, noteFontSize: 13, actorMargin: 56, height: 46 },
      gantt: { fontSize: 12, sectionFontSize: 12, barHeight: 22, barGap: 6, topPadding: 52, leftPadding: 88, gridLineStartPadding: 47, rightPadding: 40 },
      // Room for a relationship's label between its two end markers.
      er: { rankSpacing: 110 },
      sankey: { linkColor: "source" },
      journey: {
        actorColours: p.series,
        sectionFills: p.series.map((color) => tint(color, p.dark ? 0.22 : 0.14)),
        sectionColours: [p.fg],
      },
      xyChart: {
        titleFontSize: 16,
        xAxis: { axisLineWidth: 1, tickWidth: 1, labelFontSize: 12, titleFontSize: 13 },
        yAxis: { axisLineWidth: 1, tickWidth: 1, labelFontSize: 12, titleFontSize: 13 },
      },
      quadrantChart: { titleFontSize: 16, quadrantLabelFontSize: 14, pointLabelFontSize: 12, xAxisLabelFontSize: 13, yAxisLabelFontSize: 13 },
      pie: { textPosition: 0.72 },
    };
  }

  // "mermaid": Mermaid's own light or dark theme, untouched.
  function mermaidConfig(p) {
    return { theme: p.dark ? "dark" : "default", look: "classic" };
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  const RADIUS = 6;
  // Flowchart "(rounded)" nodes get a clearly larger radius than "[square]"
  // ones, so the shape the author picked still shows.
  const ROUND_RADIUS = 14;
  const ROUNDED = [
    "rect.actor",
    "rect.note",
    "rect.task",
    ".statediagram-note rect",
    ".cluster rect",
    "rect.labelBox",
  ];

  function svgEl(name, attributes) {
    const el = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
    return el;
  }

  // Class and entity boxes are drawn as plain paths with square corners and
  // no header. Swap the outline for a rounded one and shade the name row, so
  // they match the other node shapes.
  let clipCount = 0;
  function frameBoxes(svg, p) {
    const numbers = (path) => (path?.getAttribute("d")?.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    for (const node of svg.querySelectorAll("g.node")) {
      const outer = node.querySelector(":scope > g.outer-path");
      const [fillPath, strokePath] = outer?.querySelectorAll(":scope > path") ?? [];
      if (!fillPath || !strokePath || (outer.getAttribute("style") || "").trim()) continue;
      const corners = numbers(fillPath);
      if (corners.length !== 8) continue;
      const xs = corners.filter((_, i) => i % 2 === 0);
      const ys = corners.filter((_, i) => i % 2 === 1);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      if (x1 - x0 < RADIUS * 2 || y1 - y0 < RADIUS * 2) continue;
      const box = { x: x0, y: y0, width: x1 - x0, height: y1 - y0, rx: RADIUS, ry: RADIUS };
      const stroke = strokePath.getAttribute("stroke") || p.border;

      // The first full-width divider closes the name row.
      const dividerY = [...node.querySelectorAll("g.divider > path:first-child")]
        .map(numbers)
        .filter((d) => {
          const dx = d.filter((_, i) => i % 2 === 0);
          return d.length >= 4 && Math.max(...dx) - Math.min(...dx) > (x1 - x0) * 0.9;
        })
        .map((d) => d[1])
        .sort((a, b) => a - b)[0];

      // Inline styles, because Mermaid's stylesheet fills every rect in a node.
      const fill = fillPath.getAttribute("fill") || p.bg;
      outer.replaceChildren(svgEl("rect", { ...box, style: `fill:${fill};stroke:none` }));
      if (dividerY > y0 + RADIUS && dividerY < y1) {
        const r = RADIUS;
        const d = `M${x0} ${dividerY}V${y0 + r}Q${x0} ${y0} ${x0 + r} ${y0}H${x1 - r}Q${x1} ${y0} ${x1} ${y0 + r}V${dividerY}Z`;
        const header = p.dark ? mix(p.muted, p.bg, 0.36) : mix(p.muted, p.bg, 0.1);
        outer.append(svgEl("path", { d, style: `fill:${header};stroke:none` }));
      }
      // Row fills are square; clip them to the rounded outline.
      const rows = node.querySelectorAll(":scope > g.row-rect-odd, :scope > g.row-rect-even");
      if (rows.length) {
        const id = `ght-clip-${++clipCount}`;
        const clip = svgEl("clipPath", { id });
        clip.append(svgEl("rect", box));
        node.prepend(clip);
        rows.forEach((row) => row.setAttribute("clip-path", `url(#${id})`));
      }
      // Drawn last so row fills can't cover the rounded border.
      node.append(svgEl("rect", { ...box, style: `fill:none;stroke:${stroke};stroke-width:1px` }));
    }
  }

  // Mermaid places Gantt axis labels without checking they fit. Drop the
  // ones that would run into the label before them. The grid also moves
  // above the section bands, which would otherwise hide it once opaque.
  function thinTicks(svg) {
    const grid = svg.querySelector("g.grid");
    const tasks = svg.querySelector("rect.task")?.parentNode;
    if (grid && tasks?.parentNode === grid.parentNode) tasks.before(grid);
    let end = -Infinity;
    let last = null;
    for (const tick of svg.querySelectorAll("g.grid > g.tick")) {
      const x = Number(tick.getAttribute("transform")?.match(/translate\(\s*(-?[\d.]+)/)?.[1]);
      const text = tick.querySelector("text");
      if (!text || Number.isNaN(x)) continue;
      const half = (text.textContent.length * 6.2) / 2;
      // The gridline goes too: one without a label reads as a glitch. A
      // label that repeats the one before it is dropped the same way.
      if (x - half < end + 6 || text.textContent === last) tick.remove();
      else {
        end = x + half;
        last = text.textContent;
      }
    }
  }

  // An edge label's backing hides the line behind the text, so it has to be
  // the color of whatever the label sits on: the canvas, or the subgraph or
  // composite state it falls inside.
  function matchLabelBackings(svg, p, stateFill) {
    const number = (el, name) => Number(el.getAttribute(name));
    const boxes = [...svg.querySelectorAll("g.cluster, g.statediagram-cluster")]
      .map((cluster) => {
        const rect = cluster.querySelector(":scope > rect");
        if (!rect) return null;
        const isState = cluster.classList.contains("statediagram-cluster");
        const [x, y, width, height] = ["x", "y", "width", "height"].map((name) => number(rect, name));
        return { root: cluster.closest("g.root"), x, y, width, height, fill: isState ? stateFill : rect.style.fill };
      })
      .filter((box) => box?.fill && box.width > 0);
    if (!boxes.length) return;

    for (const label of svg.querySelectorAll("g.edgeLabel")) {
      const at = label.getAttribute("transform")?.match(/translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/);
      if (!at) continue;
      const [x, y] = [Number(at[1]), Number(at[2])];
      const root = label.closest("g.root");
      // Positions are only comparable within one group; pick the innermost box.
      const inside = boxes
        .filter((b) => b.root === root && x > b.x && x < b.x + b.width && y > b.y && y < b.y + b.height)
        .sort((a, b) => a.width * a.height - b.width * b.height)[0];
      if (!inside) continue;
      label.querySelectorAll(".labelBkg, p").forEach((el) => el.style.setProperty("background-color", inside.fill, "important"));
      label.querySelectorAll("rect").forEach((el) => el.style.setProperty("fill", inside.fill, "important"));
    }
  }

  // Finishing touches for the "github" style, applied to the finished drawing
  // so the diagram's source is never changed. Mermaid's own rules are scoped
  // to the drawing's id, hence the !important.
  function polish(svg, p) {
    const stateFill = mix(p.muted, p.bg, 0.07);
    const css = [
      `${ROUNDED.join(",")}{rx:${RADIUS}px!important;ry:${RADIUS}px!important}`,
      `.cluster rect{rx:8px!important;ry:8px!important}`,
      `.legend rect{rx:3px;ry:3px}`,
      `.flowchart-link,.relation,.transition,.relationshipLine,.messageLine0,.messageLine1{stroke-width:1.5px!important}`,
      // Mermaid leaves edge-label backings half transparent, so the line
      // shows through the text.
      `.edgeLabel rect{fill:${p.bg}!important;opacity:1!important}`,
      `.edgeLabel .labelBkg,.edgeLabel p{background-color:${p.bg}!important}`,
      // Edge labels are secondary to the shapes they connect.
      `.edgeLabel,.edgeLabel p,.edgeLabel span,.edgeTerminals p{color:${p.muted}!important}`,
      // Entity tables: names lead, types and keys recede.
      `.attribute-type .nodeLabel,.attribute-keys .nodeLabel{color:${p.muted}!important}`,
      // Composite states: one border, not two.
      `.statediagram-cluster rect.outer{rx:8px!important;ry:8px!important}`,
      `.statediagram-cluster rect.outer{fill:${stateFill}!important}`,
      `.statediagram-cluster rect.inner{fill:none!important;stroke:none!important}`,
      // Mind map nodes carry an underline in a clashing color.
      `line[class^="node-line"]{stroke-opacity:0!important}`,
      // Entity-relationship "zero" circles are hard-coded white.
      `marker.er circle{fill:${p.bg}!important}`,
      // Sequence numbers: a solid badge with readable text.
      `marker[id$="sequencenumber"] circle{fill:${mix(p.muted, p.bg, p.dark ? 0.4 : 0.22)}!important}`,
      `.sequenceNumber{fill:${p.fg}!important}`,
      // Sequence frames (alt, loop): a clear dashed outline.
      `.loopLine{stroke:${mix(p.muted, p.bg, 0.7)}!important;stroke-width:1px!important;stroke-dasharray:4 3!important;fill:none!important}`,
      // Gantt: a calm grid, visible bands, and the same stroke as everything else.
      `.grid .tick{opacity:1!important}`,
      `.grid .tick line{stroke:${mix(p.border, p.bg, p.dark ? 0.9 : 0.7)}!important}`,
      `.section{opacity:1!important}`,
      `.section0,.section2{fill:${p.subtle}!important}`,
      `.section1,.section3{fill:${p.bg}!important}`,
      `rect.task{stroke-width:1px!important}`,
      // Git commit labels: an opaque backing, so branch lines pass behind.
      // Git commit labels: a halo around the letters instead of a block
      // behind them, so a branch line passing under is barely interrupted.
      `.commit-label-bkg{opacity:0!important}`,
      `.commit-label{fill:${p.fg}!important;paint-order:stroke;stroke:${p.bg};stroke-width:5px;stroke-linejoin:round}`,
      // Git graph: lighter lines and dots, closer to GitHub's own network graph.
      `.arrow{stroke-width:5px!important}`,
      `circle.commit{r:8px}`,
      `circle.commit-merge{r:4.5px}`,
      `.milestoneText{font-style:normal!important}`,
      `rect.milestone{fill:${p.accent}!important;stroke:${p.accent}!important}`,
      `.loopText,.loopText tspan,svg[aria-roledescription="sequence"] .sectionTitle{fill:${p.muted}!important}`,
      // Journey: Primer colors for the faces, legend dots and task lines.
      `.face{fill:${p.dark ? p.attention : "#d4a72c"}!important;stroke:${p.dark ? p.attention : "#d4a72c"}!important}`,
      `.face + g circle,.face + g .mouth{fill:${p.bg}!important;stroke:${p.bg}!important}`,
      `.legend circle,circle[class^="actor-"]{stroke:${p.bg}!important}`,
      `.task-line{stroke:${p.border}!important}`,
      // Mermaid brightens timeline events with a filter, which washes a tint
      // out to white on light and shifts its hue.
      `.eventWrapper{filter:none!important}`,
      // Journey tasks sit a step lighter than their section header.
      `rect.task{fill-opacity:0.45!important}`,
      // XY chart bars: slightly softened, with rounded corners.
      `svg[aria-roledescription="xychart"] .plot rect{rx:2px;ry:2px;fill-opacity:0.9}`,
      ...p.series.map((color, i) => `circle.actor-${i}{fill:${color}!important}`),
      // Journey and timeline baselines are hard-coded black; make them quiet rules.
      `line[stroke="black"]{stroke:${p.muted}!important}`,
      `line[stroke="black"][stroke-width="4"]{stroke-width:2px!important}`,
      `line[stroke="black"][stroke-width="2"]{stroke-width:1px!important}`,
      `marker[id$="arrowhead"] path{fill:${p.muted}!important}`,
      // Journey and timeline: the same title as every other chart.
      `svg[aria-roledescription="journey"] text[font-size="4ex"],svg[aria-roledescription="timeline"] text[font-size="4ex"]{font-size:16px!important;font-weight:600!important;font-family:${FONT_FAMILY.replace(/"/g, "'")}!important;fill:${p.fg}!important}`,
      `svg[aria-roledescription="xychart"] .chart-title text,svg[aria-roledescription="quadrantChart"] .title text{font-weight:600}`,
      // Sankey: links take their source's color, see-through.
      `svg[aria-roledescription="sankey"] .links path{stroke-opacity:${p.dark ? 0.5 : 0.38}!important}`,
      // Git commit labels sit just left of their commit, clear of a branch
      // line that leaves it straight down.
      `.commit-labels{transform:translate(-9px,3px)}`,
      `.grid .tick text{fill:${p.muted}!important}`,
    ];

    // Give each subgraph its own faint tint so groups read as groups.
    // Anything the diagram styled itself is left alone.
    svg.querySelectorAll("g.cluster").forEach((cluster, i) => {
      const rect = cluster.querySelector(":scope > rect");
      if (!rect || /fill|stroke/.test(rect.getAttribute("style") || "")) return;
      const color = p.series[i % p.series.length];
      rect.style.fill = mix(color, p.bg, p.dark ? 0.1 : 0.06);
      rect.style.stroke = mix(color, p.bg, p.dark ? 0.5 : 0.4);
      const title = mix(color, p.fg, p.dark ? 0.45 : 0.6);
      cluster.querySelectorAll(".cluster-label text, .cluster-label span, .cluster-label p").forEach((label) => {
        label.style.fill = title;
        label.style.color = title;
      });
    });

    // A composite state's title sits hard against its top border.
    svg.querySelectorAll(".statediagram-cluster > .cluster-label").forEach((label) => {
      const at = label.getAttribute("transform")?.match(/translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/);
      if (at) label.setAttribute("transform", `translate(${at[1]}, ${Number(at[2]) + 6})`);
    });

    // Node boxes: soften square corners, and keep rounded ones visibly rounder.
    // (States are always rounded in Mermaid, so they take the standard radius.)
    for (const rect of svg.querySelectorAll(".node rect.label-container")) {
      const chosen = Number(rect.getAttribute("rx")) > 0 && !rect.closest(".statediagram-state");
      const radius = chosen ? ROUND_RADIUS : RADIUS;
      rect.style.setProperty("rx", `${radius}px`, "important");
      rect.style.setProperty("ry", `${radius}px`, "important");
    }

    // State transitions: the same solid arrowhead as flowchart edges.
    svg.querySelectorAll('marker[id$="barbEnd"] > path').forEach((path) => path.setAttribute("d", "M 19,7 L 9.5,11 L 9.5,3 Z"));

    // Sankey: Mermaid's fixed palette, mapped onto ours in order of use.
    if (svg.getAttribute("aria-roledescription") === "sankey") {
      const mapped = new Map();
      for (const rect of svg.querySelectorAll(".nodes rect[fill]")) {
        const from = rect.getAttribute("fill");
        if (!mapped.has(from)) mapped.set(from, p.solid[mapped.size % p.solid.length]);
        rect.setAttribute("fill", mapped.get(from));
      }
      for (const stop of svg.querySelectorAll("stop[stop-color]")) {
        const to = mapped.get(stop.getAttribute("stop-color"));
        if (to) stop.setAttribute("stop-color", to);
      }
      for (const link of svg.querySelectorAll(".links path[stroke]")) {
        const to = mapped.get(link.getAttribute("stroke"));
        if (to) link.setAttribute("stroke", to);
      }
    }

    // Requirement diagrams spell stereotypes with ASCII; use the real marks,
    // as class diagrams do.
    if (svg.getAttribute("aria-roledescription") === "requirement") {
      const walker = document.createTreeWalker(svg, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.nodeValue.includes("<<")) continue;
        node.nodeValue = node.nodeValue.replace(/<<\s*(.+?)\s*>>/g, "«$1»");
        // The text is now narrower than the box Mermaid measured for it.
        const cell = node.parentElement?.closest("foreignObject")?.firstElementChild;
        if (cell) cell.style.cssText += ";display:block;width:100%;text-align:center";
      }
    }

    // Mind maps and timelines fill every node solid, which is loud next to
    // everything else. Keep that for the root, branches and period headers;
    // leaves and events get a tint of the same hue, like subgraphs do.
    const quiet = (node) => {
      const section = Number([...node.classList].find((name) => /^section--?\d+$/.test(name))?.slice(8));
      if (Number.isNaN(section)) return;
      // The solid shade on light so the hue matches its branch or period; the
      // brighter one on dark, where a tint of the solid shade turns muddy.
      const color = (p.dark ? p.series : p.solid)[(section + 1) % p.series.length];
      node.querySelectorAll("path.node-bkg, rect, circle, polygon").forEach((shape) => {
        shape.style.setProperty("fill", mix(color, p.bg, p.dark ? 0.3 : 0.14), "important");
        shape.style.setProperty("stroke", mix(color, p.bg, p.dark ? 0.8 : 0.5), "important");
        shape.style.setProperty("stroke-width", "1px", "important");
      });
      node.querySelectorAll("text, tspan").forEach((text) => text.style.setProperty("fill", p.fg, "important"));
      node.querySelectorAll("span, p, div").forEach((text) => text.style.setProperty("color", p.fg, "important"));
    };
    const parents = new Set(
      [...svg.querySelectorAll('path[data-id^="edge_"]')].map((edge) => edge.getAttribute("data-id").split("_")[1])
    );
    for (const node of svg.querySelectorAll("g.mindmap-node:not(.section-root)")) {
      if (!parents.has(node.id.split("node_")[1])) quiet(node);
    }
    svg.querySelectorAll(".eventWrapper g.timeline-node").forEach(quiet);
    // Timeline boxes are rounded on top only; round the bottom to match.
    for (const path of svg.querySelectorAll("g.timeline-node path.node-bkg")) {
      const m = path.getAttribute("d")?.match(/^M0 [\d.]+ v-[\d.]+ q0,-5,5,-5 h([\d.]+) q5,0,5,5 v([\d.]+) H0 Z$/);
      if (!m) continue;
      const [w, h] = [Number(m[1]), Number(m[2]) - 5];
      path.setAttribute("d", `M0 5 q0,-5,5,-5 h${w} q5,0,5,5 v${h} q0,5,-5,5 h-${w} q-5,0,-5,-5 Z`);
    }

    // Timeline period labels sit high in their boxes; center one-line labels.
    for (const node of svg.querySelectorAll(".taskWrapper g.timeline-node")) {
      const height = Number(node.querySelector("path.node-bkg")?.getAttribute("d")?.match(/ v([\d.]+) q0,5,-5,5 /)?.[1]) + 10;
      const label = node.querySelector(":scope > g[transform]:not(:first-child)");
      const at = label?.getAttribute("transform")?.match(/translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/);
      if (!at || Number.isNaN(height) || label.querySelectorAll("tspan").length !== 1) continue;
      label.setAttribute("transform", `translate(${at[1]}, ${Number(at[2]) + Math.max(0, (height - 44) / 2)})`);
    }

    // XY chart: faint gridlines at each value tick, behind the bars.
    const plot = svg.querySelector('svg[aria-roledescription="xychart"] g.plot') ?? (svg.matches?.('[aria-roledescription="xychart"]') ? svg.querySelector("g.plot") : null);
    const span = (svg.querySelector(".bottom-axis .axis-line path")?.getAttribute("d")?.match(/-?[\d.]+/g) ?? []).map(Number);
    if (plot && span.length >= 4) {
      const grid = svgEl("g", { class: "ght-grid" });
      for (const tick of svg.querySelectorAll(".left-axis .label text")) {
        const y = Number(tick.getAttribute("transform")?.match(/translate\(\s*-?[\d.]+[\s,]+(-?[\d.]+)/)?.[1]);
        if (Number.isNaN(y) || Math.abs(y - span[1]) < 1) continue;
        grid.append(svgEl("path", { d: `M${span[0]} ${y}H${span[2]}`, fill: "none", stroke: mix(p.border, p.bg, 0.6), "stroke-width": 1 }));
      }
      plot.prepend(grid);

      // Mermaid draws bars down to the bottom of the plot, which is below the
      // lowest tick, so every bar reads taller than its value. End them, and
      // the axis line, at that tick.
      const ticks = [...svg.querySelectorAll(".left-axis .label text")]
        .map((tick) => Number(tick.getAttribute("transform")?.match(/translate\(\s*-?[\d.]+[\s,]+(-?[\d.]+)/)?.[1]))
        .filter((y) => !Number.isNaN(y));
      const base = Math.max(...ticks);
      const vertical = Math.abs(span[1] - span[3]) < 0.5;
      if (ticks.length && vertical && base < span[1] && span[1] - base < 40) {
        for (const bar of plot.querySelectorAll("rect")) {
          const [y, height] = [Number(bar.getAttribute("y")), Number(bar.getAttribute("height"))];
          if (Math.abs(y + height - span[1]) < 2 && base > y) bar.setAttribute("height", base - y);
        }
        svg.querySelector(".bottom-axis .axis-line path").setAttribute("d", `M ${span[0]},${base} L ${span[2]},${base}`);
      }
    }

    // Quadrant point labels touch their dots; drop them a little.
    for (const text of svg.querySelectorAll(".data-point text")) {
      const at = text.getAttribute("transform")?.match(/^translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\)(.*)$/);
      if (at) text.setAttribute("transform", `translate(${at[1]}, ${Number(at[2]) + 4})${at[3]}`);
    }

    // Requirement relationships: the same short dash and arrowhead scale as
    // everything else.
    for (const edge of svg.querySelectorAll("path.relationshipLine.edge-pattern-dashed")) {
      edge.style.setProperty("stroke-dasharray", "4 3", "important");
    }
    for (const marker of svg.querySelectorAll('marker[id*="requirement_arrow"]')) {
      marker.setAttribute("markerUnits", "userSpaceOnUse");
      marker.setAttribute("viewBox", "0 0 20 20");
      marker.setAttribute("markerWidth", 12);
      marker.setAttribute("markerHeight", 12);
      marker.querySelectorAll("path").forEach((path) => path.style.setProperty("stroke-width", "2.5px", "important"));
    }

    // Git graph: Mermaid draws branch lines over commit labels. Put the
    // labels on top, where their halo can keep them readable.
    svg.querySelectorAll("g.commit-labels").forEach((labels) => labels.parentNode.append(labels));

    frameBoxes(svg, p);
    thinTicks(svg);
    matchLabelBackings(svg, p, stateFill);

    const style = svgEl("style", {});
    style.textContent = css.filter(Boolean).join("");
    svg.append(style);
  }

  // Everything needed to draw one diagram: the palette, the Mermaid config,
  // and a key that changes whenever a redraw is needed.
  function readTheme(mode) {
    const styleId = GT.get("mermaidStyle") === "mermaid" ? "mermaid" : "github";
    const palette = readPalette(mode);
    const config = styleId === "github" ? githubConfig(palette) : mermaidConfig(palette);
    return { styleId, palette, config, flowchartLayout: "dagre", key: JSON.stringify([styleId, mode, palette]) };
  }

  // ---------------------------------------------------------------------------
  // Drawing: done by Mermaid in a hidden extension frame (see render.js)

  const FRAME_URL = chrome.runtime.getURL("src/tweaks/mermaid-renderer/render.html");
  const FRAME_ORIGIN = new URL(FRAME_URL).origin;
  const DRAW_TIMEOUT = 20000;
  const jobs = new Map();
  let frame = null;
  let frameReady = null;
  let markReady = null;
  let jobCount = 0;

  window.addEventListener("message", (event) => {
    if (!frame || event.source !== frame.contentWindow || event.origin !== FRAME_ORIGIN) return;
    const data = event.data ?? {};
    if (data.type === "ght-mermaid-ready") markReady?.();
    else if (data.type === "ght-mermaid-drawn") {
      const job = jobs.get(data.id);
      jobs.delete(data.id);
      if (data.error) job?.reject(new Error(data.error));
      else job?.resolve(data);
    }
  });

  function withTimeout(promise, message) {
    let timer;
    const timeout = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(message)), DRAW_TIMEOUT)));
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  // The frame is laid out but invisible and off screen: Mermaid has to
  // measure text, which display:none would prevent.
  function getFrame() {
    if (frame?.isConnected) return frameReady;
    frame?.remove();
    frame = document.createElement("iframe");
    frame.className = "ght-mermaid-frame";
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.src = FRAME_URL;
    frameReady = withTimeout(new Promise((resolve) => (markReady = resolve)), "Mermaid frame did not load");
    frameReady.catch(() => {});
    // On <html>, so GitHub swapping <body> on navigation doesn't drop it.
    document.documentElement.append(frame);
    return frameReady;
  }

  // Mermaid hands back HTML-serialized SVG. Re-serialize it as XML with a
  // fixed size so it can be shown as an image, which keeps whatever a diagram
  // contains inert: no scripts, links or styles reach the page.
  function toImage(svgText, theme) {
    const template = document.createElement("template");
    template.innerHTML = svgText;
    const svg = template.content.querySelector("svg");
    const box = (svg?.getAttribute("viewBox") || "").split(/[\s,]+/).map(Number);
    const [width, height] = [box[2], box[3]];
    if (!(width > 0 && height > 0)) throw new Error("Mermaid returned no drawing");
    svg.setAttribute("width", width);
    svg.setAttribute("height", height);
    svg.style.maxWidth = "";
    if (theme.styleId === "github") polish(svg, theme.palette);
    const xml = new XMLSerializer().serializeToString(svg);
    return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`, width, height };
  }

  // `width` is the space the drawing will get. Some diagrams (Gantt) size
  // themselves to their container, so the frame is set to that width first.
  let queue = Promise.resolve();
  function draw(source, theme, width) {
    const run = async () => {
      await getFrame();
      frame.style.width = `${Math.max(320, Math.round(width))}px`;
      const id = ++jobCount;
      const drawn = new Promise((resolve, reject) => jobs.set(id, { resolve, reject }));
      const job = {
        source,
        config: theme.config,
        flowchartLayout: theme.flowchartLayout,
        trim: theme.styleId === "github",
        width: frame.clientWidth,
      };
      frame.contentWindow.postMessage({ type: "ght-mermaid-draw", id, job }, FRAME_ORIGIN);
      try {
        const { svg, kind } = await withTimeout(drawn, "Mermaid took too long");
        return { ...toImage(svg, theme), kind };
      } finally {
        jobs.delete(id);
      }
    };
    const result = queue.then(run);
    queue = result.catch(() => {});
    return result;
  }

  // ---------------------------------------------------------------------------
  // Viewer

  const views = new WeakMap();
  let fullView = null;
  let dialog = null;

  function readSource(section) {
    try {
      const data = JSON.parse(section.querySelector("[data-json]").getAttribute("data-json")).data;
      if (typeof data === "string") return data;
    } catch {}
    return section.querySelector('pre[lang="mermaid"]')?.textContent ?? null;
  }

  function button(action, label, iconName) {
    return `<button type="button" class="ght-mm-btn" data-action="${action}" aria-label="${label}" data-tip="${label}">${icon(iconName)}</button>`;
  }

  function createView(section) {
    const el = document.createElement("div");
    el.className = "ght-mermaid";
    el.innerHTML = `
      <div class="ght-mm-kind"></div>
      <div class="ght-mm-stage"><img class="ght-mm-image" alt="Mermaid diagram" draggable="false"></div>
      <div class="ght-mm-pan" aria-hidden="true"><span class="ght-mm-pan-thumb"></span></div>
      <div class="ght-mm-toolbar" role="toolbar" aria-label="Diagram controls">
        ${button("zoom-out", "Zoom out", "zoomOut")}
        <button type="button" class="ght-mm-btn ght-mm-zoom" data-action="reset" aria-label="Reset zoom" data-tip="Reset zoom">100%</button>
        ${button("zoom-in", "Zoom in", "zoomIn")}
        <span class="ght-mm-sep"></span>
        ${button("mode", "Switch to light", "sun")}
        <span class="ght-mm-sep"></span>
        ${button("copy", "Copy Mermaid code", "copy")}
        ${button("full", "Full screen", "screenFull")}
      </div>`;
    const view = {
      section,
      el,
      stage: el.querySelector(".ght-mm-stage"),
      image: el.querySelector(".ght-mm-image"),
      zoomLabel: el.querySelector(".ght-mm-zoom"),
      fullButton: el.querySelector('[data-action="full"]'),
      modeButton: el.querySelector('[data-action="mode"]'),
      panThumb: el.querySelector(".ght-mm-pan-thumb"),
      kindLabel: el.querySelector(".ght-mm-kind"),
      mode: null,
      dark: false,
      placeholder: null,
      kind: "",
      drawnWidth: 0,
      source: "",
      themeKey: "",
      token: 0,
      failed: false,
      full: false,
      touched: false,
      width: 0,
      height: 0,
      fit: 1,
      scale: 1,
      x: 0,
      y: 0,
    };

    el.addEventListener("click", (e) => {
      const action = e.target.closest?.("[data-action]")?.dataset.action;
      if (action) onAction(view, action, e.target.closest("[data-action]"));
    });
    view.stage.addEventListener("wheel", (e) => onWheel(view, e), { passive: false });
    view.stage.addEventListener("pointerdown", (e) => onPointerDown(view, e));
    view.stage.addEventListener("dblclick", () => {
      const target = Math.abs(view.scale - 1) < 0.01 ? view.fit : 1;
      setZoom(view, target);
    });
    new ResizeObserver(() => {
      layout(view);
      // A Gantt chart is drawn to fit its container, so redraw it when the
      // column changes width.
      if (view.kind === "gantt" && !view.full && Math.abs(drawingWidth(view) - view.drawnWidth) > 16) scheduleScan(true);
    }).observe(view.stage);
    return view;
  }

  // The scale a diagram opens at: its natural size when it fits, otherwise
  // shrunk to fit, but inline never below the readable floor.
  function restingScale(view) {
    return view.full ? view.fit : Math.max(view.fit, Math.min(1, READABLE_SCALE));
  }

  function layout(view, { reset = false } = {}) {
    if (!view.width) return;
    const stageWidth = view.stage.clientWidth;
    if (!stageWidth) return;
    if (view.full) {
      view.stage.style.height = "";
      const w = stageWidth - FULL_PADDING * 2;
      const h = view.stage.clientHeight - FULL_PADDING * 2;
      view.fit = Math.max(MIN_ZOOM, Math.min(w / view.width, h / view.height, 2));
    } else {
      view.fit = Math.min(1, stageWidth / view.width);
      view.stage.style.height = `${Math.ceil(view.height * restingScale(view))}px`;
    }
    if (reset || !view.touched) {
      view.touched = false;
      view.scale = restingScale(view);
      view.x = 0;
      view.y = 0;
    }
    apply(view);
  }

  function apply(view) {
    const stageWidth = view.stage.clientWidth;
    const stageHeight = view.stage.clientHeight;
    const width = view.width * view.scale;
    const height = view.height * view.scale;
    view.x = width <= stageWidth ? (stageWidth - width) / 2 : Math.min(0, Math.max(stageWidth - width, view.x));
    view.y = height <= stageHeight ? (stageHeight - height) / 2 : Math.min(0, Math.max(stageHeight - height, view.y));
    view.image.style.width = `${width}px`;
    view.image.style.height = `${height}px`;
    view.image.style.transform = `translate(${view.x}px, ${view.y}px)`;
    view.zoomLabel.textContent = `${Math.round(view.scale * 100)}%`;
    const pannable = width > stageWidth + 0.5 || height > stageHeight + 0.5;
    view.el.classList.toggle("is-pannable", pannable);
    view.el.classList.toggle("has-more-left", view.x < -0.5);
    view.el.classList.toggle("has-more-right", width + view.x > stageWidth + 0.5);
    // Shows how much of a wide drawing is in view, and where.
    const wide = width > stageWidth + 0.5;
    view.el.classList.toggle("is-wide", wide);
    if (wide) {
      view.panThumb.style.width = `${(stageWidth / width) * 100}%`;
      view.panThumb.style.left = `${(-view.x / width) * 100}%`;
    }
  }

  // Zooms around a point in the stage (its center by default).
  function setZoom(view, scale, point) {
    const next = Math.min(MAX_ZOOM, Math.max(Math.min(MIN_ZOOM, view.fit), scale));
    const cx = point?.x ?? view.stage.clientWidth / 2;
    const cy = point?.y ?? view.stage.clientHeight / 2;
    view.x = cx - (cx - view.x) * (next / view.scale);
    view.y = cy - (cy - view.y) * (next / view.scale);
    view.scale = next;
    view.touched = true;
    apply(view);
  }

  function onAction(view, action, target) {
    if (action === "zoom-in") setZoom(view, view.scale * ZOOM_STEP);
    else if (action === "zoom-out") setZoom(view, view.scale / ZOOM_STEP);
    else if (action === "reset") layout(view, { reset: true });
    else if (action === "full") (view.full ? closeFull : openFull)(view);
    else if (action === "mode") {
      // Back to following the page when that is what was asked for.
      const wanted = view.dark ? "light" : "dark";
      view.mode = wanted === (readPalette(null).dark ? "dark" : "light") ? null : wanted;
      scan();
    }
    else if (action === "copy") {
      navigator.clipboard.writeText(view.source).then(() => {
        target.innerHTML = icon("check");
        target.classList.add("is-success");
        setTimeout(() => {
          target.innerHTML = icon("copy");
          target.classList.remove("is-success");
        }, 1500);
      });
    }
  }

  // Pinch or ctrl/cmd+wheel zooms at the cursor. A plain wheel pans the
  // diagram where it can, and otherwise scrolls the page as usual.
  function onWheel(view, e) {
    const rect = view.stage.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025));
      setZoom(view, view.scale * factor, { x: e.clientX - rect.left, y: e.clientY - rect.top });
      return;
    }
    const before = { x: view.x, y: view.y };
    view.x -= e.deltaX;
    if (view.full) view.y -= e.deltaY;
    apply(view);
    const moved = view.x !== before.x || view.y !== before.y;
    if (moved) view.touched = true;
    if (moved || view.full) e.preventDefault();
  }

  function onPointerDown(view, e) {
    if (e.button !== 0 || !view.el.classList.contains("is-pannable")) return;
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY, viewX: view.x, viewY: view.y };
    const move = (ev) => {
      view.x = start.viewX + ev.clientX - start.x;
      view.y = start.viewY + ev.clientY - start.y;
      view.touched = true;
      apply(view);
    };
    const end = () => {
      view.el.classList.remove("is-dragging");
      view.stage.removeEventListener("pointermove", move);
      view.stage.removeEventListener("pointerup", end);
      view.stage.removeEventListener("pointercancel", end);
    };
    view.el.classList.add("is-dragging");
    view.stage.setPointerCapture(e.pointerId);
    view.stage.addEventListener("pointermove", move);
    view.stage.addEventListener("pointerup", end);
    view.stage.addEventListener("pointercancel", end);
  }

  // ---------------------------------------------------------------------------
  // Full screen: the same viewer, moved into a modal <dialog> so it sits in
  // the top layer and gets Esc and focus handling from the browser.

  function getDialog() {
    if (dialog) return dialog;
    dialog = document.createElement("dialog");
    dialog.className = "ght-mermaid-dialog";
    dialog.setAttribute("aria-label", "Mermaid diagram");
    dialog.addEventListener("close", () => fullView && restore(fullView));
    // Keep GitHub's single-key shortcuts from firing behind the dialog.
    dialog.addEventListener("keydown", (e) => {
      if (!fullView) return;
      if (e.key === "+" || e.key === "=") setZoom(fullView, fullView.scale * ZOOM_STEP);
      else if (e.key === "-") setZoom(fullView, fullView.scale / ZOOM_STEP);
      else if (e.key === "0") layout(fullView, { reset: true });
      if (e.key !== "Escape") e.stopPropagation();
    });
    return dialog;
  }

  function setFullButton(view) {
    const label = view.full ? "Exit full screen" : "Full screen";
    view.fullButton.innerHTML = icon(view.full ? "screenNormal" : "screenFull");
    view.fullButton.setAttribute("aria-label", label);
    view.fullButton.dataset.tip = label;
  }

  function openFull(view) {
    if (fullView) closeFull(fullView);
    const host = getDialog();
    view.placeholder = document.createElement("div");
    view.placeholder.className = "ght-mm-placeholder";
    view.placeholder.style.height = `${view.el.offsetHeight}px`;
    view.el.replaceWith(view.placeholder);
    host.append(view.el);
    document.body.append(host);
    view.full = true;
    fullView = view;
    view.el.classList.add("is-full");
    setFullButton(view);
    host.style.setProperty("--ght-mm-canvas", view.el.style.getPropertyValue("--ght-mm-canvas"));
    document.documentElement.classList.add(FULL_CLASS);
    host.showModal();
    layout(view, { reset: true });
    view.fullButton.focus();
  }

  function closeFull(view) {
    if (dialog?.open) dialog.close();
    else restore(view);
  }

  function restore(view) {
    if (fullView === view) fullView = null;
    if (!view.full) return;
    view.full = false;
    view.el.classList.remove("is-full");
    setFullButton(view);
    if (view.placeholder?.isConnected) view.placeholder.replaceWith(view.el);
    else view.el.remove();
    view.placeholder = null;
    dialog?.remove();
    document.documentElement.classList.remove(FULL_CLASS);
    layout(view, { reset: true });
  }

  // ---------------------------------------------------------------------------
  // Page hook

  // The width a drawing gets inline: the section, less the frame's padding
  // and border.
  function drawingWidth(view) {
    return (view.section.clientWidth || 800) - FRAME_INSET;
  }

  // Mermaid's ids for diagram types, as words for the card's header.
  const KIND_NAMES = [
    [/^flowchart|^graph/, "Flowchart"],
    [/^sequence/, "Sequence diagram"],
    [/^class/, "Class diagram"],
    [/^state/, "State diagram"],
    [/^er/, "Entity relationship diagram"],
    [/^gantt/, "Gantt chart"],
    [/^pie/, "Pie chart"],
    [/^git/, "Git graph"],
    [/^mindmap/, "Mind map"],
    [/^journey/, "User journey"],
    [/^timeline/, "Timeline"],
    [/^quadrant/, "Quadrant chart"],
    [/^xychart/, "XY chart"],
    [/^sankey/, "Sankey diagram"],
    [/^requirement/, "Requirement diagram"],
    [/^c4/i, "C4 diagram"],
    [/^block/, "Block diagram"],
    [/^architecture/, "Architecture diagram"],
    [/^kanban/, "Kanban board"],
    [/^packet/, "Packet diagram"],
  ];
  function kindName(kind) {
    return KIND_NAMES.find(([pattern]) => pattern.test(kind))?.[1] ?? "Mermaid diagram";
  }

  // Colors the frame around the drawing to match it, and points the mode
  // button at the other mode.
  function paint(view, palette) {
    view.dark = palette.dark;
    // The toolbar and frame take the drawing's colors, not the page's, so a
    // diagram switched to the other mode stays of a piece.
    const colors = {
      "--ght-mm-canvas": palette.bg,
      "--ght-mm-canvas-border": palette.border,
      "--ght-surface": palette.dark ? palette.subtle : palette.bg,
      "--ght-fg": palette.fg,
      "--ght-muted": palette.muted,
      "--ght-border": palette.border,
      "--ght-hover": mix(palette.muted, palette.dark ? palette.subtle : palette.bg, 0.16),
      "--ght-active": mix(palette.muted, palette.dark ? palette.subtle : palette.bg, 0.24),
    };
    for (const [name, value] of Object.entries(colors)) view.el.style.setProperty(name, value);
    if (view.full) dialog?.style.setProperty("--ght-mm-canvas", palette.bg);
    const label = palette.dark ? "Switch to light" : "Switch to dark";
    view.modeButton.innerHTML = icon(palette.dark ? "sun" : "moon");
    view.modeButton.setAttribute("aria-label", label);
    view.modeButton.dataset.tip = label;
  }

  async function render(view, theme) {
    const token = ++view.token;
    try {
      const width = drawingWidth(view);
      const image = await draw(view.source, theme, width);
      if (token !== view.token) return;
      paint(view, theme.palette);
      view.image.src = image.src;
      view.kind = image.kind;
      view.kindLabel.textContent = kindName(image.kind);
      view.image.alt = kindName(image.kind);
      view.drawnWidth = width;
      view.width = image.width;
      view.height = image.height;
      view.failed = false;
      if (!view.full && view.el.parentElement !== view.section) view.section.append(view.el);
      view.section.dataset.ghtMermaid = "ready";
      layout(view, { reset: true });
    } catch (error) {
      if (token !== view.token) return;
      // Leave GitHub's own rendering (and its error message) in place.
      console.debug("[GitHub Tweaks] Mermaid render failed, keeping GitHub's:", error);
      view.failed = true;
      if (view.full) closeFull(view);
      view.el.remove();
      delete view.section.dataset.ghtMermaid;
    }
  }

  function scan() {
    if (fullView && !fullView.section.isConnected) closeFull(fullView);
    if (!GT.isEnabled(TWEAK_ID)) return;
    const sections = document.querySelectorAll(SECTION);
    if (!sections.length) return;
    const themes = new Map();
    for (const section of sections) {
      const source = readSource(section);
      if (!source?.trim()) continue;
      let view = views.get(section);
      const mode = view?.mode ?? null;
      if (!themes.has(mode)) themes.set(mode, readTheme(mode));
      const theme = themes.get(mode);
      const stale = view?.kind === "gantt" && !view.full && Math.abs(drawingWidth(view) - view.drawnWidth) > 16;
      if (view && view.source === source && view.themeKey === theme.key && !stale) {
        // GitHub re-rendered the section and dropped our element: put it back.
        if (!view.failed && !view.full && view.width && view.el.parentElement !== section) {
          section.append(view.el);
          section.dataset.ghtMermaid = "ready";
        }
        continue;
      }
      if (!view) {
        view = createView(section);
        views.set(section, view);
      }
      view.source = source;
      view.themeKey = theme.key;
      render(view, theme);
    }
  }

  let scanTimer = 0;
  function scheduleScan(slow) {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, slow === true ? 300 : 100);
  }

  function syncEnabled() {
    const on = GT.isEnabled(TWEAK_ID);
    document.documentElement.classList.toggle(ENABLED_CLASS, on);
    if (!on && fullView) closeFull(fullView);
    if (on) scheduleScan();
  }

  // GitHub swaps pages and re-renders comments without reloads, and the theme
  // can change under us, so watch the document rather than bind at load.
  // Our own elements come and go as we draw; reacting to those would loop.
  const isOurs = (node) =>
    node === scope ||
    node === frame ||
    (node instanceof Element && !!node.closest(".ght-mermaid, .ght-mermaid-dialog, .ght-mm-placeholder"));
  const concernsPage = (record) => {
    if (isOurs(record.target)) return false;
    if (record.type !== "childList") return true;
    return [...record.addedNodes, ...record.removedNodes].some((node) => !isOurs(node));
  };

  new MutationObserver((records) => {
    if (records.some(concernsPage)) scheduleScan();
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-color-mode", "data-light-theme", "data-dark-theme", "data-json"],
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", scheduleScan);
  document.addEventListener("turbo:before-visit", () => fullView && closeFull(fullView));
  window.addEventListener("popstate", () => fullView && closeFull(fullView));
  GT.onChange(syncEnabled);
  syncEnabled();
})();
