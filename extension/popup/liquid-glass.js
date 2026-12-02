/* 液态玻璃外壳：SDF 边缘折射 + 柔和高光
   思路来自 xiaofangstudio/liquid-glass-web（shuding/liquid-glass, MIT）：
   用内缩圆角矩形的有符号距离场生成位移贴图，再交给 backdrop-filter
   的 feDisplacementMap 弯折背后的光。这里只作用于最外层大圆角壳。 */
(function () {
  'use strict';

  var shell = document.getElementById('glassShell');
  if (!shell) return;
  if (!(window.CSS && CSS.supports && CSS.supports('backdrop-filter', 'url(#x)'))) return;

  var NS = 'http://www.w3.org/2000/svg';
  var XLINK = 'http://www.w3.org/1999/xlink';
  var uid = 'bili3x-lg-' + Math.random().toString(36).slice(2, 8);
  var RADIUS = 30;
  var BAND = 24;
  var AMP = 20;

  var svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;overflow:hidden';

  var filter = document.createElementNS(NS, 'filter');
  filter.setAttribute('id', uid + '-filter');
  filter.setAttribute('filterUnits', 'userSpaceOnUse');
  filter.setAttribute('x', '0');
  filter.setAttribute('y', '0');
  filter.setAttribute('colorInterpolationFilters', 'sRGB');

  var feImage = document.createElementNS(NS, 'feImage');
  feImage.setAttribute('preserveAspectRatio', 'none');
  feImage.setAttribute('x', '0');
  feImage.setAttribute('y', '0');

  var feDisp = document.createElementNS(NS, 'feDisplacementMap');
  feDisp.setAttribute('in', 'SourceGraphic');
  feDisp.setAttribute('in2', uid + '-map');
  feDisp.setAttribute('xChannelSelector', 'R');
  feDisp.setAttribute('yChannelSelector', 'G');

  filter.appendChild(feImage);
  filter.appendChild(feDisp);
  svg.appendChild(filter);
  document.body.appendChild(svg);

  var canvas = document.createElement('canvas');
  var ctx = canvas.getContext('2d', { willReadFrequently: true });
  var timer = 0;
  var lastW = 0;
  var lastH = 0;

  function sdf(px, py, w, h) {
    var dx = Math.abs(px - w / 2) - (w / 2 - RADIUS);
    var dy = Math.abs(py - h / 2) - (h / 2 - RADIUS);
    return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - RADIUS;
  }

  function smooth(t) {
    t = Math.max(0, Math.min(1, t));
    return t * t * (3 - 2 * t);
  }

  function render() {
    var w = Math.max(2, Math.round(shell.offsetWidth));
    var h = Math.max(2, Math.round(shell.offsetHeight));
    if (w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;

    filter.setAttribute('width', w);
    filter.setAttribute('height', h);
    feImage.setAttribute('width', w);
    feImage.setAttribute('height', h);
    feImage.setAttribute('x', '0');
    feImage.setAttribute('y', '0');

    canvas.width = w;
    canvas.height = h;
    var data = new Uint8ClampedArray(w * h * 4);
    var rawX = new Float32Array(w * h);
    var rawY = new Float32Array(w * h);
    var maxRaw = 0;
    var eps = 1.25;

    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var px = x + 0.5;
        var py = y + 0.5;
        var d = sdf(px, py, w, h);
        var t = smooth((BAND - Math.abs(d)) / BAND);
        var gx = sdf(px + eps, py, w, h) - sdf(px - eps, py, w, h);
        var gy = sdf(px, py + eps, w, h) - sdf(px, py - eps, w, h);
        var len = Math.hypot(gx, gy) || 1;
        var amp = AMP * t * t;
        var dx = -gx / len * amp;
        var dy = -gy / len * amp;
        var idx = y * w + x;
        rawX[idx] = dx;
        rawY[idx] = dy;
        if (Math.abs(dx) > maxRaw) maxRaw = Math.abs(dx);
        if (Math.abs(dy) > maxRaw) maxRaw = Math.abs(dy);
      }
    }

    if (maxRaw < 0.001) maxRaw = 1;
    var norm = maxRaw * 2;
    for (var i = 0, p = 0; i < data.length; i += 4, p++) {
      data[i] = (rawX[p] / norm + 0.5) * 255;
      data[i + 1] = (rawY[p] / norm + 0.5) * 255;
      data[i + 2] = 0;
      data[i + 3] = 255;
    }

    ctx.putImageData(new ImageData(data, w, h), 0, 0);
    feImage.setAttributeNS(XLINK, 'href', canvas.toDataURL('image/png'));
    feDisp.setAttribute('scale', String(norm));

    try {
      shell.style.backdropFilter = 'url(#' + uid + '-filter) blur(14px) saturate(168%)';
      shell.style.webkitBackdropFilter = shell.style.backdropFilter;
    } catch (_) { /* 保留 CSS 里的普通毛玻璃降级 */ }
  }

  function schedule() {
    if (timer) cancelAnimationFrame(timer);
    timer = requestAnimationFrame(function () {
      timer = 0;
      try { render(); } catch (_) { /* 不支持时静默降级 */ }
    });
  }

  schedule();
  if (window.ResizeObserver) new ResizeObserver(schedule).observe(shell);
  window.addEventListener('resize', schedule);
})();
