import { isDarkPaper, resolveDrawing, tint } from './mermaidColors';
import { attrs, diagramTheme } from './mermaidSvgTheme';
import { drawingPreset } from './mermaidPresets';
import { paintPresetDetails } from './mermaidPresetDetails';
import { paintStructure, paintC4 } from './mermaidStructureTheme';
import { CUSTOM_DIAGRAM, paintDiagram } from './mermaidDiagramTheme';
import { importWithRetry } from './lazyWithRetry';
import { decorateGitCommitLabels } from './mermaidCommitLabels';
import { prepareGantt } from './mermaidGantt';
import { MERMAID_FALLBACK_THEMES, normalizeMermaidPreferences } from './mermaidPreferences';
import { routeMermaidPreview } from './mermaidPreviewRoute';

const SVG_NS = 'http://www.w3.org/2000/svg';
const DARK_THEMES = new Set(MERMAID_FALLBACK_THEMES.dark.map(([id]) => id));
const C4_HEADER = /^C4(?:Context|Container|Component|Dynamic|Deployment|-beta)\b/i;
let renderSequence = 0;

const officialThemePairs = [
  ['default', 'dark'], ['neo', 'neo-dark'], ['redux-color', 'redux-dark-color'],
  ['redux', 'redux-dark'], ['classic', 'classic-dark'],
];

function officialThemeSettings(preference, isDark) {
  const selected = preference === 'auto' ? 'default' : preference;
  const pair = officialThemePairs.find((themes) => themes.includes(selected));
  if (pair) return { theme: pair[isDark ? 1 : 0] };
  if (!isDark) return { theme: selected };

  const paper = selected === 'forest' ? '#18251e' : '#161925';
  const fill = selected === 'forest' ? '#304738' : '#2c3447';
  return {
    theme: selected,
    themeVariables: {
      darkMode: true,
      background: paper,
      primaryColor: fill,
      mainBkg: fill,
      secondaryColor: fill,
      tertiaryColor: fill,
      clusterBkg: fill,
      textColor: '#e8e9f7',
      primaryTextColor: '#e8e9f7',
      titleColor: '#e8e9f7',
      lineColor: '#acb4c8',
      nodeBorder: selected === 'forest' ? '#91b697' : '#8994ab',
    },
  };
}

// Keep authored configuration ahead of the first Mermaid statement.
function diagramHeader(source) {
  const preamble = source.match(/^\s*---[ \t]*\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/)?.[0] ?? '';
  const comments = source.slice(preamble.length).match(/^(?:\s+|%%\{[\s\S]*?\}%%|%%[^\r\n]*)*/)[0];
  return preamble.length + comments.length;
}

const workflowShapes = {
  input: 'rounded', task: 'rounded', decision: 'rounded', action: 'rounded',
  refdoc: 'lin-doc', tool: 'fr-rect', connector: 'fr-rect',
};

