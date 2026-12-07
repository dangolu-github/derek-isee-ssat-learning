(function () {
  'use strict';

  // A checked set from Questions to Review: every question in its original order and numbering, marks only where
  // Derek answered (his wrong choice ×, the correct answer ✓), no explanations. Reading: every passage open in the
  // left pane with booklet line numbers, the questions in the right pane; one column below 768 px and in print.
  var access = window.DerekPortalAccess || null;
  var query = new URLSearchParams(window.location.search);
  var setId = String(query.get('set') || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 64);
  var testToken = query.get('test') === '1' && access && access.teacherTestToken
    ? String(access.teacherTestToken() || '').replace(/[^a-f0-9]/gi, '').slice(0, 64) : '';
  var statusEl = document.getElementById('checked-status');
  var titleEl = document.getElementById('checked-title');
  var metaEl = document.getElementById('checked-meta');
  var main = document.getElementById('checked-main');
  var numbered = function () { return window.DerekNumbered; };

  if (testToken) document.getElementById('back-link').href = '../?test=1';

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function markup(text) { return numbered() ? numbered().markup(text) : esc(text); }

  function formatDate(value) {
    var date = new Date(value);
    return isNaN(date) ? '' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function range(items) {
    var first = items[0].n, last = items[items.length - 1].n;
    return first === last ? 'Question ' + first : 'Questions ' + first + '–' + last;
  }

  function itemHtml(item) {
    var letters = 'ABCDE';
    var head = '<p class="cq-stem"><span class="cq-n">' + item.n + '.</span> ' + (item.stem ? markup(item.stem) : '') + '</p>';
    if (!item.options) {
      return '<article class="cq cq-held" id="q-' + item.n + '"><p class="cq-stem"><span class="cq-n">' + item.n + '.</span></p><p class="cq-note">Not checked yet.</p></article>';
    }
    var options = item.options.map(function (option, index) {
      var letter = letters.charAt(index);
      var chosen = item.selected === letter;
      var key = item.answer === letter;
      var cls = 'cq-opt' + (key ? ' is-key' : '') + (chosen && !key ? ' is-wrong' : '');
      var mark = key ? '<span class="cq-mark" aria-label="' + (chosen ? 'Your answer, correct' : 'Correct answer') + '">✓</span>'
        : chosen ? '<span class="cq-mark" aria-label="Your answer, wrong">×</span>' : '';
      return '<li class="' + cls + '"><span class="cq-letter">' + letter + '</span><span class="cq-text">' + markup(option) + '</span>' + mark + '</li>';
    }).join('');
    return '<article class="cq cq-' + esc(item.status) + '" id="q-' + item.n + '">' + head + '<ol class="cq-options" type="A">' + options + '</ol>' +
      (item.status === 'held' ? '<p class="cq-note">Not checked yet.</p>' : '') + '</article>';
  }

  function sectionHtml(section, index) {
    var title = section.kind === 'reading' && section.passage
      ? (section.passage.title ? section.passage.title + ' · ' : '') + range(section.items)
      : section.heading + ' · ' + range(section.items);
    return '<section class="cq-section" aria-labelledby="cq-section-' + index + '"><h2 class="cq-section-title" id="cq-section-' + index + '">' + markup(title) + '</h2>' +
      section.items.map(itemHtml).join('') + '</section>';
  }

  function headerHtml(data) {
    var check = data.check || {};
    var meta = 'Score ' + check.score + ' / ' + check.total + (check.held ? ' · ' + check.held + (check.held === 1 ? ' question' : ' questions') + ' not checked yet' : '');
    return { title: data.title || 'Checked set', meta: meta + (data.createdAt ? ' · sent ' + formatDate(data.createdAt) : '') };
  }

  function render(data) {
    var head = headerHtml(data);
    document.title = head.title + ' · Derek';
    var sections = data.sections || [];
    var passages = sections.filter(function (section) { return section.kind === 'reading' && section.passage && section.passage.lines && section.passage.lines.length; });
    var questions = sections.map(sectionHtml).join('');
    if (!passages.length) {
      titleEl.textContent = head.title;
      metaEl.textContent = head.meta;
      statusEl.textContent = '';
      statusEl.hidden = true;
      main.insertAdjacentHTML('beforeend', '<div class="cq-list">' + questions + '</div>');
      return;
    }
    var texts = passages.map(function (section, index) {
      var heading = (section.passage.title || section.heading) + ' · ' + range(section.items);
      return '<div class="split-text" style="--o:' + index + '"><h2 class="split-head">' + markup(heading) + '</h2>' +
        numbered().html(section.passage.lines, { start: section.passage.lineStart }) + '</div>';
    }).join('');
    var layout = document.createElement('div');
    layout.className = 'split-read';
    layout.innerHTML = '<section class="split-texts" tabindex="0" aria-label="Passages">' + texts + '</section>' +
      '<section class="split-qs" tabindex="0" aria-label="Questions"><div class="page checked-page"><header class="review-hero"><h1>' + esc(head.title) + '</h1><p class="checked-meta">' + esc(head.meta) + '</p></header>' +
      '<div class="cq-list">' + questions + '</div></div></section>';
    main.remove();
    document.body.setAttribute('data-split', 'true');
    document.body.appendChild(layout);
    numbered().fit(layout);
  }

  function load() {
    if (!access || !setId) { statusEl.textContent = 'This set could not be opened. Go back and choose it again.'; return; }
    var parameters = { setId: setId };
    if (testToken) { parameters.environment = 'test'; parameters.teacherAnswerToken = testToken; }
    access.request('getReviewCheck', parameters).then(function (data) {
      if (!data || !data.ready) {
        if (data && data.title) titleEl.textContent = data.title;
        statusEl.textContent = 'This set has not been checked yet. Come back a little later.';
        return;
      }
      render(data);
    }).catch(function () {
      statusEl.textContent = 'This set could not be opened just now. Reload the page to try again.';
    });
  }

  if (access && access.ready) access.ready.then(load); else load();
}());
