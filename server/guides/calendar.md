---
description: Designing a campaign's own calendar and setting it, so dates replace day numbers.
---
# Setting up the calendar

Campaign day numbers (Day 11) stay as the underlying clock, but you and the player should talk in dates, seasons and the moon. Set the calendar once, early.

- **New campaign:** after the premise, before the first scene.
- **Existing campaign** (`session_start` says there is no calendar): do it at the start of the session. Propose one in a sentence or two and carry on; do not turn it into a questionnaire.

## 1. Gather what is already true

Use `search_canon` and the recent events for the current day, the season (frost, harvest, snow, spring mud), any feast days, moon phases and deadlines. The calendar has to fit all of it.

## 2. Design it to suit the world

- **Months:** typically 8 to 13, with names drawn from the setting (its work, weather, myths). Lengths of 28 to 32 days are easy to follow; they may vary a little. Give each a `season`.
- **Weekdays:** 5 to 10 names.
- **Era:** a short phrase after the year, named for something in your world (a founding, a people, an event).
- **Moon:** a name and a cycle of about 28 to 30 days.

Avoid the first names that come to mind, and check `search_canon` so none clash with places or people already in play.

## 3. Anchor it to the campaign day

The anchor says which date the current campaign day is. Choose a month whose `season` matches the story so far, a weekday, and a year. Set the moon so a new (dark) moon falls on the campaign day the story already names, such as "the dark of the moon, about Day 15" (`new_moon_day: 15`).

Then call `set_calendar`. This shows the shape only: invent every name yourself, from this world, and do not reuse any name that appears on this page.

```json
{
  "months": [
    { "name": "<first month>", "days": 30, "season": "<season>" },
    { "name": "<second month>", "days": 30, "season": "<season>" },
    { "name": "<third month>", "days": 30, "season": "<season>" }
  ],
  "weekdays": ["<day 1>", "<day 2>", "<day 3>", "<day 4>", "<day 5>"],
  "era": "<era phrase>",
  "anchor": { "day": 11, "year": 312, "month": "<one of the months>", "date": 14, "weekday": "<one of the weekdays>" },
  "moon": { "name": "<moon name>", "cycle_days": 29, "new_moon_day": 15 }
}
```

If the tool rejects it, the error says exactly what to fix.

## 4. Tell the player

One or two sentences: today's date, the season, and any deadline translated into the calendar ("the dark moon falls on the <date> of <month>"). Offer to change names if they dislike them. The calendar is public.

## 5. Use it

- Speak in dates, seasons and moon phases. Say "three nights before the dark moon", not "Day 12".
- Move time with `advance_time`, not by stating a day in `log_event`; it returns the new date and flags deadlines.
- `session_start` shows today's date, and `get_clocks` shows deadlines as dates.