async function prepareAgentflow(source, start) {
  // Mermaid supplies the syntax tree. Agentic still lays out and paints every mark.
  const { parseAgentflow } = await importWithRetry(() => import('@mermaid-js/diagram-agentflow/language'));
  const body = source.slice(start);
  const { ast, model, diagnostics } = parseAgentflow(body);
  const error = diagnostics.find((entry) => entry.severity === 'error');
  if (error) {
    const failure = new Error(error.message);
    if (error.range) failure.range = { start: start + error.range.start, end: start + error.range.end };
    throw failure;
  }

  const vertices = new Map(model.vertices.map((node) => [node.id, node]));
  const edits = [];
  const pending = [...ast.children];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (node.children) pending.push(...node.children);
    if (node.type === 'Header') {
      edits.push({ ...node.range, value: 'flowchart ' + model.direction });
    } else if (node.type === 'Flow') {
      const opener = body.slice(node.openerRange.start, node.dataRange?.start ?? node.openerRange.end);
      edits.push({
        start: node.openerRange.start,
        end: node.openerRange.end,
        value: opener.replace(/^flow\b/, 'subgraph').trimEnd(),
      });
    } else if (node.type === 'Global') {
      edits.push({ start: node.range.start, end: node.range.start + 'global'.length, value: '' });
      const close = body.slice(node.range.start, node.range.end).match(/\bend\s*$/);
      if (close) edits.push({ start: node.range.start + close.index, end: node.range.end, value: '' });
    } else if (node.type === 'Node' && node.dataRange) {
      const vertex = vertices.get(node.name);
      const shape = workflowShapes[vertex?.kind] ?? vertex?.shape;
      const label = !node.label && vertex?.text ? ', label: ' + JSON.stringify(vertex.text) : '';
      edits.push({ ...node.dataRange, value: shape ? '@{ shape: ' + shape + label + ' }' : '' });
    } else if (node.type === 'Connector') {
      const declaration = body.slice(node.nameRange.start, node.dataRange?.start ?? node.range.end).trimEnd();
      edits.push({ ...node.range, value: declaration + '@{ shape: fr-rect }' });
    }
  }
  let converted = body;
  for (const { start: from, end, value } of edits.sort((a, b) => b.start - a.start)) {
    converted = converted.slice(0, from) + value + converted.slice(end);
  }
  return {
    source: source.slice(0, start) + converted,
    roles: new Map(model.vertices.filter(({ styles, classes }) => !styles.length && !classes.length)
      .map(({ id, kind }) => [id, kind])),
  };
}

function roundedCommitPath(points) {
  const direction = Math.sign(points.at(-1)[0] - points[0][0]);
  if (!direction) return null;
  const [first, , , last] = points;
  const height = last[1] - first[1];
  if (!height) return 'M' + first.join(',') + ' H' + last[0];
  const across = Math.abs(last[0] - first[0]);
  const bend = Math.min(18, across / 2, Math.abs(height) / 2);
  const down = Math.sign(height);
  const branchOut = height > 0;
  const x = branchOut ? first[0] : last[0];
  const y = branchOut ? last[1] : first[1];
  const curve = 'Q' + x + ',' + y + ' ';
  return branchOut
    ? 'M' + first.join(',') + ' V' + (y - down * bend) + ' ' + curve + (x + direction * bend) + ',' + y + ' H' + last[0]
    : 'M' + first.join(',') + ' H' + (x - direction * bend) + ' ' + curve + x + ',' + (y + down * bend) + ' V' + last[1];
}

function alignGitLabels(root) {
  for (const branch of root.querySelectorAll('.git-branch')) {
    const guide = branch.querySelector('.git-branch-line');
    const badge = branch.querySelector('.git-branch-label-background');
    const label = branch.querySelector('.git-branch-label');
    if (!guide || !badge || !label) continue;
    const horizontal = guide.getAttribute('y1') === guide.getAttribute('y2');
    const x = horizontal
      ? Number(badge.getAttribute('x')) + Number(badge.getAttribute('width')) / 2
      : Number(guide.getAttribute('x1'));
    if (horizontal) {
      const center = Number(guide.getAttribute('y1'));
      const oldTop = Number(badge.getAttribute('y'));
      const top = center - Number(badge.getAttribute('height')) / 2;
      badge.setAttribute('y', String(top));
      label.setAttribute('y', String(Number(label.getAttribute('y')) + top - oldTop));
    } else {
      badge.setAttribute('x', String(x - Number(badge.getAttribute('width')) / 2));
    }
    label.setAttribute('x', String(x));
    label.setAttribute('text-anchor', 'middle');
  }

}

function roundGitPoints(points) {
  let path = 'M' + points[0].join(',');
  for (let i = 1; i < points.length - 1; i++) {
    const before = points[i - 1], at = points[i], after = points[i + 1];
    const incoming = Math.hypot(at[0] - before[0], at[1] - before[1]);
    const outgoing = Math.hypot(after[0] - at[0], after[1] - at[1]);
    const radius = Math.min(12, incoming / 2, outgoing / 2);
    const along = (next, length) => at.map((axis, coord) => axis + (next[coord] - axis) * radius / length).join(',');
    path += radius > 0
      ? ' L' + along(before, incoming) + ' Q' + at.join(',') + ' ' + along(after, outgoing)
      : ' L' + at.join(',');
  }
  return path + ' L' + points.at(-1).join(',');
}

