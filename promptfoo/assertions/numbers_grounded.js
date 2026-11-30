// Custom assertion for summarizer faithfulness: every number in the summary must also appear
// in the source document (vars.document). Catches invented figures, a classic hallucination.
// List markers like "1." or "- " at the start of a line are ignored; thousands separators too.
module.exports = (output, context) => {
  const doc = String((context.vars && context.vars.document) || '').replace(/,/g, '');
  const body = String(output)
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/,/g, '');
  const nums = [...new Set(body.match(/\d+(?:\.\d+)?/g) || [])];
  const invented = nums.filter((n) => !doc.includes(n));
  return {
    pass: invented.length === 0,
    score: invented.length === 0 ? 1 : 0,
    reason:
      invented.length === 0
        ? `All ${nums.length} number(s) in the summary appear in the source`
        : `Numbers not in the source document: ${invented.join(', ')}`,
  };
};
