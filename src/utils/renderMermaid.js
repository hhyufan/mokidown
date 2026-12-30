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

/** 优先切换到配对的官方浅色或深色主题。没有深色版本时保留主题名，并为深色界面补充背景、文字和连线颜色。 */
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

// 跳过已闭合的前置配置、指令和注释，返回第一条图表语句的偏移，转换语法时原样保留前导内容。
/** 跳过前置配置并识别 Mermaid 图表声明。 */
function diagramHeader(source) {
  const preamble = source.match(/^\s*---[ \t]*\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/)?.[0] ?? '';
  const comments = source.slice(preamble.length).match(/^(?:\s+|%%\{[\s\S]*?\}%%|%%[^\r\n]*)*/)[0];
  return preamble.length + comments.length;
}

const workflowShapes = {
  input: 'rounded', task: 'rounded', decision: 'rounded', action: 'rounded',
  refdoc: 'lin-doc', tool: 'fr-rect', connector: 'fr-rect',
};

/**
 * 将 Agentflow 的分组和节点按语法树转换为流程图。按偏移从后向前替换，避免前面的改写破坏后续区间。
 * @param {string} source 包含前置配置的图表源码。
 * @param {number} start 图表声明的起始位置，解析器返回的区间相对于该位置。
 * @returns {Promise<Object>} 转换后的源码及未显式指定样式的节点角色，供渲染后着色。
 * @throws {Error} 语法错误保留诊断信息，并将有效区间换算回完整原文。
 */
async function prepareAgentflow(source, start) {
  // 由 Mermaid 生成语法树，布局及每个图元的绘制仍交给 Agentic。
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

/** 为单次分叉再合并的四点连线生成圆角路径。圆角不超过相邻跨度的一半，同列端点交回通用折线处理。 */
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

/** 用分支引导线对齐名称与底框。水平分支移动文字基线，垂直分支只调整水平中心。 */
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

/** 将版本图折线的尖角改成圆滑过渡。 */
function roundGitPoints(points) {
  let path = 'M' + points[0].join(',');
  for (let i = 1; i < points.length - 1; i++) {
    const before = points[i - 1], at = points[i], after = points[i + 1];
    const incoming = Math.hypot(at[0] - before[0], at[1] - before[1]);
    const outgoing = Math.hypot(after[0] - at[0], after[1] - at[1]);
    const radius = Math.min(12, incoming / 2, outgoing / 2);
    /** 沿当前拐点到邻点的方向取指定距离的坐标。 */
    const along = (next, length) => at.map((axis, coord) => axis + (next[coord] - axis) * radius / length).join(',');
    path += radius > 0
      ? ' L' + along(before, incoming) + ' Q' + at.join(',') + ' ' + along(after, outgoing)
      : ' L' + at.join(',');
  }
  return path + ' L' + points.at(-1).join(',');
}

/** 按分支统一标签、提交点及连线颜色。合并线取起点分支的颜色，分出线取终点分支的颜色。 */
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
    // 合并符号与拣选标签已经表达了自动生成的说明。删除重复文字时保留无障碍描述，显式提交 ID 不受影响。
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
      // 手绘风格隐藏逻辑连线，在其后另画笔触。沿相邻路径更新颜色，保留原有手绘轮廓。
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

/**
 * 判断流程图能否安全改写，只替换未显式设定样式的菱形判断节点。
 * @param {string} source 原始流程图源码。
 * @returns {Promise<Object|null|undefined>} 对象包含改写源码和节点集合。null 表示交给官方引擎，undefined 表示未识别为流程图，不做专项改写。
 */
async function prepareFlowchart(source) {
  // 用流程图解析器确定可改写的源码区间。判断节点调整形状后，再由 Agentic 重新布局并绘制。
  const { detectFlowchart, parseFlowchart } = await importWithRetry(
    () => import('@mermaid-js/diagram-flowchart/language'),
  );
  const type = detectFlowchart(source);
  if (!type) return undefined;
  if (type !== 'flowchart-v2') return null;
  const { ast, model, diagnostics } = parseFlowchart(source);
  // 错误恢复得到的语法树可能把相邻节点合并成多行标签。存在解析错误时保留原文，交由官方引擎处理。
  if (diagnostics.some(({ severity }) => severity === 'error')) return null;
  // Agentic 能应用显式分配的类，但会忽略 Mermaid 隐式应用于所有节点的 default 类。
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

/** 在已布局的 SVG 上区分判断节点与普通步骤，保留显式样式和语义形状，按标签原中心调整连线文字底框。 */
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

/**
 * 为 Agentic 选择图表布局并加工返回的独立 SVG。校验能力声明和实际输出，防止静默丢失配置或形状。
 * @returns {Promise<Object|null>} 成功时返回 SVG 和前景色。允许回退的图表不受支持时返回 null。
 * @throws {Error} 专用绘图路径不支持所给配置，或解析、加载和绘制失败。
 */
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
    /** 记录图表配置的诊断信息以便定位渲染错误。 */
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
  // 底纹由外层代码块统一绘制。蓝图风格在透明模式下也会生成网格，需移除内置装饰以免重叠。
  root.querySelectorAll(':scope > [data-backdrop]').forEach((layer) => layer.remove());
  if (flowchart) {
    const renderedShapes = new Set(Array.from(root.querySelectorAll('.node[data-semantic-shape]'),
      (node) => node.getAttribute('data-id')));
    // 部分不支持的形状会静默退化为矩形，因此需逐个核对作者指定的语义形状。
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
      // 未指定样式的工作流步骤沿用流程图的填充和轮廓。
      if (kind && node.getAttribute('data-shape') === 'rounded') node.removeAttribute('data-semantic-shape');
    }
    styleFlowchart(root, id, { styled: authored, decisions }, mokiStyle);
    routeMermaidPreview(root);
  }
  return {
    svg: new XMLSerializer().serializeToString(root),
    engine: 'agentic',
    paper: colors.bg,
    ink: root.style.getPropertyValue('--fg').trim(),
  };
}

