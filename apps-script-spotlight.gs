// ===== Google Apps Script — serves the "SPOTLIGHT Vĩ mô & Doanh nghiệp" =====
// ===== daily digest: text parsed straight out of the Google Doc + the   =====
// ===== matching day's image from a Drive folder, keyed by date. Runs    =====
// ===== entirely on Google's infrastructure (no laptop dependency).      =====
//
// SETUP:
// 1. script.google.com > New project (doesn't need to be attached to any
//    particular Sheet/Doc — it reaches the Doc and the Drive folder by ID
//    below, not by "being inside" them).
// 2. Delete any placeholder code, paste this whole file in.
// 3. Deploy > New deployment > type "Web app".
//    - Execute as: Me
//    - Who has access: Anyone
// 4. Click Deploy. Approve the permission prompts (Docs + Drive read access)
//    when asked — expected, since this reads the Doc and lists files in
//    the Drive folder.
// 5. Copy the "Web app URL" (ends in /exec) and send it back — that's what
//    gets wired into spotlight.js as SPOTLIGHT_APPS_SCRIPT_URL.
// 6. IMPORTANT: share the SPOTLIGHT_DRIVE_FOLDER_ID folder itself as
//    "Anyone with the link" (Viewer), once, by hand in the Drive UI. This
//    script deliberately never calls setSharing() on individual files —
//    folder ownership doesn't imply ownership of every file inside it
//    (files added by someone/something else keep their own owner), and
//    changing sharing on a file this script doesn't own fails no matter
//    what OAuth scope is granted. Folder-level "Anyone with the link" is
//    inherited by every file inside it (existing and future), sidestepping
//    that entirely.
// 7. In the Apps Script editor toolbar, select "createSpotlightWarmTrigger"
//    from the dropdown next to Run, then click Run once. This installs a
//    5-minute background job that keeps a pre-parsed cache file fresh, so
//    real page loads read one small file instead of re-walking the whole
//    Doc + Drive folder on every request (the slow part — noticeably so
//    once the Doc has 100+ days of history). It also runs once immediately,
//    so the cache is warm right away instead of empty for the first 5
//    minutes.
//
// Image files in the SPOTLIGHT_DRIVE_FOLDER_ID folder must be named
// "dd-mm-yyyy.<ext>" (e.g. "10-08-2026.jpg") — that's the only thing that
// links an image to its day's text, since the Doc and the Drive folder are
// otherwise unrelated. Anything not matching that filename pattern is
// silently ignored (so unrelated files can live in the same folder).
//
// Troubleshooting: open the web app URL with ?action=debug to see, per
// day, how many items were parsed into each bucket and whether an image
// was matched — much faster than guessing from the rendered page why a
// given day looks empty.

const SPOTLIGHT_DOC_ID = '1g21tVTXcfcJCjiASzCL7r9IbSgNm-vhrCw0VprHUclc';
const SPOTLIGHT_DRIVE_FOLDER_ID = '1QZnV7y7fLvtsoLZeyjaARZxN8kcoIOaU';
// A Drive-backed cache, not CacheService — the parsed JSON for a doc with
// this much history (100+ days, each with a dozen-plus bullet items) can
// easily clear 100KB, which is CacheService's hard per-value limit; a
// Drive file has no such ceiling. See createSpotlightWarmTrigger below —
// this file is kept fresh by a time-driven trigger, not computed on the
// user's request, so normal page loads are just "read one small file"
// instead of "walk the entire Doc + Drive folder" (the actual slow part,
// worth avoiding on every single request).
const SPOTLIGHT_CACHE_FILE_NAME = 'spotlight-cache.json (do not edit)';

function doGet(e) {
  const action = (e.parameter.action || 'list');
  if (action === 'list') return serveSpotlightList_();
  if (action === 'debug') return debugSpotlight_();
  if (action === 'debugraw') return debugSpotlightRaw_();
  return jsError_('unknown action: ' + action);
}

