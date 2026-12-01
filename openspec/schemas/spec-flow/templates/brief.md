# Brief: <!-- change name -->

Kind: <!-- CRUD or flow -->

## Product

Goal: <!-- one sentence: what the user gets and why -->

Behaviour:
- <!-- at most 8 lines, one per thing the user will be able to do or see -->

Not doing:
- <!-- what stays out of this change -->

## Database

<!-- `Database: no change`, or every new or changed model in full, without indexes: -->
```prisma
```
Migration: <!-- what happens to the rows that exist, and what is lost; "new tables only" -->

## Data flow

<!-- `Data flow: CRUD only`, or: -->
### <!-- Who does what to what, as a plain sentence -->

```mermaid
flowchart LR
  actor["<!-- who starts it -->"] -- "<!-- what it sends -->" --> p(("<!-- verb + object: exactly what happens -->"))
  t1[("<!-- table it reads -->")] -- "<!-- what is read -->" --> p
  p -- "1. <!-- what happens, in plain words (field or row) -->" --> t2[("<!-- table -->")]
  p -- "2. <!-- what happens (field), condition last -->" --> t3[("<!-- table -->")]
```
<!-- "All in one transaction." when it is one -->

States:
```mermaid
stateDiagram-v2
  [*] --> a
  a --> b: <!-- action -->
  b --> [*]
```
Lost: <!-- every deleted row, overwritten value or quantity that arrives nowhere, and why; or "nothing" -->

## Technical

New: <!-- new library, module, endpoint, contract or pattern: what and why; no plumbing -->
Risks: <!-- what could go wrong and how it is handled; omit if none -->
Capabilities: <!-- `capability-path` (new) or (modified), three at most -->

## To confirm

- [ ] <!-- an expensive point the user has not confirmed; empty when the brief is ready for approval -->
