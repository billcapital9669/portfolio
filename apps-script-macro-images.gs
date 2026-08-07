// ===== Google Apps Script — serves column G images + news list for the =====
// ===== "Thông tin Vĩ mô" tab, running entirely on Google's infrastructure =====
// ===== (no dependency on any laptop being on). =====
//
// SETUP:
// 1. Open the "AIS - Thợ săn tin tức" Google Sheet.
// 2. Extensions > Apps Script.
// 3. Delete any placeholder code, paste this whole file in.
// 4. Click Deploy > New deployment > type "Web app".
//    - Execute as: Me
//    - Who has access: Anyone
// 5. Click Deploy. Google will ask you to authorize (UrlFetch + Sheets +
//    Drive access) — that's expected, approve it.
// 6. Copy the "Web app URL" it gives you (ends in /exec) and send it back —
//    that's what gets wired into macro-news.js.
// 7. In the Apps Script editor toolbar, select the function "createWarmCacheTrigger"
//    from the dropdown next to the Run button, then click Run once. This installs
//    an hourly background job that pre-fetches every image into a Drive folder
//    cache (each saved as a public-viewable file, served via a direct
//    lh3.googleusercontent.com link — fast, and not blocked by the CORP
//    restriction that blocks hotlinking Sheets' own image CDN). Approve the
//    extra permission prompt if asked. Then select "runWarmCacheNow" and click
//    Run a few times back to back to backfill the initial backlog faster than
//    waiting for the hourly schedule (each run is time-boxed to stay under
//    Apps Script's 6-minute execution limit, and picks up where it left off).
//
// If your sheet tab isn't literally named "Trang tính1", change SHEET_NAME below.

const SPREADSHEET_ID = '1zxy7acrUM4MwmKkxfo2LUR-dlrwhETU_2cBhDQO3tUU';
const SHEET_NAME = 'Trang tính1';
const DATE_COL = 2;    // column B
const SESSION_COL = 3; // column C
const TITLE_COL = 5;   // column E

const IMAGE_COL = 7;   // column G

const CACHE_FOLDER_NAME = 'MacroImageCache (do not edit)';
const WARM_BATCH_SIZE = 20; // images per UrlFetchApp.fetchAll() batch

function doGet(e) {
  const action = (e.parameter.action || 'list');
  if (action === 'img') {
    return serveImage_(e.parameter.key);
  }
  if (action === 'warm') {
    const result = warmCache_();
    return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
  }
  if (action === 'debug') {
    return debugCacheState_();
  }
  if (action === 'cleanup') {
    return cleanupOldTextCache_();
  }
  return serveList_();
}

function getSheet_() {
  // openById() (not getActiveSpreadsheet()) — "active spreadsheet" resolves
  // to null when doGet runs as an HTTP-triggered Web App, since there's no
  // UI session bound to a document in that context.
  const sheet = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error('Sheet tab "' + SHEET_NAME + '" not found — check SHEET_NAME.');
  return sheet;
}