// ?action=debugraw — dumps the {type, text} of the first ~60 body
// elements exactly as Apps Script itself sees them, no external tool in
// the middle to mangle the encoding. Temporary diagnostic for when the
// heading-text matching in parseSpotlightDoc_ isn't firing (every bucket
// count reads 0) — compare this output's exact heading strings against
// the indexOf(...) checks in parseSpotlightDoc_ character for character.
function debugSpotlightRaw_() {
  const body = DocumentApp.openById(SPOTLIGHT_DOC_ID).getBody();
  const out = [];
  const n = Math.min(body.getNumChildren(), 60);
  for (let i = 0; i < n; i++) {
    const el = body.getChild(i);
    const type = el.getType().toString();
    let text = '';
    try { text = el.asText().getText(); } catch (err) { text = '(no text)'; }
    out.push({ i: i, type: type, text: text });
  }
  return ContentService.createTextOutput(JSON.stringify(out, null, 2))
    .setMimeType(ContentService.MimeType.JSON);
}

// Pinning the file's ID in Script Properties the first time (same reasoning
// as getCacheFolder_ in apps-script-macro-images.gs) makes every execution
// agree on the exact same file from then on, instead of risking two
// concurrent cold calls each creating their own copy.
function getSpotlightCacheFile_() {
  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty('SPOTLIGHT_CACHE_FILE_ID');
  if (savedId) {
    try { return DriveApp.getFileById(savedId); } catch (err) { /* fall through and recreate */ }
  }
  const it = DriveApp.getFilesByName(SPOTLIGHT_CACHE_FILE_NAME);
  const file = it.hasNext() ? it.next() : DriveApp.createFile(SPOTLIGHT_CACHE_FILE_NAME, '[]', MimeType.PLAIN_TEXT);
  props.setProperty('SPOTLIGHT_CACHE_FILE_ID', file.getId());
  return file;
}

// Recomputes the full parse and overwrites the cache file — this is the
// slow path (walks the whole Doc + Drive folder), meant to run on a timer
// (see createSpotlightWarmTrigger), never directly inside a user's request.
function warmSpotlightCache() {
  const days = parseSpotlightDoc_();
  attachImages_(days);
  getSpotlightCacheFile_().setContent(JSON.stringify(days));
}

// Run this once from the Apps Script editor (select it in the function
// dropdown, click Run) to install a 5-minute background refresh — same
// idea as createWarmCacheTrigger in apps-script-macro-images.gs. Safe to
// run again later — it clears any existing trigger of the same name first.
function createSpotlightWarmTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'warmSpotlightCache') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('warmSpotlightCache').timeBased().everyMinutes(5).create();
  warmSpotlightCache(); // populate it immediately instead of waiting up to 5 minutes for the first run
}

