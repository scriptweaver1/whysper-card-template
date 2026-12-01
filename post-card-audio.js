/* =====================================================================
   post-card-audio.js  (OPTIONAL add-on: the hosted-audio player)

   Adds the player block to a card that already exists: play button, track title, waveform,
   cover art, "Comment on this post..." box and the track list. It does not touch the core file.
   Delete this file (and post-card-audio.css) if you do not want a player.

   USAGE (call it right after createPostCard, only for posts that have audio)
       const card = createPostCard(postData, handlers);
       if (postData.media) addAudioPlayer(card, postData, handlers);

   EXTRA POST DATA
   media: {
     cover: "https://.../cover.jpg",                   // optional square artwork
     tracks: [{ id: "t1", title: "Track name", plays: 28,
                duration: 2145,                        // seconds
                src: "https://.../file.mp3",           // leave out if your app runs its own player
                waveform: [0.2, 0.5, 0.9] }]           // optional peaks 0..1 (~100-200 values)
   }
   (2+ tracks also shows the track list. Posts without "media", such as paid posts, simply never call this.)

   EXTRA HANDLERS (all optional)
     onPlay(track, post)                     a track started playing (use it to count plays server-side)
     onPause(track, post, seconds)           playback paused at this position
     onQueue(track, post)                    "add to queue" icon clicked
     onMediaComment(text, { timestamp, trackId }, post)
                                             returns a Promise; the box clears when it resolves.
                                             No handler = the comment box is not shown.

   OPTIONS: { locale: "en" }

   RUNNING YOUR OWN PLAYER INSTEAD
     Leave out track.src. The buttons then only call onPlay / onPause, and you tell the card what is
     happening with:  card.setPlaybackState({ trackId, isPlaying, progress, currentSeconds })

   One card plays at a time: starting a track pauses whichever other card was playing.
   The whole file is wrapped in a function, so the only name it adds to the page is addAudioPlayer.
   ===================================================================== */
