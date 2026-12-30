/**
 * Guest cards from Peter's own Gmail (queue item 22, Dec 29 2026). Peter: "I don't use mail. I use Gmail".
 *
 * WHERE THIS RUNS: in Peter's own Google account, as a Google Apps Script project (script.google.com). It is not
 * part of the website and the website never runs it. Every five minutes it asks the website's guest-card door
 * for cards Peter approved (or that go on their own), sends each one from his Gmail, and tells the site which
 * went. A leasing office's reply comes back to his Gmail like any other email.
 *
 * WHAT IT CAN DO: send email as the account it runs under (MailApp), call one address on
 * lifestyledesignrealty.com, and run on a timer. It does not read, search, label or delete any mail.
 *
 * THE KEY: `setup` makes a random key and keeps it in this project's own properties. It is never printed and
 * nobody types it. What `setup` prints is the pairing line: a one-way print (SHA-256) of the key. That line is
 * pasted once on the site's owner page (/apartments/admin, Guest cards, Your Gmail). It opens nothing by itself.
 *
 * NEVER TWICE: a card that went is remembered here and is never sent again, even when the site hands it out
 * again. A send that was started and never finished is not tried again by itself; the site is told, and the
 * card goes back to waiting for Peter's tap.
 *
 * Functions to run by hand from the editor: setup (once), check (changes nothing, sends nothing), stop.
 * NOT VERIFIED: this file has never run on Google. It was tested on the build computer with stand-ins for
 * Google's services against the site's real door code; no email was sent.
 */

var LDR_DOOR = "https://lifestyledesignrealty.com/api/apartments/robot/cards";
var LDR_HANDLER = "sendGuestCards";
var LDR_EVERY_MINUTES = 5;
var LDR_DONE_KEPT = 500;
var LDR_MAX_A_ROUND = 5;

function ldrProps_() { return PropertiesService.getScriptProperties(); }
function ldrHex_(bytes) { return bytes.map(function (b) { return ("0" + ((b + 256) % 256).toString(16)).slice(-2); }).join(""); }
function ldrSha_(text) { return ldrHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)); }
function ldrMe_() { return String(Session.getEffectiveUser().getEmail() || "").trim().toLowerCase(); }
function ldrKey_() { var key = ldrProps_().getProperty("LDR_KEY") || ""; return /^ldr_gmail_[a-f0-9]{64}$/.test(key) ? key : null; }
function ldrRead_(name, fallback) { try { var value = JSON.parse(ldrProps_().getProperty(name) || ""); return value && typeof value === "object" ? value : fallback; } catch (error) { return fallback; } }
function ldrSave_(name, value) { ldrProps_().setProperty(name, JSON.stringify(value)); }
/** One plain address: the same rule the site uses. Nothing in a card can add a second recipient. */
function ldrPlainAddress_(value) { return typeof value === "string" && value.length <= 254 && /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)+$/.test(value); }

/** One call to the site's door. Null for anything but a clean answer. The key goes only to this one address. */
function ldrPost_(key, body) {
  try {
    var response = UrlFetchApp.fetch(LDR_DOOR, { method: "post", contentType: "application/json", headers: { Authorization: "Bearer " + key }, payload: JSON.stringify(body), muteHttpExceptions: true, followRedirects: false });
    if (response.getResponseCode() !== 200) return null;
    var answer = JSON.parse(response.getContentText());
    return answer && answer.ok === true ? answer : null;
  } catch (error) { return null; }
}

function ldrTimer_(on) {
  ScriptApp.getProjectTriggers().forEach(function (trigger) { if (trigger.getHandlerFunction() === LDR_HANDLER) ScriptApp.deleteTrigger(trigger); });
  if (on) ScriptApp.newTrigger(LDR_HANDLER).timeBased().everyMinutes(LDR_EVERY_MINUTES).create();
}

/** Run once. Makes the key if there is none, starts the five-minute timer, prints the pairing line. Sends nothing. */
function setup() {
  var key = ldrKey_();
  if (!key) {
    key = "ldr_gmail_" + ldrSha_([Utilities.getUuid(), Utilities.getUuid(), Utilities.getUuid(), Utilities.getUuid()].join(":"));
    ldrProps_().setProperty("LDR_KEY", key);
  }
  ldrTimer_(true);
  var line = "ldr-gmail-pair-" + ldrSha_(key);
  Logger.log("This script sends as " + ldrMe_() + ". Paste the next line on the apartments admin page, under Guest cards, Your Gmail:");
  Logger.log(line);
  return line;
}

/** Stops the timer. The key stays, so `setup` starts it again with the same pairing line. */
function stop() { ldrTimer_(false); Logger.log("Stopped. No guest card will go from here until setup is run again."); return "stopped"; }

