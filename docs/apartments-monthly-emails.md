# Monthly email to outside agents: drafts for Peter to approve

Status: DRAFTS. Nothing here has been sent to anyone. Nothing sends until Peter approves the wording, sets up
the automation in Follow Up Boss (steps at the bottom) and turns on "Monthly email to outside agents" at
`/apartments/admin`. Written Dec 24 2026 from his words that day:

- "they have to sign up for the free trial and then it's gonna send them automatic email campaign every month"
- "Yeah, just keeping them subscribed for the tool"
- if they do not subscribe after seven days "it keeps trying to get them to sign up. Why we're better everything
  we offer ... $20 ... super good"

Rules both emails follow: never a pitch to join Lifestyle Design Realty; no other company or product is named;
no claim that cannot be backed up (every feature listed is built and on the site); an unsubscribe link that
works without signing in; the brokerage's mailing address at the bottom. Neither email states what any
community pays: the numbers stay inside the office, where only an agent with a checked license and an open
office sees them.

Things in [square brackets] change each month and are filled in before that month's send.

---

## Email 1: keep subscribed (goes to agents who are paying)

Sent when the site adds the tag `Locator email: keep subscribed` (once a month).

**Subject:** What's new in your locator office this month

Hi %contact_first_name%,

Thanks for being a Lifestyle Design Locators subscriber. Here is what is new this month.

**New this month**
- [One or two lines: what was added or fixed. Example: "Your Leases tab now shows what is ready to invoice, what
  is owed and what is overdue."]

**Worth a look**
- [Community name], [area]: [its current special, in the community's own words]
- [Community name], [area]: [its current special]
- [Community name], [area]: [its current special]

Open your office to see what each one pays and to send them to a client in one list.

**Tip of the month**
[One tip. Example: "Send the guest card before the tour, every time. It takes two taps from the community's row
and it is what protects your commission."]

Open my office: https://lifestyledesignrealty.com/apartments/agents

Questions? Just reply to this email.

Peter Allen
Lifestyle Design Realty

Lifestyle Design Realty, LLC, P.O. Box 26031, Austin, TX 78755
You get this about once a month because you signed up for Lifestyle Design Locators.
Unsubscribe: https://lifestyledesignrealty.com/apartments/unsubscribe

---

## Email 2: win back (goes to agents whose trial ended without subscribing, or who canceled)

Sent when the site adds the tag `Locator email: win back` (the day the trial ends or the subscription is
canceled, then once a month).

**Subject:** Your locator office is still here, %contact_first_name%

Hi %contact_first_name%,

Your Lifestyle Design Locators office is closed right now. Everything you set up is still there, and it opens
again the minute you subscribe. It is $19.99 a month and you can cancel any time.

Here is what you get:

- **One list of apartment communities with what they pay.** Send percent, escort percent and bonus, sorted with
  the best pay first, with the day each number was last confirmed.
- **Specials, photos and floor plans** read from each community's own website, with the day they were last
  checked.
- **Send a client a list in a few taps.** Tick the communities, pick the client, send. You see when they open it
  and which ones they love.
- **Guest cards in your brokerage's name.** Two taps from a community's row, so your client is registered to you
  before the tour.
- **Your own lead forms.** Build a form, share its link, and the leads land in your office.
- **Leases and money in one place.** Signed, moved in, invoiced, paid, and what is overdue.
- **Your own Follow Up Boss, connected.** Type two letters of a client's name and they fill in. Nobody else sees
  your clients.

Subscribe: https://lifestyledesignrealty.com/apartments/agents

Not for you right now? No problem. Reply and tell me what was missing. I read every one.

Peter Allen
Lifestyle Design Realty

Lifestyle Design Realty, LLC, P.O. Box 26031, Austin, TX 78755
You get this about once a month because you signed up for Lifestyle Design Locators.
Unsubscribe: https://lifestyledesignrealty.com/apartments/unsubscribe

---

## To check before approving

- The first-name merge field is written here as `%contact_first_name%`. Use whatever the merge-field menu in the
  Follow Up Boss email template editor inserts; do not type it by hand.
- The win-back list says "what they pay". That is true only for an agent with a checked active license; an
  agent whose license could not be confirmed sees the communities and types in their own pay. If that bothers
  you, change the first bullet to "One list of apartment communities, with a place for what each pays you."
- The links point at the live site. The pages exist only after the one deploy.

## How it gets sent (Follow Up Boss cannot repeat an email every month by itself)

Checked Dec 24 2026 against Follow Up Boss's own help pages (Action Plans Overview, Automations Overview):

- An action plan is a fixed list of steps with a wait between them. It ends. There is no "repeat" and no step
  that starts another plan.
- An automation can start an action plan when a tag is added to a contact, and can be set to run more than
  once per contact. A plan step can remove a tag.
- Follow Up Boss puts its own unsubscribe link at the bottom of every action plan email. Someone who uses it is
  tagged "unsubscribed" there and gets no more of those emails. The site reads that tag and stops for good on
  its side too.
- Their help page also says an automation is NOT started by a tag that arrives with a brand-new contact, or by
  tags added in bulk. So the site makes the contact first and adds each tag in a separate step, one person at a
  time.

So the monthly beat comes from the site, and Follow Up Boss does the sending from Peter's work email:

1. The site keeps one contact per sign-up in Follow Up Boss with one tag that says where they stand:
   `Locator signed up`, `Locator trial`, `Locator subscriber`, `Locator ended` or `Locator unsubscribed`.
2. Once a month (and the day someone's trial ends or they cancel) the site adds a second tag:
   `Locator email: keep subscribed` for a paying agent, `Locator email: win back` for an ended one. Never for
   someone who unsubscribed.
3. Follow Up Boss sees the tag, sends that email, and takes the tag off. Next month the site adds it again.

### What Peter sets up in Follow Up Boss, once (about 10 minutes)

1. Two email templates: paste Email 1 and Email 2 from above.
2. Two action plans, each with two steps:
   - "Locator keep subscribed": step 1 send the Email 1 template (run after 0 days); step 2 remove the tag
     `Locator email: keep subscribed`.
   - "Locator win back": step 1 send the Email 2 template; step 2 remove the tag `Locator email: win back`.
3. Two automations, each with "run more than once" turned ON:
   - Trigger: tag added `Locator email: keep subscribed`. Action: start the action plan "Locator keep subscribed".
   - Trigger: tag added `Locator email: win back`. Action: start the action plan "Locator win back".
4. On the site, `/apartments/admin`, "Monthly email to outside agents": Turn it on.
5. Each month before the 1st, edit the Email 1 template with that month's "New this month", three communities
   and tip. (Claude can draft these three parts each month for his OK.)

### Not verified (needs the real Follow Up Boss, after the deploy)

- That a tag added through the site's connection starts an automation the way a tag added by hand does. Test
  with one made-up contact that uses Peter's own email before turning it on for everyone.
- That sending the whole tag list on an update replaces the contact's tags (the code keeps every tag that is not
  ours and sends the full list). Check that test contact's other tags are untouched.
- Follow Up Boss's help says at most 4 action plan emails can be sent a day; it does not say whether that is
  per contact or per account. If it is per account, the site's pace (five people every half hour, office hours)
  is still too fast once there are many subscribers, and a monthly batch email to a smart list filtered on the
  `Locator subscriber` / `Locator ended` tags is the fallback: one manual send a month per track.
- Who a new contact made this way is assigned to in Follow Up Boss, and whether making it sets off any of his
  existing lead alerts or action plans. The contact is made as a plain person (not a new-lead event) for that
  reason.
