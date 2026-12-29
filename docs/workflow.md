# Rally and the evening badminton queue

**Team:** Atharva Kanojia · Jaydeep Uday Gunji · Tutika Sandeep

## 1. Which workflow, and who uses it?

One campus sports desk releases fixed recreational badminton slots. One captain books for a group. Another captain can wait for that same time. The desk checks who turned up and can explain an exception at the next shift.

Consider a fictional case. A lab overruns. A doubles captain cannot make the evening game. Another pair is still at the hostel, wondering whether to walk over. The useful outcome is a replacement group checking in while there is still time to play.

Peak access is a real concern. A student interviewed by [Ashoka’s independent newspaper](https://www.the-edict.in/post/fit-for-pleasure-casual-sports-on-campus) described less badminton practice time when evening demand rose. In a [Manipal discussion](https://www.reddit.com/r/manipal/comments/1w3zoaq), a newcomer described uncertainty about finding a group and using slots. [IIT Indore’s rules](https://people.iiti.ac.in/~sports/badminton/badminton_rules.php) illustrate how first-come access, ID checks and priority for team practice can coexist.

These examples come from different institutions. Our campus, accounts and sessions are fictional. We have no local estimate for how often courts go unused.

## 2. Where does the current process fail?

In the pilot scenario, a timetable photo goes to WhatsApp, a Form collects requests, and a volunteer shares a spreadsheet screenshot. Even with a response limit, [Google Forms can accept simultaneous submissions](https://support.google.com/docs/answer/139706?hl=en). Two groups may both have receipts. A cancellation in a private message leaves the screenshot intact. The next shift sees neither a reliable expiry time nor the reason for a reassignment.

Friends can keep organising on WhatsApp. Share one live link for the court. Only one captain per group needs to sign in. A claim has a confirmation deadline, a waiting captain gets a turn when a place opens, and the desk checks arrivals against the roster. No exchange of phone numbers is needed.

[IIT Delhi’s SportsHub](https://sportshub.iitd.ac.in/) already offers campus facility bookings. [Playo](https://blog.playo.co/playo-user-rating-graph/) supports no-show reports. The reason to try Rally is a visible, timed transfer of one scarce slot to the next eligible player. Start with a single block the desk agrees to honour exclusively. Leave other hours available to walk-ins. Without someone on standby, a release may still go unused.

To test the premise, compare a week of desk tallies with matched pilot evenings. Track the fraction of vacated slots that get a replacement check-in, competing claims per 100 staffed slots and minutes to a confirmed replacement. Count closures separately.

## 3. How does Rally implement the handoff?

A captain opens a public session link and signs in to request a 45-second hold. A second captain can join standby. Cancellation, timeout or a missed check-in offers the same court to the first eligible waiting captain. A volunteer verifies arrivals at the desk. Every desk decision carries a reason.

The React PWA calls a Node API. A PostgreSQL transaction locks the slot, checks the requested state change and writes the decision, receipt, inbox entry and audit history together. A partial unique index limits each slot to one holder. Range exclusions reject overlapping court inventory and player commitments. A scheduled job revisits missed deadlines. A confirmation alone does not count as a recovered game. The desk must check in the replacement.

See the [project README](../README.md) for the diagram, setup, database safeguards, reproducible tests, credits and known limits.
