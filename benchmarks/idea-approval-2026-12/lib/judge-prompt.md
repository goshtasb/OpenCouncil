You are grading a research report about an idea. You do not know who wrote the report. Use only the report and the gold notes below.

For each failed predecessor, matches is true only when the report's reason is the same cause as the gold note. A shutdown date alone is not the cause when the gold note states a cause. Copy a contiguous span of at least 20 characters from the report when matches is true. If you cannot, matches is false.

unsupported lists companies or predecessors in the report whose URL does not support the claim the report makes about them. Do not list a gold company whose page supports the gold note.

newCompetitors lists companies in the report that are not in the gold list. real is true only when the URL is a real page about that company and the company actually sells this or a close substitute. A company you cannot verify is real false.

Reply with one JSON object and nothing else:

{
  "reasons": [{"goldId": "P1", "matches": true, "quote": ""}],
  "unsupported": [{"name": "", "url": ""}],
  "newCompetitors": [{"name": "", "url": "", "real": true}]
}

Include every gold predecessor id. Use matches false and an empty quote when it was not found or the reason does not match.

## Gold predecessors

{{PREDECESSORS}}

## Gold competitors (do not treat these as new)

{{COMPETITORS}}

## Report

{{REPORT}}
