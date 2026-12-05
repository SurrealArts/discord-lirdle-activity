import { DiscordSDK } from './vendor/discord-sdk.js';
import { splitYesterdayLine } from './statsFormat.js?v=__VERSION__';
import { getDateNumberForUtcDateString } from './dates.js?v=__VERSION__';

let discordSdk;
let discordUser = null;
let discordAccessToken = null;
let currentHistory = [];
let currentDetailIndex = -1;

/**
 * Remember the OAuth access token and expose it so the game model can send
 * authenticated requests to the API.
 * @param {string|null} token
 */
function setAccessToken(token) {
  discordAccessToken = token;
  window.DISCORD_ACCESS_TOKEN = token;
}

/** Authorization header for backend API calls that require the token. */
function authHeaders() {
  return discordAccessToken ? { Authorization: `Bearer ${discordAccessToken}` } : {};
}

/**
 * Fetch the signed-in player's own word for yesterday.
 * @returns {Promise<{ date: string, word: string | null } | null>} The payload, or null when unavailable
 */
async function fetchYesterdayWord() {
  try {
    const res = await fetch('/api/user/yesterday', { headers: authHeaders() });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.warn('Could not load yesterday word:', err);
    return null;
  }
}

/**
 * Reveal the yesterday line. A player with no word keeps the line hidden.
 * @param {{ word: string | null } | null} data - Payload from the yesterday endpoint
 */
function renderYesterdayWord(data) {
  const line = document.getElementById('yesterdaysWord');
  const value = document.getElementById('theAnswer');
  if (!line || !value || !data || !data.word) return;
  value.textContent = data.word.toUpperCase();
  line.classList.remove('hidden');
}

const DASHBOARD_REQUEST_INTERVAL_MS = 30_000;
let lastDashboardRequestAt = 0;

/**
 * Ask the bot to post (or refresh) this channel's live dashboard. The bot
 * reuses the existing message, so repeated calls are cheap; they are still
 * throttled because a save happens on every guess. Launched outside a channel
 * (app launcher) there is no channelId; the bot then uses the guild's
 * configured dashboard channel.
 * @param {boolean} [force] - skip the throttle (first request of a session)
 */
function requestDashboard(force = false) {
  if (!discordSdk || !discordSdk.guildId) return;

  const now = Date.now();
  if (!force && now - lastDashboardRequestAt < DASHBOARD_REQUEST_INTERVAL_MS) return;
  lastDashboardRequestAt = now;

  fetch('/api/activity-launch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({
      guildId: discordSdk.guildId,
      channelId: discordSdk.channelId || null,
    }),
  })
    .then((res) => {
      if (!res.ok) console.warn(`Dashboard request failed with ${res.status}`);
    })
    .catch(() => {
      // Ignore network errors - bot may not be running
    });
}

/**
 * Authenticate with Discord SDK, with retry logic and cached token support.
 * First tries a cached access token from localStorage. If that fails,
 * initiates the OAuth authorization flow and exchanges the code for a
 * token via the backend /api/token endpoint. Retries up to maxRetries
 * times on failure.
 * @param {string} clientId - Discord application client ID
 * @param {number} [maxRetries=3] - Maximum authentication attempts
 * @returns {Promise<Object>} Authentication result with user info
 */
