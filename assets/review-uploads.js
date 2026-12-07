(function () {
  'use strict';

  // Questions to Review: the learner sends the questions he has done, one set (one test or practice set) at a time.
  // A set is created first, then each file is sent on its own and confirmed before the next one goes. Once a set is
  // checked, its card shows the score and links to the checked set (checked-set.js).
  var portal = window.DEREK_PORTAL_CONFIG || {};
  var endpoint = portal.submissionEndpoint || '';
  var access = window.DerekPortalAccess || null;
  var query = new URLSearchParams(window.location.search);
  // A teacher test link (?test=1 with the teacher token in the fragment) sends test sets, kept apart from the learner's.
  var testToken = query.get('test') === '1' && access && access.teacherTestToken
    ? String(access.teacherTestToken() || '').replace(/[^a-f0-9]/gi, '').slice(0, 64) : '';
  var environment = testToken ? 'test' : 'production';

  var MAX_BYTES = 15 * 1024 * 1024;
  var MAX_FILES = 40;
  var SHRINK_ABOVE = 6 * 1024 * 1024;
  var EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'pdf', 'doc', 'docx', 'txt'];
  var MIME_EXTENSION = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic', 'image/heif': 'heif',
    'image/bmp': 'bmp', 'image/tiff': 'tiff', 'application/pdf': 'pdf', 'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'text/plain': 'txt'
  };
  var TEXT = {
    type: ' cannot be sent here. Use a screenshot, a photo, a PDF or a Word file.',
    size: ' is larger than 15 MB. Send a smaller file or a screenshot.',
    full: 'A set holds up to 40 files. Start a new set for the rest.',
    name: 'Give this set a name first.',
    connection: 'This could not be sent. Check your connection and try again.',
    file: 'This file could not be sent. Please try again.'
  };

  var el = {};
  ['composer', 'composer-title', 'composer-target', 'composer-target-name', 'new-set-instead', 'title-field', 'set-title', 'drop-zone',
    'choose-files', 'file-input', 'file-list', 'note-field', 'set-note', 'send-set', 'send-status', 'sent-status', 'sent-list', 'test-note']
    .forEach(function (id) { el[id] = document.getElementById(id); });

  var pending = [];      // { id, file, name, note, state: ready | sending | sent | failed, error, url }
  var target = null;     // an existing set that new files are added to: { id, title, count }
  var busy = false;
  var pasted = 0;
  var sentSets = [];

  if (testToken) el['test-note'].hidden = false;

  function learnerError(message) {
    var error = new Error(message);
    error.learner = true;
    return error;
  }

  function messageOf(error, fallback) {
    return error && error.learner ? error.message : fallback;
  }

  function newId(prefix) {
    var random = '';
    var values = new Uint8Array(10);
    (window.crypto || window.msCrypto).getRandomValues(values);
    for (var i = 0; i < values.length; i += 1) random += (values[i] % 36).toString(36);
    return prefix + '-' + Date.now().toString(36) + '-' + random;
  }

  function extensionOf(name) {
    var match = /\.([A-Za-z0-9]{2,5})$/.exec(String(name || ''));
    return match ? match[1].toLowerCase() : '';
  }

  function formatBytes(bytes) {
    if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
    return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  function formatDate(value) {
    var date = new Date(value);
    return isNaN(date) ? '' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function setStatus(text, kind) {
    el['send-status'].textContent = text || '';
    el['send-status'].className = 'send-status' + (kind ? ' is-' + kind : '');
  }

  // ---- choosing files

  function addFiles(list) {
    var refused = '';
    Array.prototype.forEach.call(list || [], function (file) {
      if (!file || !file.size) return;
      var name = String(file.name || '').trim();
      var extension = extensionOf(name);
      if (EXTENSIONS.indexOf(extension) === -1 && MIME_EXTENSION[file.type]) {
        extension = MIME_EXTENSION[file.type];
        name = (name || 'File') + '.' + extension;
      }
      // A pasted screenshot arrives as "image.png": give each one its own name.
      if (/^image\.(png|jpe?g)$/i.test(name) && file.lastModified && Date.now() - file.lastModified < 5000) {
        pasted += 1;
        name = 'Screenshot ' + pasted + '.' + extension;
      }
      if (EXTENSIONS.indexOf(extension) === -1) { refused = (name || 'This file') + TEXT.type; return; }
      var isImage = /^image\//.test(file.type) || /^(png|jpe?g|webp|gif|heic|heif|bmp|tiff?)$/.test(extension);
      if (file.size > MAX_BYTES && !(isImage && !/^(gif|heic|heif|tiff?)$/.test(extension))) { refused = name + TEXT.size; return; }
      if (pending.length + (target ? target.count : 0) >= MAX_FILES) { refused = TEXT.full; return; }
      pending.push({ id: newId('rf'), file: file, name: name, note: '', state: 'ready', error: '', url: isImage ? URL.createObjectURL(file) : '' });
    });
    setStatus(refused, refused ? 'error' : '');
    renderPending();
  }

  el['choose-files'].addEventListener('click', function () { el['file-input'].click(); });
  el['file-input'].addEventListener('change', function () { addFiles(el['file-input'].files); el['file-input'].value = ''; });
  ['dragenter', 'dragover'].forEach(function (type) {
    el['drop-zone'].addEventListener(type, function (event) { event.preventDefault(); el['drop-zone'].classList.add('is-over'); });
  });
  ['dragleave', 'drop'].forEach(function (type) {
    el['drop-zone'].addEventListener(type, function (event) { event.preventDefault(); el['drop-zone'].classList.remove('is-over'); });
  });
  el['drop-zone'].addEventListener('drop', function (event) { if (!busy && event.dataTransfer) addFiles(event.dataTransfer.files); });
  // A file dropped beside the box must not replace the page.
  ['dragover', 'drop'].forEach(function (type) { window.addEventListener(type, function (event) { event.preventDefault(); }); });
  document.addEventListener('paste', function (event) {
    var files = event.clipboardData && event.clipboardData.files;
    if (busy || !files || !files.length) return;
    event.preventDefault();
    addFiles(files);
  });

  function renderPending() {
    var list = el['file-list'];
    list.textContent = '';
    pending.forEach(function (entry) {
      var row = document.createElement('li');
      row.className = 'file-row';
      var thumb = document.createElement('div');
      thumb.className = 'file-thumb';
      var label = (extensionOf(entry.name) || 'file').toUpperCase();
      if (entry.url) {
        var image = document.createElement('img');
        image.alt = '';
        image.src = entry.url;
        image.onerror = function () { thumb.textContent = label; };
        thumb.appendChild(image);
      } else {
        thumb.textContent = label;
      }
      var main = document.createElement('div');
      main.className = 'file-main';
      var head = document.createElement('div');
      head.className = 'file-head';
      var name = document.createElement('span');
      name.className = 'file-name';
      name.textContent = entry.name;
      var size = document.createElement('span');
      size.className = 'file-size';
      size.textContent = formatBytes(entry.file.size);
      head.append(name, size);
      if (entry.state !== 'ready') {
        var state = document.createElement('span');
        state.className = 'file-state' + (entry.state === 'sent' ? ' is-sent' : entry.state === 'failed' ? ' is-failed' : '');
        state.textContent = entry.state === 'sent' ? 'Sent' : entry.state === 'failed' ? entry.error || TEXT.file : 'Sending…';
        head.appendChild(state);
      }
      if (entry.state === 'ready' || entry.state === 'failed') {
        var remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'link-button file-remove';
        remove.textContent = 'Remove';
        remove.setAttribute('aria-label', 'Remove ' + entry.name);
        remove.disabled = busy;
        remove.addEventListener('click', function () {
          if (entry.url) URL.revokeObjectURL(entry.url);
          pending = pending.filter(function (other) { return other !== entry; });
          renderPending();
        });
        head.appendChild(remove);
      }
      var note = document.createElement('input');
      note.type = 'text';
      note.className = 'file-note';
      note.maxLength = 300;
      note.placeholder = 'Question number, your answer, or your question (optional)';
      note.setAttribute('aria-label', 'Note for ' + entry.name);
      note.value = entry.note;
      note.disabled = busy || entry.state === 'sent' || entry.state === 'sending';
      note.addEventListener('input', function () { entry.note = note.value; });
      main.append(head, note);
      row.append(thumb, main);
      list.appendChild(row);
    });
    updateControls();
  }

  function updateControls() {
    var waiting = pending.some(function (entry) { return entry.state === 'ready' || entry.state === 'failed'; });
    el['send-set'].disabled = busy || !waiting;
    el['send-set'].textContent = target ? 'Send these files' : 'Send this set';
    el['choose-files'].disabled = busy;
    el['set-title'].disabled = busy;
    el['set-note'].disabled = busy;
    el['composer-title'].textContent = target ? 'Add files to a set' : 'New set';
    el['composer-target'].hidden = !target;
    el['composer-target-name'].textContent = target ? target.title : '';
    el['title-field'].hidden = Boolean(target);
    el['note-field'].hidden = Boolean(target);
    el['new-set-instead'].disabled = busy;
  }

  el['new-set-instead'].addEventListener('click', function () {
    target = null;
    updateControls();
    el['set-title'].focus();
  });

  // ---- sending

  // A large photo is made smaller before it is sent; screenshots and documents go as they are.
  function prepare(entry) {
    var file = entry.file;
    var extension = extensionOf(entry.name);
    var shrinkable = /^(png|jpe?g|webp|bmp)$/.test(extension);
    if (file.size <= SHRINK_ABOVE || !shrinkable) {
      return file.size > MAX_BYTES ? Promise.reject(learnerError(entry.name + TEXT.size)) : Promise.resolve({ blob: file, name: entry.name });
    }
    return new Promise(function (resolve, reject) {
      var image = new Image();
      var url = URL.createObjectURL(file);
      image.onload = function () {
        URL.revokeObjectURL(url);
        var scale = Math.min(1, 3200 / Math.max(image.naturalWidth, image.naturalHeight));
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(image.naturalWidth * scale);
        canvas.height = Math.round(image.naturalHeight * scale);
        var context = canvas.getContext('2d');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(function (blob) {
          if (!blob || blob.size > MAX_BYTES) reject(learnerError(entry.name + TEXT.size));
          else resolve({ blob: blob, name: entry.name.replace(/\.[A-Za-z0-9]+$/, '') + '.jpg' });
        }, 'image/jpeg', 0.9);
      };
      image.onerror = function () {
        URL.revokeObjectURL(url);
        if (file.size > MAX_BYTES) reject(learnerError(entry.name + TEXT.size));
        else resolve({ blob: file, name: entry.name });
      };
      image.src = url;
    });
  }

  function toBase64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result).split(',')[1] || ''); };
      reader.onerror = function () { reject(learnerError(TEXT.file)); };
      reader.readAsDataURL(blob);
    });
  }

  function post(body) {
    body.accessToken = access.getToken();
    body.deviceToken = access.getDeviceToken();
    body.environment = environment;
    if (testToken) body.teacherAnswerToken = testToken;
    return window.fetch(endpoint, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
  }

  function list(parameters) {
    var all = Object.assign({}, parameters || {});
    if (testToken) { all.environment = 'test'; all.teacherAnswerToken = testToken; }
    return access.request('getReviewUploads', all);
  }

  function wait(milliseconds) {
    return new Promise(function (resolve) { window.setTimeout(resolve, milliseconds); });
  }

  function confirmSet(setId, tries) {
    return list({ setId: setId }).then(function (data) {
      if ((data.sets || []).some(function (set) { return set.id === setId; })) return true;
      if (data.failed && data.failed[setId]) throw learnerError(data.failed[setId]);
      throw new Error('pending');
    }).catch(function (error) {
      if (error && error.learner) throw error;
      if (tries <= 1) throw learnerError(TEXT.connection);
      return wait(1200).then(function () { return confirmSet(setId, tries - 1); });
    });
  }

  function confirmFile(setId, fileId, tries) {
    return list({ setId: setId, fileIds: fileId }).then(function (data) {
      var set = (data.sets || []).filter(function (candidate) { return candidate.id === setId; })[0];
      if (set && (set.files || []).some(function (file) { return file.id === fileId; })) return true;
      if (data.failed && data.failed[fileId]) throw learnerError(data.failed[fileId]);
      throw new Error('pending');
    }).catch(function (error) {
      if (error && error.learner) throw error;
      if (tries <= 1) throw learnerError(TEXT.file);
      return wait(1500).then(function () { return confirmFile(setId, fileId, tries - 1); });
    });
  }

  el.composer.addEventListener('submit', function (event) {
    event.preventDefault();
    if (busy || !access || !endpoint) return;
    var files = pending.filter(function (entry) { return entry.state === 'ready' || entry.state === 'failed'; });
    if (!files.length) return;
    var title = el['set-title'].value.trim();
    if (!target && !title) {
      setStatus(TEXT.name, 'error');
      el['set-title'].focus();
      return;
    }
    busy = true;
    renderPending();
    var setId = target ? target.id : newId('rs');
    var failed = 0;
    var chain = access.ensureFreshAccess(false);
    if (!target) {
      chain = chain.then(function () {
        setStatus('Starting this set…');
        return post({ action: 'createReviewSet', setId: setId, title: title, note: el['set-note'].value.trim() });
      }).then(function () { return confirmSet(setId, 6); }).then(function () {
        // From here on the set exists: a second try adds to it and never starts another one.
        target = { id: setId, title: title, count: 0 };
      });
    }
    files.forEach(function (entry, index) {
      chain = chain.then(function () {
        entry.state = 'sending';
        entry.error = '';
        renderPending();
        setStatus('Sending file ' + (index + 1) + ' of ' + files.length + '…');
        return prepare(entry).then(function (ready) {
          return toBase64(ready.blob).then(function (data) {
            return post({ action: 'addReviewFile', setId: setId, fileId: entry.id, name: ready.name, note: entry.note.trim(), data: data });
          });
        }).then(function () { return confirmFile(setId, entry.id, 8); }).then(function () {
          entry.state = 'sent';
          if (target) target.count += 1;
        }, function (error) {
          entry.state = 'failed';
          entry.error = messageOf(error, TEXT.file);
          failed += 1;
        }).then(renderPending);
      });
    });
    chain.then(function () {
      busy = false;
      if (failed) {
        pending = pending.filter(function (entry) { return entry.state !== 'sent'; });
        setStatus(failed === 1 ? 'One file was not sent. Try again.' : failed + ' files were not sent. Try again.', 'error');
      } else {
        pending.forEach(function (entry) { if (entry.url) URL.revokeObjectURL(entry.url); });
        pending = [];
        target = null;
        el['set-title'].value = '';
        el['set-note'].value = '';
        setStatus('Sent.', 'done');
      }
      renderPending();
      refreshSent();
    }, function (error) {
      busy = false;
      setStatus(messageOf(error, TEXT.connection), 'error');
      renderPending();
    });
  });

  window.addEventListener('beforeunload', function (event) {
    if (!busy && !pending.some(function (entry) { return entry.state !== 'sent'; })) return;
    event.preventDefault();
    event.returnValue = '';
  });

  // ---- sets already sent

  function renderSent() {
    var box = el['sent-list'];
    var open = {};
    Array.prototype.forEach.call(box.querySelectorAll('details[open]'), function (node) { open[node.dataset.setId] = true; });
    box.textContent = '';
    el['sent-status'].textContent = sentSets.length ? '' : 'Nothing sent yet.';
    sentSets.forEach(function (set) {
      var details = document.createElement('details');
      details.className = 'sent-set';
      details.dataset.setId = set.id;
      if (open[set.id]) details.open = true;
      var summary = document.createElement('summary');
      var title = document.createElement('span');
      title.className = 'sent-set-title';
      title.textContent = set.title;
      var meta = document.createElement('span');
      meta.className = 'sent-set-meta';
      meta.textContent = formatDate(set.createdAt) + ' · ' + set.files.length + (set.files.length === 1 ? ' file' : ' files');
      var chip = document.createElement('span');
      chip.className = 'chip' + (set.state === 'explained' ? ' is-explained' : '');
      chip.textContent = set.state === 'explained' ? 'Gone over in class' : 'Sent';
      summary.append(title, meta);
      // A checked set shows its score and opens on its checked page.
      if (set.check) {
        var score = document.createElement('span');
        score.className = 'chip is-checked';
        score.textContent = 'Checked · ' + set.check.score + ' / ' + set.check.total;
        summary.appendChild(score);
      }
      if (!set.check || set.state === 'explained') summary.appendChild(chip);
      var body = document.createElement('div');
      body.className = 'sent-body';
      if (set.check) {
        var checkedRow = document.createElement('p');
        checkedRow.className = 'sent-checked';
        var link = document.createElement('a');
        link.className = 'primary-button sent-checked-link';
        link.href = 'checked/?set=' + encodeURIComponent(set.id) + (testToken ? '&test=1' : '');
        link.textContent = 'See your checked set';
        checkedRow.appendChild(link);
        if (set.check.held) {
          var later = document.createElement('span');
          later.className = 'sent-checked-note';
          later.textContent = set.check.held === 1 ? 'One question is not checked yet.' : set.check.held + ' questions are not checked yet.';
          checkedRow.appendChild(later);
        }
        body.appendChild(checkedRow);
      }
      if (set.note) {
        var note = document.createElement('p');
        note.className = 'sent-note';
        note.textContent = set.note;
        body.appendChild(note);
      }
      var files = document.createElement('ol');
      files.className = 'sent-files';
      set.files.forEach(function (file) {
        var item = document.createElement('li');
        var name = document.createElement('span');
        name.textContent = file.name + ' · ' + formatBytes(file.bytes);
        item.appendChild(name);
        if (set.state !== 'explained') {
          var remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'link-button';
          remove.textContent = 'Remove';
          remove.style.marginLeft = '12px';
          remove.setAttribute('aria-label', 'Remove ' + file.name);
          remove.addEventListener('click', function () { removeSentFile(set, file, remove); });
          item.appendChild(remove);
        }
        if (file.note) {
          var fileNote = document.createElement('span');
          fileNote.className = 'sent-file-note';
          fileNote.textContent = file.note;
          item.appendChild(fileNote);
        }
        files.appendChild(item);
      });
      body.appendChild(files);
      if (set.state !== 'explained') {
        var actions = document.createElement('div');
        actions.className = 'sent-actions';
        var add = document.createElement('button');
        add.type = 'button';
        add.className = 'secondary-button';
        add.textContent = 'Add files to this set';
        add.addEventListener('click', function () {
          if (busy) return;
          target = { id: set.id, title: set.title, count: set.files.length };
          updateControls();
          el.composer.scrollIntoView({ behavior: 'smooth', block: 'start' });
          el['choose-files'].focus({ preventScroll: true });
        });
        actions.appendChild(add);
        body.appendChild(actions);
      }
      details.append(summary, body);
      box.appendChild(details);
    });
  }

  function removeSentFile(set, file, button) {
    if (busy || !window.confirm('Remove “' + file.name + '” from this set?')) return;
    button.disabled = true;
    access.ensureFreshAccess(false).then(function () {
      return post({ action: 'removeReviewFile', setId: set.id, fileId: file.id });
    }).then(function () { return wait(1200); }).then(refreshSent, function () { button.disabled = false; });
  }

  function refreshSent() {
    if (!access || !endpoint) { el['sent-status'].textContent = 'This list could not be opened. Reload the page.'; return Promise.resolve(); }
    return list({}).then(function (data) {
      sentSets = data.sets || [];
      if (target) {
        var current = sentSets.filter(function (set) { return set.id === target.id; })[0];
        if (current) target.count = current.files.length;
        if (current && current.state === 'explained') target = null;
      }
      renderSent();
      updateControls();
    }).catch(function () {
      if (!sentSets.length) el['sent-status'].textContent = 'This list could not be opened. Reload the page.';
    });
  }

  renderPending();
  if (access && access.ready) access.ready.then(refreshSent);
}());
