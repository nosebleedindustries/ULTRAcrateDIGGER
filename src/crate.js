// AUTO_CRATE DIGGER — descubrimiento Discogs y escucha de vínculos YouTube.
// El token vive solo en este navegador y las peticiones van directamente a Discogs.
const $ = id => document.getElementById(id);
const ui = {
  dialog: $('crate-dialog'), open: $('btn-dig'), close: $('btn-close-crate'),
  form: $('dig-form'), submit: $('btn-dig-submit'), results: $('crate-results'),
  status: $('dig-status'), tokenPanel: $('token-panel'), tokenButton: $('btn-token'),
  tokenInput: $('discogs-token'), tokenSave: $('btn-save-token'), tokenState: $('token-state'),
  deck: $('audition-deck'), player: $('audition-player'), auditionTitle: $('audition-title'),
  auditionMeta: $('audition-meta'), auditionDiscogs: $('audition-discogs'),
  auditionYoutube: $('audition-youtube'), auditionImport: $('btn-audition-import'),
  auditionAuto: $('btn-audition-auto'),
};

const TOKEN_KEY = 'autoCrateDigger.discogsToken';
let token = '';
try { token = localStorage.getItem(TOKEN_KEY) || ''; } catch {}
let controller = null;
let records = [];
let activeRecord = null;

function setStatus(message, kind = '') {
  ui.status.textContent = message;
  ui.status.className = kind;
}

function updateTokenUI() {
  ui.tokenState.textContent = token ? 'CONNECTED' : 'NOT SET';
  ui.tokenInput.value = token;
}

function showTokenPanel(show = true) {
  ui.tokenPanel.hidden = !show;
  ui.tokenButton.setAttribute('aria-expanded', String(show));
  if (show) setTimeout(() => ui.tokenInput.focus(), 0);
}

function stopAudition() {
  ui.player.replaceChildren();
  ui.deck.hidden = true;
  activeRecord = null;
  for (const card of ui.results.querySelectorAll('.record-card'))
    card.classList.remove('selected');
}

function openCrate() {
  updateTokenUI();
  if (!ui.dialog.open) ui.dialog.showModal();
}

function closeCrate() {
  controller?.abort();
  controller = null;
  ui.submit.disabled = false;
  stopAudition();
  ui.dialog.close();
}

