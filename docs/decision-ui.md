# Front Office: a decision-first interface

## Product decision

Open a league to **Today**, regardless of the last research tab visited. An explicit link still opens the specified section. Today answers: “What should I do first, what are the exact moves, and is the data current enough to act?” Lead with lineup or the active rookie draft, then the best qualifying waiver move and trade. Show a real no-action state without padding the queue with low-value moves. Links lead to the supporting analysis without changing anything in Sleeper.

On a phone, favor one readable column, visible section links and short cards. On a desktop, show the same cards side by side and reserve denser tables for research and comparison. Keep the selected team and league obvious in both sports. The daily view does not need league standings, position charts or the player table ahead of the advice; those remain in Roster and League. Keep data warnings visible, and provenance available.

## Next stories, in order

1. **Make the next decision unmistakable.** The first pass surfaces NFL kickoff and projected points when verified, adds NBA timing cues and withholds stale Lock-In calls. For NFL show the eligible slot, exact start/sit pair (or linked plan), kickoff cutoff and late injury/bye flags. For NBA show Lock/Hold/Start, score versus lock threshold, next game and the expiring decision first. Distinguish “no action” from “checking” and “cannot verify.” Advice only.
2. **Make a claim reviewable before dropping anyone.** Show exact add, drop, eligible slot, roster/IR consequences, claim deadline and FAAB only when verified. Explain the gain for this matchup or season separately from what leaves the long-term roster. On desktop, compare candidates; on phone, one expanded claim at a time.
3. **Make a trade understandable before sending it.** Compare named give/get packages, slots after the deal and the proposed partner. Separate the matchup/season impact from next-season and multiseason roster effects and raw market values. Label sources, formats, dates and adjustments. Don't imply model points are KTC points or a forecast of wins. An Out tag suppresses immediate NFL recommendations and the redraft blend; it is not evidence of a season-ending injury or zero dynasty value.
4. **Close the learning loop.** Keep opt-in decision capture and results available separately from the daily queue. Compare evidence against the frozen baseline before changing recommendations. Don't show a win probability delta or confidence that isn't supported.

## Design acceptance

- Open a configured league and identify the highest-priority action (or explicit no-action/data problem) within ten seconds. Reach its detailed explanation in one navigation step.
- Check NFL and NBA at 320px, 390px and desktop, plus keyboard navigation, focus, and touch targets. Decision content and navigation should not require horizontal scrolling; wide comparison tables can scroll in their own region.
- Verify league switching, direct links, Back, offseason/draft, unselected team and stale-data behavior. Verify one real device before calling the mobile work finished.
- Track time to find a recommendation and correct interpretation of the next move separately from subsequent head-to-head W/L; a faster UI is not proof the model wins more.