function paintGitGraph(root, t) {
  const branches = new Map();
  const { bg: paper, preset } = t;
  const radius = Math.min(5, t.radius);
  const branchGroups = [...root.querySelectorAll('.git-branch[data-branch]')];
  branchGroups.forEach((lane, index) => {
    const background = lane.querySelector('.git-branch-label-background');
    if (!background) return;
    const color = t.moki && index === 1 ? tint(t.key, '#e99042', .9)
      : t.series(t.moki && index === 2 ? 1 : index);
    branches.set(lane.getAttribute('data-branch'), color);
    const solid = t.moki || t.contrast || t.style === 'risograph';
    attrs(background, { fill: solid ? color : tint(paper, color, preset?.fill ?? .1),
      stroke: preset?.open ? 'none' : color, rx: radius, ry: radius });
    attrs(lane.querySelector('.git-branch-label'), {
      fill: solid ? (isDarkPaper(color) ? '#ffffff' : '#171c25') : color, stroke: 'none',
    });
    const guide = lane.querySelector('.git-branch-line');
    attrs(guide, { stroke: t.rule, 'stroke-width': 1, 'stroke-dasharray': preset?.grid ?? '2 2' });
  });

  const branchOf = new Map();
  for (const commit of root.querySelectorAll('.git-commit[data-branch]')) {
    const branch = commit.getAttribute('data-branch');
    branchOf.set(commit.getAttribute('data-id'), branch);
    const color = branches.get(branch);
    if (!color) continue;
    const bullet = commit.querySelector(':scope > circle');
    const mark = commit.firstElementChild;
    if (mark && !mark.hasAttribute('class')) attrs(mark, { stroke: color });
    if (commit.classList.contains('type-highlight')) attrs(mark, { fill: color });
    if (commit.classList.contains('type-normal')) {
      bullet?.setAttribute('fill', preset?.technical || preset?.open ? paper : color);
      bullet?.setAttribute('stroke', color);
    } else if (commit.classList.contains('type-merge')) {
      bullet?.setAttribute('fill', paper);
      bullet?.setAttribute('stroke', color);
      bullet?.setAttribute('stroke-width', '3');
      bullet?.nextElementSibling?.setAttribute('stroke', 'none');
    }
    const label = commit.querySelector('.git-commit-label');
    const tag = commit.querySelector('.git-commit-label-background');
    attrs(commit.querySelector('.git-tag-background'), { fill: tint(paper, color, .16), stroke: color, rx: radius, ry: radius });
    attrs(commit.querySelector('.git-tag'), { fill: t.ink, stroke: 'none' });
    // The merge symbol and cherry-pick tag already carry these generated
    // descriptions. Preserve explicit commit IDs and the accessible description.
    if (label && label.textContent !== commit.getAttribute('data-id')
        && ((commit.classList.contains('type-merge') && /^merged branch .+ into .+$/i.test(label.textContent))
        || (commit.classList.contains('type-cherry_pick') && /^cherry-picked .+ into .+$/i.test(label.textContent)))) {
      commit.setAttribute('aria-label', label.textContent);
      label.remove();
      tag?.remove();
    } else {
      attrs(tag, { fill: paper, stroke: preset?.technical || t.contrast ? t.border : 'none', rx: radius, ry: radius });
      attrs(label, { fill: t.ink, stroke: 'none' });
    }
  }

  const edges = [...root.querySelectorAll('polyline.git-edge')];
  const crossLane = edges.filter((edge) => branchOf.get(edge.getAttribute('data-from'))
    !== branchOf.get(edge.getAttribute('data-to')));
  const singleMerge = branchGroups.length === 2 && edges.length === 3 && crossLane.length === 2
    && root.querySelectorAll('.git-commit').length === 3 && root.querySelectorAll('.type-merge').length === 1;
  for (const edge of edges) {
    const points = edge.getAttribute('points').trim().split(/\s+/).map((point) => point.split(',').map(Number));
    if (points.length < 2 || points.some((p) => p.length !== 2 || !p.every(Number.isFinite))) continue;
    const horizontal = points.length === 4 && points[0][1] === points[1][1] && points[2][1] === points[3][1];
    const end = branchOf.get(edge.getAttribute('data-to'));
    const start = branchOf.get(edge.getAttribute('data-from'));
    const track = edge.classList.contains('git-edge-merge') ? start : end;
    const color = branches.get(track) || edge.getAttribute('stroke');
    attrs(edge, { stroke: color });
    if (edge.getAttribute('stroke-opacity') === '0') {
      // Sketch styles keep the logical edge hidden and paint adjacent strokes.
      let stroke = edge.nextElementSibling;
      while (stroke?.localName === 'path' && !stroke.hasAttribute('data-id')) {
        attrs(stroke, { stroke: color });
        stroke = stroke.nextElementSibling;
      }
      continue;
    }
    if (preset?.technical || t.radius <= 2) {
      attrs(edge, { 'stroke-width': t.stroke + .7, 'stroke-linejoin': 'round' });
      continue;
    }
    const curve = (singleMerge && horizontal && roundedCommitPath(points)) || roundGitPoints(points);
    const path = root.ownerDocument.createElementNS(SVG_NS, 'path');
    for (const attribute of edge.attributes) {
      if (attribute.name !== 'points') path.setAttribute(attribute.name, attribute.value);
    }
    path.setAttribute('d', curve);
    path.setAttribute('stroke-width', t.moki ? (singleMerge ? '6' : '4') : '2.5');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('stroke-linecap', 'round');
    edge.replaceWith(path);
  }
}