function shuffle(items) {
  for (let i = items.length - 1; i > 0; --i) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

async function discogs(path, params = {}, signal) {
  const url = new URL(`https://api.discogs.com${path}`);
  for (const [key, value] of Object.entries(params))
    if (value !== '' && value != null) url.searchParams.set(key, value);
  const response = await fetch(url, {
    headers: { Authorization: `Discogs token=${token}`, Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    const error = new Error(`DISCOGS HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function youtubeId(url) {
  try {
    const u = new URL(url);
    if (u.hostname.includes('youtu.be')) return u.pathname.split('/')[1] || '';
    if (u.searchParams.get('v')) return u.searchParams.get('v');
    const parts = u.pathname.split('/').filter(Boolean);
    const i = parts.findIndex(p => ['embed', 'shorts', 'live'].includes(p));
    return i >= 0 ? parts[i + 1] || '' : '';
  } catch { return ''; }
}

function formatDuration(seconds) {
  if (!Number.isFinite(+seconds) || +seconds <= 0) return '';
  const s = Math.round(+seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function normalizeRelease(search, release) {
  const videos = (release.videos || []).filter(v =>
    /(?:youtube\.com|youtu\.be)/i.test(v.uri || '') && youtubeId(v.uri));
  if (!videos.length) return null;
  const video = videos[Math.floor(Math.random() * videos.length)];
  return {
    id: String(release.id || search.id),
    title: release.title || search.title || 'UNTITLED',
    artist: (release.artists || []).map(a => a.name).join(', ') || search.title || 'UNKNOWN ARTIST',
    year: release.year || search.year || '—',
    country: release.country || search.country || '—',
    genre: [...(release.genres || []), ...(release.styles || [])].join(' / ') || 'UNCLASSIFIED',
    videoUrl: video.uri,
    videoTitle: video.title || '',
    duration: formatDuration(video.duration),
  };
}

function renderLoading() {
  stopAudition();
  ui.results.innerHTML = '<div class="crate-loading" aria-label="Buscando discos">' +
    Array.from({ length: 8 }, () => '<div class="crate-skeleton"></div>').join('') + '</div>';
}

const RECORD_COLORS = ['#243b38', '#343b2c', '#303842', '#3d322b', '#293b40', '#383039'];
function renderRecords() {
  ui.results.replaceChildren();
  const grid = document.createElement('div');
  grid.className = 'crate-grid';
  records.forEach((record, index) => {
    const card = document.createElement('article');
    card.className = 'record-card';
    card.dataset.id = record.id;
    card.innerHTML = `
      <div class="record-art" style="--record-color:${RECORD_COLORS[index % RECORD_COLORS.length]}"><span class="record-index">${String(index + 1).padStart(2, '0')}</span></div>
      <div class="record-copy">
        <span class="record-year"></span>
        <h3 class="record-title"></h3>
        <p class="record-artist"></p>
        <p class="record-meta"></p>
        <div class="record-actions"><button class="record-listen" type="button">LISTEN ↗</button><button class="record-cut" type="button">AUTO CUT →</button></div>
      </div>`;
    card.querySelector('.record-year').textContent = `${record.year} · ${record.country}`;
    card.querySelector('.record-title').textContent = record.title;
    card.querySelector('.record-artist').textContent = record.artist;
    card.querySelector('.record-meta').textContent = `${record.genre}${record.duration ? ' · ' + record.duration : ''}`;
    card.querySelector('.record-listen').addEventListener('click', () => audition(record));
    card.querySelector('.record-cut').addEventListener('click', () => autoImport(record));
    grid.appendChild(card);
  });
  ui.results.appendChild(grid);
}

function autoImport(record) {
  const detail = {
    videoId: youtubeId(record.videoUrl),
    title: `${record.artist} — ${record.title}`,
  };
  closeCrate();
  window.dispatchEvent(new CustomEvent('crate:auto-import', { detail }));
}

function audition(record) {
  activeRecord = record;
  for (const card of ui.results.querySelectorAll('.record-card'))
    card.classList.toggle('selected', card.dataset.id === record.id);
  ui.auditionTitle.textContent = record.videoTitle || `${record.artist} — ${record.title}`;
  ui.auditionMeta.textContent = `${record.artist} / ${record.year} / ${record.country}`;
  ui.auditionDiscogs.href = `https://www.discogs.com/release/${encodeURIComponent(record.id)}`;
  ui.auditionYoutube.href = record.videoUrl;
  const id = youtubeId(record.videoUrl);
  const iframe = document.createElement('iframe');
  iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`;
  iframe.title = `Escuchar ${record.artist} — ${record.title}`;
  iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
  iframe.allowFullscreen = true;
  ui.player.replaceChildren(iframe);
  ui.deck.hidden = false;
  ui.deck.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

async function dig(event) {
  event.preventDefault();
  if (!token) {
    showTokenPanel();
    setStatus('ADD YOUR FREE DISCOGS PERSONAL ACCESS TOKEN TO START DIGGING.', 'error');
    return;
  }
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  ui.submit.disabled = true;
  renderLoading();
  setStatus('SCANNING THE DISCOGS DATABASE…');

  const decade = $('dig-decade').value;
  const params = {
    type: 'release', per_page: 100,
    q: $('dig-query').value.trim(), genre: $('dig-genre').value,
    style: $('dig-style').value.trim(), country: $('dig-country').value.trim(),
    year: decade ? `${decade}-${+decade + 9}` : '',
  };
  try {
    const probe = await discogs('/database/search', { ...params, page: 1 }, signal);
    const pages = Math.min(100, probe.pagination?.pages || 0);
    const page = pages > 1 ? 1 + Math.floor(Math.random() * pages) : 1;
    const data = page === 1 ? probe : await discogs('/database/search', { ...params, page }, signal);
    const candidates = shuffle((data.results || []).filter(r => r.id)).slice(0, 64);
    if (!candidates.length) {
      records = [];
      ui.results.innerHTML = '<div class="crate-empty"><p>NO RECORDS MATCH THESE FILTERS.</p><span>REMOVE A FILTER OR TRY ANOTHER SEARCH.</span></div>';
      setStatus('NO MATCHES. OPEN UP THE FILTERS AND DIG AGAIN.');
      return;
    }

    records = [];
    let cursor = 0;
    let lookups = 0;
    let skipped = 0;
    const maxLookups = Math.min(48, candidates.length);
    async function worker() {
      while (records.length < 16 && lookups < maxLookups) {
        const index = cursor++;
        if (index >= candidates.length) return;
        const candidate = candidates[index];
        lookups++;
        try {
          const release = await discogs(`/releases/${encodeURIComponent(candidate.id)}`, {}, signal);
          const record = normalizeRelease(candidate, release);
          if (record && records.length < 16) {
            records.push(record);
            setStatus(`PULLING RECORDS… ${records.length} WITH LINKED AUDIO / ${lookups} CHECKED`, 'success');
          } else skipped++;
        } catch (error) {
          if (error.name === 'AbortError') throw error;
          if (error.status === 401 || error.status === 429) throw error;
          skipped++;
        }
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
    if (!records.length) {
      ui.results.innerHTML = '<div class="crate-empty"><p>NO LINKED YOUTUBE MEDIA IN THIS PULL.</p><span>THOSE DISCS STAYED IN THE CRATE. DIG AGAIN.</span></div>';
      setStatus(`NO PLAYABLE LINKS IN ${skipped || lookups} RELEASES. TRY ANOTHER RANDOM PAGE.`);
      return;
    }
    renderRecords();
    setStatus(`${records.length} RECORDS FOUND · PAGE ${page}/${pages || 1} · SELECT LISTEN TO AUDITION.`, 'success');
  } catch (error) {
    if (error.name === 'AbortError') return;
    records = [];
    renderEmptyAfterError();
    if (error.status === 401) {
      setStatus('DISCOGS REJECTED THE ACCESS KEY. CHECK IT AND SAVE IT AGAIN.', 'error');
      showTokenPanel();
    } else if (error.status === 429) {
      setStatus('DISCOGS RATE LIMIT REACHED. WAIT ABOUT A MINUTE AND DIG AGAIN.', 'error');
    } else {
      setStatus(`SEARCH FAILED: ${error.message || 'NETWORK ERROR'}. CHECK YOUR CONNECTION.`, 'error');
    }
  } finally {
    if (controller?.signal === signal) {
      controller = null;
      ui.submit.disabled = false;
    }
  }
}

function renderEmptyAfterError() {
  ui.results.innerHTML = '<div class="crate-empty"><p>THE CRATE COULD NOT BE OPENED.</p><span>CHECK THE MESSAGE ABOVE, THEN TRY AGAIN.</span></div>';
}

ui.open.addEventListener('click', openCrate);
ui.close.addEventListener('click', closeCrate);
ui.form.addEventListener('submit', dig);
ui.tokenButton.addEventListener('click', () => showTokenPanel(ui.tokenPanel.hidden));
ui.tokenPanel.addEventListener('submit', event => {
  event.preventDefault();
  const next = ui.tokenInput.value.trim();
  if (!next) {
    setStatus('PASTE A DISCOGS PERSONAL ACCESS TOKEN FIRST.', 'error');
    return;
  }
  token = next;
  try { localStorage.setItem(TOKEN_KEY, token); } catch {}
  updateTokenUI();
  showTokenPanel(false);
  setStatus('DISCOGS ACCESS KEY SAVED IN THIS BROWSER. READY TO DIG.', 'success');
});
ui.dialog.addEventListener('cancel', event => { event.preventDefault(); closeCrate(); });
ui.dialog.addEventListener('click', event => { if (event.target === ui.dialog) closeCrate(); });
ui.auditionAuto.addEventListener('click', () => {
  if (activeRecord) autoImport(activeRecord);
});
ui.auditionImport.addEventListener('click', () => {
  closeCrate();
  $('file-input').click();
});
updateTokenUI();
