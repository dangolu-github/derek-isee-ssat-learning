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

  // When the widest printed line is wider than its box, the text size goes down (17px → 13px at least); a line that
  // still cannot fit keeps 16px and wraps under itself. Re-fitted only when a box changes width.
  function fitBox(box) {
    var width = box.clientWidth;
    if (!width || box.dataset.fitWidth === String(width)) return;
    box.dataset.fitWidth = String(width);
    box.style.removeProperty('--np-fs');
    box.classList.add('np-measure');
    var need = 1;
    box.querySelectorAll('.np-ln').forEach(function (line) {
      var pad = parseFloat(getComputedStyle(line).paddingLeft) || 0;
      var room = line.clientWidth - pad;
      if (room > 0) need = Math.max(need, (line.scrollWidth - pad) / room);
    });
    box.classList.remove('np-measure');
    var size = Math.floor(17 / need * 10) / 10;
    if (need > 1) box.style.setProperty('--np-fs', (size >= 13 ? size : 16) + 'px');
  }

  var observer = 'ResizeObserver' in window ? new ResizeObserver(function (entries) {
    entries.forEach(function (entry) { fitBox(entry.target); });
  }) : null;
  var watched = [];
  function fit(root) {
    Array.from((root || document).querySelectorAll('.np-box')).forEach(function (box) {
      if (box.dataset.fitWatched) return;
      box.dataset.fitWatched = '1';
      fitBox(box);
      if (observer) observer.observe(box); else watched.push(box);
    });
  }
  if (!observer) window.addEventListener('resize', function () { watched.forEach(fitBox); });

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
