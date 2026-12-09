(function () {
  // Numbered reading passages, as in the test booklet: one printed line per row, every line numbered in a narrow
  // italic column on the left, a paragraph shown by its indented first line. Numbers come from data-n through CSS,
  // so they are never part of the page text; copying gives plain prose with each paragraph's lines joined.
  if (window.DerekNumbered) return;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // Plain text with «u»…«/u» underline marks and a few inline tags written as text.
  function markup(text) {
    return esc(text).replace(/«u»/g, '<u>').replace(/«\/u»/g, '</u>')
      .replace(/&lt;(\/?)(u|em|i|strong|b)&gt;/gi, function (_, close, tag) { return '<' + close + tag.toLowerCase() + '>'; });
  }

  // paragraphs: [[line, line, …], …]; start: number of the first line (an excerpt keeps the booklet's numbering).
  function html(paragraphs, options) {
    var opts = options || {};
    var n = Number(opts.start) > 1 ? Number(opts.start) : 1;
    var body = (Array.isArray(paragraphs) ? paragraphs : []).map(function (lines) {
      var open = false;
      return '<p class="np-para">' + (Array.isArray(lines) ? lines : [lines]).map(function (line) {
        var inner = (open ? '<u>' : '') + markup(String(line).trim());
        open = (inner.match(/<u>/g) || []).length > (inner.match(/<\/u>/g) || []).length;
        return '<span class="np-ln" data-n="' + (n++) + '">' + inner + (open ? '</u>' : '') + '</span>';
      }).join('') + '</p>';
    }).join('');
    var label = opts.heading ? ' aria-label="' + esc(opts.heading) + '"' : '';
    return '<div class="np-box" role="group"' + label + '>' + (opts.heading ? '<h4>' + esc(opts.heading) + '</h4>' : '') +
      (opts.title ? '<p class="np-title">' + markup(opts.title) + '</p>' : '') + body + '</div>';
  }

  // Auto fit. Each printed line stays one row, so the numbers and every "line N" in a question stay right; only the
  // text size and, on a reading page, the passage pane's width change. The widest printed line fills its box: in the
  // passage pane of a reading page from 13px up to 22px, elsewhere (question cards, logbook) from 13px up to 17px.
  // When 22px still leaves room in the passage pane (a wide window), the pane narrows to its text and the questions
  // pane takes the rest. A line that cannot fit at 13px keeps 16px and wraps under itself. Screen only.
  var FIT_MIN = 13, FIT_MAX = 22, FIT_BASE = 17;
  function paneOf(box) { return box.closest('.split-texts'); }
  // px the widest printed line needs at 17px (padding and indent included; all of it scales with the size) and the
  // px a row has now
  function widest(box) {
    box.style.setProperty('--np-fs', FIT_BASE + 'px');
    box.classList.add('np-measure');
    var need = 0, room = 0, range = document.createRange();
    box.querySelectorAll('.np-ln').forEach(function (line) {
      range.selectNodeContents(line);
      need = Math.max(need, range.getBoundingClientRect().right - line.getBoundingClientRect().left);
      room = Math.max(room, line.clientWidth);
    });
    box.classList.remove('np-measure');
    return { need: need, room: room };
  }
  function overflows(box) { // a printed line that wrapped is taller than one row
    return Array.prototype.some.call(box.querySelectorAll('.np-ln'), function (line) {
      return line.getBoundingClientRect().height > 1.5 * parseFloat(getComputedStyle(line).lineHeight);
    });
  }
  function fitBox(box) {
    var width = box.clientWidth;
    if (!width || box.dataset.fitWidth === String(width)) return;
    var m = widest(box);
    if (!m.need || !m.room) { box.style.removeProperty('--np-fs'); return; }
    var size = Math.floor(FIT_BASE * (m.room - 1) / m.need * 10) / 10;
    size = size < FIT_MIN ? 16 : Math.min(paneOf(box) ? FIT_MAX : FIT_BASE, size);
    box.style.setProperty('--np-fs', size + 'px');
    // rounding can make a glyph run a fraction wider than the arithmetic: step down until no printed line wraps
    for (var i = 0; size !== 16 && i < 6 && overflows(box); i += 1) {
      size = Math.max(FIT_MIN, size - 0.5);
      box.style.setProperty('--np-fs', size + 'px');
    }
    box.dataset.fitWidth = String(box.clientWidth);
  }

  var boxes = [];
  // Reading page: narrow the passage pane to its text at 22px when that is less than the pane has now.
  function arrange() {
    var split = document.querySelector('body[data-split="true"] > .split-read');
    var pane = split && split.querySelector('.split-texts');
    if (split && pane) {
      split.style.removeProperty('grid-template-columns');
      var paneWidth = pane.getBoundingClientRect().width, want = 0;
      if (getComputedStyle(split).gridTemplateColumns.split(' ').length > 1) {
        boxes.forEach(function (box) {
          if (!pane.contains(box)) return;
          var m = widest(box);
          if (m.need && m.room) want = Math.max(want, m.need * FIT_MAX / FIT_BASE + (paneWidth - m.room) + 2);
        });
      }
      if (want && want < paneWidth) split.style.setProperty('grid-template-columns', 'minmax(0,' + Math.ceil(want) + 'px) minmax(0,1fr)');
    }
    boxes.forEach(function (box) { delete box.dataset.fitWidth; fitBox(box); });
  }
  var queued = false;
  function later() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () { queued = false; arrange(); });
  }
  var observer = 'ResizeObserver' in window ? new ResizeObserver(function (entries) {
    entries.forEach(function (entry) { fitBox(entry.target); });
  }) : null;
  function fit(root) {
    Array.from((root || document).querySelectorAll('.np-box')).forEach(function (box) {
      if (box.dataset.fitWatched) return;
      box.dataset.fitWatched = '1';
      boxes.push(box);
      if (observer) observer.observe(box);
    });
    arrange();
  }
  window.addEventListener('resize', later);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(later);

  document.addEventListener('copy', function (event) {
    var selection = window.getSelection();
    if (!selection || selection.isCollapsed || !event.clipboardData) return;
    var box = document.createElement('div');
    for (var i = 0; i < selection.rangeCount; i += 1) box.appendChild(selection.getRangeAt(i).cloneContents());
    if (!box.querySelector('.np-ln, [data-nocopy]')) return;
    box.querySelectorAll('[data-nocopy]').forEach(function (node) { node.remove(); });
    box.querySelectorAll('.np-ln').forEach(function (node) { node.replaceWith(document.createTextNode(node.textContent.trim() + ' ')); });
    box.querySelectorAll('.np-para, p, h2, h3, h4, li').forEach(function (node) { node.append('\n\n'); });
    event.clipboardData.setData('text/plain', box.textContent.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim());
    event.preventDefault();
  });

  window.DerekNumbered = { html: html, fit: fit, markup: markup };
}());