async function prepareFlowchart(source) {
  // Use the flowchart syntax parser for source ranges. The Agentic engine still
  // lays out and paints the chart, including the changed decision geometry.
  const { detectFlowchart, parseFlowchart } = await importWithRetry(
    () => import('@mermaid-js/diagram-flowchart/language'),
  );
  const type = detectFlowchart(source);
  if (!type) return undefined;
  if (type !== 'flowchart-v2') return null;
  const { ast, model, diagnostics } = parseFlowchart(source);
  // A recovered AST can merge two consecutive nodes into one multiline label.
  // Give the original text to Mermaid before applying any drawing edits.
  if (diagnostics.some(({ severity }) => severity === 'error')) return null;
  // Agentic applies assigned classes but ignores Mermaid's implicit default class.
  if (model.classes.some(({ id }) => id === 'default')) return null;
  const styled = new Set();
  const authoredShapes = [];
  for (const node of model.vertices) {
    if (node.styles.length || node.classes.length) styled.add(node.id);
    if (node.metadata?.shape) authoredShapes.push(node.id);
  }
  const decisions = new Set();
  const edits = [];
  const pending = [ast];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (node.children) pending.push(...node.children);
    if (node.type !== 'Node' || node.shape !== 'diamond' || !node.label || styled.has(node.name)) continue;
    const { start, end } = node.label.range;
    if (source[start - 1] !== '{' || source[end] !== '}') continue;
    const label = source.slice(start, end);
    const roundedLabel = node.label.type === 'text' && /[()]/.test(label) ? JSON.stringify(label) : label;
    edits.push({ start: start - 1, end: end + 1, value: `(${roundedLabel})` });
    decisions.add(node.name);
  }
  for (const { start, end, value } of edits.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, start) + value + source.slice(end);
  }
  return { source, styled, decisions, authoredShapes };
}

