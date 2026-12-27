// config.js — the only file that needs editing to turn on GitHub sign-in.
//
// Sign-in needs a device-flow relay because github.com's OAuth endpoints send no
// CORS headers, so a static page cannot call them directly. Set both constants
// to the values from that relay. Leave them empty and the leaderboard still
// reads and ranks scores; it just says sign-in is unavailable.
export const GITHUB_CLIENT_ID = '';
export const DEVICE_PROXY = '';

// Where score entries live: one issue per entry, label "score".
export const SCORES_REPO = { owner: 'Bilalmesk', repo: 'sandouq-scores' };

// Optional: a token pasted by the player, kept in this browser only.
export const TOKEN_KEY = 'sandouq.token';