/**
 * 单独解析前景色，供初次打开即有语法错误、尚无渲染结果的代码块使用。
 * @param {Object} preferences 当前绘图风格和调色板。
 * @param {boolean} isDark 是否使用深色界面。
 * @returns {Promise<string>} 诊断区可用的 CSS 颜色，样式模块不可用时回退到正文色。
 */
export async function mermaidDrawingInk(preferences, isDark) {
  try {
    const { getStyle } = await importWithRetry(() => import('agentic-mermaid/svg/styles'));
    return resolveDrawing(getStyle, preferences, isDark).colors.fg;
  } catch {
    return 'var(--text)';
  }
}

/**
 * 渲染一个独立图表并为 SVG 标记分配唯一前缀。自动模式下 JSON 和 YAML 直接走官方引擎，状态图、ER 图、Git 图和 Agentflow 使用专用绘图路径，其他图表可在绘制失败时回退。
 * @param {string} source 不含 Markdown 围栏的完整源码，保留前置配置和指令。
 * @param {Object} [options] 本次渲染选项。
 * @param {boolean} [options.isDark=false] 当前界面明暗模式。
 * @param {Object} [options.preferences] 绘图风格、调色板和回退主题，缺失或无效项使用默认值。
 * @param {string} [options.engine="auto"] 传 official 时直接使用官方绘制结果，跳过应用样式改写。
 * @param {boolean} [options.settingsPreview=false] 为设置页流程图示例调整留白和布局。
 * @returns {Promise<{svg:string,engine:string,ink:string,paper:string,tone?:string}>} 序列化 SVG、实际引擎、前景色与独立预览纸色，官方结果另含明暗标识。
 * @throws {Error} 最终选择的引擎无法加载、解析或绘制图表。
 */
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
      // Agentic 失败时交给官方解析器，避免把流程图专用的临时改写带入回退路径。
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
  // Mermaid 13 的 JSON 和 YAML 共用渲染器及 SVG 结构。显式选择官方引擎或源码已指定主题时保留原有样式。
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
        tone: isDark ? 'dark' : 'light', ink: colors.fg, paper: colors.bg,
      };
    }
  }
  const darkTheme = DARK_THEMES.has(config.theme) || config.themeVariables?.darkMode === true;
  return {
    svg,
    engine: 'official',
    tone: darkTheme ? 'dark' : 'light',
    paper: config.themeVariables?.background || (darkTheme ? '#161925' : '#ffffff'),
    ink: darkTheme ? '#e8e9f7' : '#20243a',
  };
}