function styleFlowchart(root, id, { styled, decisions }, mokiStyle) {
  for (const node of root.querySelectorAll('.node[data-id]')) {
    const nodeId = node.getAttribute('data-id');
    if (styled.has(nodeId) || (node.hasAttribute('data-semantic-shape') && !decisions.has(nodeId))) continue;
    if (!['rectangle', 'rounded'].includes(node.getAttribute('data-shape'))) continue;
    const box = node.querySelector(':scope > rect');
    if (decisions.has(nodeId)) {
      if (box) {
        box.setAttribute('fill', 'var(--bg)');
        box.setAttribute('stroke', 'var(--accent, var(--fg))');
        box.setAttribute('stroke-dasharray', '2.5 2');
      }
      for (const outline of node.querySelectorAll(':scope > path[stroke-linejoin="round"]')) {
        outline.setAttribute('stroke-dasharray', '2.5 2');
      }
    } else if (box && mokiStyle) {
      box.setAttribute('stroke', 'var(--border, var(--_node-stroke))');
    }
  }

  for (const label of root.querySelectorAll('.edge-label > rect:not(.edge-label-halo)')) {
    const height = Number(label.getAttribute('height'));
    const width = Number(label.getAttribute('width'));
    const capsuleWidth = Math.max(width, height * 1.42);
    label.setAttribute('x', String(Number(label.getAttribute('x')) - (capsuleWidth - width) / 2));
    label.setAttribute('width', String(capsuleWidth));
    label.setAttribute('rx', String(height / 2));
    label.setAttribute('ry', String(height / 2));
    if (mokiStyle) {
      label.setAttribute('fill', 'var(--bg)');
      label.setAttribute('stroke', 'var(--accent, var(--fg))');
    }
    label.parentElement.querySelector('.edge-label-halo')?.remove();
  }

  for (const marker of root.querySelectorAll(`marker[id^="${id}arrowhead"]`)) {
    const polygon = marker.querySelector('polygon');
    if (!polygon) continue;
    const start = marker.id.startsWith(`${id}arrowhead-start`);
    marker.setAttribute('markerWidth', '6');
    marker.setAttribute('markerHeight', '6');
    marker.setAttribute('refY', '3');
    marker.setAttribute('refX', start ? '1' : '5');
    const arrow = root.ownerDocument.createElementNS(SVG_NS, 'polyline');
    arrow.setAttribute('points', start ? '5 0.5, 1 3, 5 5.5' : '1 0.5, 5 3, 1 5.5');
    arrow.setAttribute('fill', 'none');
    const color = polygon.getAttribute('stroke') || polygon.getAttribute('fill') || 'currentColor';
    const defaultMarker = marker.id === `${id}${start ? 'arrowhead-start' : 'arrowhead'}`;
    arrow.setAttribute('stroke', mokiStyle && defaultMarker ? 'var(--line, var(--_line))' : color);
    arrow.setAttribute('stroke-width', '0.9');
    arrow.setAttribute('stroke-linecap', 'round');
    arrow.setAttribute('stroke-linejoin', 'round');
    polygon.replaceWith(arrow);
  }
}