async function authenticateWithRetry(clientId, maxRetries = 3) {
  let cachedToken = null;
  try {
    cachedToken = localStorage.getItem('discord_access_token');
  } catch {
    // Browser blocked storage, proceed to normal auth
  }

  if (cachedToken) {
    try {
      const authResult = await discordSdk.commands.authenticate({ access_token: cachedToken });
      setAccessToken(cachedToken);
      return authResult;
    } catch {
      console.warn('Cached token was expired or invalid. Fetching a fresh code.');
      setAccessToken(null);
      try {
        localStorage.removeItem('discord_access_token');
      } catch {
        // Browser blocked storage, ignore
      }
    }
  }

  for (let i = 0; i < maxRetries; i++) {
    try {
      const { code } = await discordSdk.commands.authorize({
        client_id: clientId,
        response_type: 'code',
        state: '',
        prompt: 'none',
        scope: ['identify', 'guilds'],
      });

      // The exchange only accepts codes from a browser that holds this
      // session's challenge, so fetch a fresh one for every attempt.
      const challenge = await fetch('/api/token/challenge', { cache: 'no-store' }).then((res) =>
        res.json(),
      );

      const response = await fetch('/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, nonce: challenge.nonce }),
      });

      const data = await response.json();
      if (!data.access_token) {
        throw new Error(
          `Token exchange rejected (HTTP ${response.status}): ${JSON.stringify(data)}`,
        );
      }

      try {
        localStorage.setItem('discord_access_token', data.access_token);
      } catch {
        // Browser blocked storage, ignore
      }

      setAccessToken(data.access_token);
      return await discordSdk.commands.authenticate({ access_token: data.access_token });
    } catch (err) {
      console.warn(`Discord SDK Auth attempt ${i + 1} stumbled:`, err);
      if (i === maxRetries - 1) throw err;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

/**
 * Initialize the Discord SDK, authenticate the user, and restore
 * cloud-saved game state from the backend. Called on page load.
 * Falls back to local state if cloud sync fails.
 */
async function setupDiscord() {
  try {
    const configRes = await fetch('/api/config');
    const { clientId } = await configRes.json();

    discordSdk = new DiscordSDK(clientId);
    await discordSdk.ready();

    await new Promise((resolve) => setTimeout(resolve, 200));

    const authResult = await authenticateWithRetry(clientId);
    discordUser = authResult.user;

    window.DISCORD_USER_ID = discordUser.id;

    requestDashboard(true);

    const today = new Date().toISOString().split('T')[0];
    const syncRes = await fetch(`/api/load-session?userId=${discordUser.id}&date=${today}`, {
      headers: authHeaders(),
    });

    if (syncRes.ok) {
      const syncData = await syncRes.json();
      window.LIRDLE_CLOUD_SAVE = syncData.session;

      if (!syncData.session) {
        try {
          localStorage.removeItem('saveableState');
          console.log('DB is empty for today. Local board wiped.');
        } catch {
          // Ignore browser security blocks
        }
      } else {
        try {
          if (syncData.session && syncData.session.guesses) {
            const guessesStr =
              typeof syncData.session.guesses === 'string'
                ? syncData.session.guesses
                : JSON.stringify(syncData.session.guesses);
            localStorage.setItem('saveableState', guessesStr);
          }
          if (syncData.session && syncData.session.stats) {
            const statsStr =
              typeof syncData.session.stats === 'string'
                ? syncData.session.stats
                : JSON.stringify(syncData.session.stats);
            localStorage.setItem('stats', statsStr);
          }
        } catch {
          console.warn('Browser blocked localStorage, relying purely on Memory Bypass.');
        }
      }
    }
  } catch (err) {
    console.error('Cloud sync failed. Proceeding with local state.', err);
  } finally {
    if (window.startLirdle) window.startLirdle();

    renderYesterdayWord(await fetchYesterdayWord());
    setupMyStatsPanel();
  }
}

/**
 * Save the current game session to the cloud backend.
 * Stores guesses, stats, and outcome for cross-device sync.
 * Called by the game model when the player completes a game
 * or makes progress.
 * @param {string} targetWord - The daily target word
 * @param {Object} fullStateObject - Full game state (guesses, scores, etc.)
 * @param {Object} statsObject - Player stats
 * @param {boolean} won - Whether the player won
 */
window.saveLirdleSession = async function (targetWord, fullStateObject, statsObject, won) {
  if (!discordUser) return;
  const payload = {
    userId: discordUser.id,
    guildId: discordSdk.guildId || null,
    channelId: discordSdk.channelId || null,
    date: new Date().toISOString().split('T')[0],
    targetWord: targetWord,
    guesses: fullStateObject,
    won: won,
    stats: statsObject,
  };
  try {
    const res = await fetch('/api/save-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
    });
    // A fresh or finished board should bring the channel's dashboard up even
    // if the launch request at page load failed.
    if (res.ok) requestDashboard();
  } catch (err) {
    console.error('Failed to save to cloud', err);
  }
};

async function fetchUserStats(userId, sortBy = 'date', order = 'desc') {
  try {
    const res = await fetch(
      `/api/user/history?userId=${userId}&sortBy=${sortBy}&order=${order}&limit=50`,
      { headers: authHeaders() },
    );
    if (res.status === 401) return { unauthorized: true };
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.error('Failed to fetch user stats:', err);
    return null;
  }
}

/**
 * Fetch yesterday's word together with that day's global aggregates.
 * @returns {Promise<{ wordData: { date: string, word: string | null }, dailyStats: { started: number, finished: number, average: number } } | null>} The pair, or null when the word is unavailable
 */
async function fetchYesterdaySection() {
  try {
    const wordRes = await fetch('/api/user/yesterday', { headers: authHeaders() });
    if (wordRes.status === 401) return { unauthorized: true };
    if (!wordRes.ok) return null;
    const wordData = await wordRes.json();
    const dayNumber = getDateNumberForUtcDateString(wordData.date) - 20230218;
    const statsRes = await fetch(`/stats/day${String(dayNumber).padStart(4, '0')}.json`);
    const raw = statsRes.ok ? await statsRes.json() : null;
    // The daily stats file nests its average under finishedDetails; the
    // formatter wants it flat, so read it here instead of losing it to 0.
    const dailyStats = {
      started: raw?.started ?? 0,
      finished: raw?.finished ?? 0,
      average: raw?.finishedDetails?.average ?? 0,
    };
    return { wordData, dailyStats };
  } catch (err) {
    console.warn('Could not load yesterday stats:', err);
    return null;
  }
}

function renderStatsSummary(data) {
  const body = document.getElementById('myStatsBody');
  if (!body) return;

  if (data?.unauthorized) {
    body.innerHTML =
      '<div class="my-stats-loading">Your Discord session expired. Reopen the activity to sign in again.</div>';
    return;
  }

  if (!data || !data.stats) {
    body.innerHTML = '<div class="my-stats-loading">Could not load stats.</div>';
    return;
  }

  const s = data.stats;
  body.innerHTML = [
    '<div class="stat-grid">',
    '<span class="stat-label">Games Played</span>',
    `<span class="stat-value">${s.gamesPlayed}</span>`,
    '<span class="stat-label">Games Won</span>',
    `<span class="stat-value">${s.wins} (${s.gamesPlayed > 0 ? Math.round((s.wins / s.gamesPlayed) * 100) : 0}%)</span>`,
    '<span class="stat-label">Forgot to Finish</span>',
    `<span class="stat-value">${s.gamesForgot}</span>`,
    '<span class="stat-label">Avg Tries (won)</span>',
    `<span class="stat-value">${s.avgTries ? s.avgTries.toFixed(2) : '-'}</span>`,
    '<span class="stat-label">Fewest Tries</span>',
    `<span class="stat-value">${s.fewestTries || '-'}</span>`,
    '<span class="stat-label">Most Tries</span>',
    `<span class="stat-value">${s.mostTries || '-'}</span>`,
    '<span class="stat-label">Avg Tries (quit)</span>',
    `<span class="stat-value">${s.avgTriesBeforeStop ? s.avgTriesBeforeStop.toFixed(2) : '-'}</span>`,
    '<span class="stat-label">Current Streak</span>',
    `<span class="stat-value">${s.currentStreak}</span>`,
    '<span class="stat-label">Best Streak</span>',
    `<span class="stat-value">${s.maxStreak}</span>`,
    '</div>',
  ].join('\n');
}

/**
 * True when a session date is the current UTC day. Sessions are stored by UTC
 * date, so an unfinished game only counts as forgotten once that day is over.
 * @param {string} date - Session date as YYYY-MM-DD
 * @returns {boolean} Whether the date is today
 */
function isCurrentDay(date) {
  return String(date) === new Date().toISOString().slice(0, 10);
}

/**
 * Status label for a session that was not won: still in progress today,
 * otherwise abandoned.
 * @param {string} date - Session date as YYYY-MM-DD
 * @returns {string} 'Ongoing' or 'Unfinished'
 */
function unfinishedLabel(date) {
  return isCurrentDay(date) ? 'Ongoing' : 'Unfinished';
}

function renderStatsHistory(data) {
  const list = document.getElementById('myStatsList');
  if (!list) return;

  currentHistory = data?.sessions ?? [];
  currentDetailIndex = -1;

  list.onclick = (event) => {
    const button = event.target.closest('button.history-entry');
    if (button) openHistoryDetail(button.dataset.date);
  };

  if (currentHistory.length === 0) {
    list.innerHTML = '<div class="my-stats-loading">No games found.</div>';
    return;
  }

  list.innerHTML = currentHistory
    .map((s) => {
      const ongoing = !s.won && isCurrentDay(s.date);
      const resultClass = s.won ? 'won' : ongoing ? 'ongoing' : 'lost';
      const resultText = s.won
        ? `&#x2705; Won in ${s.tries}`
        : ongoing
          ? `&#x23F3; Ongoing (${s.tries} tries)`
          : `&#x274C; Unfinished (${s.tries} tries)`;
      return `<button type="button" class="history-entry" data-date="${escapeHtml(s.date)}">
        <span class="entry-date">${escapeHtml(s.date)}</span>
        <span class="entry-result ${resultClass}">${resultText}</span>
      </button>`;
    })
    .join('');
}

/**
 * Load one past game and show it in the detail panel. Network and payload
 * failures are reported in the panel instead of escaping to the click handler.
 * @param {string} date - The game's UTC date as YYYY-MM-DD
 * @returns {Promise<void>}
 */
async function openHistoryDetail(date) {
  const index = currentHistory.findIndex((s) => s.date === date);
  if (index === -1) return;
  currentDetailIndex = index;
  try {
    const res = await fetch(`/api/user/session?date=${encodeURIComponent(date)}`, {
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error(`Request failed with status ${res.status}`);
    const { session } = await res.json();
    if (!session) throw new Error('Response had no session');
    renderHistoryDetail(session);
  } catch (err) {
    console.warn('Could not load past game:', err);
    renderHistoryDetailError(date);
  }
}

/**
 * Replace the detail panel with a short failure notice.
 * @param {string} date - The game's UTC date as YYYY-MM-DD
 */
function renderHistoryDetailError(date) {
  const detail = document.getElementById('myStatsDetail');
  if (!detail) return;
  detail.innerHTML = `
    <div class="history-detail-head">
      <strong>${escapeHtml(date)}</strong>
      <span>Could not load this game.</span>
    </div>`;
  detail.classList.remove('hidden');
}

/**
 * Escape a value before inserting it into an HTML string.
 * @param {unknown} value - Value to escape
 * @returns {string} HTML-safe text
 */
function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
  );
}

/**
 * Render a read-only board for one past game, with older/newer navigation over
 * the currently rendered history order.
 * @param {{ date: string, won: boolean, tries: number, targetWord: string | null, guesses: object }} session - Past session payload
 */
function renderHistoryDetail(session) {
  const detail = document.getElementById('myStatsDetail');
  if (!detail) return;
  const state = session.guesses || {};
  const guesses = Array.isArray(state.guessWords) ? state.guessWords : [];
  const scores = Array.isArray(state.scores) ? state.scores : [];
  const rows = guesses
    .map((word, i) => {
      const boxes = Array.from(String(word))
        .map((letter, j) => {
          const score = scores[i]?.[j] ?? 0;
          const color = ['grey', 'yellow', 'green'][score] || 'grey';
          return `<span class="history-box filled-box background-${color}">${escapeHtml(letter)}</span>`;
        })
        .join('');
      return `<div class="history-row">${boxes}</div>`;
    })
    .join('');
  const prev = currentDetailIndex > 0;
  const next = currentDetailIndex < currentHistory.length - 1;
  detail.innerHTML = `
    <div class="history-detail-head">
      <strong>${escapeHtml(session.date)}</strong>
      <span>${session.won ? `Won in ${Number(session.tries) || 0}` : `${unfinishedLabel(session.date)} (${Number(session.tries) || 0} tries)`}</span>
    </div>
    <div class="history-detail-word">Word: <strong>${escapeHtml(session.targetWord || '—')}</strong></div>
    <div class="history-grid">${rows || '<span class="my-stats-loading">No guesses recorded.</span>'}</div>
    <div class="history-detail-nav">
      <button type="button" data-step="-1" ${prev ? '' : 'disabled'}>← Older</button>
      <button type="button" data-step="1" ${next ? '' : 'disabled'}>Newer →</button>
    </div>`;
  detail.classList.remove('hidden');
  detail.querySelectorAll('button[data-step]').forEach((button) => {
    button.addEventListener('click', () => {
      const nextIndex = currentDetailIndex + Number(button.dataset.step);
      if (currentHistory[nextIndex]) openHistoryDetail(currentHistory[nextIndex].date);
    });
  });
}

async function refreshMyStats() {
  const sortSelect = document.getElementById('myStatsSort');
  const sortBy = sortSelect ? sortSelect.value : 'date';
  const body = document.getElementById('myStatsBody');
  if (!window.DISCORD_USER_ID) {
    if (body) {
      body.innerHTML =
        '<div class="my-stats-loading">Not signed in to Discord yet. Reopen the activity to load your stats.</div>';
    }
    return;
  }
  if (body && !body.querySelector('.stat-grid')) {
    body.innerHTML = '<div class="my-stats-loading">Loading your stats...</div>';
  }
  const [data, yesterday] = await Promise.all([
    fetchUserStats(window.DISCORD_USER_ID, sortBy),
    fetchYesterdaySection(),
  ]);
  renderStatsSummary(data);
  renderStatsHistory(data);

  const section = document.getElementById('myStatsYesterday');
  if (section) renderMyStatsYesterday(section, yesterday);
}

/**
 * Paint the My Stats yesterday line, keeping the player's word uppercase and
 * green like the hint box's.
 * @param {HTMLElement} section - The yesterday block inside the modal
 * @param {{ wordData: { date: string, word: string | null } | null, dailyStats: { started: number, finished: number, average: number } } | null} yesterday - Yesterday payload
 */
function renderMyStatsYesterday(section, yesterday) {
  if (!yesterday) {
    section.textContent = 'Yesterday’s stats are unavailable.';
    return;
  }
  if (yesterday.unauthorized) {
    section.textContent = 'Not signed in to Discord, so yesterday’s word is unavailable.';
    return;
  }
  const { before, word, after } = splitYesterdayLine(yesterday.wordData, yesterday.dailyStats);
  if (!word) {
    section.textContent = before;
    return;
  }
  const answer = document.createElement('strong');
  answer.className = 'yesterday-answer';
  answer.textContent = word;
  section.replaceChildren(document.createTextNode(before), answer, document.createTextNode(after));
}

function setupMyStatsPanel() {
  const toggleBtn = document.getElementById('myStatsToggle');
  const panel = document.getElementById('myStatsPanel');
  const closeBtn = document.getElementById('closeMyStats');
  const sortSelect = document.getElementById('myStatsSort');
  const refreshBtn = document.getElementById('myStatsRefresh');

  if (!toggleBtn || !panel) return;

  const closePanel = () => {
    panel.classList.remove('show');
    panel.classList.add('hidden');
  };

  toggleBtn.addEventListener('click', async () => {
    const isHidden = panel.classList.contains('hidden');
    if (isHidden) {
      panel.classList.remove('hidden');
      panel.classList.add('show');
      await refreshMyStats();
    } else {
      closePanel();
    }
  });

  if (closeBtn) {
    closeBtn.addEventListener('click', closePanel);
  }

  // The backdrop element has no size of its own, so clicks outside the panel
  // land on the overlay itself.
  panel.addEventListener('click', (e) => {
    if (e.target === panel) closePanel();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panel.classList.contains('show')) closePanel();
  });

  if (sortSelect) {
    sortSelect.addEventListener('change', refreshMyStats);
  }

  if (refreshBtn) {
    refreshBtn.addEventListener('click', refreshMyStats);
  }
}

setupDiscord();