function rowKey_(dateStr, session) {
  return dateStr.replace(/\//g, '-') + '_' + (session === 'Sáng' ? 'sang' : 'chieu');
}

function formatDate_(cell, fallback) {
  if (cell instanceof Date) {
    return Utilities.formatDate(cell, Session.getScriptTimeZone(), 'dd/MM/yyyy');
  }
  if (typeof cell === 'string' && /^\d{2}\/\d{2}\/\d{4}$/.test(cell)) {
    return cell;
  }
  return fallback;
}

function isCellImage_(cell) {
  return cell && typeof cell === 'object' && typeof cell.getContentUrl === 'function';
}

// ?action=list (default) — metadata for every item, plus a direct image URL
// for whichever ones are already warmed in the Drive cache. This is the key
// speedup: the client gets every available image URL in ONE small response
// instead of one slow round trip per image — each URL then loads directly
// from Google's own image CDN (lh3.googleusercontent.com), which is fast
// and, unlike Sheets' own image CDN, isn't blocked by a same-site CORP
// restriction when hotlinked from another origin.
function serveList_() {
  const folder = getCacheFolder_();
  const cachedIds = listCachedFileIds_(folder);

  const data = getSheet_().getDataRange().getValues();
  const items = [];
  let currentDate = '';

  for (let i = 0; i < data.length; i++) {
    const row = data[i];
    currentDate = formatDate_(row[DATE_COL - 1], currentDate);
    const session = row[SESSION_COL - 1];
    if (session !== 'Sáng' && session !== 'Chiều') continue;
    if (!currentDate) continue;

    const hasImage = isCellImage_(row[IMAGE_COL - 1]);
    const key = hasImage ? rowKey_(currentDate, session) : null;
    const fileId = key ? cachedIds[key] : null;
    items.push({
      date: currentDate,
      session: session,
      title: row[TITLE_COL - 1] || '',
      key: key,
      directUrl: fileId ? directUrlForId_(fileId) : null,
    });
  }

  const js = 'window.MACRO_NEWS_LIST = ' + JSON.stringify(items) + ';';
  return ContentService.createTextOutput(js).setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function directUrlForId_(fileId) {
  return 'https://lh3.googleusercontent.com/d/' + fileId;
}

// ===== Drive-backed pre-warm cache =====
// warmCache_() runs on a time-driven trigger (see createWarmCacheTrigger),
// completely independent of anyone opening the page. It fetches every
// not-yet-cached image and saves it as an actual public-viewable image file
// in a dedicated Drive folder (not base64-in-text — serving raw base64
// through Apps Script's own HTTP response turned out to be the slow part,
// often 10+ seconds for a ~2MB payload, regardless of how fast the file was
// found). serveList_/serveImage_ just hand back that file's direct URL —
// tiny, and the browser loads the actual image straight from Google's CDN.
//
// Looking up the folder by name on every call (DriveApp.getFoldersByName)
// isn't safe — if two executions both happen to find zero matches at the
// same time, each creates its own folder, silently splitting the cache in
// two. Pinning the folder's ID in Script Properties the first time makes
// every execution agree on the exact same folder from then on.
function getCacheFolder_() {
  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty('CACHE_FOLDER_ID');
  if (savedId) {
    try { return DriveApp.getFolderById(savedId); } catch (err) { /* fall through and recreate */ }
  }

  // First time pinning an ID: if duplicate same-name folders already exist
  // from an earlier run, pick whichever already has the most cached files
  // instead of an arbitrary/empty one, so already-fetched images aren't
  // wasted.
  let best = null;
  let bestCount = -1;
  const it = DriveApp.getFoldersByName(CACHE_FOLDER_NAME);
  while (it.hasNext()) {
    const f = it.next();
    let count = 0;
    const fi = f.getFiles();
    while (fi.hasNext()) { fi.next(); count++; }
    if (count > bestCount) { best = f; bestCount = count; }
  }
  const folder = best || DriveApp.createFolder(CACHE_FOLDER_NAME);
  props.setProperty('CACHE_FOLDER_ID', folder.getId());
  return folder;
}

function getCachedFile_(folder, key) {
  const it = folder.getFilesByName(key);
  return it.hasNext() ? it.next() : null;
}

// One Drive listing call for the whole folder, instead of one
// getFilesByName() round-trip per key (113+ separate API calls — this was
// most of what made a cold run slow enough to hit the 6-minute execution
// limit before any actual image fetching even started).
function listCachedFileIds_(folder) {
  const map = {};
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    map[f.getName()] = f.getId();
  }
  return map;
}

function saveImageFile_(folder, key, blob) {
  const mime = blob.getContentType() || 'image/png';
  const named = Utilities.newBlob(blob.getBytes(), mime, key);
  const file = folder.createFile(named);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file;
}

// Apps Script kills any single execution after 6 minutes — with 100+ images
// a full cold cache can't finish in one run. So this processes as much as
// fits in a safe time budget, then returns; already-cached keys are skipped
// via listCachedFileIds_, so the next run (the hourly trigger, or just
// clicking Run again) picks up exactly where this one left off — no
// duplicate work, no lost progress.
const WARM_TIME_BUDGET_MS = 4.5 * 60 * 1000;

function warmCache_() {
  const startTime = Date.now();
  const folder = getCacheFolder_();
  const alreadyCached = listCachedFileIds_(folder);

  const data = getSheet_().getDataRange().getValues();
  let currentDate = '';
  const todo = []; // { key, contentUrl }

  for (let i = 0; i < data.length; i++) {
    const row = data[i];
    currentDate = formatDate_(row[DATE_COL - 1], currentDate);
    const session = row[SESSION_COL - 1];
    if (session !== 'Sáng' && session !== 'Chiều') continue;
    if (!currentDate) continue;

    const imgCell = row[IMAGE_COL - 1];
    if (!isCellImage_(imgCell)) continue;

    const key = rowKey_(currentDate, session);
    if (alreadyCached[key]) continue;
    todo.push({ key: key, contentUrl: imgCell.getContentUrl() });
  }

  let cached = 0;
  let failed = 0;
  let stoppedEarly = false;

  for (let start = 0; start < todo.length; start += WARM_BATCH_SIZE) {
    if (Date.now() - startTime > WARM_TIME_BUDGET_MS) { stoppedEarly = true; break; }

    const batch = todo.slice(start, start + WARM_BATCH_SIZE);
    const requests = batch.map(b => ({ url: b.contentUrl, muteHttpExceptions: true }));
    let responses;
    try {
      responses = UrlFetchApp.fetchAll(requests);
    } catch (err) {
      failed += batch.length;
      continue;
    }
    for (let j = 0; j < batch.length; j++) {
      try {
        const resp = responses[j];
        if (resp.getResponseCode() !== 200) { failed++; continue; }
        saveImageFile_(folder, batch[j].key, resp.getBlob());
        cached++;
      } catch (err) {
        failed++;
      }
    }
  }

  return {
    totalPending: todo.length,
    cached: cached,
    failed: failed,
    remaining: todo.length - cached - failed,
    stoppedEarly: stoppedEarly,
    elapsedMs: Date.now() - startTime,
  };
}

// Run this once from the Apps Script editor (select it in the function
// dropdown next to Run, click Run) to install the hourly background job.
// Safe to run again later — it clears any existing trigger of the same
// name first so you never end up with duplicates. Does NOT run warmCache_
// itself (a cold backlog of 100+ images won't fit in one execution) — run
// runWarmCacheNow a few times back to back afterward to backfill faster
// than waiting for the hourly schedule, or just let it catch up on its own.
function createWarmCacheTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'warmCache_') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('warmCache_').timeBased().everyHours(1).create();
}