async function renderAgentic(source, id, isDark, { drawingStyle, palette }, settingsPreview) {
  const mokiStyle = drawingStyle === 'moki';
  const start = diagramHeader(source);
  const header = source.slice(start);
  const isAgentflow = /^agentflow(?:-beta)?\b/i.test(header);
  const isState = /^stateDiagram(?:-v2)?\b/i.test(header);
  const isEr = /^erDiagram\b/i.test(header);
  const isGit = /^gitGraph\b/i.test(header);
  const isC4 = C4_HEADER.test(header);
  const isFlowchart = /^(?:graph|flowchart(?:-elk|-v2)?)(?:[\s;]|$)/i.test(header);
  const workflow = isAgentflow ? await prepareAgentflow(source, start) : null;
  if (isEr && !/^[ \t]*direction\s+(?:TB|TD|BT|LR|RL)\b/im.test(header)) {
    source = source.replace(/^(\s*erDiagram)[ \t]*(?=\r?$)/im, '$1\n  direction TB');
  }
  const flowchart = isFlowchart ? await prepareFlowchart(source) : undefined;
  if (flowchart === null) return null;

  const [{ renderMermaidSVGWithReceiptAsync }, { getStyle }] = await Promise.all([
    importWithRetry(() => import('agentic-mermaid/browser/lazy')),
    importWithRetry(() => import('agentic-mermaid/svg/styles')),
  ]);
  const { style, colors } = resolveDrawing(getStyle, { drawingStyle, palette }, isDark);
  const preset = drawingPreset(drawingStyle, isDark);
  if (mokiStyle && (isState || isEr)) {
    style.push({ roles: { node: {
      fillColor: colors.surface,
      borderColor: colors.accent,
    } } });
  }
  if (isC4 && mokiStyle) {
    style.push({ roles: {
      node: { fontSize: 15, paddingX: 20, paddingY: 16 },
      edge: { fontSize: 13, fontWeight: 550 },
    } });
  }
  if (flowchart || workflow) {
    style.push({ roles: {
      node: { cornerRadius: preset?.radius ?? 16, paddingX: preset?.technical ? 16 : 24,
        paddingY: preset?.technical ? 10 : 16, ...(mokiStyle ? { fontSize: 16, fontWeight: 650 } : {}) },
      edge: { bendRadius: preset?.technical ? 0 : 7, ...(mokiStyle ? { fontSize: 13, fontWeight: 600, lineWidth: 1.1 } : {}) },
    } });
  }

  let ignoredConfig = false;
  const { svg, receipt } = await renderMermaidSVGWithReceiptAsync(workflow?.source ?? flowchart?.source ?? source, {
    idPrefix: id,
    security: 'strict',
    transparent: true,
    style,
    ...(isC4 ? { padding: 24 } : {}),
    ...(flowchart && (mokiStyle || settingsPreview) ? {
      graphLayout: { backend: 'agentic', fallback: 'elk' },
      padding: settingsPreview ? 32 : 16,
      layerSpacing: 44,
    } : {}),
    onConfigDiagnostic: () => { ignoredConfig = true; },
  });
  if (ignoredConfig || !receipt.capabilityDecision.accepted) {
    if (workflow || isState || isEr || isGit) {
      throw new Error('This diagram uses configuration that the drawing engine does not support.');
    }
    return null;
  }

  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
  if (root.namespaceURI !== SVG_NS) return null;
  // The surrounding code block paints the backdrop. Blueprint emits its grid
  // even with transparent SVG output, so remove the built-in decoration as well.
  root.querySelectorAll(':scope > [data-backdrop]').forEach((layer) => layer.remove());
  if (flowchart) {
    const renderedShapes = new Set(Array.from(root.querySelectorAll('.node[data-semantic-shape]'),
      (node) => node.getAttribute('data-id')));
    // Some unsupported shapes render as plain boxes without an engine warning.
    if (flowchart.authoredShapes.some((nodeId) => !renderedShapes.has(nodeId))) return null;
    styleFlowchart(root, id, flowchart, mokiStyle);
    routeMermaidPreview(root);
  }
  if (isC4) {
    paintC4(root, source, colors, drawingStyle, isDark);
  }
  if (CUSTOM_DIAGRAM.test(header)) paintDiagram(root, header, colors, drawingStyle, isDark, id);
  if (isGit) {
    alignGitLabels(root);
    paintGitGraph(root, diagramTheme(colors, drawingStyle, isDark));
    if (preset) paintPresetDetails(root, diagramTheme(colors, drawingStyle, isDark), 'git');
    decorateGitCommitLabels(root, isDarkPaper(root.style.getPropertyValue('--bg').trim()));
  }
  if (mokiStyle && isState) {
    root.querySelectorAll('.edge-label-halo').forEach((halo) => halo.remove());
  }
  if (workflow) {
    const decisions = new Set();
    const authored = new Set();
    root.setAttribute('aria-roledescription', 'agentflow');
    for (const node of root.querySelectorAll('.node[data-id]')) {
      const id = node.getAttribute('data-id');
      const kind = workflow.roles.get(id);
      if (!kind) authored.add(id);
      if (kind === 'decision') decisions.add(id);
      if (kind) node.setAttribute('data-agentflow-kind', kind);
      // Default workflow steps take the same surface and outline as flowchart steps.
      if (kind && node.getAttribute('data-shape') === 'rounded') node.removeAttribute('data-semantic-shape');
    }
    styleFlowchart(root, id, { styled: authored, decisions }, mokiStyle);
    routeMermaidPreview(root);
  }
  return {
    svg: new XMLSerializer().serializeToString(root),
    engine: 'agentic',
    ink: root.style.getPropertyValue('--fg').trim(),
  };
}

