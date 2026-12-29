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