/** Throws the key away and makes a new one. The site has to be given the new pairing line. */
function newKey() { ldrProps_().deleteProperty("LDR_KEY"); return setup(); }

/** Asks the site where things stand. Changes nothing and sends nothing. */
function check() {
  var key = ldrKey_();
  if (!key) { Logger.log("No key yet. Run setup first."); return "no key"; }
  var answer = ldrPost_(key, { do: "hello", as: ldrMe_() });
  if (!answer) { Logger.log("The site did not accept this script. Paste the pairing line from setup on the apartments admin page."); return "refused"; }
  Logger.log("The site knows this script. Guest cards on: " + (answer.on ? "yes" : "no") + ". Runs as the right account: " + (answer.account === "match" ? "yes" : "no") + ". The Mac is reading texts: " + (answer.macReading ? "yes" : "no") + ".");
  return answer.hold === null ? "ready" : String(answer.hold);
}

/** Null when the card may be sent from this account; otherwise why not. */
function ldrCardProblem_(card, me) {
  if (!card || typeof card !== "object") return "bad_card";
  if (!ldrPlainAddress_(card.to) || !ldrPlainAddress_(card.from)) return "bad_card";
  if (typeof card.subject !== "string" || !card.subject.trim() || card.subject.length > 300 || /[\r\n]/.test(card.subject)) return "bad_card";
  if (typeof card.body !== "string" || !card.body.trim() || card.body.length > 20000) return "bad_card";
  if (card.from.toLowerCase() !== me) return "wrong_account";
  return null;
}

/** Tells the site what happened to each card in the ledger. True when the site has heard, and the ledger is then cleared. */
function ldrReport_(key, me, ledger) {
  var sent = [], failed = [];
  Object.keys(ledger).forEach(function (id) {
    if (ledger[id] === "sent") sent.push(Number(id));
    else failed.push({ id: Number(id), why: ledger[id] === "started" ? "unfinished" : ledger[id] });
  });
  if (!sent.length && !failed.length) return true;
  if (!ldrPost_(key, { do: "report", as: me, sent: sent, failed: failed })) return false;
  ldrProps_().deleteProperty("LDR_LEDGER");
  return true;
}

function ldrRound_() {
  var key = ldrKey_();
  if (!key) return "no key";
  var me = ldrMe_();
  if (!ldrPlainAddress_(me)) return "no account";

  // What the last round left behind is told to the site first. Until it has heard, nothing new is asked for.
  var ledger = ldrRead_("LDR_LEDGER", {});
  if (Array.isArray(ledger)) ledger = {};
  if (!ldrReport_(key, me, ledger)) return "report waiting";
  ledger = {};

  var answer = ldrPost_(key, { do: "next", as: me });
  if (!answer || !Array.isArray(answer.cards) || !answer.cards.length) return "nothing";
  var done = ldrRead_("LDR_DONE", []);
  if (!Array.isArray(done)) done = [];
  var went = 0;
  answer.cards.slice(0, LDR_MAX_A_ROUND).forEach(function (card) {
    var id = card && card.id;
    if (typeof id !== "number" || id % 1 !== 0 || id <= 0 || ledger[id]) return;
    // A card that already went from here is never sent again; the site is told once more that it went.
    if (done.indexOf(id) !== -1) { ledger[id] = "sent"; return; }
    var problem = ldrCardProblem_(card, me);
    if (problem) { ledger[id] = problem; return; }
    if (MailApp.getRemainingDailyQuota() < 1) { ledger[id] = "quota"; return; }
    // Written down before the send: if this run dies in the middle, the card reads "started" and is not tried again by itself.
    ledger[id] = "started";
    ldrSave_("LDR_LEDGER", ledger);
    try { MailApp.sendEmail(card.to, card.subject, card.body); } catch (error) { ledger[id] = "error"; ldrSave_("LDR_LEDGER", ledger); return; }
    ledger[id] = "sent";
    done.push(id);
    ldrSave_("LDR_DONE", done.slice(-LDR_DONE_KEPT));
    ldrSave_("LDR_LEDGER", ledger);
    went += 1;
  });
  if (Object.keys(ledger).length) ldrSave_("LDR_LEDGER", ledger);
  var heard = ldrReport_(key, me, ledger);
  return went + " sent" + (heard ? "" : ", report waiting");
}

/** The timer runs this every five minutes. One round at a time. Logs counts only: never an address, a name or a card. */
function sendGuestCards() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return "busy";
  try {
    var result = ldrRound_();
    if (result !== "nothing") Logger.log("Guest cards: " + result);
    return result;
  } finally { lock.releaseLock(); }
}
