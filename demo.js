/* =====================================================================
   demo.js  (DEMO ONLY: delete this file when you integrate)

   Shows the card working: sample posts, a fake backend and a status line.
   The important part is the small function near the bottom, createCardWithOptionalAddOns:
   that is the pattern your app would follow.
   ===================================================================== */

/* Generates a quiet 12-second WAV tone in memory so the Play button really plays something
   without needing any audio file. Returns a blob: URL usable as track.src. */
function createQuietToneWavUrl(durationSeconds = 12, frequencyHz = 220) {
  const sampleRate = 8000;
  const sampleCount = sampleRate * durationSeconds;
  const bytes = new Uint8Array(44 + sampleCount);                    // 44-byte WAV header + 8-bit samples
  const view = new DataView(bytes.buffer);
  const writeText = (offset, text) => [...text].forEach((character, i) => view.setUint8(offset + i, character.charCodeAt(0)));
  writeText(0, 'RIFF'); view.setUint32(4, 36 + sampleCount, true); writeText(8, 'WAVE'); writeText(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
  writeText(36, 'data'); view.setUint32(40, sampleCount, true);
  for (let i = 0; i < sampleCount; i++) {
    const fadeInOut = Math.min(1, i / 800, (sampleCount - i) / 800);   // short fades so it does not click
    bytes[44 + i] = 128 + Math.round(Math.sin(2 * Math.PI * frequencyHz * i / sampleRate) * 10 * fadeInOut);
  }
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
}

/* Makes a believable-looking list of waveform peaks. In a real app these are computed from the audio file
   when it is uploaded and stored with the track. */
function createFakeWaveformPeaks(peakCount, variationSeed) {
  return Array.from({ length: peakCount }, (_, i) =>
    Math.min(1, 0.18 + 0.5 * Math.abs(Math.sin(i / 7 + variationSeed)) * (0.6 + 0.4 * Math.sin(i / 23 + variationSeed * 2)) + 0.18 * Math.abs(Math.sin(i * 1.7 + variationSeed))));
}

const DEMO_COVER_IMAGE_URL = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6d4bd1"/><stop offset="1" stop-color="#e079b4"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/><circle cx="50" cy="50" r="22" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="3"/></svg>');
const DEMO_AUDIO_URL = createQuietToneWavUrl(12);
const DEMO_NOW = Date.now();

/* Three sample posts: (1) hosted audio with two tracks, (2) a plain text post,
   (3) a paid post, which is just a normal card with no audio attached. */
const demoPosts = [
  { id: 'p1', url: '/post/p1', author: { name: 'Sample Author' }, createdAt: DEMO_NOW - 14 * 60e3,
    sensitiveTheme: 'Example warning', title: 'Placeholder title that is long enough to wrap onto a second line in the card',
    description: 'Placeholder description. It keeps going for several sentences so the clamp has something to cut off. ' +
      'The card only shows the Show more button when the text really is truncated. ' +
      'Replace this with real post text from your API. A fourth sentence makes sure it overflows.\n\nWritten by someone else.',
    type: 'audio', category: 'NSFW', audience: 'F4M',
    tags: ['tag one', 'tag two', 'a longer tag', 'tag four', 'tag five', 'tag six', 'tag seven', 'tag eight'],
    likes: 1, dislikes: 0, comments: 0,
    media: { cover: DEMO_COVER_IMAGE_URL, tracks: [
      { id: 't1', title: 'Placeholder track title', plays: 28, duration: 12, src: DEMO_AUDIO_URL, waveform: createFakeWaveformPeaks(160, 1) },
      { id: 't2', title: 'Placeholder track title (alt mix)', plays: 5, duration: 12, src: DEMO_AUDIO_URL, waveform: createFakeWaveformPeaks(160, 4) }] } },
  { id: 'p2', url: '/post/p2', author: { name: 'Another Author', avatarUrl: '' }, createdAt: DEMO_NOW - 3 * 3600e3,
    title: 'Short post, no warning, few tags', description: 'One short line, so no Show more.',
    type: 'text', category: 'SFW', audience: 'A4A', tags: ['one', 'two'], likes: 1240, dislikes: 12, comments: 87, myVote: 1 },
  { id: 'p3', url: '/post/p3', author: { name: 'Paid Creator' }, createdAt: DEMO_NOW - 2 * 86400e3,
    sensitiveTheme: ['Theme A', 'Theme B'], title: 'Paid post with two warnings',
    type: 'audio', category: 'PAID', tags: ['alpha', 'beta', 'gamma'], likes: 56, dislikes: 3, comments: 9 }
];

/* Writes a message into the status line above the feed. Stands in for "do something in your real app". */
function showDemoStatusMessage(message) {
  document.getElementById('status-note').textContent = message;
}

/* Fake backend. In a real app each of these would call your API (fetch) or your router. */
const demoHandlers = {
  // Pretend the server took 300 ms and returned the saved numbers.
  onVote: (post, newVote) => new Promise(resolve => setTimeout(() => {
    resolve({ likes: post.likes, dislikes: post.dislikes, myVote: newVote });
  }, 300)),
  onComments: post => console.log('open comments for', post.id),
  onMenu: post => console.log('open menu for', post.id),
  onOpen: post => showDemoStatusMessage(`Open post ${post.id}  (${post.url})`),                        // e.g. router.push(post.url)
  onTagClick:      (tag, post)      => showDemoStatusMessage(`Filter by tag: ${tag}`),                 // e.g. apply a filter
  onCategoryClick: (category, post) => showDemoStatusMessage(`Filter by category: ${category}`),
  onAudienceClick: (audience, post) => showDemoStatusMessage(`Filter by audience: ${audience}`),
  onTypeClick:     (type, post)     => showDemoStatusMessage(`Filter by type: ${type}`),
  // audio add-on handlers
  onPlay:  (track, post)            => showDemoStatusMessage(`Play: ${track.title}  (send a play event to your API)`),
  onPause: (track, post, seconds)   => showDemoStatusMessage(`Paused at ${Math.floor(seconds)}s`),
  onQueue: (track, post)            => showDemoStatusMessage(`Queued: ${track.title}`),
  onMediaComment: (text, details, post) => new Promise(resolve => setTimeout(() => {
    showDemoStatusMessage(`Comment "${text}"` + (details.timestamp != null ? ` @ ${details.timestamp}s` : '') + ` on ${details.trackId}`);
    resolve();
  }, 200))
};

/* THE PATTERN TO COPY: build the core card, then plug in the add-ons you want.
   A post without "media" (like the paid post) is just the core card. */
function createCardWithOptionalAddOns(postData) {
  const card = createPostCard(postData, demoHandlers);
  if (postData.media) addAudioPlayer(card, postData, demoHandlers);   // remove this line to drop the player
  return card;
}

/* Put the sample posts on the page (twice, so there are enough cards to fill several rows). */
const feedElement = document.getElementById('feed');
[...demoPosts, ...demoPosts.map(post => ({ ...post, id: post.id + 'b', url: post.url + 'b' }))]
  .forEach(post => feedElement.append(createCardWithOptionalAddOns(post)));

/* Add the 1 / 2 / 3 column switch (remove this line to drop it). */
setupColumnsPerRowSwitch(document.getElementById('feed-wrapper'));