// A document can open with invalid source, before any renderer supplies ink.
export async function mermaidDrawingInk(preferences, isDark) {
  try {
    const { getStyle } = await importWithRetry(() => import('agentic-mermaid/svg/styles'));
    return resolveDrawing(getStyle, preferences, isDark).colors.fg;
  } catch {
    return 'var(--text)';
  }
}

export async function renderMermaid(source, {
  isDark = false, preferences, engine = 'auto', settingsPreview = false,
} = {}) {
  const settings = normalizeMermaidPreferences(preferences);
  const id = `moki-mermaid-${++renderSequence}`;
  const start = diagramHeader(source);
  const header = source.slice(start);
  const structure = /^(?:json|yaml)(?:-beta)?\b/i.test(header);
  if (engine !== 'official' && /^gantt\b/i.test(header)) source = source.slice(0, start) + prepareGantt(header);
  if (engine !== 'official' && !structure) {
    const usesDrawingEngine = /^(?:stateDiagram(?:-v2)?|erDiagram|gitGraph|agentflow(?:-beta)?)\b/i.test(
      header,
    );
    if (usesDrawingEngine) {
      return renderAgentic(source, id, isDark, settings, settingsPreview);
    }
    try {
      const result = await renderAgentic(source, id, isDark, settings, settingsPreview);
      if (result) return result;
    } catch {
      // The official parser gets the original source after an Agentic render failure.
    }
  }

  const { createMermaid } = await importWithRetry(() => import('mermaid'));
  const mermaid = createMermaid();
  mermaid.initialize({
    ...officialThemeSettings(settings.fallbackTheme, isDark),
    startOnLoad: false,
    securityLevel: 'strict',
    output: { cssVariables: false },
  });
  const { config } = await mermaid.prepare(source);
  const { svg } = mermaid.renderSync(source, { id });
  // Mermaid 13 shares one renderer and SVG vocabulary for JSON and YAML.
  // Keep the explicit official preview and authored theme overrides intact.
  if (engine !== 'official' && (structure || C4_HEADER.test(header) || CUSTOM_DIAGRAM.test(header))
    && !/\b(?:theme|themeVariables)\s*["']?\s*:/i.test(source.slice(0, start))) {
    const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
    if (root.namespaceURI === SVG_NS) {
      const { getStyle } = await importWithRetry(() => import('agentic-mermaid/svg/styles'));
      const { colors } = resolveDrawing(getStyle, settings, isDark);
      if (structure) paintStructure(root, colors, settings.drawingStyle, isDark);
      else if (C4_HEADER.test(header)) paintC4(root, source, colors, settings.drawingStyle, isDark);
      else paintDiagram(root, header, colors, settings.drawingStyle, isDark);
      return {
        svg: new XMLSerializer().serializeToString(root), engine: 'official',
        tone: isDark ? 'dark' : 'light', ink: colors.fg,
      };
    }
  }
  const darkTheme = DARK_THEMES.has(config.theme) || config.themeVariables?.darkMode === true;
  return {
    svg,
    engine: 'official',
    tone: darkTheme ? 'dark' : 'light',
    ink: darkTheme ? '#e8e9f7' : '#20243a',
  };
}
