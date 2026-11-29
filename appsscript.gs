/**
 * ERTH bridge - Apps Script web app that lets the bot work with YOUR Google account.
 * Deploy: Extensions > Apps Script in a new sheet (or script.google.com), paste this,
 * set the TOKEN script property, then Deploy > New deployment > Web app
 * (Execute as: me, Who has access: anyone), and send the /exec URL to the bot.
 */

function doPost(e) {
  var out = ContentService.createTextOutput();
  out.setMimeType(ContentService.MimeType.JSON);
  try {
    var body = JSON.parse(e.postData.contents);
    var token = PropertiesService.getScriptProperties().getProperty('TOKEN');
    if (!token || body.token !== token) {
      return out.setContent(JSON.stringify({ ok: false, error: 'unauthorized' }));
    }
    var result = handle(body.op, body.args || {});
    return out.setContent(JSON.stringify({ ok: true, result: result }));
  } catch (err) {
    return out.setContent(JSON.stringify({ ok: false, error: String(err) }));
  }
}

function doGet() {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, service: 'erth-bridge' }))
    .setMimeType(ContentService.MimeType.JSON);
}

function handle(op, a) {
  switch (op) {
    case 'ping':
      return { email: Session.getActiveUser().getEmail(), at: new Date().toISOString() };

    case 'drive.search':
      return search_(a.query || '', Math.min(a.max || 10, 25));

    case 'drive.read':
      return readFile_(a.fileId);

    case 'drive.create':
      return createFile_(a.name || 'erth-note.txt', a.content || '', a.mime || 'text/plain');

    case 'sheets.read':
      return readSheet_(a.spreadsheetId, a.range || 'A1:Z100');

    case 'sheets.write':
      return writeSheet_(a.spreadsheetId, a.range, a.values || []);

    case 'sheets.create':
      return createSheet_(a.title || 'ERTH Sheet', a.values || []);

    case 'gmail.search':
      return searchMail_(a.query || '', Math.min(a.max || 5, 15));

    case 'gmail.read':
      return readMail_(a.messageId);

    case 'gmail.send':
      return sendMail_(a.to, a.subject || '', a.body || '');

    default:
      throw new Error('unknown op: ' + op);
  }
}

function search_(q, max) {
  var files = DriveApp.searchFiles(q);
  var out = [];
  while (files.hasNext() && out.length < max) {
    var f = files.next();
    out.push({ id: f.getId(), name: f.getName(), mime: f.getMimeType(), updated: String(f.getLastUpdated()) });
  }
  return out;
}

function readFile_(id) {
  var f = DriveApp.getFileById(id);
  var mime = f.getMimeType();
  if (mime === 'application/vnd.google-apps.document') {
    var doc = DocumentApp.openById(id);
    return { name: f.getName(), mime: mime, text: doc.getBody().getText().slice(0, 20000) };
  }
  if (mime === 'application/vnd.google-apps.spreadsheet') {
    var ss = SpreadsheetApp.openById(id);
    return { name: f.getName(), mime: mime, text: ss.getSheets()[0].getDataRange().getValues().slice(0, 200).map(function (r) { return r.join(' | '); }).join('\n') };
  }
  if (mime.indexOf('text/') === 0 || mime === 'application/json') {
    return { name: f.getName(), mime: mime, text: f.getBlob().getDataAsString().slice(0, 20000) };
  }
  return { name: f.getName(), mime: mime, text: '(binary file, not readable as text)' };
}

function createFile_(name, content, mime) {
  var f = DriveApp.createFile(name, content, mime);
  return { id: f.getId(), url: f.getUrl(), name: f.getName() };
}

function readSheet_(id, range) {
  var ss = SpreadsheetApp.openById(id);
  var sh = ss.getActiveSheet();
  return { title: ss.getName(), sheet: sh.getName(), values: sh.getRange(range).getValues() };
}

function writeSheet_(id, range, values) {
  var ss = SpreadsheetApp.openById(id);
  var sh = ss.getActiveSheet();
  var target = range || ('A1:' + colName_(Math.max(1, values[0] ? values[0].length : 1)) + Math.max(1, values.length));
  sh.getRange(target).setValues(values);
  return { written: target, rows: values.length };
}

function createSheet_(title, values) {
  var ss = SpreadsheetApp.create(title);
  if (values && values.length) {
    ss.getActiveSheet().getRange(1, 1, values.length, values[0].length).setValues(values);
  }
  return { id: ss.getId(), url: ss.getUrl(), title: ss.getName() };
}

function searchMail_(q, max) {
  var threads = GmailApp.search(q, 0, max);
  var out = [];
  threads.forEach(function (t) {
    var m = t.getMessages()[0];
    out.push({
      threadId: t.getId(),
      messageId: m.getId(),
      from: m.getFrom(),
      subject: m.getSubject(),
      date: String(m.getDate()),
      snippet: m.getPlainBody().slice(0, 300)
    });
  });
  return out;
}

function readMail_(id) {
  var m = GmailApp.getMessageById(id);
  return {
    from: m.getFrom(),
    to: m.getTo(),
    subject: m.getSubject(),
    date: String(m.getDate()),
    body: m.getPlainBody().slice(0, 20000)
  };
}

function sendMail_(to, subject, body) {
  GmailApp.sendEmail(to, subject, body);
  return { sent: true, to: to, subject: subject };
}

function colName_(n) {
  var s = '';
  while (n > 0) { var r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
