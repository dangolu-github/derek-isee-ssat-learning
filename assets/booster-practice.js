(function () {
  'use strict';

  // Teacher-only submission origin: assets/submission-origin.js (loaded beside this script) adds the approximate
  // city, a device label, an opaque device ID and the time zone to a hand-in. It is warmed on load, never shown on
  // this page, and a slow or failed lookup never blocks a submission.
  (function loadSubmissionOrigin(current) {
    if (window.PortalSubmissionOrigin) { window.PortalSubmissionOrigin.warm(); return; }
    try {
      var script = document.createElement('script');
      script.src = new URL('submission-origin.js?v=20261012', current && current.src ? current.src : window.location.href).href;
      script.async = true;
      script.onload = function () { if (window.PortalSubmissionOrigin) window.PortalSubmissionOrigin.warm(); };
      (document.head || document.documentElement).appendChild(script);
    } catch (error) {}
  })(document.currentScript);

  // Poems print one source line per printed line: assets/print-lines.js (loaded beside this script) fits each
  // line-preserved block to the page width just before printing.
  (function loadPrintLines(current) {
    if (window.PortalPrintLines) return;
    try {
      var script = document.createElement('script');
      script.src = new URL('print-lines.js?v=20261024', current && current.src ? current.src : window.location.href).href;
      script.async = true;
      (document.head || document.documentElement).appendChild(script);
    } catch (error) {}
  })(document.currentScript);

  function submissionOrigin() {
    var api = window.PortalSubmissionOrigin;
    if (!api || typeof api.collect !== 'function') return Promise.resolve(null);
    return Promise.resolve(api.collect()).catch(function () { return null; });
  }

  var config = Object.assign({ submissionEndpoint: (window.DEREK_PORTAL_CONFIG || {}).submissionEndpoint || '' }, window.DEREK_BOOSTER_CONFIG || {});
  var targetPractice = config.targetPractice === true;
  function portalAccessToken() { return window.DerekPortalAccess ? window.DerekPortalAccess.getToken() : ''; }
  var portalReady = window.DerekPortalAccess && window.DerekPortalAccess.ready
    ? window.DerekPortalAccess.ready
    : Promise.resolve('');
  var assignmentId = config.assignmentId || 'derek-skill-booster';
  var query = new URLSearchParams(window.location.search);
  var testMode = query.get('test') === '1';
  // Teacher test links carry the token in the fragment; the access script keeps it for this tab (2026-11-11).
  var teacherAnswerToken = cleanReference(query.get('teacherAnswerToken') || (testMode && window.DerekPortalAccess && window.DerekPortalAccess.teacherTestToken ? window.DerekPortalAccess.teacherTestToken() : ''));
  var teacherAnswerMode = testMode && Boolean(teacherAnswerToken);
  var reviewSubmissionId = cleanReference(query.get('reviewSubmissionId'));
  var progressSaveId = cleanReference(query.get('progressSaveId'));
  var submittedReviewMode = Boolean(reviewSubmissionId);
  var progressReviewMode = Boolean(progressSaveId);
  var teacherReviewMode = submittedReviewMode || progressReviewMode;
  var storageKey = 'derek-booster:' + assignmentId + (testMode ? ':teacher-test' : '');
  var questions = [];
  var state = null;
  var saveTimer = null;
  var flagTimer = null;
  var progressSyncTimer = null;
  var progressPollTimer = null;
  var resultPollTimer = null;
  var submitted = false;
  var archiveMode = false;
  var assignmentStateReady = teacherReviewMode || testMode || !config.submissionEndpoint;
  var normalStartupDone = false;
  var assignmentStateTimer = null;
  var supplementExpected = Number(config.supplementCount || 0);
  var supplementMissing = false;

  // Extra questions for this set are served privately after course access is confirmed.
  loadSupplementQuestions().then(boot, boot);

  function boot() {
    questions = Array.from(document.querySelectorAll('.question'));
    state = teacherReviewMode ? freshState() : loadState();
    submitted = teacherReviewMode || Boolean(state.submittedAt);
    if (submittedReviewMode) state.submissionId = reviewSubmissionId;
    if (progressReviewMode) state.submissionId = progressSaveId;

    if (!questions.length) {
      // A set whose questions all come from the private request: say so when none arrived, instead of an empty page.
      if (supplementMissing) showSupplementNotice();
      return;
    }

    installHeader();
    enhanceQuestions();
    installSubmitZone();
    restoreState();
    updateProgress();
    document.body.classList.add('portal-ready');
    if (supplementMissing) showSupplementNotice();
    portalReady.then(startBackendFlow);
    window.addEventListener('online', function () {
      if (!teacherReviewMode && !submitted && !archiveMode && hasProgress()) scheduleProgressSync(true);
    });
  }

  function loadSupplementQuestions() {
    if (!supplementExpected || !config.submissionEndpoint) return Promise.resolve();
    // The questions come in one request. A slow or failed answer is asked for again (three tries in all) before the page
    // says they did not open: a long set is one large answer, and the service is now and then slow (2026-11-21).
    function requestItems(triesLeft) {
      return new Promise(function (resolve, reject) {
        jsonp('getBoosterSupplement', { assignmentId: assignmentId }, resolve, reject);
      }).then(function (data) {
        var items = data && data.ok && Array.isArray(data.items) ? data.items : [];
        if (items.length !== supplementExpected) throw new Error('Supplement count mismatch');
        return items;
      }).catch(function (error) {
        if (triesLeft > 1) return requestItems(triesLeft - 1);
        throw error;
      });
    }
    return portalReady.then(function () { return requestItems(3); }).then(function (items) {
      var list = document.querySelector('.booster-question-list');
      // A long set in parts (config.sections: [{title, from, to}]) shows each part's title above its first question.
      var sections = Array.isArray(config.sections) ? config.sections : [];
      var texts = document.querySelector('.split-texts');
      var openGroup = '';
      var passageCount = 0;
      items.forEach(function (item, position) {
        sections.forEach(function (section, index) {
          if (Number(section.from) !== Number(item.number)) return;
          list.insertAdjacentHTML('beforeend', '<h2 class="practice-section-heading" id="section-' + (index + 1) + '">' + escapeHtml(section.title) +
            ' <span>Questions ' + Number(section.from) + '–' + Number(section.to) + '</span></h2>' +
            (section.lead ? '<p class="practice-section-lead">' + escapeHtml(section.lead) + '</p>' : ''));
        });
        // Questions that share one passage: the passage is shown once — in the left pane of a reading page, otherwise
        // above the first of its questions.
        if (item.groupKey && item.groupKey !== openGroup && (item.groupPassageHtml || item.groupLines)) {
          var last = position;
          while (last + 1 < items.length && items[last + 1].groupKey === item.groupKey) last += 1;
          var range = 'Questions ' + Number(item.number) + '–' + Number(items[last].number);
          var body = item.groupLines && window.DerekNumbered
            ? window.DerekNumbered.html(item.groupLines, { heading: range, start: item.groupLineStart })
            : '<div class="rich-passage">' + richHtml(item.groupPassageHtml) + '</div>';
          passageCount += 1;
          if (texts) {
            texts.insertAdjacentHTML('beforeend', '<section class="split-text" style="--o:' + passageCount + '" aria-label="Passage for ' + range.toLowerCase() + '">' +
              '<h2 class="split-head">' + escapeHtml(item.groupTitle || ('Passage ' + passageCount)) + '</h2>' + body + '</section>');
          } else {
            list.insertAdjacentHTML('beforeend', '<section class="shared-passage" aria-label="Passage for ' + range.toLowerCase() + '">' +
              '<p class="shared-passage-label">Passage for ' + range + '</p>' + body + '</section>');
          }
        }
        openGroup = item.groupKey || '';
        list.insertAdjacentHTML('beforeend', supplementCard(item));
      });
      if (window.DerekNumbered) window.DerekNumbered.fit(document);
    }).catch(function () {
      supplementMissing = true;
    });
  }

  function markup(text) {
    return escapeHtml(text).replace(/«u»/g, '<u>').replace(/«\/u»/g, '</u>')
      .replace(/&lt;(\/?)(u|sub|sup|em|i|strong|b)&gt;/gi, function (_, close, tag) { return '<' + close + tag.toLowerCase() + '>'; });
  }

  function questionImageUrl(url) {
    try { var u = new URL(url, window.location.href); return (u.origin === window.location.origin || u.origin === 'https://dangolu-github.github.io') && /^\/(derek-isee-ssat-learning|preview)\/target-practice\/question-images\/[a-f0-9]{16}\.webp$/.test(u.pathname) && !u.search && !u.hash; } catch (_) { return false; }
  }

  document.addEventListener('click', function (event) {
    var button = event.target.closest('[data-image-zoom]');
    if (!button) return;
    var expanded = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(expanded));
    button.textContent = expanded ? 'Fit question to page' : 'Enlarge question';
    button.parentElement.classList.toggle('is-enlarged', expanded);
  });

  // A passage with a table or a graph arrives as markup. Only these tags are kept, and no attribute except an
  // embedded image with its description and the span of a table cell.
  var RICH_TAGS = { P: 1, I: 1, B: 1, U: 1, EM: 1, STRONG: 1, SUB: 1, SUP: 1, BR: 1, FIGURE: 1, FIGCAPTION: 1, TABLE: 1, THEAD: 1, TBODY: 1, TR: 1, TH: 1, TD: 1, IMG: 1 };
  function richHtml(source) {
    var root = new DOMParser().parseFromString('<div>' + String(source || '') + '</div>', 'text/html').body.firstChild;
    (function clean(node) {
      Array.from(node.childNodes).forEach(function (child) {
        if (child.nodeType === 3) return;
        if (child.nodeType !== 1 || !RICH_TAGS[child.tagName]) { node.removeChild(child); return; }
        var keep = {};
        if (child.tagName === 'IMG') {
          var src = child.getAttribute('src') || '';
          if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]+$/.test(src)) { node.removeChild(child); return; }
          keep.src = src;
          keep.alt = child.getAttribute('alt') || 'Figure for this question';
        }
        if (child.tagName === 'TH' || child.tagName === 'TD') ['colspan', 'rowspan'].forEach(function (name) {
          if (/^[1-9]$/.test(child.getAttribute(name) || '')) keep[name] = child.getAttribute(name);
        });
        Array.from(child.attributes).forEach(function (attribute) { child.removeAttribute(attribute.name); });
        Object.keys(keep).forEach(function (name) { child.setAttribute(name, keep[name]); });
        clean(child);
      });
    }(root));
    return root.innerHTML;
  }

  function supplementCard(item) {
    var options = (item.options || []).slice(0, 5);
    // ISEE questions have four choices, SSAT questions five; fewer than three is padded to four.
    if (options.length < 3) while (options.length < 4) options.push('');
    return '<article class="question booster-inline-card supplement-question" id="q-' + Number(item.number) + '">' +
      '<div class="qhead"><h2>Question ' + Number(item.number) + '</h2></div>' +
      (questionImageUrl(item.imageUrl) ? '<div class="booster-source-image"><button type="button" data-image-zoom aria-pressed="false">Enlarge question</button><div class="question-image-frame" tabindex="0" aria-label="Question image"><img src="' + escapeHtml(item.imageUrl) + '" alt="Question ' + Number(item.number) + ': passage and answer choices" loading="lazy"></div><a href="' + escapeHtml(item.imageUrl) + '" target="_blank" rel="noopener">Open larger view</a></div>' : '<div class="booster-text-question">' + (item.passageLines && window.DerekNumbered ? window.DerekNumbered.html(item.passageLines, { start: item.lineStart, title: item.passageTitle }) : item.passageHtml ? '<div class="rich-passage">' + richHtml(item.passageHtml) + '</div>' : paragraphs(item.passage)) + '<p class="stem">' + markup(item.stem || '') + '</p></div>') +
      '<p class="answer-prompt">Choose your answer.</p>' +
      '<ol class="choices booster-letter-choices booster-text-choices">' +
      options.map(function (text, index) { return '<li class="choice"><strong>' + String.fromCharCode(65 + index) + '</strong><span class="choice-text">' + markup(text) + '</span></li>'; }).join('') +
      '</ol></article>';
  }

  function paragraphs(text) {
    return String(text || '').split(/\n\s*\n/).filter(function (part) { return part.trim(); }).map(function (part) {
      var lines = part.trim().split('\n');
      return lines.length > 1 ? '<p data-print-lines>' + lineSpans(lines, markup) + '</p>' : '<p>' + markup(part.trim()) + '</p>';
    }).join('');
  }

  // One <span> per source line of a poem; an underlined stretch that runs over a line break is closed and reopened.
  function lineSpans(lines, toHtml) {
    var open = false;
    return lines.map(function (line) {
      var html = (open ? '<u>' : '') + toHtml(line.trim());
      open = (html.match(/<u>/g) || []).length > (html.match(/<\/u>/g) || []).length;
      return '<span>' + html + (open ? '</u>' : '') + '</span>';
    }).join('');
  }

  function showSupplementNotice() {
    var list = document.querySelector('.booster-question-list');
    var note = document.createElement('p');
    note.className = 'booster-supplement-notice';
    note.textContent = questions.length
      ? supplementExpected + ' more question' + (supplementExpected === 1 ? '' : 's') + ' did not open. Please reload before you submit.'
      : 'The questions did not open. Please reload this page.';
    list.appendChild(note);
  }

  function startBackendFlow() {
    installTeacherAnswerSummary();
    if (submittedReviewMode) pollForResult(0);
    else if (progressReviewMode) pollForProgressReview(0);
    else if (assignmentStateReady) startNormalPage();
    else {
      setAssignmentCheckingState();
      loadAssignmentState(true);
      assignmentStateTimer = setInterval(function () { loadAssignmentState(false); }, 15000);
    }
  }

  function setAssignmentCheckingState() {
    var button = document.getElementById('portal-submit');
    button.disabled = true;
    button.textContent = 'Opening…';
  }

  function startNormalPage() {
    if (normalStartupDone) return;
    normalStartupDone = true;
    assignmentStateReady = true;
    if (!submitted) {
      var button = document.getElementById('portal-submit');
      button.disabled = false;
      button.textContent = 'Submit practice';
    }
    checkResetState();
    if (submitted) pollForResult(0);
    else if (hasProgress()) scheduleProgressSync(true);
  }

  function loadAssignmentState(initial) {
    if (teacherReviewMode || testMode || !config.submissionEndpoint) return;
    jsonp('getAssignmentState', {
      assignmentId: assignmentId,
      environment: state.environment || 'production',
      saveId: state.submissionId || ''
    }, function (data) {
      if (!data || !data.ok) {
        if (initial) startNormalPage();
        return;
      }
      if (!data.receiving || data.submissionBlocked) {
        if (data.latestSubmissionId) restoreArchivedSubmission(data);
        else lockArchivedPage();
        return;
      }
      if (archiveMode) {
        window.location.reload();
        return;
      }
      if (initial) startNormalPage();
    }, function () {
      if (initial) startNormalPage();
    });
  }

  function restoreArchivedSubmission(data) {
    if (submittedReviewMode && state.submissionId === data.latestSubmissionId && archiveMode) return;
    archiveMode = true;
    submittedReviewMode = true;
    progressReviewMode = false;
    teacherReviewMode = true;
    submitted = true;
    state.submissionId = data.latestSubmissionId;
    state.submittedAt = data.latestSubmittedAt || state.submittedAt;
    state.result = null;
    try { localStorage.setItem(storageKey, JSON.stringify(state)); } catch (error) {}
    document.body.classList.add('portal-archived');
    setSaveStatus('Closed · your submitted work is kept');
    lockSubmittedPage();
    pollForResult(0);
  }

  function lockArchivedPage() {
    archiveMode = true;
    assignmentStateReady = true;
    document.body.classList.add('portal-archived');
    questions.forEach(function (question) {
      Array.from(question.querySelectorAll('input, textarea')).forEach(function (field) { field.disabled = true; });
    });
    var copy = document.getElementById('portal-submit-copy');
    copy.innerHTML = '<h2>This work is closed</h2><p>New answers are no longer accepted here. Anything you already submitted is kept.</p>';
    var button = document.getElementById('portal-submit');
    button.disabled = true;
    button.textContent = 'Closed';
    setSaveStatus('Closed');
    document.getElementById('difficulty-panel').hidden = true;
  }

  function freshState() {
    return {
      assignmentId: assignmentId,
      assignmentLabel: config.assignmentLabel || document.title,
      studentName: '',
      environment: testMode ? 'test' : 'production',
      submissionId: createSubmissionId(),
      startedAt: new Date().toISOString(),
      updatedAt: null,
      submittedAt: null,
      resetVersion: null,
      responses: {},
      difficultyFlags: {},
      result: null
    };
  }

  function createSubmissionId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return assignmentId + '-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  }

  function cleanReference(value) {
    return String(value || '').replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 160);
  }

  function loadState() {
    try {
      var saved = JSON.parse(localStorage.getItem(storageKey));
      return saved && saved.responses ? saved : freshState();
    } catch (error) {
      return freshState();
    }
  }

  function installHeader() {
    var header = document.createElement('header');
    if (targetPractice) document.body.classList.add('target-practice');
    header.className = 'portal-bar';
    header.innerHTML =
      '<a class="portal-brand" href="' + escapeHtml(config.returnUrl || '../') + '">Derek · Course home</a>' +
      '<div class="portal-progress" aria-label="Homework progress">' +
        '<div class="portal-progress-row"><span>' + escapeHtml(testMode ? 'Teacher copy' : (config.progressLabel || 'Homework progress')) + '</span><strong id="portal-count">0 of ' + questions.length + ' answered</strong></div>' +
        '<div class="portal-track"><div class="portal-fill" id="portal-fill"></div></div>' +
      '</div>' +
      '<div class="portal-actions">' +
        (targetPractice ? '' : '<div class="portal-save" id="portal-save" aria-live="polite">' +
          (teacherReviewMode ? (submittedReviewMode ? 'Submitted' : 'In progress') : 'Saved') + '</div>') +
        '<button class="portal-pdf" id="portal-save-pdf" type="button">Print</button>' +
      '</div>';
    document.body.insertBefore(header, document.body.firstChild);
    document.getElementById('portal-save-pdf').addEventListener('click', function () { window.print(); });
  }

  // Word choices follow the width of their own question pane (2026-12-11).
  // The four-across row stays while every choice fits its box; otherwise two across, otherwise one per line.
  // Measured again when the pane, the window or the browser zoom changes, and when a hidden part is opened.
  // Rules: assets/booster-practice.css (data-cols). Print keeps four across: the attribute is removed before printing.
  var fittedChoiceLists = [];
  function choicesOverflow(list) {
    return Array.from(list.querySelectorAll('.choice-body')).some(function (body) {
      return body.scrollWidth > body.clientWidth + 1;
    });
  }
  function fitChoiceList(list) {
    if (!list.isConnected || !list.offsetWidth) return;
    list.removeAttribute('data-cols');
    if (!choicesOverflow(list)) return;
    list.setAttribute('data-cols', '2');
    if (!choicesOverflow(list)) return;
    list.setAttribute('data-cols', '1');
  }
  function refitChoiceLists() { fittedChoiceLists.forEach(fitChoiceList); }
  var choiceListObserver = window.ResizeObserver ? new ResizeObserver(function (entries) {
    entries.forEach(function (entry) {
      var width = Math.round(entry.contentRect.width);
      if (entry.target.fittedWidth === width) return;
      entry.target.fittedWidth = width;
      fitChoiceList(entry.target);
    });
  }) : null;
  function watchChoiceList(list) {
    if (!fittedChoiceLists.length) {
      if (!choiceListObserver) window.addEventListener('resize', refitChoiceLists);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(refitChoiceLists);
      window.addEventListener('beforeprint', function () {
        fittedChoiceLists.forEach(function (item) { item.removeAttribute('data-cols'); });
      });
      window.addEventListener('afterprint', refitChoiceLists);
      if (!choiceListObserver) setTimeout(refitChoiceLists, 0);
    }
    fittedChoiceLists.push(list);
    if (choiceListObserver) choiceListObserver.observe(list);
  }

  function enhanceQuestions() {
    questions.forEach(function (question, index) {
      var questionNumber = index + 1;
      question.dataset.question = String(questionNumber);
      Array.from(question.querySelectorAll('.choice')).forEach(function (choice, choiceIndex) {
        var letter = String.fromCharCode(65 + choiceIndex);
        var original = choice.innerHTML;
        choice.dataset.letter = letter;
        choice.innerHTML =
          '<input type="radio" name="question-' + questionNumber + '" value="' + letter + '" aria-label="Question ' + questionNumber + ', answer ' + letter + '">' +
          '<span class="choice-body">' + original + '</span>';
        var input = choice.querySelector('input');
        input.addEventListener('change', function () {
          Array.from(question.querySelectorAll('.choice')).forEach(function (item) {
            item.classList.toggle('is-selected', item.querySelector('input').checked);
          });
          captureQuestion(questionNumber);
        });
        choice.addEventListener('click', function (event) {
          if (submitted || archiveMode || event.target.tagName === 'INPUT') return;
          input.checked = true;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        });
      });
      var choiceList = question.querySelector('.choices, .options');
      if (choiceList) {
        var texts = Array.from(choiceList.querySelectorAll('.choice-text, .option-text'), function (node) {
          return node.textContent.trim();
        });
        var longestChoice = Math.max(0, ...texts.map(function (text) { return Array.from(text).length; }));
        var sentence = targetPractice && texts.some(function (text) {
          return /\s/.test(text) && /[.!?][”’"']?$/.test(text);
        });
        choiceList.classList.add(!longestChoice ? 'choices-letters' : longestChoice <= 20 && !sentence ? 'choices-words' : 'choices-stacked');
        if (!targetPractice && choiceList.classList.contains('choices-words')) watchChoiceList(choiceList);
      }

      var work = question.querySelector('.work');
      if (work) {
        var details = document.createElement('details');
        details.className = 'reasoning';
        details.innerHTML =
          '<summary>Optional reasoning notes</summary>' +
          '<div class="reasoning-grid">' +
            reasoningField(questionNumber, 'claim', 'Claim / task', 'What exactly must the correct answer do?') +
            reasoningField(questionNumber, 'evidence', 'Required evidence', 'What evidence would directly fit?') +
            reasoningField(questionNumber, 'trap', 'Closest trap and failure', 'Why is the most tempting wrong answer wrong?') +
          '</div>';
        work.replaceWith(details);
        Array.from(details.querySelectorAll('textarea')).forEach(function (field) {
          field.addEventListener('input', function () { captureQuestion(questionNumber); });
        });
      }
    });
  }

  function reasoningField(number, field, label, placeholder) {
    return '<div class="reasoning-field"><label for="q' + number + '-' + field + '">' + label + '</label><textarea id="q' + number + '-' + field + '" data-field="' + field + '" placeholder="' + placeholder + '"></textarea></div>';
  }

  function installSubmitZone() {
    var zone = document.createElement('section');
    zone.className = 'portal-submit-zone';
    zone.innerHTML =
      '<div id="portal-result" hidden></div>' +
      (targetPractice ? '<div id="portal-submit-copy"></div>' : '<div id="portal-submit-copy"><h2>Ready to submit?</h2><p>You may submit with blank answers, but every unanswered question will be counted as incorrect.</p></div>') +
      '<div class="portal-submit-row"><span class="portal-unanswered" id="portal-unanswered"></span><button class="portal-submit" id="portal-submit" type="button">Submit practice</button></div>';
    questionHost().appendChild(zone);

    var difficulty = document.createElement('section');
    difficulty.className = 'difficulty-panel';
    difficulty.id = 'difficulty-panel';
    difficulty.hidden = true;
    difficulty.innerHTML =
      '<div><span class="result-kicker">Your review list</span><h2>Which questions felt particularly difficult?</h2><p>Tick any question you want to go over in class. You can change this list later.</p></div>' +
      '<div class="difficulty-grid" id="difficulty-grid"></div><div class="difficulty-status" id="difficulty-status">Your ticks are saved.</div>';
    questionHost().appendChild(difficulty);

    var message = document.createElement('div');
    message.className = 'portal-message';
    message.id = 'portal-message';
    message.setAttribute('role', 'status');
    message.setAttribute('aria-live', 'polite');
    message.hidden = true;
    document.body.appendChild(message);
    document.getElementById('portal-submit').addEventListener('click', submitHomework);
  }

  function questionHost() { return document.querySelector('.split-qs') || document.body; }

  function installTeacherAnswerSummary() {
    if (!teacherAnswerMode || !config.submissionEndpoint) return;
    var panel = document.createElement('section');
    panel.className = 'teacher-answer-summary';
    panel.id = 'teacher-answer-summary';
    panel.innerHTML = '<span class="result-kicker">Private Teacher copy</span><h2>Answer summary</h2><p>Loading the private answer key…</p>';
    questionHost().appendChild(panel);
    jsonp('getTeacherAnswerSummary', {
      assignmentId: assignmentId,
      teacherAnswerToken: teacherAnswerToken
    }, function (data) {
      if (!data || !data.ok || !Array.isArray(data.answers)) {
        renderTeacherAnswerError('The private answer key could not be loaded. Reopen this page from the Teacher Dashboard.');
        return;
      }
      var countWarning = data.answers.length === questions.length ? '' :
        '<p class="teacher-answer-warning">Answer count does not match this page. Refresh the Teacher Dashboard before using this key.</p>';
      panel.innerHTML =
        '<span class="result-kicker">Private Teacher copy</span>' +
        '<h2>Answer summary</h2>' +
        '<p>' + escapeHtml(data.assignmentLabel || config.assignmentLabel || document.title) + ' · ' + data.answers.length + ' questions</p>' +
        countWarning +
        '<div class="teacher-answer-grid" aria-label="Answer summary">' +
          data.answers.map(function (answer, index) {
            return '<div class="teacher-answer-item"><span>Q' + (index + 1) + '</span><strong>' + escapeHtml(answer) + '</strong></div>';
          }).join('') +
        '</div>';
    }, function () {
      renderTeacherAnswerError('This Teacher answer link is unavailable. Reopen it from the Teacher Dashboard.');
    });

    function renderTeacherAnswerError(message) {
      panel.innerHTML = '<span class="result-kicker">Private Teacher copy</span><h2>Answer summary unavailable</h2><p>' + escapeHtml(message) + '</p>';
    }
  }

  function captureQuestion(number) {
    if (submitted || archiveMode) return;
    var question = questions[number - 1];
    var selected = question.querySelector('input[type="radio"]:checked');
    var response = state.responses[number] || {};
    response.answer = selected ? selected.value : '';
    Array.from(question.querySelectorAll('textarea[data-field]')).forEach(function (field) {
      response[field.dataset.field] = field.value.trim();
    });
    state.responses[number] = response;
    scheduleSave();
    updateProgress();
  }

  function restoreState() {
    questions.forEach(function (question, index) {
      var response = state.responses[index + 1];
      if (!response) return;
      if (response.answer) {
        var input = question.querySelector('input[value="' + response.answer + '"]');
        if (input) { input.checked = true; input.closest('.choice').classList.add('is-selected'); }
      }
      Array.from(question.querySelectorAll('textarea[data-field]')).forEach(function (field) {
        field.value = response[field.dataset.field] || '';
      });
    });
    if (submitted) lockSubmittedPage();
  }

  function setSaveStatus(text) {
    var status = document.getElementById('portal-save');
    if (status) status.textContent = text;
  }

  function scheduleSave() {
    if (teacherReviewMode || archiveMode) return;
    clearTimeout(saveTimer);
    setSaveStatus('Saving…');
    saveTimer = setTimeout(saveState, 180);
  }

  function saveState() {
    if (teacherReviewMode || archiveMode) return;
    state.updatedAt = new Date().toISOString();
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
      setSaveStatus(submitted ? 'Saved' : (hasProgress() ? 'Saving…' : 'No answers yet'));
      if (!submitted && hasProgress()) scheduleProgressSync(false);
    } catch (error) {
      setSaveStatus('Unable to save');
    }
  }

  function hasProgress() {
    return Object.keys(state.responses || {}).some(function (number) {
      var response = state.responses[number] || {};
      return Boolean(response.answer || response.claim || response.evidence || response.trap);
    });
  }

  function scheduleProgressSync(immediate) {
    if (teacherReviewMode || submitted || archiveMode || !config.submissionEndpoint || !hasProgress()) return;
    clearTimeout(progressSyncTimer);
    progressSyncTimer = setTimeout(saveProgressRemote, immediate ? 80 : 900);
  }

  async function saveProgressRemote() {
    if (teacherReviewMode || submitted || archiveMode || !config.submissionEndpoint || !hasProgress()) return;
    var clientUpdatedAt = state.updatedAt || new Date().toISOString();
    try {
      var response = await fetch(config.submissionEndpoint, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'saveProgress',
          accessToken: portalAccessToken(),
          teacherAnswerToken: teacherAnswerToken,
          assignmentId: assignmentId,
          assignmentLabel: state.assignmentLabel,
          submissionId: state.submissionId,
          saveId: state.submissionId,
          environment: state.environment,
          startedAt: state.startedAt,
          updatedAt: clientUpdatedAt,
          responses: state.responses
        })
      });
      if (response.type !== 'opaque' && !response.ok) throw new Error('Progress sync failed');
      verifyProgressSync(clientUpdatedAt, 0);
    } catch (error) {
      setSaveStatus('Saved · not sent yet');
    }
  }

  function verifyProgressSync(clientUpdatedAt, attempt) {
    if (archiveMode) return;
    jsonp('getHomeworkProgress', { saveId: state.submissionId, assignmentId: assignmentId }, function (data) {
      if (data && data.ok && !data.pending && data.clientUpdatedAt === clientUpdatedAt) {
        setSaveStatus('Saved');
        return;
      }
      if (attempt < 3) setTimeout(function () { verifyProgressSync(clientUpdatedAt, attempt + 1); }, 800 + attempt * 500);
      else setSaveStatus('Saved · not sent yet');
    }, function () {
      if (attempt < 3) setTimeout(function () { verifyProgressSync(clientUpdatedAt, attempt + 1); }, 1200);
      else setSaveStatus('Saved · not sent yet');
    });
  }

  function answeredNumbers() {
    return questions.map(function (_, index) { return index + 1; }).filter(function (number) {
      return state.responses[number] && state.responses[number].answer;
    });
  }

  function updateProgress() {
    var answered = answeredNumbers().length;
    var percent = answered / questions.length;
    document.getElementById('portal-count').textContent = answered + ' of ' + questions.length + ' answered';
    document.getElementById('portal-fill').style.transform = 'scaleX(' + percent + ')';
    var missing = questions.length - answered;
    var gapLabel = document.getElementById('portal-unanswered');
    gapLabel.textContent = missing ? missing + ' question' + (missing === 1 ? '' : 's') + ' unanswered' : 'All questions answered';
    gapLabel.classList.toggle('has-gaps', missing > 0);
  }

  function submitHomework() {
    if (submitted || teacherReviewMode || archiveMode || !assignmentStateReady) return;
    if (testMode || !config.submissionEndpoint) {
      submitHomeworkNow();
      return;
    }
    var button = document.getElementById('portal-submit');
    button.disabled = true;
    button.textContent = 'Opening…';
    jsonp('getAssignmentState', {
      assignmentId: assignmentId,
      environment: 'production',
      saveId: state.submissionId || ''
    }, function (data) {
      if (data && (!data.receiving || data.submissionBlocked)) {
        if (data.latestSubmissionId) restoreArchivedSubmission(data);
        else lockArchivedPage();
        return;
      }
      button.disabled = false;
      button.textContent = 'Submit practice';
      submitHomeworkNow();
    }, function () {
      button.disabled = false;
      button.textContent = 'Try again';
      showMessage('Something went wrong. Please try again.');
    });
  }

  async function submitHomeworkNow() {
    if (submitted || teacherReviewMode || archiveMode) return;
    questions.forEach(function (_, index) { captureQuestion(index + 1); });
    saveState();
    var missing = questions.map(function (_, index) { return index + 1; }).filter(function (number) {
      return !state.responses[number] || !state.responses[number].answer;
    });
    if (missing.length) {
      var proceed = window.confirm(
        (missing.length === 1 ? 'There is still 1 unanswered question' : 'There are still ' + missing.length + ' unanswered questions') +
        ': ' + missing.join(', ') + '.\n\nSubmit anyway? Every unanswered question will be marked incorrect.'
      );
      if (!proceed) {
        showMessage('Not submitted. Your answers are still here.');
        questions[missing[0] - 1].scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
    }

    var enteredName = window.prompt('Please type your name before submitting:', '');
    if (enteredName === null) {
      showMessage('Not submitted. Enter your name when you are ready.');
      return;
    }
    enteredName = enteredName.trim().slice(0, 80);
    if (!enteredName) {
      showMessage('Please type your name before submitting.');
      return;
    }
    state.studentName = enteredName;
    saveState();

    if (!config.submissionEndpoint) {
      showMessage('Your answers are saved, but they could not be sent yet. Please keep this page open and try again later.');
      return;
    }

    var button = document.getElementById('portal-submit');
    button.disabled = true;
    button.textContent = 'Sending practice…';
    var submittedAt = new Date().toISOString();
    state.environment = testMode ? 'test' : 'production';
    var origin = await submissionOrigin();
    try {
      var response = await fetch(config.submissionEndpoint, {
        method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({}, state, { action: 'submitHomework', accessToken: portalAccessToken(), teacherAnswerToken: teacherAnswerToken, saveId: state.submissionId, submittedAt: submittedAt, submissionOrigin: origin }))
      });
      if (response.type !== 'opaque' && !response.ok) throw new Error('Submission failed');
      submitted = true;
      lockSubmittedPage();
      pollForResult(0);
    } catch (error) {
      submitted = false;
      button.disabled = false;
      button.textContent = 'Try sending again';
      saveState();
      showMessage('This could not be sent. Your answers are still here. Please try again.');
    }
  }

  function lockSubmittedPage() {
    submitted = true;
    document.body.classList.add('portal-submitted');
    questions.forEach(function (question) {
      Array.from(question.querySelectorAll('input, textarea')).forEach(function (field) { field.disabled = true; });
    });
    var button = document.getElementById('portal-submit');
    button.disabled = true;
    button.textContent = progressReviewMode ? 'In progress' : 'Opening…';
  }

  function pollForResult(attempt) {
    clearTimeout(resultPollTimer);
    if (!config.submissionEndpoint || !state.submissionId) return;
    jsonp('getGradedResult', { submissionId: state.submissionId, saveId: state.submissionId, assignmentId: assignmentId }, function (data) {
      if (data && data.ok && (data.found || data.pending === false)) {
        submitted = true;
        state.submittedAt = data.submittedAt || state.submittedAt || new Date().toISOString();
        state.result = data;
        saveState();
        lockSubmittedPage();
        renderResult(data);
        if (!data.checkMode) resultPollTimer = setTimeout(function () { pollForResult(0); }, 10000);
        return;
      }
      if (attempt < 12) setTimeout(function () { pollForResult(attempt + 1); }, Math.min(900 + attempt * 350, 3200));
      else {
        if (submittedReviewMode) {
          document.getElementById('portal-submit').textContent = 'Not available';
          showMessage('This could not be opened. Please reload.');
        } else handleUnconfirmedSubmission();
      }
    }, function () {
      if (attempt < 12) setTimeout(function () { pollForResult(attempt + 1); }, 1800);
      else if (submittedReviewMode) showMessage('This could not be opened. Please reload.');
      else handleUnconfirmedSubmission();
    });
  }

  function handleUnconfirmedSubmission() {
    jsonp('getAssignmentState', {
      assignmentId: assignmentId,
      environment: state.environment || 'production',
      saveId: state.submissionId || ''
    }, function (data) {
      if (data && (!data.receiving || data.submissionBlocked)) {
        if (data.latestSubmissionId) restoreArchivedSubmission(data);
        else lockArchivedPage();
        return;
      }
      unlockAfterUnconfirmedSubmission();
    }, unlockAfterUnconfirmedSubmission);
  }

  function unlockAfterUnconfirmedSubmission() {
    submitted = false;
    state.submittedAt = null;
    document.body.classList.remove('portal-submitted');
    questions.forEach(function (question) {
      Array.from(question.querySelectorAll('input, textarea')).forEach(function (field) { field.disabled = false; });
    });
    var button = document.getElementById('portal-submit');
    button.disabled = false;
    button.textContent = 'Try sending again';
    saveState();
    showMessage('Your work was not submitted. Your answers are still here. Please try again, or ask your teacher.');
  }

  function pollForProgressReview(attempt) {
    clearTimeout(progressPollTimer);
    jsonp('getHomeworkProgress', { saveId: progressSaveId, assignmentId: assignmentId }, function (data) {
      if (data && data.ok && !data.pending) {
        renderProgressReview(data);
        progressPollTimer = setTimeout(function () { pollForProgressReview(0); }, 5000);
        return;
      }
      if (attempt < 8) progressPollTimer = setTimeout(function () { pollForProgressReview(attempt + 1); }, 1500);
      else {
        document.getElementById('portal-submit').textContent = 'Not available';
        showMessage('No saved work was found.');
      }
    }, function () {
      if (attempt < 8) progressPollTimer = setTimeout(function () { pollForProgressReview(attempt + 1); }, 1800);
      else showMessage('The latest answers could not be loaded.');
    });
  }

  function renderProgressReview(data) {
    if (data.status === 'submitted' && data.actor !== 'teacher') {
      submittedReviewMode = true;
      progressReviewMode = false;
      state.submissionId = data.saveId || progressSaveId;
      setSaveStatus('Opening…');
      document.getElementById('portal-submit').textContent = 'Opening…';
      clearTimeout(progressPollTimer);
      pollForResult(0);
      return;
    }
    state.responses = data.responses || {};
    state.studentName = data.studentName || 'Derek';
    applyResponsesToForm();
    updateProgress();
    lockSubmittedPage();
    var resultBox = document.getElementById('portal-result');
    resultBox.hidden = false;
    var teacherSubmitted = data.status === 'submitted' && data.actor === 'teacher';
    resultBox.innerHTML = '<span class="result-kicker">' + (teacherSubmitted ? 'Marked as submitted' : 'Work in progress') + '</span><div class="result-score"><strong>' +
      escapeHtml(data.answeredCount) + ' / ' + escapeHtml(data.questionCount) +
      '</strong><span>' + (teacherSubmitted ? 'answered' : 'answered so far') + '</span></div><p>' + (teacherSubmitted ? 'Marked as submitted by your teacher. No score was recorded.' : 'Derek’s answers so far.') + ' Last saved: <strong>' +
      escapeHtml(formatReviewTime(data.updatedAt)) + '</strong>.</p>';
    document.getElementById('portal-submit-copy').hidden = true;
    document.getElementById('portal-unanswered').textContent = teacherSubmitted ? 'Marked as submitted' : 'Still in progress';
    document.getElementById('portal-submit').textContent = teacherSubmitted ? 'Submitted' : 'In progress';
    document.getElementById('difficulty-panel').hidden = true;
  }

  function applyResponsesToForm() {
    questions.forEach(function (question, index) {
      Array.from(question.querySelectorAll('.choice')).forEach(function (choice) {
        var input = choice.querySelector('input');
        input.checked = false;
        choice.classList.remove('is-selected');
      });
      var response = state.responses[index + 1] || state.responses[String(index + 1)] || {};
      if (response.answer) {
        var input = question.querySelector('input[value="' + response.answer + '"]');
        if (input) { input.checked = true; input.closest('.choice').classList.add('is-selected'); }
      }
      Array.from(question.querySelectorAll('textarea[data-field]')).forEach(function (field) {
        field.value = response[field.dataset.field] || '';
      });
      Array.from(question.querySelectorAll('input, textarea')).forEach(function (field) { field.disabled = true; });
    });
  }

  function formatReviewTime(value) {
    var date = new Date(value);
    return isNaN(date.getTime()) ? 'unknown' : date.toLocaleString();
  }

  function renderResult(result) {
    if (!result) return;
    if (submittedReviewMode) {
      state.responses = {};
      (result.answers || []).forEach(function (answer, index) {
        var note = (result.notes && (result.notes[index + 1] || result.notes[String(index + 1)])) || {};
        state.responses[index + 1] = {
          answer: answer || '',
          claim: note.claim || '',
          evidence: note.evidence || '',
          trap: note.trap || ''
        };
      });
      applyResponsesToForm();
    }
    clearResultPresentation();
    if (!result.checkMode || !Array.isArray(result.correctAnswers)) {
      renderUncheckedResult(result);
      return;
    }
    questions.forEach(function (question, index) {
      var selected = result.answers[index];
      var correct = result.correctAnswers[index];
      var selectedChoice = question.querySelector('.choice[data-letter="' + selected + '"]');
      var correctChoice = question.querySelector('.choice[data-letter="' + correct + '"]');
      if (submittedReviewMode) {
        Array.from(question.querySelectorAll('input[type="radio"]')).forEach(function (input) { input.checked = false; });
        if (selectedChoice) selectedChoice.querySelector('input').checked = true;
        var reviewNote = (result.notes && (result.notes[index + 1] || result.notes[String(index + 1)])) || {};
        Array.from(question.querySelectorAll('textarea[data-field]')).forEach(function (field) {
          field.value = reviewNote[field.dataset.field] || '';
          field.disabled = true;
        });
      }
      question.classList.toggle('question-correct', selected === correct);
      question.classList.toggle('question-wrong', selected !== correct);
      if (selectedChoice) selectedChoice.classList.add(selected === correct ? 'is-correct' : 'is-wrong');
      if (correctChoice) {
        correctChoice.classList.add('is-correct-answer');
        if (!correctChoice.querySelector('.answer-label')) {
          var label = document.createElement('span');
          label.className = 'answer-label';
          label.textContent = selected === correct ? 'Correct' : 'Correct answer';
          correctChoice.appendChild(label);
        }
      }
      if (selected !== correct && selectedChoice && !selectedChoice.querySelector('.answer-label')) {
        var wrong = document.createElement('span');
        wrong.className = 'answer-label wrong-label';
        wrong.textContent = 'Your answer';
        selectedChoice.appendChild(wrong);
      }
      if (!selected && !question.querySelector('.question-result-label')) {
        var unanswered = document.createElement('div');
        unanswered.className = 'question-result-label';
        unanswered.textContent = 'Unanswered · counted as incorrect';
        question.insertBefore(unanswered, question.firstChild);
      }
    });
    var resultBox = document.getElementById('portal-result');
    resultBox.hidden = false;
    resultBox.innerHTML = '<span class="result-kicker">Your result</span><div class="result-score"><strong>' + result.score + ' / ' + result.total + '</strong><span>' + result.percent + '% correct</span></div><p>Submitted as <strong>' + escapeHtml(result.studentName || state.studentName) + '</strong>. The correct answer is marked on every question. Tick anything you want to go over in class below.</p>';
    if (targetPractice) resultBox.querySelector('p').remove();
    document.getElementById('portal-submit-copy').hidden = true;
    document.getElementById('portal-unanswered').textContent = testMode && !submittedReviewMode ? 'Teacher test' : 'Submitted';
    document.getElementById('portal-submit').textContent = submittedReviewMode ? 'Submitted' : 'Answers checked';
    updateProgress();
    if (targetPractice) return;
    if (submittedReviewMode) renderSubmittedDifficultyFlags(result.difficultyFlags || []);
    else {
      installDifficultyChoices();
      document.getElementById('difficulty-panel').hidden = false;
    }
  }

  function clearResultPresentation() {
    questions.forEach(function (question) {
      question.classList.remove('question-correct', 'question-wrong');
      Array.from(question.querySelectorAll('.choice')).forEach(function (choice) {
        choice.classList.remove('is-correct', 'is-wrong', 'is-correct-answer');
      });
      Array.from(question.querySelectorAll('.answer-label, .question-result-label')).forEach(function (element) {
        element.remove();
      });
    });
  }

  function renderUncheckedResult(result) {
    var resultBox = document.getElementById('portal-result');
    resultBox.hidden = false;
    resultBox.innerHTML = '<span class="result-kicker">Submitted</span><div class="result-score"><strong>Answers saved</strong><span>Waiting for review</span></div><p>Submitted. Waiting for your teacher to review. Your score and the correct answers will appear here after the review.</p>';
    document.getElementById('portal-submit-copy').hidden = true;
    document.getElementById('portal-unanswered').textContent = testMode && !submittedReviewMode ? 'Teacher test' : 'Submitted';
    document.getElementById('portal-submit').textContent = 'Submitted · waiting for review';
    updateProgress();
    if (targetPractice) return;
    if (submittedReviewMode) renderSubmittedDifficultyFlags(result.difficultyFlags || []);
    else {
      installDifficultyChoices();
      document.getElementById('difficulty-panel').hidden = false;
    }
  }

  function renderSubmittedDifficultyFlags(flags) {
    var panel = document.getElementById('difficulty-panel');
    var numbers = (Array.isArray(flags) ? flags : []).map(Number).filter(function (number) {
      return number >= 1 && number <= questions.length;
    });
    panel.hidden = false;
    panel.innerHTML = '<div><span class="result-kicker">Derek’s submitted review list</span><h2>' +
      (numbers.length ? 'Questions Derek ticked for review' : 'No questions were ticked for review') +
      '</h2><p>' + (numbers.length ? numbers.map(function (number) { return 'Question ' + number; }).join(', ') :
      'Nothing was ticked on this submission.') + '</p></div>';
  }

  function installDifficultyChoices() {
    var grid = document.getElementById('difficulty-grid');
    if (grid.children.length) return;
    grid.innerHTML = questions.map(function (_, index) {
      var number = index + 1;
      var checked = state.difficultyFlags && state.difficultyFlags[number] ? ' checked' : '';
      return '<label class="difficulty-choice"><input type="checkbox" value="' + number + '"' + checked + '><span>Question ' + number + '</span></label>';
    }).join('');
    Array.from(grid.querySelectorAll('input')).forEach(function (checkbox) {
      checkbox.addEventListener('change', function () {
        state.difficultyFlags = state.difficultyFlags || {};
        state.difficultyFlags[checkbox.value] = checkbox.checked;
        saveState();
        scheduleFlagSave();
      });
    });
  }

  function scheduleFlagSave() {
    clearTimeout(flagTimer);
    document.getElementById('difficulty-status').textContent = 'Saving your review list…';
    flagTimer = setTimeout(saveDifficultyFlags, 500);
  }

  async function saveDifficultyFlags() {
    if (teacherReviewMode || archiveMode || !config.submissionEndpoint) return;
    try {
      await fetch(config.submissionEndpoint, {
        method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'saveDifficultyFlags', accessToken: portalAccessToken(), teacherAnswerToken: teacherAnswerToken, assignmentId: assignmentId, submissionId: state.submissionId, studentName: state.studentName, environment: state.environment, flags: state.difficultyFlags || {} })
      });
      document.getElementById('difficulty-status').textContent = 'Review list saved.';
    } catch (error) {
      document.getElementById('difficulty-status').textContent = 'Not sent yet. It will be sent with your next change.';
    }
  }

  function checkResetState() {
    if (teacherReviewMode || !config.submissionEndpoint) return;
    jsonp('getAssignmentState', { assignmentId: assignmentId, environment: state.environment || 'production', saveId: state.submissionId || '' }, function (data) {
      if (!data || !data.ok) return;
      var remoteVersion = Number(data.resetVersion) || 0;
      var needsReset = state.resetVersion === null || typeof state.resetVersion === 'undefined'
        ? Boolean(state.submittedAt && remoteVersion > 0)
        : remoteVersion > Number(state.resetVersion || 0);
      if (needsReset) {
        state = freshState();
        state.resetVersion = remoteVersion;
        localStorage.setItem(storageKey, JSON.stringify(state));
        window.location.reload();
        return;
      }
      if (state.resetVersion === null || typeof state.resetVersion === 'undefined') {
        state.resetVersion = remoteVersion;
        saveState();
      }
    });
  }

  function jsonp(action, parameters, success, failure, renewed) {
    parameters.accessToken = portalAccessToken();
    parameters.teacherAnswerToken = teacherAnswerToken;
    var callbackName = '__derekBooster' + Date.now() + Math.random().toString(16).slice(2);
    var script = document.createElement('script');
    var timeout = setTimeout(function () { cleanup(); if (failure) failure(new Error('Timed out')); }, 9000);
    function cleanup() { clearTimeout(timeout); delete window[callbackName]; if (script.parentNode) script.parentNode.removeChild(script); }
    window[callbackName] = function (data) {
      cleanup();
      // An expired short token is renewed from this browser's remembered credential, then the request runs once more.
      if (!renewed && data && data.ok === false && /course access expired/i.test(data.error || '') && window.DerekPortalAccess && window.DerekPortalAccess.ensureFreshAccess) {
        window.DerekPortalAccess.ensureFreshAccess(true).then(function () { jsonp(action, parameters, success, failure, true); }, function () { success(data); });
        return;
      }
      success(data);
    };
    script.onerror = function () { cleanup(); if (failure) failure(new Error('Unable to load')); };
    var query = Object.keys(parameters).map(function (key) { return encodeURIComponent(key) + '=' + encodeURIComponent(parameters[key]); });
    query.push('action=' + encodeURIComponent(action));
    query.push('callback=' + encodeURIComponent(callbackName));
    query.push('_=' + Date.now());
    script.src = config.submissionEndpoint + '?' + query.join('&');
    document.head.appendChild(script);
  }

  function showMessage(text) {
    var message = document.getElementById('portal-message');
    message.textContent = text;
    message.hidden = false;
    clearTimeout(showMessage.timer);
    showMessage.timer = setTimeout(function () { message.hidden = true; }, 6500);
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[character];
    });
  }
}());
