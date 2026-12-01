# Product conventions

The defaults for the details a brief leaves out. An agent applies them when it writes specs and
code, without asking the user. A case they do not cover is decided the way the nearest existing
feature does it and logged in the change's `decisions.md`; a choice that will repeat is added here
in the same change. A brief that says otherwise wins.

## Lists

- Sorted by id unless time is the point (a timeline: newest first).
- An empty list says so.

## Times

- The API sends times as ISO 8601 in UTC; the web app shows them in the viewer's local time.
