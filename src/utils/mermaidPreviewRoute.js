/** 提取 SVG 路径中的数值坐标。 */
function parseNumbers(text) {
  return text?.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
}

/** 测量连线标签占用的矩形区域。 */
function labelBounds(label) {
  const box = label?.querySelector('rect:not(.edge-label-halo)');
  if (!box) return null;
  const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((name) => Number(box.getAttribute(name)));
  if (![x, y, width, height].every(Number.isFinite)) return null;
  return { x: x + width / 2, y: y + height / 2, width, height };
}

/** 直接从 SVG 属性获取节点边界，兼容尚未挂载的预览。非矩形节点用文字锚点与路径坐标估算。 */
function getNodeBox(node) {
  const rect = node.querySelector(':scope > rect');
  if (rect) {
    const x = Number(rect.getAttribute('x'));
    const y = Number(rect.getAttribute('y'));
    const width = Number(rect.getAttribute('width'));
    const height = Number(rect.getAttribute('height'));
    const rx = Number(rect.getAttribute('rx')) || 0;
    const ry = Number(rect.getAttribute('ry')) || rx;
    if ([x, y, width, height].every(Number.isFinite)) {
      return { x, y, width, height, cx: x + width / 2, cy: y + height / 2, rx, ry, isRect: true };
    }
  }

  const text = node.querySelector('text[x][y]') ?? node.querySelector('text[y]');
  const cx = Number(text?.getAttribute('x'));
  const cy = Number(text?.getAttribute('y'));
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;

  const shapes = [...node.querySelectorAll(':scope > path, :scope > polygon')];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const shape of shapes) {
    const nums = parseNumbers(shape.getAttribute('d') ?? shape.getAttribute('points'));
    for (let i = 0; i + 1 < nums.length; i += 2) {
      minX = Math.min(minX, nums[i]);
      maxX = Math.max(maxX, nums[i]);
      minY = Math.min(minY, nums[i + 1]);
      maxY = Math.max(maxY, nums[i + 1]);
    }
  }
  if (!Number.isFinite(minX)) return { x: cx, y: cy, width: 0, height: 0, cx, cy, rx: 0, ry: 0, isRect: false };
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
    cx,
    cy,
    rx: 0,
    ry: 0,
    isRect: false,
  };
}

/** 更新连线路径并同步相关可见线段。 */
function setEdgePath(edge, d) {
  edge.setAttribute('d', d);
  // 手绘效果的可见笔画紧跟在标记拓扑关系的边之后，改道时同步更新。
  for (let stroke = edge.nextElementSibling;
    stroke?.localName === 'path' && !stroke.classList.contains('edge');
    stroke = stroke.nextElementSibling) {
    stroke.setAttribute('d', d);
  }
}

/** 读取渲染器写入的起止节点和路径端点，缺少连接信息的路径不参与改道。 */
function parseEdge(edge) {
  const from = edge.getAttribute('data-from');
  const to = edge.getAttribute('data-to');
  const d = edge.getAttribute('d') ?? '';
  const nums = parseNumbers(d);
  if (!from || !to || nums.length < 4) return null;
  const startX = nums[0];
  const startY = nums[1];
  const endX = nums[nums.length - 2];
  const endY = nums[nums.length - 1];
  const noCurve = !/[QC]/i.test(d);
  return {
    el: edge,
    from,
    to,
    d,
    labelText: edge.getAttribute('data-label') ?? null,
    startX,
    startY,
    endX,
    endY,
    isStraightH: noCurve && Math.abs(startY - endY) < 0.5,
  };
}

/** 定位指定连线对应的文字标签。 */
function findEdgeLabel(root, edgeInfo) {
  const labels = [...root.querySelectorAll('.edge-label[data-from][data-to]')].filter(
    (el) => el.getAttribute('data-from') === edgeInfo.from && el.getAttribute('data-to') === edgeInfo.to,
  );
  if (!labels.length) return null;
  if (edgeInfo.labelText !== null) {
    return labels.find((el) => el.getAttribute('data-label') === edgeInfo.labelText) ?? labels[0];
  }
  return labels[0];
}

/** 仅替换路径的起始坐标。 */
function replacePathStart(d, nx, ny) {
  return d.replace(/^M\s*-?\d+(?:\.\d+)?[\s,]+-?\d+(?:\.\d+)?/, `M${nx},${ny}`);
}

