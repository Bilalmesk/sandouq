// config.js — where the shared board reads from.
//
// Scores are read from a public repo through the public API: no credentials, no
// sign-in, nothing to paste. A player is this browser, and nothing on the page
// ever asks for a token, a password or an account.
export const SCORES_REPO = { owner: 'Bilalmesk', repo: 'sandouq-scores' };
