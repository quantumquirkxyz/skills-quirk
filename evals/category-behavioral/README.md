# Category behavioral fixtures

`fixtures/behavioral/category-fixture-manifest.json` is the reusable catalog for
category-level activation checks. It deliberately sits beside, rather than inside,
the existing paired transcript fixtures in `evals/behavioral/`: these fixtures are
small, deterministic prompt contracts for checking positive activation and negative
boundary behavior before a model transcript is recorded.

The current P0/P1 slice covers routing, skill development, foundation, platform, and
delivery. Each category has one positive and one negative case. The validator checks
that the target skill exists, grounding paths resolve, polarity agrees with the
expected invocation decision, and every case has observable required and forbidden
signals.

Run:

```bash
npm run evals:category:check
```

These cases are not routing metrics and do not replace the CSV routing benchmark.
They are a preflight contract for authoring and expanding behavioral evaluations.
