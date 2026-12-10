# Inrange CSV validation request

Draft only. Nothing has been sent. This note contains no shot data, private links or hosted artefacts; it asks for the field contract and a lightweight way to check it against independent evidence. It follows the open questions in [measurement readiness](caddie-measurements.md) and the evidence gates in [methodology](caddie-methodology.md).

## Email (paste-ready)

**Subject:** Shotwise — Inrange CSV field definitions for first-landing analysis

**Body:**

Hello,

We are reading Inrange CSV exports to study where practice shots first land. Our current check is internal algebra only — it compares Carry, From Centre, Target and Prox to Hole with one another, using the same vendor pipeline. That cannot establish the measurement contract, so before we treat any field as a landing coordinate we would be grateful for confirmation of the following. Column names are those in the export header.

1. **Carry Dist. Range (m):** is this the radial (point-to-point) horizontal distance from impact to first landing, or a forward distance projected along the aim line? What is the elevation datum — the real landing point or the bay-height projection?
2. **From Centre (m):** is this the signed cross-track distance of that *same* first-landing point, measured perpendicular to the aim line in ordinary use and perpendicular to the chosen target line when a target is selected? Please confirm the sign convention (left/right), units and ground plane.
3. **Target (m)** and **Prox to Hole (m):** how is each derived — from what datum, to which endpoint, and in which plane? Is Prox to Hole the planar distance from the selected target to the same landing point? How is each rounded in the CSV, and are the stored values rounded or full precision?
4. **Ordinary vs targeted sessions:** what changes between ordinary practice and a selected-target session — the reference line for From Centre, the population of Target and Prox to Hole, and how a row records which mode produced it? Does a positive Target reliably identify targeted mode?
5. **From Centre — range vs premium:** which ball model does the single From Centre column use, range or premium? Is it converted, and is there a separate premium lateral value?
6. **Premium-compatible lateral:** if a premium lateral is not exported directly, can it be reconstructed from the other recorded fields (for example curve, launch direction, target and proximity), and under what assumptions?
7. **Flat carry compatible lateral:** for Flat Carry Dist. Range (and Flat Carry Dist. Premium), is there a corresponding lateral at the same bay-height landing reference? Is From Centre already that lateral, or must it be adjusted for elevation?

If a field cannot be supplied, a clear "not available" is as useful as a value. Please answer against the exact header names above so we can map each answer to a column.

Thank you,

[Name]

## Controlled normal-practice protocol (lightweight)

Purpose: collect comparable full-swing blocks that test the field contract against independent evidence. Keep it close to normal practice — a short, repeatable run sheet, not a laboratory exercise.

- **Setup:** one bay, one marked aim line, constant ball position and tee height. Hold club, ball model and equipment fixed for the whole block; any change starts a new block and date.
- **Blocks:** hit an ordinary block (no target selected) and a targeted block (one fixed target distance) from the same bay and aim. Include deliberate draws and fades so shots land left and right of the reference line; do not change aim to manufacture them.
- **Displays:** record what the screen shows alongside the exported row — Target, Prox to Hole, signed From Centre, Launch Direction, and carry/flat-carry fields. Keep the exported sign; do not normalise or re-derive it.
- **Precision:** export raw CSV at full precision and note the rounding of each field. Never reconstruct coordinates from already-rounded values.
- **Independent evidence:** obtain a second measurement of first landing for a subset (for example a marked landing spot or an independent calibrated reference) giving forward and cross-track coordinates not computed from Carry, From Centre, Target and Prox together. The point is to break the shared-pipeline algebra, not to add more of it.
- **Poor strikes and unknowns:** keep every full swing, including mishits and uncertain contact. Log missed or invalid readings separately with their counts. Do not filter to good strikes or drop rows with missing fields.
- **Consistency:** record venue, bay, aim, target, club, ball model, conditions and any equipment note per shot on a simple run sheet. Same-day files count as one date.
- **Stopping rule:** until the field contract is confirmed and a held-out check against the independent coordinates passes, publish no personal landing frequencies, club comparisons or range-to-course transfer claims. The lab remains fictional evidence only.

Acceptance before any claim: vendor answers mapped to each header, comparable ordinary and targeted blocks on multiple dates, independent first-landing pairs, and a held-out reconciliation that discriminates between range and premium, carry and total, and real and flat carry. Missingness and severe misses stay visible rather than being trimmed.
