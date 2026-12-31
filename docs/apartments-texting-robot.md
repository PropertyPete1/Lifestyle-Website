# Apartments: the texting robot (queue item 7)

Started Dec 24, 2026. **The site sends no text by itself.** Since Dec 28 the real-send side is built and OFF: a text can only go from the helper on Peter's own Mac, after he types LIVE on the owner's page. The first real text needs his own go in chat.

## What Peter asked for (Dec 23, 2026)

A robot that texts renters from his cell number, from his Mac: sends lists with the paying complexes first,
gets the guest card to the community before any tour, tells him when a complex pays only if he goes along
(with his open calendar times), and follows up after the tour. Only people who filled in the form. STOP is
honored. If asked, it says it is his assistant. His Nov 12 rule (Claude does not text his leads) stands; this
robot is his Dec 23 exception for apartment renters, and it still waits for his go before the first real text.

## The parts

1. **The rules** (`shared/apartmentsRobot.ts`, tests `server/apartmentsRobot.test.ts`). BUILT Dec 24. Pure
   functions; the file has no way to send anything, and a test fails if a network or phone call is ever added
   to it. It decides:
   - Who may be texted (`robotMayText`): only a team lead (never an outside agent's), who filled in our own
     form, whose saved consent line covers texts, with a US mobile number, who has not said stop.
   - When: 9 AM to 8 PM Central only (`withinRobotHours`), at most 3 robot-started texts to one person a day,
     at most 2 nudges after silence; then it goes quiet and hands the lead to Peter.
   - What a reply means (`readReply`): stop (read widely: "stop", "unsubscribe", "don't text me", "remove me",
     "wrong number", "not interested" ...), start, help, "are you a bot", "who is this", "call me", wants a
     tour, yes, no. Anything else is not guessed at: it goes to Peter with one holding line.
   - What it says (`robotTexts`): every text. None of them is ever handed a pay number, so none can leak one.
     The first text says "this is Peter's assistant at Lifestyle Design Realty" and "Reply STOP to end".
   - Which communities go on a list (`robotPickList`): paying complexes first, best send pay first, then the
     rest; only the communities come out, never a number.
   - The next step (`robotNextStep`) and the answer to a text (`robotOnReply`): hello, list on "yes", nudge,
     tour. A tour is never confirmed before the guest card is out. A complex that pays only when the agent goes
     along (`escortOnly`) is Peter's: he is told, with up to three open times, and the renter is offered them.
     The follow-up goes out the day after the tour.
   - Every text it writes is a draft (`mode: "draft"`).
2. **The conversations, practice mode and the Robot tab.** BUILT Dec 24 (8:37 PM run). Tables
   `apartment_robot_threads` (one per phone number) and `apartment_robot_messages` (migration 0040). The setting
   `apartments.robot` is "off" (default) or "practice"; the code has no live mode. In practice the robot writes
   what it would text as `practice` lines and nothing leaves the site. It takes only the team's form leads with
   no other locator (or Peter's own). The Robot tab (Peter and team leads) shows each conversation, each text
   with its reason, notes for Peter, pause, take over / give back, guest card sent, tour time. Made-up
   "practice renters" (example 555-01xx numbers) are the only conversations a reply can be typed into. Files:
   `shared/apartmentsRobotDesk.ts`, `server/apartmentsRobotDesk.ts`, `server/apartmentsRobotLive.ts`,
   `server/apartmentsRobotRouter.ts`, `client/src/components/apartments/Robot.tsx`; tests
   `server/apartmentsRobotDesk.test.ts`; walkthrough `scripts/apartments-robot-preview.mts`.
   Before live: wipe real leads' practice lines and set those conversations back to "new"; check the hours
   again when a text is handed to the Mac; make the real list row when a list text is approved.
3. **The Mac's side, as a rehearsal.** BUILT Dec 24 (10:37 PM run). The site cannot reach his phone, so a small
   helper on his Mac asks the site instead. What exists today is the whole path with made-up practice renters
   only, and no way to send:
   - A key only his Mac holds: made on `/apartments/admin`, shown once, kept on the site only as a hash.
   - On the Robot tab a practice renter's text can be approved for the Mac, thrown away, or taken back.
   - The door `POST /api/apartments/robot/mac` hands the helper approved practice texts (never a real renter's
     name or number), checking hours, stop, pause and the age of the approval again at that moment, and takes
     back "shown" and texts received from practice numbers. A report that says "sent" is refused.
   - The helper, `scripts/apartments-robot-mac-helper.mjs`, prints what would go out and reports "shown". It
     holds no code that opens or reads Messages.
   - "Clear practice lines" on `/apartments/admin` starts real renters' practice over.
   Files: `shared/apartmentsRobotMac.ts`, `server/apartmentsRobotMac.ts`, `server/apartmentsRobotMacLive.ts`;
   tests `server/apartmentsRobotMac.test.ts`; migration 0041.
   **For Peter to try it after the deploy:** turn practice on, add a practice renter on the Robot tab, tap
   "Approve for my Mac" on its hello; on `/apartments/admin` press "Make a key for my Mac" and follow the three
   steps shown there; then in Terminal run `node apartments-robot-mac-helper.mjs`. It should print the hello with
   "PRACTICE, NOT SENT" and the Robot tab should say "Shown on your Mac. Not sent."
   **Still to write, only after Peter's go:** the step in the helper that hands a text to the Messages app
   (which sends through his iPhone number when "Text Message Forwarding" is on) and reads replies from those
   same numbers; a live mode on the site; real renters' texts being approvable. The Mac has to be on and awake
   for any of it to work.
4. **His open times.** First half BUILT Dec 24: he types his usual open hours on `/apartments/admin` ("Your open
   hours for tours"), and for an escort-only complex the robot offers up to three of them and tells him which.
   These are usual hours, not his calendar; he still sets the real time. With none typed, the renter is told he
   will text a time. Second half NOT BUILT: reading his real calendar so a booked time is never offered.

5. **The real-send side (queue item 11).** STARTED Dec 28; built and LOCKED OFF (`ROBOT_LIVE_BUILT` is false, so live
   cannot be picked on the real site). Peter, Dec 28: answer in a random 1 to 2 minutes when a renter is texting, 5
   to 10 minutes when not; text the way he texts.
   - Two switches on `/apartments/admin`, both off: the robot's mode gains "live" (he types LIVE into a box), and how
     texts go: "I approve each text" or "Send on its own".
   - Every text gets a random wait and a "not before". A conversation moves on only when his Mac reports the text
     went. "Throw away" moves nothing. Every rule (their form and agreement, stop, hours, the day's count, pause,
     a 12-hour limit on an approval) is checked again at the moment a text is handed to the Mac.
   - The Mac helper started with `--live` asks every 15 seconds, hands texts to the Messages app, never sends the
     same text twice, and reads new texts only from numbers that have a robot conversation. Without `--live` it is
     the practice helper it always was.
   - Files: `shared/apartmentsRobotSend.ts`, `server/apartmentsRobotSend.ts`, `server/apartmentsRobotSendLive.ts`,
     tests `server/apartmentsRobotSend.test.ts` and `server/apartmentsRobotHelper.test.ts`; migration 0043.
   - Finished Dec 28 evening: his voice, the live screens walked in a test browser, one end-to-end run with
     stand-in programs, and the lock is off. It is still OFF until he types LIVE, and it still waits for his go.
   - The helper reads replies before it sends. If it cannot read them it sends nothing, so a STOP is always seen
     first. A text for someone who has just written is held back and thrown away.
   - For Peter's Mac when the day comes: Messages signed in, iPhone "Text Message Forwarding" on for this Mac,
     Terminal given "Full Disk Access" (so the helper can read replies), the Mac awake, then
     `node apartments-robot-mac-helper.mjs --live`. None of this has run on a real Mac.

6. **Guest cards that go out by themselves (queue item 16).** BUILT Dec 29 and LOCKED OFF (`ROBOT_CARDS_READY` in
   `shared/apartmentsRobotCards.ts` is false, so the switch reads "off" whatever is stored, no card is written and
   none is handed out). Peter, Dec 28: "when you send the list of apartments you need to send a guest card to every
   single one of those apartment complexes". No email has been sent; it has never run on a real Mac.
   - **The site sends no email.** It writes the cards and keeps them. HOW A CARD LEAVES CHANGED on Dec 29 (Peter: "I
     don't use mail. I use Gmail"): see part 7. The first design, kept here for the record and no longer the plan:
     the helper on his Mac (started with `--live --cards`) hands each card to the Mail app on that Mac. That step is
     still in the helper file, unused; with a Gmail sender connected the site hands the Mac no card at all.
   - **When a card is written:** the moment his Mac reports that a renter's LIST text really went (the text that
     holds their list link). One card for each live community on that list; never a second card for the same
     community in the same conversation; a later list only adds cards for the new communities. A hello, a nudge, a
     practice renter, a renter who said stop, an outside agent's lead and another locator's lead get none.
   - **What a card says:** Steven's own guest card from Tools, word for word (`guestCardText`), for Lifestyle Design
     Realty, with Peter as the referring agent and what the renter typed on our form (name, phone, email, move-in
     date, budget, bedrooms). No pay figure is read or written anywhere in this path; a test holds that.
   - **Where it goes:** the community's leasing email on file, and only when it is ONE plain address (a comma, a
     second address, a name in brackets or a line break is refused, on the site and again on the Mac). A community
     with no leasing email gets a card marked "No leasing email on file" so he can see which; it is filled in by
     itself if an address is on file the next time a list goes out.
   - **Two ways, his to pick on `/apartments/admin` ("Guest cards by themselves"), both off until the lock opens:**
     "I approve each guest card" (each waits on the Robot tab: Read the card, Send it, Take it back, Throw away) and
     "Guest cards go on their own".
   - **Checked again at the moment a card is handed to the Mac:** the robot is live, the cards switch is on, a real
     renter whose form entry and agreement are still on file and who is still the robot's lead, never after stop
     (the card is thrown away), not paused, 9 AM to 8 PM Central, the approval under 12 hours old (older goes back
     to waiting for a tap), five a call, 25 a day at most. "Sent" is taken only for a card this site handed out.
   - **On the Mac:** each card goes to Mail once. A send that was started and never finished is NOT tried again
     (reported failed; he looks in Mail's Sent box). No card goes in a round in which a renter's new text came in,
     or when new texts cannot be read: the site reads their text first, because it may be a STOP. Without `--cards`
     the helper knows nothing of Mail, so the copy already on his Mac behaves exactly as before.
   - **The tour:** when the card for the community a renter wants to see has gone, the conversation is marked
     "guest card sent" by itself (the rule "no tour is confirmed before the guest card is out" still holds; it is
     the Mac's report that marks it). "Guest card sent" on the Robot tab stays for cards he sends by hand.
   - Files: `shared/apartmentsRobotCards.ts` (rules), `server/apartmentsRobotCards.ts`,
     `server/apartmentsRobotCardsLive.ts`, the door in `server/apartmentsRobotMac.ts`, the helper's Mail step in
     `scripts/apartments-robot-mac-helper.mjs`; tests `server/apartmentsRobotCards.test.ts` (29) and 7 more in
     `server/apartmentsRobotHelper.test.ts`; walkthrough `scripts/apartments-robot-cards-preview.mts`; migration 0046
     (one new table, `apartment_robot_cards`).
   - **Before the lock is opened (none of it for a build run):**
     1. Leasing emails. On Dec 26, 0 paying communities had one on file, so today almost every card would say "No
        leasing email on file". Since Dec 29 the daily site reader fills them by itself from each community's own
        page (a mailto link; only where the email is blank; a person's entry always stays; see
        `shared/apartmentsLeasingEmail.ts`). They can also come from the sheet's Contact columns or the Edit sheet.
        The owner's page shows the count ("N of 128 paying communities have a leasing email on file"); look at it
        the day after the next deploy.
     2. (REPLACED Dec 29 by part 7: cards leave from his Gmail. Nothing about the Mail app is his to do, ever.)
     3. The broker's word on the form's consent line (see below).
     4. His go in the main chat. Then: set `ROBOT_CARDS_READY` to true (and the first test in
        `server/apartmentsRobotCards.test.ts`), deploy with `drizzle-kit migrate`, pick "I approve each guest card",
        and send the first real card to an address of his own before any leasing office gets one.
   - **For Peter and Steven to decide (not a lawyer's view):** a guest card gives the renter's name, phone and email
     to every community on their list. The form's consent line today is about calls and texts from us; it does not
     say their details are passed to the communities we send them. Worth one plain line on the form ("we share your
     name and contact details with the communities we refer you to") before cards go by themselves.
   - Calls made for Peter to overrule: every community on the list gets a card, paying or not; cards go 9 AM to
     8 PM Central like texts; 25 a day; a renter Peter took over himself still gets their cards; cards are written
     only for lists that go out AFTER the switch is on (earlier lists get none).

7. **Guest cards leave from Peter's own Gmail (queue item 22).** BUILT Dec 29 2026 (6:37 PM daily run), not
   deployed, nothing connected, no email sent. Peter, about 5 PM that day: "I don't use mail. I use Gmail". This
   replaces only the LAST step of part 6. Everything else in part 6 stays: when a card is written, what it says,
   his tap or "on their own", the owner's switch (still OFF), every rule checked again at the hand-over, never
   twice, none after a stop, 25 a day, one plain leasing address.
   - **What was picked, in one line:** a small script that lives in Peter's own Google account and runs as him
     (Google Apps Script, on Google's side, on a five-minute timer) asks the site for approved cards and sends each
     one from peter@lifestyledesignrealty.com. Replies from leasing offices come back to his Gmail.
   - **Why this one and not the other two.** (a) A Claude scheduled task with his Gmail connection: it would have
     to carry the door's key in its saved prompt (a key in plain words, which the rules forbid), a cloud run cannot
     reach the site from its workspace, and it would spend credits every hour to move a few emails. (b) "Sign in
     with Google" on the website so the SITE sends through Gmail: that is the site sending email, which his rule
     forbids, and it needs a Google developer project with a send-mail permission that Google reviews. The script
     needs neither: the site still only answers, nothing is added to the host, it costs nothing, and it keeps
     working when his Mac sleeps (though see "a STOP is a text" below).
   - **Nobody types a password, and nobody sees the key.** The script makes its own random key and keeps it in its
     own properties. What it prints is a pairing line, `ldr-gmail-pair-` and 64 characters: a one-way print
     (SHA-256) of the key. That line is pasted on `/apartments/admin` (Guest cards, "Your Gmail"). The site stores
     only that print. The line opens nothing by itself, so the main chat may copy it; the key itself is refused
     by the page in plain words if someone pastes it by mistake.
   - **The door:** `POST /api/apartments/robot/cards` (`server/apartmentsRobotGmail.ts`, database side
     `server/apartmentsRobotGmailLive.ts`, rules `shared/apartmentsRobotGmail.ts`). The script asks, the site
     answers; the site never calls out. Its key opens this door only: no text, no phone number, no list. 16 KB
     cap, 20 wrong keys an hour per address, 120 calls an hour. `{"do":"next","as":"<account>"}` hands out at most
     five approved cards; `{"do":"report", sent, failed}` takes back what happened; `{"do":"hello"}` says where
     things stand and hands out nothing (the script's `check`).
   - **Two more rules at this door, on top of every rule a card already had:**
     1. Only his own account. Every call says which Google account the script runs as; a script running as anyone
        but Peter's work address (his own row on the team list) is handed nothing. The script checks the same thing
        again on its side before it sends.
     2. A STOP is a text. Only the helper on his Mac reads texts, so while the Mac has not asked for 30 minutes
        (or has no key) every card waits. A card never goes for a renter whose stop is sitting unread.
   - **Never twice.** The script remembers every card that went and never sends it again, even if the site hands
     it out again. Before each send it writes "started"; if a run dies in the middle, the next run tells the site
     "unfinished" and the card goes back to waiting for his tap with a note to look in Gmail's Sent folder. Until
     the site has heard what happened, the script asks for nothing new. A failed card is never retried by itself.
   - **What the script can do:** send mail as him, call the one door address, run on a timer. It uses Google's
     send-only mail service, so it cannot read, search or delete his mail. A test fails if the file gains another
     address, a mail-reading service, or a log line that could print the key, an address or a card.
   - **The Mac's part in cards is over** once a script is connected: the site hands the Mac no card and does not
     read its card reports. The Mac's report that a LIST text went is still what writes the cards.
   - **What Peter sees:** on `/apartments/admin`, "Your Gmail": one sentence on where it stands (not connected;
     connected and when it last asked; running under the wrong account; quiet for 30 minutes), a box for the
     pairing line, and Disconnect (it asks on the page, no browser pop-up). On the Robot tab, one red line only
     when an approved card is really stuck ("1 guest card is approved and waiting. Your Gmail is not connected
     yet, so nothing can go."). No screen names the Mail app or a helper flag any more.
   - Files: the script `scripts/apartments-guest-cards-gmail.gs`; tests `server/apartmentsRobotGmail.test.ts` (27:
     the rules, the door, and the REAL script run on the build computer with stand-ins for Google's services
     against the real door; "Gmail" is a list in memory); walkthrough `scripts/apartments-robot-cards-preview.mts`.
     No migration (three site settings).
   - **SET-UP, for the main chat with Peter's go (not a build run; about five minutes; Peter clicks one thing):**
     1. Deploy this branch (no migration).
     2. In his browser, signed in to Google as peter@lifestyledesignrealty.com: script.google.com, New project,
        name it "LDR guest cards", paste the whole of `scripts/apartments-guest-cards-gmail.gs` over the sample
        code, save.
     3. Pick the function `setup` and press Run. Google shows its own permission screen ONCE: PETER clicks Allow
        himself (send email as him, connect to an outside service, run when he is away). The main chat does not
        click it for him and types no password.
     4. The log shows the pairing line. Paste it on `/apartments/admin`, Guest cards, Your Gmail, Connect.
     5. Run `check` in the script editor. It sends nothing; the log should say the site knows the script and that
        it runs as the right account. The owner's page then reads "Connected. Sending as peter@...".
     6. First real card: with "I approve each guest card" picked, send the first one to an address of HIS OWN (a
        test community whose leasing email is his own address) and look for it in Gmail, before any leasing
        office gets one. Then his call on "Guest cards go on their own".
   - **NOT verified (none of it can be from a build run):** the script has never run on Google. Unknowns: that
     the permission screen asks for exactly those three things; whether his Workspace admin settings allow Apps
     Script and outside calls (if not, `check` says "refused" or the run stops with Google's own message); that
     mail sent this way lands in his Sent folder and shows his usual sender name; Google's daily sending limit
     for his account (the script reports "quota" and the card waits for his tap); the door on real MySQL. If
     Google's timer ever stops, the owner's page says the script has not asked since a time, and the Robot tab
     says cards are waiting.
   - Calls made for Peter to overrule: cards wait while the Mac is not reading texts (30 minutes); a script under
     any other Google account gets nothing, even one of his; the timer is every five minutes; a failed card always
     comes back to his tap, even in "on their own"; Disconnect needs a second tap.

8. **The tour day and time, read from their own text (queue item 30).** BUILT Dec 30 2026, not deployed. Rules
   `shared/apartmentsRobotTourTime.ts`, the step `tourTimeStep` in `shared/apartmentsRobot.ts`, tests
   `server/apartmentsRobotTourTime.test.ts`. After "What day and time work for a tour?" the robot reads a plain
   day and time (Central), asks once for a missing half, keeps the time, and says "You're set" only once the
   guest card is out. It never sets a tour Peter goes along to, a Sunday, a start before 10 AM or after 5 PM, one
   under two hours away, or "next Saturday": those reach Peter in a note and the renter is told it is being
   checked. A plain "thanks" gets no answer. New texts: "What time Saturday?", "What day works for you?", "Got it,
   Saturday, Jan 2, 2 PM. Let me get you registered with The Oaks and I'll confirm.", "Got it, Saturday, Jan 2,
   2 PM. Let me make sure that works and I'll confirm."

8. **A text that did not leave is never called sent (queue item 31).** BUILT Dec 30 2026 (6:37 PM daily run), not
   deployed, never run on his Mac. Why: his iPhone stopped passing texts to the Mac after Dec 28. Messages accepts
   a text anyway and writes the failure into its own record afterwards, so the helper's "Messages took it" was
   not proof.
   - The helper, after each hand-off, looks that ONE text up in the Mac's message record (read-only; its sent,
     delivered and error marks; never its words) for up to a minute, and tells the site one of three things:
     - `sent`: the record says it left. The only case in which the conversation moves.
     - `notLeft`: the record holds an error for it. The text stays approved and is tried again in five minutes.
       Nothing moved, nothing counts against the day's three, no note piles up.
     - `unsure`: no record, or a record with neither mark after a minute. Never called sent and never sent again
       by itself: it goes back to his tap with a note telling him to look at the conversation on his phone.
   - Two `notLeft` in a row: the site holds every other text, hands the Mac ONE to try every ten minutes, and
     shows one line at the top of his office and on the Robot tab ("Your phone is not passing texts to this Mac.
     On your iPhone: Settings, Apps, Messages, Text Message Forwarding, turn on this Mac. ..."). The moment a text
     leaves, the hold is over and the rest go. The Mac-quiet line from item 20 is unchanged and comes first.
   - Guest cards wait while texts are held, for the same reason they wait while the Mac is quiet: a STOP would
     not arrive.
   - The helper also tells the site when a phone text (not an iMessage) last came in on the Mac: one time, no
     words, no sender. A whole day with none gets its own line, said as a sign ("If your phone has had texts
     since then ..."), so a silent day shows before a lead is lost.
   - `node apartments-robot-mac-helper.mjs left +1XXXXXXXXXX` says whether the newest text from the Mac to one
     number left. It sends nothing and calls nobody. Use it once on his Mac to prove the look-up (below).
   - What the site keeps: one setting, `apartments.robotPhone`. No table, no migration.
   - ORDER AT THE DEPLOY: site first, then copy the new helper to `~/ldr-robot/` and restart it
     (`launchctl kickstart -k gui/$(id -u)/com.ldr.apartments-robot`). Either order is safe: an older helper
     simply never says `notLeft`, and an older site ignores the two new words.
   - NOT verified, needs his Mac: that an outgoing text's row is found by the number (`handle.id` or
     `chat.chat_identifier`) on his macOS; that a text that fails shows `error` above 0 within a minute (the main
     chat saw `is_sent` 0 and an error on Dec 30); that `service` reads 'SMS' or 'RCS' for phone texts. Prove it
     with `left +15203737839` (his own number: the Dec 28 texts left) and with Steven's number (the Dec 30 text
     did not). If the look-up finds nothing on his Mac, every text would come back "unsure" and wait for his
     tap: fix the look-up before leaving the robot on its own.

## What it texts, in Peter's voice (Dec 28, 2026; his to change)

Peter: the robot "needs to make sure it acts like me". These go from his own phone, so they are short and in the
first person. One line did not change and will not: asked if it is a bot or a real person, it says it is automated.

- Hello: "Hi Jamie, it's Peter with Lifestyle Design Realty. Got your apartment request. Want me to send a few that
  fit? Reply STOP to opt out."
- The list: "Jamie, here are 5 I'd look at: [link] Heart any you like and I'll set up a tour. If you call or visit one, tell them Peter Allen with Lifestyle Design Realty sent you." (Dec 28 2026, Peter: tell the client how we work, our name on the referral spot.)
- Nudge after a day: "Hey Jamie, any of these catch your eye? [link] Reply STOP to opt out." With no list yet:
  "Hey Jamie, still looking for a place? Say yes and I'll send a few. Reply STOP to opt out."
- Who is this: "It's Peter Allen with Lifestyle Design Realty. I'm a licensed Texas agent and I help with apartments
  and tours. Want me to call you?"
- Are you a bot (UNCHANGED): "I'm an automated assistant for Peter Allen at Lifestyle Design Realty. Peter is a real
  person and reads these. Want him to call you?"
- Call me: "You got it. I'll call you soon." (and Peter is told to call)
- Wants a tour: "Good pick, Jamie. I'll let The Oaks know you're coming through me. On the application, put my name where it asks who referred you. What day and time work for a tour?"
  tour?"
- A complex he takes them to himself: "Jamie, I'll take you through The Oaks myself. Which works: Wednesday at 9 AM
  or Saturday at 11 AM?"
- Tour set: "You're set: The Oaks, Saturday at 10 AM. Bring a photo ID. Text me if anything changes."
- Day after the tour: "Hey Jamie, how did The Oaks go? If you liked it I can help with the application. If not I'll
  send a few more."
- Something it does not understand: "Good question. Let me check and I'll text you back." (and Peter is told)
- STOP (unchanged): "You're unsubscribed from Lifestyle Design Realty apartment texts. No more messages will be
  sent. Reply START to get them again."

A point for Peter, not a lawyer's view: these read as him, and they are sent by a program. The form's consent line
says "including automated texts", and the robot says it is automated when asked. Worth showing this list to the
brokerage's attorney along with the texting-law question below.

## Things for Peter to decide (the build does not wait on these)

- **"Are you a bot?"** He said: say it is his assistant if asked. The robot says "this is Peter's assistant"
  when asked who it is. When someone asks straight out whether it is a bot or a real person, it answers "I'm
  an automated assistant for Peter Allen ... Peter is a real person and reads these." It does not say it is a
  person. The consent line on the form already says "including automated texts".
- **Approve each text, or let it run?** Safest start: for the first week every draft waits for his tap in the
  Robot tab. After that, routine texts (hello, list, nudge, the stop confirmation) go by themselves and
  anything unusual still waits.
- **Hours and counts**: 9 AM to 8 PM Central, 3 robot-started texts a day, 2 nudges. One number each to change.
- **Texting law is his to check with a lawyer, not Claude's call**: the form's consent line, the STOP handling
  and the hours are built to be careful, but sending marketing texts from a personal cell number has rules
  (federal and Texas). Worth ten minutes with the brokerage's attorney before the first real send.

## What was not checked

Everything above ran against made-up renters in tests and in a test browser. No text was sent or received, no
phone was touched, and the database side of the conversations and of the Mac's door has not run against a real
database. The Mac helper was run only on the build computer against a made-up site, never on Peter's Mac.
