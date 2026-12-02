// Custom assertion: the output must mention at least `min` DISTINCT keywords from a list.
// Stronger than `icontains-any`, which passes if a single keyword appears (often by accident).
//
// Usage in a test:
//   - type: javascript
//     value: file://../../assertions/min_keywords.js
//     config:
//       keywords: ["budget", "track", "expenses"]
//       min: 2
module.exports = (output, context) => {
  const { keywords = [], min = 2 } = (context && context.config) || {};
  const text = String(output).toLowerCase();
  const found = keywords.filter((k) => text.includes(String(k).toLowerCase()));
  const pass = found.length >= min;
  return {
    pass,
    score: Math.min(1, found.length / min),
    reason: pass
      ? `Found ${found.length} distinct keywords (need ${min}): ${found.join(', ')}`
      : `Found only ${found.length} of required ${min} distinct keywords (${found.join(', ') || 'none'}) from: ${keywords.join(', ')}`,
  };
};