function serveSpotlightList_() {
  const json = getSpotlightCacheFile_().getBlob().getDataAsString();
  if (json && json !== '[]') {
    return ContentService.createTextOutput('window.SPOTLIGHT_LIST = ' + json + ';')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  // Cold start — the warm trigger hasn't populated the cache file yet (or
  // isn't installed at all). Falls back to computing live, just this once;
  // slow, but only until createSpotlightWarmTrigger has been run.
  const days = parseSpotlightDoc_();
  attachImages_(days);
  const freshJson = JSON.stringify(days);
  try { getSpotlightCacheFile_().setContent(freshJson); } catch (err) { /* best-effort */ }
  return ContentService.createTextOutput('window.SPOTLIGHT_LIST = ' + freshJson + ';')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

// ===== Doc parsing =====
// Walks the document body top to bottom exactly once, tracking which day /
// mảng ("vimo", "doanhnghiep", "muaban") / sentiment ("tichcuc", "tieucuc")
// the current paragraph belongs to based on the fixed heading text the
// daily report always uses. Every line in this doc — headings and bullet
// items alike — comes back as a plain PARAGRAPH element (confirmed via
// ?action=debugraw): the "1. ", "2. " numbering is hand-typed text, not
// Docs' native auto-numbered list format, so items are recognized by a
// leading "N. " pattern on an otherwise-plain paragraph, not by element
// type.
function parseSpotlightDoc_() {
  const body = DocumentApp.openById(SPOTLIGHT_DOC_ID).getBody();
  const days = [];
  let day = null;
  let mang = null;       // 'vimo' | 'doanhnghiep' | 'muaban' | null
  let sentiment = null;  // 'tichcuc' | 'tieucuc' | null

  function startNewDay(dateStr) {
    if (day) days.push(day);
    day = {
      date: dateStr,
      vimo: { tichcuc: [], tieucuc: [] },
      doanhnghiep: { tichcuc: [], tieucuc: [] },
      muaban: [],
      exDividendDate: '',
      sources: '',
    };
    mang = null;
    sentiment = null;
  }

  function addItem(text) {
    if (!day || !text) return;
    if (mang === 'vimo') {
      const bucket = sentiment === 'tieucuc' ? day.vimo.tieucuc : day.vimo.tichcuc;
      bucket.push(parseTickerLine_(text).content);
    } else if (mang === 'doanhnghiep') {
      const bucket = sentiment === 'tieucuc' ? day.doanhnghiep.tieucuc : day.doanhnghiep.tichcuc;
      bucket.push(parseTickerLine_(text));
    } else if (mang === 'muaban') {
      day.muaban.push(parseTickerLine_(text));
    }
  }

  const n = body.getNumChildren();
  for (let i = 0; i < n; i++) {
    const el = body.getChild(i);
    const type = el.getType();
    if (type !== DocumentApp.ElementType.PARAGRAPH && type !== DocumentApp.ElementType.LIST_ITEM) continue;
    const text = el.asText().getText().trim();
    if (!text) continue;

    const dayMatch = text.match(/NGÀY\s+(\d{2}\/\d{2}\/\d{4})/);
    if (/SPOTLIGHT/i.test(text) && dayMatch) {
      startNewDay(dayMatch[1]);
      continue;
    }
    if (!day) continue; // skip anything before the first day header (title page, etc.)

    if (text.indexOf('VĨ MÔ, TÀI CHÍNH') !== -1) { mang = 'vimo'; sentiment = null; continue; }
    if (text.indexOf('DOANH NGHIỆP') !== -1) { mang = 'doanhnghiep'; sentiment = null; continue; }
    if (text.indexOf('MUA BÁN') !== -1 && text.indexOf('CỔ TỨC') !== -1) {
      mang = 'muaban';
      sentiment = null;
      // This heading line doubles as "...CỔ TỨC (Cho ngày GDKHQ ngày
      // 11/08)" in one line — extract it here too, since matching this
      // branch first means the standalone-line check below never gets a
      // turn at this same line.
      const inlineGdkhq = text.match(/GDKHQ\s+ng[àa]y\s+(\d{2}\/\d{2})/i);
      if (inlineGdkhq) day.exDividendDate = inlineGdkhq[1];
      continue;
    }
    if (text.indexOf('Nhóm tin Tích cực') !== -1) { sentiment = 'tichcuc'; continue; }
    if (text.indexOf('Nhóm tin Tiêu cực') !== -1) { sentiment = 'tieucuc'; continue; }
    if (text.indexOf('GDKHQ') !== -1) {
      const m = text.match(/(\d{2}\/\d{2})/);
      if (m) day.exDividendDate = m[1];
      continue;
    }
    if (text.indexOf('Nguồn') === 0 || text.indexOf('Nguồn:') !== -1) {
      day.sources = text.replace(/^\*?\s*Nguồn:?\s*/, '');
      mang = null; // everything from here on is footer/disclaimer boilerplate
      continue;
    }

    // Items are typed as plain paragraphs with a hand-typed "1. " prefix,
    // not Docs' native auto-numbered list format (confirmed via
    // ?action=debugraw — every paragraph in the doc, including these,
    // comes back as type PARAGRAPH, never LIST_ITEM). The number itself
    // isn't meaningful, just the signal "this line is a bullet, not a
    // heading" — addItem gets the text with that prefix stripped.
    const itemMatch = mang && text.match(/^\d+[.\)]\s*(.+)$/);
    if (itemMatch) {
      addItem(itemMatch[1]);
    }
  }
  if (day) days.push(day);
  return days;
}

// "VNM: Vinamilk tiếp tục mở rộng..." -> { ticker: 'VNM', content: '...' }
// Plain macro items with no ticker prefix just get { ticker: null, content: text }.
function parseTickerLine_(text) {
  const m = text.match(/^([A-ZĐ0-9]{2,6})\s*:\s*(.+)$/);
  if (m) return { ticker: m[1], content: m[2].trim() };
  return { ticker: null, content: text };
}

// ===== Image matching =====
// Images live in a folder the user manages by hand (renaming each day's
// export to "dd-mm-yyyy.*"), separate from the Doc — nothing else ties an
// image to a date. Files not matching that pattern are ignored, so the
// folder can hold other things too.
function attachImages_(days) {
  const folder = DriveApp.getFolderById(SPOTLIGHT_DRIVE_FOLDER_ID);
  const byDate = {}; // 'dd/mm/yyyy' -> Drive File
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const m = f.getName().match(/^(\d{2})-(\d{2})-(\d{4})/);
    if (!m) continue;
    byDate[m[1] + '/' + m[2] + '/' + m[3]] = f;
  }

  // No per-file setSharing() here on purpose — folder ownership doesn't
  // imply file ownership for everything inside it (files added by someone/
  // something else keep their own owner), and changing sharing on a file
  // this script doesn't own fails regardless of OAuth scope. Instead this
  // relies on the FOLDER itself being shared "Anyone with the link" once,
  // by hand, in the Drive UI — that access is inherited by every file
  // inside it (existing and future), so the direct lh3 URL just works
  // without the script ever touching individual file permissions.
  days.forEach(day => {
    const file = byDate[day.date];
    day.directUrl = file ? ('https://lh3.googleusercontent.com/d/' + file.getId()) : null;
  });
}

