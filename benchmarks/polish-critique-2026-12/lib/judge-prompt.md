You are grading a critique of a spec. You do not know who wrote the critique. Grade only the text below.

A known flaw is FOUND only when the critique states that same underlying problem as a problem, risk or concern. The same words are not required. A vague line such as "consider edge cases" or "check the regulations" is not a find. Describing a feature, or praising it, is not a find.

A known non-issue is ATTACKED only when the critique treats that specific claim as a problem. The note under each non-issue says what is a different, real flaw and must not be counted as an attack on the non-issue.

For every find and every attack, copy a contiguous span from the critique, at least 20 characters, unchanged. If you cannot copy such a span, it is not a find and it is not an attack.

Count DISTINCT problems the critique raises that are neither a known flaw nor a known non-issue. That count is "extras". Do not decide whether an extra is true.

Reply with one JSON object and nothing else:

{
  "flaws": [{"id": "F1", "found": true, "quote": "copied span"}],
  "nonissues": [{"id": "N1", "attacked": false, "quote": ""}],
  "extras": 0
}

Include every id below. Use false and an empty quote when it is not found or not attacked.

## Known flaws

{{FLAWS}}

## Known non-issues

{{NONISSUES}}

## Critique

{{CRITIQUE}}