/** 在保留其余曲段的前提下更新终点。 */
function replacePathEnd(d, nx, ny) {
  const trimmed = d.trim();
  const lastCmd = trimmed.match(/([MLHV])\s*([^MLHVQCAZ]*)$/i);
  if (!lastCmd) return d;
  const cmd = lastCmd[1];
  const upper = cmd.toUpperCase();
  const prefix = trimmed.slice(0, lastCmd.index);
  if (upper === 'H') return `${prefix}${cmd}${nx}`;
  if (upper === 'V') return `${prefix}${cmd}${ny}`;
  if (upper === 'L' || upper === 'M') {
    const coords = parseNumbers(lastCmd[2]);
    if (coords.length >= 2) {
      const kept = coords.slice(0, -2);
      const pairs = [];
      for (let i = 0; i + 1 < kept.length; i += 2) pairs.push(`${kept[i]},${kept[i + 1]}`);
      pairs.push(`${nx},${ny}`);
      return `${prefix}${cmd}${pairs.join(' ')}`;
    }
  }
  return d;
}

/** 将靠近拐角的端点吸附到节点边界。 */
function snapCornerEndpoint(box, px, py, axis) {
  if (!box?.isRect || box.rx <= 0 || box.ry <= 0) return { x: px, y: py };
  const { x, y, width, height, rx, ry } = box;
  if (axis === 'horizontal') {
    const onLeft = Math.abs(px - x) < 1.5;
    const onRight = Math.abs(px - (x + width)) < 1.5;
    if (!onLeft && !onRight) return { x: px, y: py };
    const dy = py < y + ry ? y + ry - py : py > y + height - ry ? py - (y + height - ry) : 0;
    if (dy <= 0 || dy >= ry) return { x: px, y: py };
    const inset = rx * (1 - Math.sqrt(Math.max(0, 1 - (dy / ry) ** 2)));
    return { x: onLeft ? x + inset : x + width - inset, y: py };
  }
  const onTop = Math.abs(py - y) < 1.5;
  const onBottom = Math.abs(py - (y + height)) < 1.5;
  if (!onTop && !onBottom) return { x: px, y: py };
  const dx = px < x + rx ? x + rx - px : px > x + width - rx ? px - (x + width - rx) : 0;
  if (dx <= 0 || dx >= rx) return { x: px, y: py };
  const inset = ry * (1 - Math.sqrt(Math.max(0, 1 - (dx / rx) ** 2)));
  return { x: px, y: onTop ? y + inset : y + height - inset };
}

/** 按起终方向构造平滑的 S 形连线。 */
function buildSCurve(sx, sy, ex, ey) {
  const spanX = Math.abs(ex - sx);
  const spanY = Math.abs(ey - sy);
  if (spanY < 0.5) return `M${sx},${sy} L${ex},${ey}`;
  const radius = Math.min(7, spanY / 2, Math.max(0, spanX / 2 - 2));
  const midX = (sx + ex) / 2;
  const dirX = ex >= sx ? 1 : -1;
  const dirY = ey >= sy ? 1 : -1;
  if (radius < 1.5) return `M${sx},${sy} L${midX},${sy} L${midX},${ey} L${ex},${ey}`;
  return [
    `M${sx},${sy} H${midX - dirX * radius}`,
    `Q${midX},${sy} ${midX},${sy + dirY * radius}`,
    `V${ey - dirY * radius} Q${midX},${ey} ${midX + dirX * radius},${ey} H${ex}`,
  ].join(' ');
}

/** 从路径首尾的切线推断端口方向。 */
function endpointAxis(d, isStart) {
  const trimmed = d.trim();
  if (isStart) {
    const first = trimmed.match(/^M[^A-Za-z]*([A-Za-z])\s*([^A-Za-z]*)/);
    if (!first) return 'horizontal';
    const cmd = first[1].toUpperCase();
    if (cmd === 'H') return 'horizontal';
    if (cmd === 'V') return 'vertical';
    const nums = parseNumbers(trimmed);
    if (nums.length >= 4) {
      return Math.abs(nums[2] - nums[0]) >= Math.abs(nums[3] - nums[1]) ? 'horizontal' : 'vertical';
    }
    return 'horizontal';
  }
  const last = trimmed.match(/([MLHV])\s*([^MLHVQCAZ]*)$/i);
  if (!last) return 'horizontal';
  const cmd = last[1].toUpperCase();
  if (cmd === 'H') return 'horizontal';
  if (cmd === 'V') return 'vertical';
  const nums = parseNumbers(trimmed);
  if (nums.length >= 4) {
    const n = nums.length;
    return Math.abs(nums[n - 2] - nums[n - 4]) >= Math.abs(nums[n - 1] - nums[n - 3]) ? 'horizontal' : 'vertical';
  }
  return 'horizontal';
}