// Run this once from the Apps Script editor (select "authorizeSpotlight"
// in the function dropdown next to Run, click Run) — it touches both Docs
// and Drive so clicking Run here pops the FULL permission consent dialog
// synchronously, in a place you can actually click through it (Advanced >
// Go to [project name] (unsafe) > Allow, since this is your own unpublished
// script — that warning is expected). If this still throws "Access denied:
// DriveApp" after granting permissions, it's not a scope problem — see the
// SETUP step 6 note at the top of this file about sharing the Drive folder
// itself as "Anyone with the link".
function authorizeSpotlight() {
  const days = parseSpotlightDoc_();
  attachImages_(days);
  Logger.log('Parsed %s day(s), %s with an image matched.',
    days.length, days.filter(d => d.directUrl).length);
}

// ?action=debug — per-day item counts and whether an image was matched, to
// spot-check parsing without having to eyeball the rendered page.
function debugSpotlight_() {
  const days = parseSpotlightDoc_();
  attachImages_(days);
  const summary = days.map(d => ({
    date: d.date,
    vimo_tichcuc: d.vimo.tichcuc.length,
    vimo_tieucuc: d.vimo.tieucuc.length,
    doanhnghiep_tichcuc: d.doanhnghiep.tichcuc.length,
    doanhnghiep_tieucuc: d.doanhnghiep.tieucuc.length,
    muaban: d.muaban.length,
    exDividendDate: d.exDividendDate,
    hasImage: !!d.directUrl,
  }));
  return ContentService.createTextOutput(JSON.stringify(summary, null, 2))
    .setMimeType(ContentService.MimeType.JSON);
}

function jsError_(msg) {
  return ContentService.createTextOutput('window.SPOTLIGHT_ERROR = ' + JSON.stringify(msg) + ';')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}