// warmCache_ has a trailing underscore, which the Apps Script editor treats
// as "private" and hides from the Run-function dropdown — this wrapper
// (no underscore) is what you actually select and click Run to manually
// backfill the cache. Logs the result so you can see progress each time.
function runWarmCacheNow() {
  const result = warmCache_();
  Logger.log(JSON.stringify(result));
  return result;
}

// ?action=img&key=DD-MM-YYYY_sang — on-demand fallback for a single image
// the hourly job hasn't reached yet (e.g. a brand new image added minutes
// ago). Fetches + saves it the same way warmCache_ does, then returns its
// direct URL. In normal operation the client gets directUrl straight from
// ?action=list already and never needs to call this.
function serveImage_(key) {
  if (!key) return jsError_('missing key');

  const folder = getCacheFolder_();
  const cachedFile = getCachedFile_(folder, key);
  if (cachedFile) {
    return jsAssign_(key, directUrlForId_(cachedFile.getId()));
  }

  const data = getSheet_().getDataRange().getValues();
  let currentDate = '';

  for (let i = 0; i < data.length; i++) {
    const row = data[i];
    currentDate = formatDate_(row[DATE_COL - 1], currentDate);
    const session = row[SESSION_COL - 1];
    if (session !== 'Sáng' && session !== 'Chiều') continue;
    if (!currentDate) continue;

    const imgCell = row[IMAGE_COL - 1];
    if (!isCellImage_(imgCell)) continue;
    if (rowKey_(currentDate, session) !== key) continue;

    try {
      const contentUrl = imgCell.getContentUrl();
      const resp = UrlFetchApp.fetch(contentUrl, { muteHttpExceptions: true });
      if (resp.getResponseCode() !== 200) return jsError_('fetch failed: ' + resp.getResponseCode());
      const file = saveImageFile_(folder, key, resp.getBlob());
      return jsAssign_(key, directUrlForId_(file.getId()));
    } catch (err) {
      return jsError_('exception: ' + err.message);
    }
  }

  return jsError_('not found: ' + key);
}

function jsAssign_(key, url) {
  const js = 'window.MACRO_IMG_CACHE = window.MACRO_IMG_CACHE || {}; '
    + 'window.MACRO_IMG_CACHE[' + JSON.stringify(key) + '] = ' + JSON.stringify(url) + ';';
  return ContentService.createTextOutput(js).setMimeType(ContentService.MimeType.JAVASCRIPT);
}

// ?action=debug — reports which folder is pinned, how many same-name
// folders exist (should be 1 after the pin takes effect), and how many
// files are cached, so cache state can be checked remotely without opening
// Drive by hand.
function debugCacheState_() {
  const pinnedFolder = getCacheFolder_();
  const dupes = [];
  const it = DriveApp.getFoldersByName(CACHE_FOLDER_NAME);
  while (it.hasNext()) {
    const f = it.next();
    let count = 0;
    const fi = f.getFiles();
    while (fi.hasNext()) { fi.next(); count++; }
    dupes.push({ id: f.getId(), fileCount: count, isPinned: f.getId() === pinnedFolder.getId() });
  }
  const out = { pinnedFolderId: pinnedFolder.getId(), duplicateFolderCount: dupes.length, folders: dupes };
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// ?action=cleanup — removes the old .txt base64-cache files left over from
// before the switch to storing real shared image files. Every request
// (serveList_ especially) lists the whole cache folder, so leftover clutter
// adds real per-request overhead, not just wasted Drive storage.
function cleanupOldTextCache_() {
  const folder = getCacheFolder_();
  const it = folder.getFiles();
  let deleted = 0;
  while (it.hasNext()) {
    const f = it.next();
    if (f.getName().endsWith('.txt')) {
      f.setTrashed(true);
      deleted++;
    }
  }
  const out = { deleted: deleted };
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function jsError_(msg) {
  return ContentService.createTextOutput('window.MACRO_IMG_ERROR = ' + JSON.stringify(msg) + ';')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}