/** 扩大图表视口以容纳重排后的连线与标签。 */
function expandSvgBounds(root, minY, maxY) {
  const viewBox = root.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
  if (!viewBox || viewBox.length !== 4 || !viewBox.every(Number.isFinite)) return;
  const [vx, vy, vw, vh] = viewBox;
  const nextTop = Math.min(vy, minY);
  const nextBottom = Math.max(vy + vh, maxY);
  if (nextTop === vy && nextBottom === vy + vh) return;
  const nextHeight = nextBottom - nextTop;
  root.setAttribute('viewBox', `${vx} ${nextTop} ${vw} ${nextHeight}`);
  if (root.hasAttribute('height')) {
    root.setAttribute('height', String(Number(nextHeight.toFixed(2))));
  }
}

/**
 * 按节点和连线的语义属性校正流程图预览，原地更新路径、相关标签和超出的纵向边界。
 * 只处理可识别的支路、水平连线与圆角矩形端点，调用方需传入渲染器生成的 SVG。
 * @param {SVGSVGElement} root 单张图的根元素，坐标均在当前 viewBox 内计算。
 */
export function routeMermaidPreview(root) {
  const nodes = new Map();
  for (const nodeEl of root.querySelectorAll('.node[data-id]')) {
    const id = nodeEl.getAttribute('data-id');
    const box = getNodeBox(nodeEl);
    if (id && box) nodes.set(id, { el: nodeEl, box });
  }
  const edges = [...root.querySelectorAll('path.edge[data-from][data-to]')].map(parseEdge).filter(Boolean);
  if (!nodes.size || !edges.length) return;

  const routedIds = new Set();
  let extraMinY = Infinity;
  let extraMaxY = -Infinity;

  // 1. 识别单节点支路及其旁路，例如 B → C → D 与 B → D 并存。
  for (const [branchId, branch] of nodes) {
    const incoming = edges.filter((e) => e.to === branchId);
    const outgoing = edges.filter((e) => e.from === branchId);
    if (incoming.length !== 1 || outgoing.length !== 1) continue;

    const inEdge = incoming[0];
    const outEdge = outgoing[0];
    const uId = inEdge.from;
    const vId = outEdge.to;
    if (uId === vId || uId === branchId || vId === branchId) continue;

    const bypass = edges.find((e) => e.from === uId && e.to === vId && e.isStraightH);
    const uBox = nodes.get(uId)?.box;
    const vBox = nodes.get(vId)?.box;
    if (!bypass || !uBox || !vBox) continue;
    if (!inEdge.isStraightH || !outEdge.isStraightH) continue;
    if (Math.abs(inEdge.endY - outEdge.startY) >= 1) continue;
    if (Math.abs(uBox.cy - vBox.cy) >= 4) continue;

    const portY = (inEdge.endY + outEdge.startY) / 2;
    const shiftY = portY - branch.box.cy;
    const above = branch.box.cy < uBox.cy;
    if (Math.abs(shiftY) > 0.25) {
      branch.el.setAttribute('transform', `translate(0 ${shiftY})`);
      branch.box.y += shiftY;
      branch.box.cy = portY;
    }

    const { startX, startY, endX, endY } = bypass;
    const radius = 7;
    const yesLabel = findEdgeLabel(root, inEdge);
    const noLabel = findEdgeLabel(root, bypass);
    const yes = labelBounds(yesLabel);
    const no = labelBounds(noLabel);

    const left = yes && no
      ? Math.min(startX + 24, yes.x - no.width / 2 - radius)
      : startX + 24;
    const right = endX - 24;
    const minNeededX = yes && no ? yes.x + no.width / 2 + radius : left + 2 * radius;
    if (left < startX + radius || right < minNeededX) continue;

    let bypassPath;
    if (above) {
      const bottom = Math.max(
        startY,
        endY,
        branch.box.y + branch.box.height + (no ? no.height / 2 : 0),
        yes && no ? yes.y + (yes.height + no.height) / 2 : -Infinity,
      ) + 2 * radius;
      bypassPath = [
        `M${startX},${startY} H${left - radius}`,
        `Q${left},${startY} ${left},${startY + radius}`,
        `V${bottom - radius} Q${left},${bottom} ${left + radius},${bottom}`,
        `H${right - radius} Q${right},${bottom} ${right},${bottom - radius}`,
        `V${endY + radius} Q${right},${endY} ${right + radius},${endY} H${endX}`,
      ].join(' ');
      if (noLabel && yes && no) {
        noLabel.setAttribute('transform', `translate(${yes.x - no.x} ${bottom - no.y})`);
        extraMaxY = Math.max(extraMaxY, bottom + no.height / 2 + 16);
      } else {
        extraMaxY = Math.max(extraMaxY, bottom + 16);
      }
    } else {
      const top = Math.min(
        startY,
        endY,
        branch.box.y - (no ? no.height / 2 : 0),
        yes && no ? yes.y - (yes.height + no.height) / 2 : Infinity,
      ) - 2 * radius;
      bypassPath = [
        `M${startX},${startY} H${left - radius}`,
        `Q${left},${startY} ${left},${startY - radius}`,
        `V${top + radius} Q${left},${top} ${left + radius},${top}`,
        `H${right - radius} Q${right},${top} ${right},${top + radius}`,
        `V${endY - radius} Q${right},${endY} ${right + radius},${endY} H${endX}`,
      ].join(' ');
      if (noLabel && yes && no) {
        noLabel.setAttribute('transform', `translate(${yes.x - no.x} ${top - no.y})`);
        extraMinY = Math.min(extraMinY, top - no.height / 2 - 16);
      } else {
        extraMinY = Math.min(extraMinY, top - 16);
      }
    }

    setEdgePath(bypass.el, bypassPath);
    bypass.d = bypassPath;
    bypass.isStraightH = false;
    routedIds.add(inEdge.el);
    routedIds.add(outEdge.el);
    routedIds.add(bypass.el);
  }

  // 2. 相邻层的垂直重叠范围过小时，水平连线可能落在圆角处。将独占该侧的端点移向中线。
  /** 统计节点指定侧面的水平连线数量。 */
  const horizPortCount = (nodeId, side) => edges.filter((e) => {
    if (e.from === nodeId) return (e.endX >= e.startX ? 'right' : 'left') === side;
    if (e.to === nodeId) return (e.endX >= e.startX ? 'left' : 'right') === side;
    return false;
  }).length;

  for (const edge of edges) {
    if (routedIds.has(edge.el) || !edge.isStraightH) continue;
    const fromBox = nodes.get(edge.from)?.box;
    const toBox = nodes.get(edge.to)?.box;
    if (!fromBox || !toBox) continue;

    const dir = edge.endX >= edge.startX ? 1 : -1;
    const fromSide = dir > 0 ? 'right' : 'left';
    const toSide = dir > 0 ? 'left' : 'right';

    let nextStartY = edge.startY;
    let nextEndY = edge.endY;

    if (horizPortCount(edge.from, fromSide) === 1 && Math.abs(edge.startY - fromBox.cy) > 4) {
      nextStartY = fromBox.cy;
    }
    if (horizPortCount(edge.to, toSide) === 1 && Math.abs(edge.endY - toBox.cy) > 4) {
      nextEndY = toBox.cy;
    } else if (toBox.isRect && toBox.ry > 0 && horizPortCount(edge.to, toSide) > 1) {
      const minFlat = toBox.y + toBox.ry;
      const maxFlat = toBox.y + toBox.height - toBox.ry;
      if (minFlat <= maxFlat && (edge.endY < minFlat || edge.endY > maxFlat)) {
        nextEndY = Math.max(minFlat, Math.min(maxFlat, edge.endY));
      }
    }

    if (nextStartY === edge.startY && nextEndY === edge.endY) continue;
    const curved = buildSCurve(edge.startX, nextStartY, edge.endX, nextEndY);
    setEdgePath(edge.el, curved);
    const labelEl = findEdgeLabel(root, edge);
    const bounds = labelBounds(labelEl);
    if (labelEl && bounds) {
      const midY = (nextStartY + nextEndY) / 2;
      labelEl.setAttribute('transform', `translate(0 ${midY - bounds.y})`);
    }
    edge.d = curved;
    edge.startY = nextStartY;
    edge.endY = nextEndY;
  }

  // 3. 将靠近矩形圆角的端点吸附到实际边框弧线上。
  for (const edge of edges) {
    const fromBox = nodes.get(edge.from)?.box;
    const toBox = nodes.get(edge.to)?.box;
    let d = edge.el.getAttribute('d') ?? edge.d;
    let changed = false;

    if (fromBox) {
      const axis = endpointAxis(d, true);
      const snapped = snapCornerEndpoint(fromBox, edge.startX, edge.startY, axis);
      if (snapped.x !== edge.startX || snapped.y !== edge.startY) {
        d = replacePathStart(d, snapped.x, snapped.y);
        changed = true;
      }
    }
    if (toBox) {
      const axis = endpointAxis(d, false);
      const snapped = snapCornerEndpoint(toBox, edge.endX, edge.endY, axis);
      if (snapped.x !== edge.endX || snapped.y !== edge.endY) {
        d = replacePathEnd(d, snapped.x, snapped.y);
        changed = true;
      }
    }

    if (changed) setEdgePath(edge.el, d);
  }

  if (Number.isFinite(extraMinY) || Number.isFinite(extraMaxY)) {
    expandSvgBounds(root, extraMinY, extraMaxY);
  }
}
