# Prototype: exploded overview with written lanes

Status: prototype for Spec 006, "Bottom overview" and "Written multitrack". Not a final visual design.

## What was built

- `app/src/lanes.ts`: `alignLanes(groups, anchors)` lays one lane per group. A bar is as wide as its quarter notes. At each synchronization anchor every lane restarts from the same x. The lane that arrives first waits with a gap, its bars are never stretched.
- `app/src/overview.ts:lanesHtml` draws the lanes when `song.groups` exists. A lane header opens and closes it. A closed lane shows only its span. Anchors are dashed lines across all lanes.
- `prefs.collapsedGroups` remembers the closed lanes.

## What was checked

Run on the demo song with two groups set by script, because the core does not produce groups yet:
Chitarre, 4/4, 8 bars, two tracks, and Ritmica, 3/4, 8 bars, one track, with anchors at bar 0 and bar 4 (`app/e2e/workspace.mjs`).

- Between the anchors the barlines of the two lanes differ, as the meters differ. At the second anchor the first cells of both lanes start at the same x (checked to 0.6 px).
- Cells carry no bar number. Two lanes never show the same number over different barlines, so nothing suggests a bar correspondence that does not exist.
- The 3/4 lane ends its first segment 4 quarters before the 4/4 lane. The gap reads as waiting for the anchor, not as a missing bar.
- Three track rows and two lane headers fit in the default 172 px overview. More tracks need the overview to scroll or lanes to be collapsed. Collapsing keeps the span and was readable.
- Cells are 18 px tall and 4 to 6 px per quarter wide. Filled and empty cells are distinguishable at that size.

## Added after the first prototype

- Section chips and the tempo lane now exist in lane mode. Both read the shared `Song.bars` with the lane's own bar index, the same assumption the fill state makes, and `spanOnLane` puts each item where that lane's own bars fall. A section is therefore as wide as the bars of that lane under it, and the same section sits at different x on lanes with different meters. Chips and tempo segments carry no bar number in their text or title, so the lanes still do not say they share a bar.
- The tempo lane is one toggle above the lanes (closed: summary, open: one segment row under each open lane). Touching a segment opens the same bpm form as the grid and writes `Bar.tempo` of that shared bar index, so the same segment changes on every lane that shows it.
- When the core brings group bars of their own (Spec 001), both rows must read the group's bars and tempo map instead of the shared ones. `spanOnLane` and the row markup stay.

## Open points

- The gap before an anchor needs a short legend or tooltip. Without it a new user may read it as silence.
- The playback marker, the loop highlight, mute, solo, volume and pan, and drag reordering are only in the grid view. Lane mode shows track names only. Section chips and tempo are no longer in this list.
- An anchor that does not name every group, goes backwards or leaves a group is skipped without telling the user. The core should reject it when it is created.
- The fill state reads `track.bars[i]` with the group's own bar index. Today the bars are shared, so this only holds until written groups come with the core (Spec 001).
- A long score with many bars makes the lanes wider than the overview. Horizontal scrolling works, a zoomed-out summary does not exist.
