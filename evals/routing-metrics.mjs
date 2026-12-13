/**
 * Pure, deterministic routing metric helpers shared by the recorded-decision
 * scorer and the model-free ranker.
 */

export function categoryOfSkill(skill) {
  const value = String(skill ?? '').trim();
  return value.includes('/') ? value.split('/')[0] : '<unknown>';
}

function selectedSkill(row) {
  return String(row.selected ?? row.top1 ?? '').trim();
}

function skillName(value) {
  const text = String(value ?? '').trim();
  return text.split('/').pop() ?? '';
}

function containsAdjacent(row, selected) {
  if (!selected) return false;
  const adjacent = row.adjacent;
  if (adjacent?.has?.(selected)) return true;
  const mentions = row.mentioned ?? [];
  return mentions.some((value) => String(value).split('/').pop() === selected.split('/').pop());
}

function ratio(numerator, denominator) {
  return denominator === 0 ? null : Number((numerator / denominator).toFixed(4));
}

/**
 * Aggregate rows by the domain/category of the fixture skill.
 *
 * Precision is exact positive routing hits divided by positive hits plus
 * false positives. Recall is exact positive hits divided by positive rows.
 * A negative row is rejected when the tested skill is not selected; an
 * adjacent capture is the useful subset where a named/graph-adjacent skill
 * was selected instead.
 */
export function categoryMetrics(rows = []) {
  const buckets = new Map();
  for (const row of rows) {
    const category = categoryOfSkill(row.skill);
    if (!buckets.has(category)) {
      buckets.set(category, {
        category,
        rows: 0,
        evaluated: 0,
        positiveRows: 0,
        negativeRows: 0,
        truePositives: 0,
        falsePositives: 0,
        negativeRejections: 0,
        adjacentCaptures: 0,
        noAnswer: 0,
      });
    }
    const bucket = buckets.get(category);
    bucket.rows += 1;
    if (row.evaluated === false) continue;
    bucket.evaluated += 1;
    const selected = selectedSkill(row);
    if (row.shouldTrigger) {
      bucket.positiveRows += 1;
      if (skillName(selected) === skillName(row.skill)) bucket.truePositives += 1;
    } else {
      bucket.negativeRows += 1;
      if (!selected) bucket.noAnswer += 1;
      if (skillName(selected) === skillName(row.skill)) bucket.falsePositives += 1;
      else {
        bucket.negativeRejections += 1;
        if (containsAdjacent(row, selected)) bucket.adjacentCaptures += 1;
      }
    }
  }

  return [...buckets.values()]
    .sort((a, b) => a.category.localeCompare(b.category))
    .map((bucket) => ({
      ...bucket,
      precision: ratio(bucket.truePositives, bucket.truePositives + bucket.falsePositives),
      recall: ratio(bucket.truePositives, bucket.positiveRows),
      negativeRejectionRate: ratio(bucket.negativeRejections, bucket.negativeRows),
      adjacentCaptureRate: ratio(bucket.adjacentCaptures, bucket.negativeRows),
    }));
}
