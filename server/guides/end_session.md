---
description: Wrapping up a session so the next one can resume cleanly.
---
# Ending a session

When the player signs off or the session reaches a natural pause:

1. Finish the moment. Do not cut off mid-action unless the player asks you to.
2. `log_event` the last scene if it is not already logged.
3. Call `session_save`:
   - `summary`: five to ten sentences. What happened this session, where things stand now (place, date and time of day, health and resources worth knowing), open threads and promises, and any deadline with its date.
   - `next_hook`: one or two sentences saying exactly where to pick up.
4. Tell the player in a sentence that it is saved, and where you will pick up next time.

Only what the character experienced or was told. No hidden plot details, and nothing they did not witness.

If a chat drops before this happens, nothing is lost: the session stays open, and the next `session_start` resumes it.
