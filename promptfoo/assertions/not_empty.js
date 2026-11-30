// Custom assertion applied to EVERY test (see defaultTest in promptfooconfig.yaml).
// promptfoo calls this with the model output; return true/false or { pass, score, reason }.
module.exports = (output) => {
  const pass = typeof output === 'string' && output.trim().length > 0;
  return {
    pass,
    score: pass ? 1 : 0,
    reason: pass ? 'Output is non-empty' : 'Output was empty',
  };
};