const addAudioPlayer = (() => {

  /* This add-on has its own icons and helpers on purpose, so it does not depend on the core file's internals. */
  const ICONS = {
    play:  '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>',
    pause: '<path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/>',
    queue: '<path d="M4 7h11M4 12h11M4 17h6M18 13v6l4-3z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="currentColor"/>',
    clock: '<circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.8" fill="none"/><path d="M12 7.5V12l3 2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/>'
  };

  /* Shared by every card on the page: a function that pauses whichever card is playing right now. */
  let pauseCurrentlyPlayingCard = null;

  /* Creates an element with an optional CSS class and text (textContent only, so data can never inject HTML). */
  function createElementWithClass(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  function createIcon(iconName) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = ICONS[iconName];
    return svg;
  }

  /* 2145 -> "35:45", 3725 -> "1:02:05" */
  function formatSecondsAsClock(totalSeconds) {
    const seconds = Math.max(0, Math.floor(totalSeconds || 0));
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const minutesText = hours ? String(minutes).padStart(2, '0') : String(minutes);   // pad minutes only when hours are shown
    return (hours ? hours + ':' : '') + minutesText + ':' + String(seconds % 60).padStart(2, '0');
  }

  /* 28 -> "28 plays", 1 -> "1 play", 12400 -> "12.4K plays" */
  function formatPlaysLabel(playCount, locale) {
    const compactCount = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(playCount || 0);
    return `${compactCount} ${playCount === 1 ? 'play' : 'plays'}`;
  }

  /* Draws the waveform bars as an SVG. "peaks" is a list of numbers from 0 (silent) to 1 (loudest).
     Each peak becomes one vertical line centred in a 40-unit-tall box. The viewBox is as wide as the number of
     peaks, so every bar is exactly 1 unit wide, and preserveAspectRatio="none" stretches the drawing to the card's width. */
  function createWaveformSvg(peaks, cssClassName) {
    const svgNamespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNamespace, 'svg');
    svg.setAttribute('viewBox', `0 0 ${peaks.length} 40`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', cssClassName);

    const barsPath = document.createElementNS(svgNamespace, 'path');
    barsPath.setAttribute('d', peaks.map((peak, index) => {
      const barHeight = Math.max(2, Math.min(1, peak) * 36);     // never thinner than 2 units, never taller than 36
      return `M${index + 0.5} ${(40 - barHeight) / 2}v${barHeight}`;   // "move to the top of the bar, draw down"
    }).join(''));
    barsPath.setAttribute('stroke', 'currentColor');             // the colour comes from CSS (dim or bright)
    barsPath.setAttribute('stroke-width', '0.6');
    barsPath.setAttribute('fill', 'none');
    svg.append(barsPath);
    return svg;
  }

  /* =====================================================================
     THE ADD-ON
     ===================================================================== */
  return function addAudioPlayer(cardElement, postData, handlers = {}, options = {}) {
    const locale = options.locale || 'en';
    const tracks = (postData.media && postData.media.tracks) || [];
    if (!tracks.length) return;                                // nothing to play: leave the card as it is

    /* Everything about playback lives in this one object. Functions change it, then call refreshPlayer(). */
    const playback = {
      trackId: tracks[0].id,    // which track the player is showing
      isPlaying: false,
      progress: 0,              // 0 to 1
      currentSeconds: 0
    };

    let audioElement = null;    // this card's own <audio>, created the first time something plays
    let loadedTrackId = null;   // which track is currently loaded into audioElement
    const refs = { trackRows: [] };   // DOM pieces that change while playing

    /* ---------- assemble and insert ---------- */
    const section = createElementWithClass('section', 'post-card-media');
    section.setAttribute('aria-label', 'Audio');
    section.append(buildPlayer());
    if (handlers.onMediaComment) section.append(buildTimestampCommentForm());   // no handler = the box could not do anything
    refs.trackList = buildTrackList();
    section.append(refs.trackList);

    cardElement.querySelector('.post-card-footer').before(section);   // sits between the text and the footer
    refreshPlayer();

    /* Public method for people who run their own player (leave out track.src). */
    cardElement.setPlaybackState = (changes) => {
      Object.assign(playback, changes);
      refreshPlayer();
    };

    /* Chain onto the core's destroy(): stop our audio first, then let the core remove the card. */
    const destroyCardWithoutPlayer = cardElement.destroy;
    cardElement.destroy = () => {
      pauseThisCardsAudio();
      if (pauseCurrentlyPlayingCard === pauseThisCardsAudio) pauseCurrentlyPlayingCard = null;
      destroyCardWithoutPlayer();
    };

    /* ---------- build functions ---------- */

    /* Play button, track title + stats, optional cover art, and the waveform seek bar. */
    function buildPlayer() {
      const hasCover = !!postData.media.cover;
      const player = createElementWithClass('div', 'post-card-player' + (hasCover ? '' : ' without-cover'));

      // Big play/pause button for the selected track.
      refs.playButton = createElementWithClass('button', 'post-card-play-button');
      refs.playButton.type = 'button';
      refs.playButton.addEventListener('click', () => togglePlayOrSeek(getActiveTrack()));

      // Track title and the "28 plays • 35:45" line. Both are filled in by refreshPlayer().
      const textBlock = createElementWithClass('div', 'post-card-player-text');
      refs.titleElement = createElementWithClass('div', 'post-card-player-title');
      refs.statsElement = createElementWithClass('div', 'post-card-player-stats');
      textBlock.append(refs.titleElement, refs.statsElement);

      // The waveform doubles as a seek bar. role="slider" + tabIndex make it work with a keyboard and screen readers.
      refs.waveform = createElementWithClass('div', 'post-card-waveform');
      refs.waveform.tabIndex = 0;
      refs.waveform.setAttribute('role', 'slider');
      refs.waveform.setAttribute('aria-label', 'Seek');
      refs.waveform.setAttribute('aria-valuemin', '0');
      refs.waveform.setAttribute('aria-valuemax', '100');

      // Clicking: work out how far across the click was (0 to 1), jump there and play.
      refs.waveform.addEventListener('click', event => {
        const waveformBox = refs.waveform.getBoundingClientRect();
        const clickedFraction = Math.min(1, Math.max(0, (event.clientX - waveformBox.left) / waveformBox.width));
        togglePlayOrSeek(getActiveTrack(), clickedFraction);
      });
      // Left/Right arrow keys: nudge by 5% WITHOUT starting playback.
      refs.waveform.addEventListener('keydown', event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const step = event.key === 'ArrowRight' ? 0.05 : -0.05;
        const activeTrack = getActiveTrack();
        playback.progress = Math.min(1, Math.max(0, playback.progress + step));
        playback.currentSeconds = playback.progress * (activeTrack.duration || 0);
        if (audioElement && loadedTrackId === activeTrack.id) audioElement.currentTime = playback.progress * getTrackDurationSeconds(activeTrack);
        refreshPlaybackProgress();
      });

      player.append(refs.playButton, textBlock);
      if (hasCover) {
        const coverArt = createElementWithClass('div', 'post-card-cover-art');
        coverArt.style.backgroundImage = `url("${postData.media.cover}")`;
        player.append(coverArt);
      }
      player.append(refs.waveform);
      return player;
    }

    /* "Comment on this post..." with a clock button. When the clock is on, the comment is sent together
       with the current playback position, so it can point at a moment in the audio. */
    function buildTimestampCommentForm() {
      const form = createElementWithClass('form', 'post-card-comment-form');

      // Clock toggle. aria-pressed is both the on/off state and what the CSS uses to highlight it.
      refs.timestampToggle = createElementWithClass('button', 'post-card-comment-timestamp-toggle');
      refs.timestampToggle.type = 'button';
      refs.timestampToggle.setAttribute('aria-pressed', 'false');
      refs.timestampToggle.setAttribute('aria-label', 'Attach the current playback time');
      refs.timestampLabel = createElementWithClass('span');            // shows "0:14" while the toggle is on
      refs.timestampToggle.append(createIcon('clock'), refs.timestampLabel);
      refs.timestampToggle.addEventListener('click', () => {
        const isOn = refs.timestampToggle.getAttribute('aria-pressed') === 'true';
        refs.timestampToggle.setAttribute('aria-pressed', !isOn);
        refreshPlaybackProgress();                                      // updates the "0:14" label immediately
      });

      const input = createElementWithClass('input', 'post-card-comment-input');
      input.type = 'text';
      input.placeholder = 'Comment on this post…';
      input.setAttribute('aria-label', 'Comment on this post');

      // Pressing Enter submits. The box is cleared only after the app's handler succeeds.
      form.addEventListener('submit', async event => {
        event.preventDefault();                                         // do not reload the page
        const commentText = input.value.trim();
        if (!commentText) return;
        const timestampIsOn = refs.timestampToggle.getAttribute('aria-pressed') === 'true';
        try {
          await handlers.onMediaComment(
            commentText,
            { timestamp: timestampIsOn ? Math.floor(playback.currentSeconds) : null, trackId: getActiveTrack().id },
            postData
          );
          input.value = '';
        } catch (error) {
          console.error('Comment failed', error);                       // keep the text so the user can try again
        }
      });

      form.append(refs.timestampToggle, input);
      return form;
    }

    /* The numbered track list: play button, number, title, play count, length and "add to queue".
       Built once (tracks do not change). With fewer than 2 tracks it stays empty. */
    function buildTrackList() {
      const list = createElementWithClass('div', 'post-card-track-list');
      if (tracks.length < 2) return list;

      tracks.forEach((track, index) => {
        const row = createElementWithClass('div', 'post-card-track-row');

        const playButton = createElementWithClass('button', 'post-card-play-button small');
        playButton.type = 'button';
        playButton.addEventListener('click', () => togglePlayOrSeek(track));

        const playsElement = createElementWithClass('span', 'track-stat track-plays-stat');   // text set in refreshPlayer()
        playsElement.textContent = formatPlaysLabel(track.plays, locale);

        const queueButton = createElementWithClass('button', 'post-card-queue-button');
        queueButton.type = 'button';
        queueButton.setAttribute('aria-label', 'Add to queue');
        queueButton.append(createIcon('queue'));
        queueButton.addEventListener('click', () => handlers.onQueue && handlers.onQueue(track, postData));

        row.append(
          playButton,
          createElementWithClass('span', 'track-number', String(index + 1)),
          createElementWithClass('span', 'track-title', track.title),
          playsElement,
          createElementWithClass('span', 'track-stat', formatSecondsAsClock(track.duration)),
          queueButton
        );
        list.append(row);
        refs.trackRows.push({ track, rowElement: row, playButton });
      });
      return list;
    }

    /* ---------- playback logic ---------- */

    /* The track shown in the player: the selected one, or the first as a fallback. */
    function getActiveTrack() {
      return tracks.find(track => track.id === playback.trackId) || tracks[0];
    }

    /* The real duration once the browser knows it, otherwise the duration from the post data. */
    function getTrackDurationSeconds(track) {
      const browserKnowsDuration = audioElement && loadedTrackId === track.id && isFinite(audioElement.duration) && audioElement.duration;
      return browserKnowsDuration || track.duration || 0;
    }

    /* The one function every play / pause / seek action goes through.
         togglePlayOrSeek(track)         -> play it if it is not playing, pause it if it is
         togglePlayOrSeek(track, 0.4)    -> jump to 40% and play
       It updates the state, tells the app (onPlay / onPause), then drives the audio. */
    function togglePlayOrSeek(track, seekToFraction) {
      const wasThisTrackPlaying = playback.trackId === track.id && playback.isPlaying;
      const shouldPlay = seekToFraction != null ? true : !wasThisTrackPlaying;   // seeking always (re)starts playback

      // Selecting a different track resets the position to the start.
      if (playback.trackId !== track.id) {
        playback.trackId = track.id;
        playback.progress = 0;
        playback.currentSeconds = 0;
      }
      if (seekToFraction != null) {
        playback.progress = seekToFraction;
        playback.currentSeconds = seekToFraction * (track.duration || 0);
      }

      // Let the app know (e.g. to count a play). onPlay is NOT repeated while seeking inside a track that is already playing.
      if (shouldPlay && !wasThisTrackPlaying && handlers.onPlay) handlers.onPlay(track, postData);
      if (!shouldPlay && handlers.onPause) handlers.onPause(track, postData, playback.currentSeconds);

      if (track.src) {
        if (shouldPlay) playTrackWithAudioElement(track, seekToFraction != null);
        else pauseThisCardsAudio();
      } else {
        playback.isPlaying = shouldPlay;   // no src: the app runs the audio and confirms through setPlaybackState()
      }
      refreshPlayer();
    }

    /* Loads (if needed) and plays a track with this card's own <audio> element. */
    function playTrackWithAudioElement(track, shouldJumpToProgress) {
      // Only one card may play at a time: pause the previous one, then register ourselves as the current one.
      if (pauseCurrentlyPlayingCard && pauseCurrentlyPlayingCard !== pauseThisCardsAudio) pauseCurrentlyPlayingCard();
      pauseCurrentlyPlayingCard = pauseThisCardsAudio;

      const audio = getOrCreateAudioElement();
      if (loadedTrackId !== track.id) {                        // new track: load it and start at the requested point
        audio.src = track.src;
        loadedTrackId = track.id;
        audio.currentTime = playback.progress * getTrackDurationSeconds(track);
      } else if (shouldJumpToProgress) {                       // same track: only move the playhead
        audio.currentTime = playback.progress * getTrackDurationSeconds(track);
      }
      audio.play().catch(error => {                            // browsers can refuse (autoplay rules, bad file, offline)
        console.warn('Playback blocked or failed', error);
        playback.isPlaying = false;
        refreshPlayer();
      });
    }

    function pauseThisCardsAudio() {
      if (audioElement) audioElement.pause();
    }

    /* Creates this card's <audio> once and connects its events to our state. Because each card owns its own
       <audio>, a card that gets paused by another card hears about it through its own 'pause' event. */
    function getOrCreateAudioElement() {
      if (audioElement) return audioElement;
      audioElement = new Audio();
      audioElement.preload = 'none';                           // download nothing until the user presses play

      audioElement.addEventListener('play',  () => { playback.isPlaying = true;  refreshPlayer(); });
      audioElement.addEventListener('pause', () => { playback.isPlaying = false; refreshPlayer(); });

      // The audio moved forward: update the waveform fill and the "0:14 / 35:45" text.
      audioElement.addEventListener('timeupdate', () => {
        const total = getTrackDurationSeconds(getActiveTrack());
        playback.currentSeconds = audioElement.currentTime;
        playback.progress = total ? Math.min(1, audioElement.currentTime / total) : 0;
        refreshPlaybackProgress();
      });

      // The track finished: continue with the next track of this post, or rewind if it was the last.
      audioElement.addEventListener('ended', () => {
        const nextTrack = tracks[tracks.findIndex(track => track.id === playback.trackId) + 1];
        if (nextTrack) {
          togglePlayOrSeek(nextTrack);
        } else {
          playback.isPlaying = false;
          playback.progress = 0;
          playback.currentSeconds = 0;
          refreshPlayer();
        }
      });
      return audioElement;
    }

    /* ---------- repainting (state -> screen) ---------- */

    /* Repaints titles, play/pause icons, the highlighted track row and the waveform drawing.
       Runs when the selected track or the play state changes. */
    function refreshPlayer() {
      const activeTrack = getActiveTrack();

      // Redraw the waveform only when the selected track changed. Tracks without peaks get a flat placeholder.
      if (refs.renderedWaveformTrackId !== activeTrack.id) {
        refs.renderedWaveformTrackId = activeTrack.id;
        const peaks = activeTrack.waveform && activeTrack.waveform.length ? activeTrack.waveform : new Array(80).fill(0.28);
        refs.waveform.replaceChildren(createWaveformSvg(peaks, 'waveform-unplayed'), createWaveformSvg(peaks, 'waveform-played'));
      }

      refs.titleElement.textContent = activeTrack.title;
      refs.playButton.setAttribute('aria-label', playback.isPlaying ? 'Pause' : 'Play');
      refs.playButton.replaceChildren(createIcon(playback.isPlaying ? 'pause' : 'play'));

      // Track list rows: highlight the active one and show a pause icon on the one that is playing.
      refs.trackRows.forEach(row => {
        const isActive = row.track.id === activeTrack.id;
        const isPlayingThisRow = isActive && playback.isPlaying;
        row.rowElement.classList.toggle('is-active', isActive);
        row.playButton.setAttribute('aria-label', (isPlayingThisRow ? 'Pause ' : 'Play ') + row.track.title);
        row.playButton.replaceChildren(createIcon(isPlayingThisRow ? 'pause' : 'play'));
      });

      refreshPlaybackProgress();
    }

    /* The lightweight part: the waveform fill and the "0:14 / 35:45" text. Split out because the browser fires
       'timeupdate' several times a second and this is all that needs to change then. */
    function refreshPlaybackProgress() {
      const activeTrack = getActiveTrack();

      // The CSS clips the bright waveform to this fraction.
      refs.waveform.style.setProperty('--playback-progress', playback.progress || 0);
      refs.waveform.setAttribute('aria-valuenow', Math.round((playback.progress || 0) * 100));

      // Idle: "28 plays • 35:45".  Started or playing: "28 plays • 0:14 / 35:45".
      const playsText = formatPlaysLabel(activeTrack.plays, locale);
      const hasStarted = playback.progress > 0 || playback.isPlaying;
      refs.statsElement.textContent = hasStarted
        ? `${playsText} • ${formatSecondsAsClock(playback.currentSeconds)} / ${formatSecondsAsClock(activeTrack.duration)}`
        : `${playsText} • ${formatSecondsAsClock(activeTrack.duration)}`;

      // The clock toggle in the comment box shows the current time while it is switched on.
      if (refs.timestampToggle) {
        const timestampIsOn = refs.timestampToggle.getAttribute('aria-pressed') === 'true';
        refs.timestampLabel.textContent = timestampIsOn ? formatSecondsAsClock(playback.currentSeconds) : '';
      }
    }
  };
})();
